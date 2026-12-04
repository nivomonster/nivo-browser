'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const derive = promisify(crypto.scrypt);
const marker = Buffer.from('Nivo saved logins v1', 'utf8');
const sessionBytes = 24 * 1024 * 1024;

function readBounded(filename, limit) {
  const fd = fs.openSync(filename, 'r');
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.size > limit) throw new Error('Invalid local data file.');
    const bytes = Buffer.alloc(info.size);
    let read = 0;
    while (read < bytes.length) {
      const count = fs.readSync(fd, bytes, read, bytes.length - read, null);
      if (!count) throw new Error('Incomplete local data file.');
      read += count;
    }
    return bytes;
  } finally { fs.closeSync(fd); }
}

function atomicWrite(filename, bytes) {
  const temporary = filename + '.' + crypto.randomUUID() + '.new';
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temporary, filename);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function profileStore(directory, protection) {
  const target = path.join(directory, 'Session-v3.enc');
  const oldFiles = ['Session-v2.json', 'Session.json'].map((name) => path.join(directory, name));
  let writable = protection.isEncryptionAvailable();
  let revision = 0;
  let legacyCleaned = false;

  function encode(value) {
    const encrypted = protection.encryptString(JSON.stringify(value));
    return encrypted.length <= sessionBytes ? encrypted : null;
  }

  function removeLegacy() {
    if (legacyCleaned) return;
    legacyCleaned = true;
    for (const file of [...oldFiles, oldFiles[0] + '.new']) {
      try { if (fs.lstatSync(file).isFile()) fs.unlinkSync(file); }
      catch (error) { if (error.code !== 'ENOENT') console.error('An older Nivo session file could not be removed.'); }
    }
  }
  return {
    read() {
      if (fs.existsSync(target)) {
        try {
          if (!writable) throw new Error('Windows storage is unavailable.');
          return JSON.parse(protection.decryptString(readBounded(target, sessionBytes)));
        } catch {
          writable = false;
          return null;
        }
      }
      for (const file of oldFiles) {
        try { return JSON.parse(readBounded(file, 20 * 1024 * 1024).toString('utf8')); }
        catch { /* Try the older session, if present. */ }
      }
      return null;
    },
    get writable() { return writable; },
    write(value) {
      if (!writable) return false;
      const encrypted = encode(value);
      if (!encrypted) return false;
      atomicWrite(target, encrypted);
      revision++;
      removeLegacy();
      return true;
    },
    async writeInBackground(value) {
      if (!writable) return false;
      const encrypted = encode(value);
      if (!encrypted) return false;
      const request = ++revision;
      const temporary = target + '.' + crypto.randomUUID() + '.new';
      const file = await fsp.open(temporary, 'wx', 0o600);
      try {
        try {
          await file.writeFile(encrypted);
          await file.sync();
        } finally { await file.close(); }
        if (revision !== request) return false;
        // Check the revision and replace the session in the same turn of the event loop.
        fs.renameSync(temporary, target);
        removeLegacy();
        return true;
      } finally {
        await fsp.unlink(temporary).catch((error) => { if (error.code !== 'ENOENT') throw error; });
      }
    }
  };
}

const vaultLimit = 12 * 1024 * 1024;
const loginLimit = 2000;
const expiresAfter = 5 * 60 * 1000;
function validPhrase(value) { return typeof value === 'string' && value.length >= 10 && value.length <= 512; }

