'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
fs.mkdirSync(path.join(__dirname, 'build'), { recursive: true });
const { constants, createHash, generateKeyPairSync, sign } = require('node:crypto');
const { createProfileTransfer, setupChoice } = require('./source/migration.cjs');
const { mergeImported } = require('./source/state.cjs');
const { makeProfiles } = require('./qa-migration.cjs');
const { allowedNavigation, publicToLocal, configurePermissions, documentFor, isCurrentDocument, cleanTrackingUrl } = require('./source/security.cjs');
const { localAnswer } = require('./source/instant-answer.cjs');
const { quickAnswer, mayAnswerWithoutSources } = require('./source/quick-answer.cjs');
const { estimatePrice } = require('./source/price-answer.cjs');
const { webResults } = require('./source/search.cjs');
const { safeFileName, fromSite } = require('./source/downloads.cjs');
const { profileStore } = require('./source/private-store.cjs');
const { stageUpdate, verifyManifest } = require('./source/updates.cjs');

test('a signed update is staged and reused, and tampered or older updates are rejected', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const payload = Buffer.from('update fixture bytes');
  const manifest = { version: '2.9.6', bytes: payload.length, sha256: createHash('sha256').update(payload).digest('hex'),
    expires: Math.floor(Date.now() / 1000) + 3600 };
  const message = Buffer.from(`NivoBrowserUpdate-v1\nwin32-x64\n${manifest.version}\n${manifest.bytes}\n${manifest.sha256}\n${manifest.expires}`, 'ascii');
  manifest.signature = sign('sha256', message, {
    key: privateKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32
  }).toString('base64');
  assert.equal(verifyManifest({ ...manifest, version: '2.9.7' }, '2.9.5', publicKey), null);
  assert.equal(verifyManifest(manifest, '2.9.6', publicKey), null);
  assert.equal(verifyManifest(manifest, '2.9.5', publicKey, (manifest.expires + 1) * 1000), null);

  const directory = fs.mkdtempSync(path.join(__dirname, 'build', 'update-fixture-'));
  let source = payload;
  let downloadCount = 0;
  const fetch = async (url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    if (url === 'https://nivo.monster/updates/windows-x64/latest.json') return Response.json(manifest);
    assert.equal(url, 'https://nivo.monster/updates/windows-x64/Nivo-2.9.6-Setup.exe');
    downloadCount++;
    return new Response(source);
  };
  const stage = () => stageUpdate(fetch, directory, '2.9.5', publicKey, AbortSignal.timeout(3000));
  try {
    const update = await stage();
    assert.deepEqual(fs.readFileSync(update.file), payload);
    assert.equal((await stage()).file, update.file);
    assert.equal(downloadCount, 1);
    fs.writeFileSync(update.file, 'damaged');
    source = Buffer.alloc(payload.length, 0x61);
    await assert.rejects(stage(), /signature/);
    assert.ok(fs.readdirSync(directory).every((name) => !name.endsWith('.part')));
    source = payload;
    assert.deepEqual(fs.readFileSync((await stage()).file), payload);
  } finally {
    for (const name of fs.readdirSync(directory)) fs.unlinkSync(path.join(directory, name));
    fs.rmdirSync(directory);
  }
});

test('an older background profile write cannot replace a newer durable session', async () => {
  const directory = fs.mkdtempSync(path.join(__dirname, 'build', 'session-fixture-'));
  const store = profileStore(directory, { isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text), decryptString: (buffer) => buffer.toString('utf8') });
  try {
    const first = store.writeInBackground({ visit: 'old' });
    assert.equal(store.write({ visit: 'current' }), true);
    assert.equal(await first, false);
    assert.deepEqual(store.read(), { visit: 'current' });
    assert.equal(await store.writeInBackground({ visit: 'new' }), true);
    assert.deepEqual(store.read(), { visit: 'new' });
  } finally {
    for (const name of fs.readdirSync(directory)) fs.unlinkSync(path.join(directory, name));
    fs.rmdirSync(directory);
  }
});

