'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Worker, parentPort, workerData } = require('node:worker_threads');
const { bookmarkLimit, importedHistoryLimit, bookmarkEntry, historyEntry } = require('./state.cjs');
const run = promisify(execFile);
const profileId = /^[a-f0-9]{64}$/u;
const bookmarkBytes = 12 * 1024 * 1024;
const databaseBytes = 256 * 1024 * 1024;
const browsers = new Set(['Google Chrome', 'Brave', 'Microsoft Edge', 'Vivaldi', 'Chromium', 'Opera', 'Opera GX', 'Firefox']);

function setupChoice(args) {
  const index = args.indexOf('--import-profile');
  if (index < 0 || !profileId.test(args[index + 1] || '') || !['b', 'h', 'bh'].includes(args[index + 2])) return null;
  return { id: args[index + 1], bookmarks: args[index + 2].includes('b'), history: args[index + 2].includes('h') };
}

function normalizedProfiles(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 180).filter((profile) => profile && profileId.test(profile.id) && browsers.has(profile.browser) &&
      typeof profile.name === 'string' && profile.name.length > 0 && profile.name.length <= 80 &&
      typeof profile.path === 'string' && /^[a-z]:[\\/]/iu.test(profile.path) &&
      profile.format === (profile.browser === 'Firefox' ? 'firefox' : 'chromium') &&
      (profile.bookmarks === true || profile.history === true));
}

function checkFile(profile, filename, limit) {
  if (!fs.lstatSync(profile.path).isDirectory()) throw new Error('Invalid browser profile');
  const file = path.join(profile.path, filename);
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.size > limit) throw new Error('Invalid browser data file');
  return file;
}

function chromiumBookmarks(profile) {
  const raw = JSON.parse(fs.readFileSync(checkFile(profile, 'Bookmarks', bookmarkBytes), 'utf8').replace(/^\ufeff/u, ''));
  const output = [];
  const seen = new Set();
  let visited = 0;
  const roots = raw?.roots;
  if (!roots || typeof roots !== 'object') throw new Error('Invalid browser bookmarks');
  function walk(node, folder, depth) {
    if (!node || typeof node !== 'object' || depth > 28 || visited++ >= 38000 || output.length >= bookmarkLimit) return;
    if (node.type === 'url') {
      const item = bookmarkEntry({ url: node.url, title: node.name, folder });
      if (item && !seen.has(item.url)) { seen.add(item.url); output.push(item); }
    } else if (node.type === 'folder' && Array.isArray(node.children)) {
      const title = typeof node.name === 'string' ? node.name.slice(0, 160) : '';
      const next = depth === 0 || !title ? folder : [folder, title].filter(Boolean).join(' / ').slice(-160);
      for (const child of node.children) {
        if (visited >= 38000 || output.length >= bookmarkLimit) break;
        walk(child, next, depth + 1);
      }
    }
  }
  const priority = ['bookmark_bar', 'other', 'synced'];
  const rootNames = [...new Set([...priority, ...Object.keys(roots).slice(0, 48)])];
  for (const name of rootNames) walk(roots[name], '', 0);
  return output;
}

function fromDatabase(profile, destination) {
  const { DatabaseSync } = require('node:sqlite');
  const firefox = profile.format === 'firefox';
  const file = checkFile(profile, firefox ? 'places.sqlite' : 'History', databaseBytes);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const info = fs.lstatSync(file + suffix, { throwIfNoEntry: false });
    if (info && (!info.isFile() || info.size > databaseBytes)) throw new Error('Invalid browser data file');
  }
  const db = new DatabaseSync(file,
    { readOnly: true, allowExtension: false, enableDoubleQuotedStringLiterals: false });
  try {
    db.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 700; PRAGMA temp_store = MEMORY;');
    if (destination === 'bookmarks') {
      const rows = db.prepare(`SELECT substr(p.url,1,8193) AS url, substr(coalesce(b.title,p.title),1,160) AS title,
        substr(f.title,1,160) AS folder FROM moz_bookmarks AS b JOIN moz_places AS p ON p.id=b.fk
        LEFT JOIN moz_bookmarks AS f ON f.id=b.parent WHERE b.type=1 ORDER BY b.dateAdded DESC LIMIT ?`).all(bookmarkLimit);
      return rows.map(bookmarkEntry).filter(Boolean);
    }
    const rows = firefox ? db.prepare(`SELECT substr(url,1,4097) AS url, substr(title,1,160) AS title,
      CAST(last_visit_date / 1000 AS INTEGER) AS time FROM moz_places WHERE hidden=0 AND last_visit_date>0
      ORDER BY last_visit_date DESC LIMIT ?`).all(importedHistoryLimit)
      : db.prepare(`SELECT substr(url,1,4097) AS url, substr(title,1,160) AS title,
        CAST(last_visit_time / 1000 - 11644473600000 AS INTEGER) AS time FROM urls WHERE hidden=0 AND last_visit_time>0
        ORDER BY last_visit_time DESC LIMIT ?`).all(importedHistoryLimit);
    return rows.map(historyEntry).filter(Boolean);
  } finally { db.close(); }
}

function readSelected(profile, choice) {
  const result = { bookmarks: [], history: [], incomplete: [] };
  for (const kind of ['bookmarks', 'history']) {
    if (choice[kind] !== true || profile[kind] !== true) continue;
    try { result[kind] = kind === 'bookmarks' && profile.format === 'chromium' ? chromiumBookmarks(profile) : fromDatabase(profile, kind); }
    catch { result.incomplete.push(kind); }
  }
  return result;
}

function readInWorker(profile, choice) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { profile, choice }, resourceLimits: { maxOldGenerationSizeMb: 96 } });
    const deadline = setTimeout(() => { worker.terminate(); reject(new Error('Browser data took too long to read.')); }, 12000);
    worker.once('message', (result) => { clearTimeout(deadline); resolve(result); });
    worker.once('error', () => { clearTimeout(deadline); reject(new Error('Could not read this browser profile.')); });
    worker.once('exit', () => {
      clearTimeout(deadline);
      reject(new Error('Could not read this browser profile.'));
    });
  });
}

function createProfileTransfer(executable, fixture) {
  let profiles = [];
  return {
    async list() {
      const available = fixture ? await fixture() :
        JSON.parse((await run(executable, ['--list'], { windowsHide: true, timeout: 4500, maxBuffer: 300 * 1024, encoding: 'utf8' })).stdout);
      profiles = normalizedProfiles(available);
      return profiles.map(({ id, browser, name, bookmarks, history }) => ({ id, browser, name, bookmarks, history }));
    },
    async import(choice) {
      const profile = profiles.find((item) => item.id === choice?.id);
      if (!profile || !((choice.bookmarks === true && profile.bookmarks) || (choice.history === true && profile.history))) return null;
      return readInWorker(profile, { bookmarks: choice.bookmarks === true, history: choice.history === true });
    }
  };
}

if (parentPort) parentPort.postMessage(readSelected(workerData.profile, workerData.choice));

module.exports = { setupChoice, createProfileTransfer };