function createVault(directory, protection, onLock = () => {}) {
  const filename = path.join(directory, 'Logins-v1.enc');
  const available = () => protection.isEncryptionAvailable();
  const exists = () => fs.existsSync(filename);
  let key;
  let timer;
  let busy = false;
  let epoch = 0;
  let attempts = 0;
  let retryAt = 0;

  function lock() {
    epoch++;
    clearTimeout(timer);
    const wasUnlocked = Boolean(key);
    key?.fill(0);
    key = undefined;
    if (wasUnlocked) onLock();
  }

  function renew() {
    clearTimeout(timer);
    timer = setTimeout(lock, expiresAfter);
    timer.unref();
  }

  function readEnvelope() {
    const value = JSON.parse(readBounded(filename, vaultLimit).toString('utf8'));
    if (value?.version !== 1 || !['salt', 'sealed', 'iv', 'tag', 'body'].every((field) => typeof value[field] === 'string')) {
      throw new Error('Invalid login vault.');
    }
    return value;
  }

  async function keyFor(phrase, envelope) {
    const seed = Buffer.from(protection.decryptString(Buffer.from(envelope.sealed, 'base64')), 'base64');
    const salt = Buffer.from(envelope.salt, 'base64');
    let secret;
    try {
      if (seed.length !== 32 || salt.length !== 32) throw new Error('Invalid login vault.');
      secret = Buffer.concat([seed, Buffer.from(phrase, 'utf8')]);
      return await derive(secret, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    } finally { seed.fill(0); secret?.fill(0); }
  }

  function readLogins(envelope, activeKey) {
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid login vault.');
    const cipher = crypto.createDecipheriv('aes-256-gcm', activeKey, iv, { authTagLength: 16 });
    cipher.setAAD(marker);
    cipher.setAuthTag(tag);
    const head = cipher.update(Buffer.from(envelope.body, 'base64'));
    let tail;
    try {
      tail = cipher.final();
      const bytes = Buffer.concat([head, tail]);
      try {
        const records = JSON.parse(bytes.toString('utf8'));
        if (!Array.isArray(records) || records.length > loginLimit) throw new Error('Invalid login vault.');
        return records;
      } finally { bytes.fill(0); }
    } finally { head.fill(0); tail?.fill(0); }
  }

  function writeLogins(records, envelope, activeKey) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', activeKey, iv, { authTagLength: 16 });
    cipher.setAAD(marker);
    const bytes = Buffer.from(JSON.stringify(records), 'utf8');
    try {
      const body = Buffer.concat([cipher.update(bytes), cipher.final()]).toString('base64');
      const output = JSON.stringify({ version: 1, salt: envelope.salt, sealed: envelope.sealed,
        iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), body });
      if (Buffer.byteLength(output, 'utf8') > vaultLimit) throw new Error('The encrypted vault is full.');
      atomicWrite(filename, output);
    } finally { bytes.fill(0); }
  }

  async function unlock(phrase) {
    if (!available() || !exists() || !validPhrase(phrase) || busy || Date.now() < retryAt) return false;
    const start = epoch;
    busy = true;
    let candidate;
    try {
      const envelope = readEnvelope();
      candidate = await keyFor(phrase, envelope);
      readLogins(envelope, candidate);
      if (epoch !== start) return false;
      key?.fill(0);
      key = candidate;
      candidate = undefined;
      attempts = 0;
      retryAt = 0;
      renew();
      return true;
    } catch {
      retryAt = Date.now() + Math.min(8000, 400 * 2 ** Math.min(attempts++, 5));
      return false;
    } finally { candidate?.fill(0); busy = false; }
  }

  function unlockedRecords() {
    if (!key || busy || !available()) return [];
    try { return readLogins(readEnvelope(), key); }
    catch { lock(); return []; }
  }

  return { lock, unlock,
    status: () => ({ available: available(), exists: exists(), unlocked: Boolean(key) }),
    accounts: (origin) => unlockedRecords().filter((record) => !origin || record.origin === origin)
      .map(({ id, username, origin: website }) => ({ id, username, origin: website })),
    login(id, origin) {
      if (!origin) return null;
      const record = unlockedRecords().find((item) => item.id === id && item.origin === origin);
      if (record) renew();
      return record || null;
    },
    remove(id) {
      if (!key || busy || !available()) return false;
      const envelope = readEnvelope();
      const records = readLogins(envelope, key);
      const remaining = records.filter((record) => record.id !== id);
      if (remaining.length === records.length) return false;
      writeLogins(remaining, envelope, key);
      renew();
      return true;
    }
  };
}

module.exports = { profileStore, createVault };