test('direct migration reads selected Chromium and Firefox data, with folders, dates and deduplication', async () => {
  const root = path.resolve(__dirname, 'build');
  const dir = fs.mkdtempSync(path.join(root, 'profile-fixture-'));
  try {
    const { profiles, time } = makeProfiles(dir);
    const before = fs.readFileSync(path.join(profiles[0].path, 'History'));
    const source = createProfileTransfer('', () => profiles);
    const listed = await source.list();
    assert.equal(listed.length, 2);
    assert.ok(listed.every((item) => !Object.hasOwn(item, 'path')));
    assert.equal(await source.import({ id: 'c'.repeat(64), bookmarks: true }), null);
    assert.equal(setupChoice(['--import-profile', profiles[0].path, 'bh']), null);
    const choice = setupChoice(['--import-profile', listed[0].id, 'bh']);
    const selected = await source.import(choice);
    assert.deepEqual(selected.bookmarks, [{ url: 'https://bookmarks.example/item', title: 'Project notes', folder: 'Projects' }]);
    assert.deepEqual(selected.history, [{ url: 'https://history.example/open', title: 'Visited page', time }]);
    assert.deepEqual(selected.incomplete, []);
    assert.deepEqual(fs.readFileSync(path.join(profiles[0].path, 'History')), before);
    const firefox = await source.import({ id: listed[1].id, bookmarks: true, history: false });
    assert.deepEqual(firefox.bookmarks, [{ url: 'https://moz.example/', title: 'Firefox bookmark', folder: 'Research' }]);
    assert.deepEqual(firefox.history, []);
    const first = mergeImported([], [], selected);
    const repeated = mergeImported(first.nextBookmarks, first.nextHistory, selected);
    assert.deepEqual([first.bookmarksAdded, first.historyAdded, repeated.bookmarksAdded, repeated.historyAdded], [1, 1, 0, 0]);
    assert.equal(repeated.historyChanged, false);
  } finally {
    assert.equal(path.dirname(path.resolve(dir)), root);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('link cleanup removes tracking IDs and preserves signed URLs and unrelated parameters', () => {
  const url = 'https://shop.example/item';
  assert.equal(cleanTrackingUrl(url + '?gclid=x&fbclid=y&q=a%20b&q=c+d&%6Dsclkid=z#details'), url + '?q=a%20b&q=c+d#details');
  assert.equal(cleanTrackingUrl(url + '?FBCLID=x#details'), url + '#details');
  assert.equal(cleanTrackingUrl(url + '#fragment?fbclid=x'), url + '#fragment?fbclid=x');
  assert.equal(cleanTrackingUrl(url + '?fbclid=x&X-Amz-Signature=fixture'), url + '?fbclid=x&X-Amz-Signature=fixture');
  assert.equal(cleanTrackingUrl(url + '?gclid=x&code=fixture&state=fixture'), url + '?gclid=x&code=fixture&state=fixture');
});

test('document and local network checks are bound to the active origin and frame', () => {
  const external = 'https://public.example/';
  for (const address of ['http://127.0.0.1/', 'http://0x7f000001/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/',
    'http://169.254.170.2/', 'http://192.168.0.1/', 'http://[fd00::25]/', 'http://printbox.local./', 'http://a.localhost/']) {
    assert.equal(publicToLocal(address, external), true, address);
    assert.equal(publicToLocal(address, 'http://localhost:4500'), false);
  }
  assert.equal(publicToLocal('https://public.example/', external), false);
  assert.equal(allowedNavigation({ url: 'nivo-ui://app/index.html', isMainFrame: false }), false);
  assert.equal(allowedNavigation({ url: 'file:///C:/test', isMainFrame: true }), false);
  assert.equal(allowedNavigation({ url: 'about:srcdoc', isMainFrame: false }), true);
  assert.equal(allowedNavigation({ url: external, isMainFrame: true }), true);
  const page = { documentEpoch: 2, loaded: true, contents: { mainFrame: { url: external }, isDestroyed: () => false } };
  const token = documentFor(page);
  assert.equal(isCurrentDocument(token, page), true);
  page.contents.mainFrame = { url: external };
  assert.equal(isCurrentDocument(token, page), false);
});

test('site permissions reject foreign frames and approvals that raced navigation', async () => {
  const session = new EventEmitter();
  session.setPermissionCheckHandler = (fn) => { session.check = fn; };
  session.setPermissionRequestHandler = (fn) => { session.request = fn; };
  session.setDevicePermissionHandler = (fn) => { session.device = fn; };
  session.setDisplayMediaRequestHandler = (fn) => { session.display = fn; };
  const origin = 'https://one.example';
  const page = { contents: { mainFrame: { url: origin + '/start' }, isDestroyed: () => false }, grants: new Set(), denials: new Set(),
    documentEpoch: 1, loaded: true };
  let prompt;
  configurePermissions(session, () => page, () => new Promise((resolve) => { prompt = resolve; }));
  const request = (details, permission) => new Promise((resolve) => session.request(page.contents, permission, resolve, details));
  const details = { isMainFrame: true, requestingUrl: origin + '/start', mediaTypes: ['audio'] };
  assert.equal(await request({ ...details, isMainFrame: false }, 'media'), false);
  assert.equal(await request({ ...details, requestingUrl: 'https://other.example/' }, 'media'), false);
  assert.equal(await request(details, 'clipboard-read'), false);
  assert.equal(session.device(), false);
  assert.deepEqual(await new Promise((resolve) => session.display({}, resolve)), {});
  const approval = request(details, 'media');
  await Promise.resolve();
  page.documentEpoch++;
  prompt(true);
  assert.equal(await approval, false);
  assert.equal(page.grants.size, 0);
  const valid = request(details, 'media');
  await Promise.resolve();
  prompt(true);
  assert.equal(await valid, true);
  assert.equal(session.check(page.contents, 'media', origin, { ...details, mediaType: 'audio' }), true);
  assert.equal(session.check(page.contents, 'media', origin, { ...details, mediaType: 'video' }), false);
});

test('downloads require an active page and user input, and clean Windows filenames', () => {
  const owner = { getURL: () => 'https://one.example/', isDestroyed: () => false };
  const page = { contents: owner, entry: { url: owner.getURL() } };
  const item = { getInitiatorOrigin: () => 'https://one.example', hasUserGesture: () => true,
    getURL: () => 'https://two.example/document.txt' };
  assert.equal(fromSite(item, page, owner), 'one.example');
  assert.equal(fromSite({ ...item, hasUserGesture: () => false }, page, owner), null);
  assert.equal(fromSite({ ...item, getInitiatorOrigin: () => 'https://third.example' }, page, owner), null);
  assert.equal(fromSite({ ...item, getURL: () => 'file:///C:/test' }, page, owner), null);
  assert.equal(safeFileName('..\\CON.txt'), '_CON.txt');
  assert.equal(safeFileName('report\u202E.exe'), 'report_.exe');
  assert.equal(safeFileName('..'), 'download');
});

test('simple answers run offline and price estimates keep currencies and variants separate', async () => {
  assert.equal(localAnswer('2+(3*4)^2').text, '146');
  assert.match(localAnswer('koliko sekundi ima u danu').text, /86\.400 s/u);
  assert.match(localAnswer('Зашто је небо плаво').text, /plavu/u);
  assert.equal(localAnswer('1 / 0'), null);
  assert.equal(mayAnswerWithoutSources('What is a sundial?'), true);
  assert.equal(mayAnswerWithoutSources('What is the current price of a sundial?'), false);
  assert.equal(mayAnswerWithoutSources('What is the dosage of a drug?'), false);
  const listings = [
    { title: 'Phone 17 Pro Max', url: 'https://one.example/item', description: 'Price: 1,230.00 EUR.' },
    { title: 'Phone 17 Pro Max', url: 'https://two.example/item', description: 'Price: 1 350 EUR.' },
    { title: 'Phone 17 Pro Max', url: 'https://three.example/item', description: 'Price: 999 GBP.' },
    { title: 'Phone 17 Pro', url: 'https://four.example/item', description: 'Price: 990 EUR.' }
  ];
  const range = estimatePrice('Phone 17 Pro Max price', listings);
  assert.equal(range.offers, 2);
  assert.match(range.text, /1,230\.00.*1,350\.00/u);
  assert.deepEqual(range.sources.map((source) => source.url), listings.slice(0, 2).map((listing) => listing.url));
  const payload = { id: 1, result: { structuredContent: { results: [
    { title: 'Bengalska mačka', url: 'https://one.example/cat', description: 'Cena: 400 EUR.' },
    { title: 'Persijska mačka', url: 'https://two.example/cat', description: 'Cena: 320 EUR.' }
  ] } } };
  const fixture = 'event: message\ndata: ' + JSON.stringify(payload) + '\n\n';
  const found = await webResults(async () => new Response(fixture), 'cena mačaka', new AbortController().signal);
  const answer = quickAnswer('cena mačaka', null, found.items);
  assert.ok(answer.offers >= 2 && answer.text.includes('EUR') && answer.sources.length);
});


