'use strict';

const fs = require('node:fs');
const files = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { constants, createHash, randomUUID, verify } = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const feed = 'https://nivo.monster/updates/windows-x64/';
const versionPattern = /^(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})$/u;
const hour = 60 * 60 * 1000;
const publicKey = path.join(__dirname, 'update-key.pem');
const setupName = (version) => `Nivo-${version}-Setup.exe`;

function newer(version, current) {
  const baseline = current.split('.').map(Number);
  return version.split('.').reduce((result, part, index) => result || Number(part) - baseline[index], 0) > 0;
}

function verifyManifest(record, current, key, now = Date.now()) {
  if (!record || typeof record.version !== 'string' || !versionPattern.test(record.version) || !newer(record.version, current) ||
      !Number.isSafeInteger(record.bytes) || record.bytes < 1 || record.bytes > 1024 ** 3 ||
      typeof record.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(record.sha256) ||
      !Number.isSafeInteger(record.expires) || record.expires <= Math.floor(now / 1000) ||
      typeof record.signature !== 'string' || !/^[A-Za-z0-9+/]{512}$/u.test(record.signature)) return null;
  const { version, bytes, sha256, expires } = record;
  const message = Buffer.from(`NivoBrowserUpdate-v1\nwin32-x64\n${version}\n${bytes}\n${sha256}\n${expires}`, 'ascii');
  return verify('sha256', message, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
    Buffer.from(record.signature, 'base64')) ? { version, bytes, sha256, expires } : null;
}

async function request(fetch, name, signal, accept) {
  const url = new URL(name, feed).href;
  const response = await fetch(url, {
    credentials: 'omit', redirect: 'error', cache: 'no-store', headers: { Accept: accept }, signal
  });
  if (response.status !== 200 || response.redirected || (response.url && response.url !== url) || !response.body) {
    await response.body?.cancel();
    throw new Error('Update server response was rejected.');
  }
  return response;
}

async function readManifest(fetch, signal) {
  const response = await request(fetch, 'latest.json', signal, 'application/json');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > 4096) throw new Error('Update manifest is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function verifyPackage(file, record, signal) {
  const stat = await files.lstat(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat?.isFile() || stat.size !== record.bytes) return false;
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest('hex') === record.sha256;
}

async function stageUpdate(fetch, directory, current, key, signal) {
  const manifest = await readManifest(fetch, AbortSignal.any([signal, AbortSignal.timeout(15000)]));
  const record = verifyManifest(manifest, current, key);
  if (!record) return null;
  await files.mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await files.lstat(directory)).isDirectory()) throw new Error('Update cache is not a directory.');
  const name = setupName(record.version);
  const file = path.join(directory, name);
  if (await verifyPackage(file, record, signal)) return { file, record };
  const partial = path.join(directory, randomUUID() + '.part');
  const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(45 * 60 * 1000)]);
  const response = await request(fetch, name, downloadSignal, 'application/octet-stream');
  const hash = createHash('sha256');
  let bytes = 0;
  const digest = new Transform({
    transform(chunk, _encoding, done) {
      bytes += chunk.length;
      if (bytes > record.bytes) { done(new Error('Update package is too large.')); return; }
      hash.update(chunk);
      done(null, chunk);
    }
  });
  try {
    await pipeline(Readable.fromWeb(response.body), digest, fs.createWriteStream(partial, { flags: 'wx', mode: 0o600 }),
      { signal: downloadSignal });
    if (bytes !== record.bytes || hash.digest('hex') !== record.sha256) throw new Error('Update package signature does not match.');
    await files.rename(partial, file);
    return { file, record };
  } finally {
    await files.unlink(partial).catch(() => {});
  }
}

function isInstalled(executable, installation, version) {
  try {
    if (!fs.lstatSync(installation).isDirectory()) return false;
    const actual = fs.realpathSync.native(executable).toLowerCase();
    const expected = path.join(fs.realpathSync.native(installation), 'Nivo.exe').toLowerCase();
    const marker = path.join(installation, '.nivo-install');
    return actual === expected && fs.lstatSync(marker).isFile() && fs.readFileSync(marker, 'utf8') === version;
  } catch { return false; }
}

function startUpdates({ app, getFetch, directory, installation, version, pid = process.pid }) {
  if (!isInstalled(process.execPath, installation, version)) return;
  let pending;
  let timer;
  let finishing = false;
  const stop = new AbortController();

  async function check() {
    try {
      const key = await files.readFile(publicKey);
      pending = (await stageUpdate(getFetch(), directory, version, key, stop.signal)) || pending;
    } catch { /* A missing feed or an interrupted download is retried on the next check. */ }
    if (!stop.signal.aborted) timer = setTimeout(check, 6 * hour).unref();
  }

  // After a successful install, remove only completed installers from older versions.
  files.lstat(directory).then(async (stat) => {
    if (!stat.isDirectory()) return;
    for (const name of await files.readdir(directory)) {
      const match = /^Nivo-(\d+\.\d+\.\d+)-Setup\.exe$/u.exec(name);
      if (match && !newer(match[1], version)) await files.unlink(path.join(directory, name)).catch(() => {});
    }
  }).catch(() => {});
  timer = setTimeout(check, 90000).unref();
  app.on('before-quit', (event) => {
    clearTimeout(timer);
    stop.abort();
    if (finishing || !pending || pending.record.expires <= Date.now() / 1000) return;
    finishing = true;
    event.preventDefault();
    const { file, record } = pending;
    (async () => {
      if (!(await verifyPackage(file, record, AbortSignal.timeout(10000)))) return;
      await new Promise((resolve) => {
        const installer = spawn(file, ['--apply-update', String(pid)], {
          cwd: installation, windowsHide: true, detached: true, stdio: 'ignore'
        });
        installer.once('error', resolve);
        installer.once('spawn', () => { installer.unref(); resolve(); });
      });
    })().catch(() => {}).finally(() => app.quit());
  });
}

module.exports = { verifyManifest, stageUpdate, startUpdates };
