'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { once } = require('node:events');
const { X509Certificate, randomBytes, randomUUID, createCipheriv, createHash, scryptSync } = require('node:crypto');
const { safeStorage } = require('electron');
const { documentFor, browserUi } = require('./security.cjs');
const { makeProfiles } = require('./qa-migration.cjs');

function legacyVault(directory, origin, passphrase, password) {
  const seed = randomBytes(32);
  const salt = randomBytes(32);
  const iv = randomBytes(12);
  const input = Buffer.concat([seed, Buffer.from(passphrase, 'utf8')]);
  const key = scryptSync(input, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from('Nivo saved logins v1', 'utf8'));
  const body = Buffer.concat([cipher.update(JSON.stringify([{ id: randomUUID(), origin, username: 'fixture-user', password }])), cipher.final()]);
  const filename = path.join(directory, 'Logins-v1.enc');
  fs.writeFileSync(filename, JSON.stringify({ version: 1, salt: salt.toString('base64'), iv: iv.toString('base64'),
    sealed: safeStorage.encryptString(seed.toString('base64')).toString('base64'), tag: cipher.getAuthTag().toString('base64'), body: body.toString('base64') }));
  seed.fill(0); input.fill(0); key.fill(0);
  return filename;
}

async function checkSecurity(api, until, log) {
  const certificate = fs.readFileSync(path.join(__dirname, 'qa-cert.pem'));
  const fingerprint = new X509Certificate(certificate).fingerprint256;
  const server = https.createServer({ cert: certificate, key: fs.readFileSync(path.join(__dirname, 'qa-key.pem')) });
  let submissions = 0;
  let localRequests = 0;
  let cacheRequests = 0;
  let popupMethod;
  const policyForms = [];
  const sandboxForms = [];
  const policyReferrers = new Map();
  const downBytes = 1024 * 1536;
  const makeOrigin = (host) => `https://${host}:${server.address().port}`;
  server.on('upgrade', (request, socket) => {
    if (request.url !== '/socket-check' || !request.headers['sec-websocket-key']) { socket.destroy(); return; }
    const handshake = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + handshake + '\r\n\r\n');
    socket.end(Buffer.from([0x81, 0x02, 0x6f, 0x6b, 0x88, 0x00]));
  });
  server.on('request', (request, reply) => {
    if (request.url === '/local-canary') { localRequests++; reply.writeHead(200).end('fixture'); return; }
    if (request.url === '/oauth-fixture') {
      popupMethod = request.method;
      reply.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      reply.end(`<!doctype html><title>Test account provider</title><script>
        setTimeout(() => {
          window.opener?.postMessage('authorized', ${JSON.stringify(makeOrigin('vault.test'))});
          window.close();
        }, 1200);
      </script>`);
      return;
    }
    if (request.url === '/privacy-login' || request.url === '/privacy-frame') {
      const cookie = (request.headers.cookie || '').includes('fixture_login=yes');
      const headers = { 'content-type': 'text/html', 'cache-control': 'no-store' };
      if (request.url === '/privacy-login') headers['set-cookie'] = 'fixture_login=yes; Path=/; Secure; HttpOnly; SameSite=None';
      reply.writeHead(200, headers).end(`<!doctype html><script>
        window.loginCookie = ${cookie};
        if (parent !== window) {
          const value = localStorage.getItem('nivo-test-partition');
          if (location.hash) localStorage.setItem('nivo-test-partition', location.hash.slice(1));
          parent.postMessage({ cookie: window.loginCookie, value }, '*');
        }
      </script>`);
      return;
    }
    if (request.url === '/cache-probe.gif') {
      cacheRequests++;
      reply.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'public, max-age=600' });
      reply.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
      return;
    }
    if (request.url.startsWith('/cache-page')) {
      reply.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
      reply.end(`<!doctype html><img src="${makeOrigin('asset.test')}/cache-probe.gif">`);
      return;
    }
    if (request.url.startsWith('/policy/')) {
      const origin = makeOrigin('vault.test');
      const other = makeOrigin('other.test');
      const headers = { 'content-type': 'text/html', 'cache-control': 'no-store' };
      switch (request.url.split('?')[0]) {
        case '/policy/main':
          reply.writeHead(200, { ...headers, 'referrer-policy': 'origin', 'content-security-policy':
            `default-src 'self'; script-src 'self' 'unsafe-inline'; frame-src 'self' ${other}; img-src 'self' ${other}; connect-src ${other}; worker-src 'self'; form-action 'self'` });
          reply.end(`<!doctype html><title>Web policies</title><script>
            window.notices = [];
            addEventListener('message', (event) => window.notices.push(event.data));
            </script><iframe src="/policy/frame?self"></iframe>
            <iframe src="${other}/policy/frame?foreign"></iframe>
            <iframe sandbox="allow-scripts" src="/policy/frame?sandbox-scripts"></iframe>
            <iframe sandbox src="/policy/frame?sandbox-blocked"></iframe>
            <iframe sandbox="allow-scripts allow-forms" src="/policy/sandbox-form?GET"></iframe>
            <iframe sandbox="allow-scripts allow-forms" src="/policy/sandbox-form?POST"></iframe>
            <iframe sandbox="allow-scripts" src="/policy/sandbox-form?GET"></iframe>
            <iframe sandbox="allow-scripts" src="/policy/sandbox-form?POST"></iframe>
            <iframe name="result"></iframe>`);
          return;
        case '/policy/frame':
          reply.writeHead(200, { ...headers, 'content-security-policy': "frame-ancestors 'self'" });
          reply.end(`<!doctype html><script>parent.postMessage(location.search.slice(1), '*');</script>`);
          return;
        case '/policy/form':
          policyForms.push(request.headers.host);
          reply.writeHead(200, headers).end('<title>Form received</title>');
          return;
        case '/policy/sandbox-form': {
          const method = request.url.endsWith('?POST') ? 'post' : 'get';
          reply.writeHead(200, headers).end(`<!doctype html><form action="/policy/sandbox-submit" method="${method}"></form>
            <script>document.forms[0].requestSubmit();</script>`);
          return;
        }
        case '/policy/sandbox-submit':
          sandboxForms.push(request.method);
          reply.writeHead(200, headers).end('<title>Sandboxed form received</title>');
          return;
        case '/policy/worker':
          reply.writeHead(200, { 'content-type': 'text/javascript' }).end('postMessage("worker-ready");');
          return;
        case '/policy/shared-worker':
          reply.writeHead(200, { 'content-type': 'text/javascript' })
            .end('onconnect = (event) => event.ports[0].postMessage("shared-worker-ready");');
          return;
        case '/policy/referrer':
          policyReferrers.set(request.url.split('?')[1], request.headers.referer ?? '');
          reply.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'no-store' })
            .end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
          return;
        case '/policy/cors': {
          const body = JSON.stringify({ referer: request.headers.referer });
          reply.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body),
            'access-control-allow-origin': origin }).end(body);
          return;
        }
        default:
          reply.writeHead(404).end();
          return;
      }
    }
    if (request.method === 'POST') { submissions++; reply.writeHead(200).end('fixture'); return; }
    if (request.url.startsWith('/document.txt')) {
      const start = Number(request.headers.range?.match(/^bytes=(\d+)-$/u)?.[1] || 0);
      const headers = { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="nivo-test.txt"',
        'content-length': downBytes - start, 'accept-ranges': 'bytes', etag: '"nivo-test"', 'last-modified': 'Thu, 12 Nov 2026 10:00:00 GMT' };
      if (start) headers['content-range'] = `bytes ${start}-${downBytes - 1}/${downBytes}`;
      reply.writeHead(start ? 206 : 200, headers);
      reply.flushHeaders();
      let left = downBytes - start;
      const tick = setInterval(() => {
        const chunk = Math.min(65536, left);
        if (chunk) { reply.write(Buffer.alloc(chunk, 65)); left -= chunk; }
        if (!left) { clearInterval(tick); reply.end(); }
      }, 140);
      reply.once('close', () => clearInterval(tick));
      return;
    }
    const foreign = makeOrigin('other.test');
    const action = request.url === '/foreign-form' ? foreign + '/submit' : '/submit';
    const frame = request.url === '/frames' ? `<iframe src="${foreign}/in-frame"></iframe>` : '';
    reply.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    reply.end(`<!doctype html><title>Nivo test sign-in</title><h1>Sign in to the test site</h1>
      <form method="post" action="${action}"><input name="username" autocomplete="username"><input name="password" type="password" autocomplete="current-password"><button>Sign in</button></form>
      <a id="test-download" download href="/document.txt">Download the test file</a>
      ${frame}<script>window.fixtureReady=true;</script>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const previous = api.state.active;
  const contentSession = api.live().contents.session;
  contentSession.setCertificateVerifyProc((request, callback) => {
    const fixture = ['vault.test', 'other.test', 'asset.test', '127.0.0.1'].includes(request.hostname);
    try { callback(fixture && new X509Certificate(request.certificate.data).fingerprint256 === fingerprint ? 0 : -3); }
    catch { callback(-3); }
  });
  const origin = makeOrigin('vault.test');
  const other = makeOrigin('other.test');
  const toolCall = (tool, action, value) => tool.webContents.executeJavaScript(`window.nivoTools.act(${JSON.stringify(action)},${JSON.stringify(value)})`);
  const inspect = (tool) => tool.webContents.executeJavaScript('window.nivoTools.read()');
  const load = (url) => until(async () => {
    const current = api.live();
    if (current?.contents.getURL() === url && current.loaded && !current.loading) return current.contents;
    return null;
  }, 'A local sign-in test page did not load: ' + url, 11000);
  const visit = async (url) => { api.navigate(url); return load(url); };
  const { profiles } = makeProfiles(api.data);
  fs.writeFileSync(path.join(api.data, 'qa-profiles.json'), JSON.stringify(profiles));
  const downloadTo = path.join(api.data, 'Downloads', 'nivo-test.txt');
  fs.mkdirSync(path.dirname(downloadTo), { recursive: true });
  const passphrase = 'fixture-only passphrase';
  const dummy = 'synthetic, "quoted" record';
  let missedDownload = false;
  const saveFixture = (event, item) => {
    if (item.getURL() !== origin + '/document.txt') return;
    if (event.defaultPrevented) { missedDownload = true; return; }
    item.setSavePath(downloadTo);
  };
  contentSession.on('will-download', saveFixture);
  api.addTab(origin + '/start?fbclid=fixture&q=a%20b#test');
  const testTab = api.state.active;
  try {
    const page = await load(origin + '/start?q=a%20b#test');
    const canary = await page.executeJavaScript("fetch('/local-canary').then(r => r.text())");
    assert.equal(canary, 'fixture');
    assert.equal(localRequests, 1);
    const isolation = await page.executeJavaScript(`(async () => ({ secure: window.isSecureContext,
      bridge: [typeof window.nivo, typeof window.nivoTools, typeof require, typeof process].join(','),
      ui: await fetch(${JSON.stringify(browserUi)}).then(() => 'readable', () => 'denied'),
      local: await fetch(${JSON.stringify(makeOrigin('127.0.0.1') + '/local-canary')}, { mode: 'no-cors' }).then(() => 'readable', () => 'denied'),
      clipboard: await navigator.permissions.query({ name:'clipboard-read' }).then(p => p.state).catch(() => 'denied') }))()`);
    assert.deepEqual(isolation, { secure: true, bridge: 'undefined,undefined,undefined,undefined', ui: 'denied', local: 'denied', clipboard: 'denied' });
    assert.equal(localRequests, 1);
    assert.equal(page.getWebRTCIPHandlingPolicy(), 'disable_non_proxied_udp');
    const webPrefs = page.getLastWebPreferences();
    assert.ok(webPrefs.sandbox && webPrefs.contextIsolation && !webPrefs.nodeIntegration && webPrefs.webSecurity);
    const tabCount = api.state.tabs.length;
    await page.executeJavaScript(`window.open('file:///C:/nivo-test.txt'); window.open(${JSON.stringify(browserUi)}); true;`, true);
    assert.equal(api.state.tabs.length, tabCount);
    log('Isolated HTTPS page could not access Nivo APIs, trusted UI, the clipboard or a private IP request. Sandbox and WebRTC settings verified.');

    assert.equal(await page.executeJavaScript(`(() => {
      window.popupResult = 0;
      addEventListener('message', (event) => {
        if (event.origin === ${JSON.stringify(other)} && event.data === 'authorized') window.popupResult++;
      });
      const child = window.open('about:blank', 'test-signin', 'popup,width=400,height=550');
      if (!child) return false;
      const form = document.createElement('form');
      form.target = 'test-signin';
      form.method = 'post';
      form.action = ${JSON.stringify(other + '/oauth-fixture')};
      document.body.append(form);
      form.submit();
      return true;
    })()`, true), true);
    const popup = await load(other + '/oauth-fixture');
    assert.equal(popupMethod, 'POST');
    assert.equal(popup.session, page.session);
    assert.equal(await popup.executeJavaScript("[typeof require, typeof process, typeof window.nivo].join(',')"), 'undefined,undefined,undefined');
    await until(() => api.state.tabs.length === tabCount && api.state.active === testTab && api.live()?.contents === page,
      'The account popup did not close and return to the original tab');
    assert.equal(await page.executeJavaScript('window.popupResult'), 1);
    log('An isolated cross-origin sign-in popup preserved its POST, reached its opener and closed back to the original tab.');

    assert.equal(await page.executeJavaScript(`new Promise((resolve, reject) => {
      const socket = new WebSocket(location.origin.replace(/^https:/, 'wss:') + '/socket-check');
      socket.onmessage = (event) => resolve(event.data);
      socket.onerror = () => reject(new Error('WebSocket failed'));
      setTimeout(() => reject(new Error('WebSocket timed out')), 3000);
    })`), 'ok');
    log('Secure WebSocket messages arrived while Shield was enabled.');

    const importWindow = await api.tools.show('import');
    const chooser = await inspect(importWindow);
    assert.equal(chooser.profiles.length, 2);
    assert.equal(chooser.vaultExists, false);
    assert.ok(chooser.profiles.every((item) => !Object.hasOwn(item, 'path')));
    assert.equal(await importWindow.webContents.executeJavaScript("Boolean(document.querySelector('#import input[type=password], #import input[type=file]'))"), false);
    await importWindow.webContents.executeJavaScript(`(() => {
      const source=document.querySelector('#profile-source'); source.value=${JSON.stringify(profiles[0].id)};
      source.dispatchEvent(new Event('change'));
      document.querySelector('#import-profile-form').requestSubmit();
    })()`);
    await until(() => api.state.bookmarks.some((item) => item.title === 'Project notes' && item.folder === 'Projects') &&
      api.state.importedHistory.some((item) => item.title === 'Visited page'), 'The selected Brave profile did not import');
    assert.ok(!api.state.bookmarks.some((item) => item.title === 'Rejected local bookmark'));
    await api.tools.setupImport({ id: profiles[1].id, bookmarks: false, history: true }, true);
    assert.equal(await importWindow.webContents.executeJavaScript("document.querySelector('#profile-source').value"), profiles[1].id);
    assert.ok(api.state.importedHistory.some((item) => item.title === 'Firefox visit'));
    assert.ok(!api.state.bookmarks.some((item) => item.title === 'Firefox bookmark'));
    const fileSaved = api.storage.read();
    assert.equal(fileSaved.importedHistory.length, 2);
    assert.ok(fileSaved.bookmarks.some((item) => item.url === 'https://bookmarks.example/item'));
    assert.ok(!fs.readFileSync(path.join(api.data, 'Session-v3.enc')).includes(Buffer.from('history.example')));
    const historyWindow = await api.tools.show('history');
    await until(() => historyWindow.webContents.executeJavaScript("[...document.querySelectorAll('#history-list .saved-bookmark')].length === 2"), 'The imported history did not render');
    log('Direct Brave profile selection, installer-mode Firefox history transfer, category selection and encrypted persistence verified.');

    const filename = legacyVault(api.data, origin, passphrase, dummy);
    const loginsWindow = await api.tools.show('logins');
    assert.deepEqual((await inspect(loginsWindow)).accounts, []);
    assert.ok((await toolCall(loginsWindow, 'vault-unlock', 'incorrect fixture phrase')).error);
    await until(async () => {
      await toolCall(loginsWindow, 'vault-unlock', passphrase);
      return (await inspect(loginsWindow)).vault.unlocked;
    }, 'The old vault passphrase did not unlock');
    const metadata = await until(async () => {
      const state = await inspect(loginsWindow);
      return state.vault.exists && state.vault.unlocked && state.accounts.length === 1 && state;
    }, 'The old encrypted vault could not be opened');
    assert.deepEqual(Object.keys(metadata.accounts[0]).sort(), ['id', 'origin', 'username']);
    const account = metadata.accounts[0];
    assert.equal(account.origin, origin);
    const disk = fs.readFileSync(filename, 'utf8');
    assert.ok(!disk.includes(dummy) && !disk.includes('fixture-user') && !disk.includes('vault.test'));

    const fillWindow = await api.tools.show('fill');
    assert.equal((await inspect(fillWindow)).origin, origin);
    await fillWindow.webContents.executeJavaScript("document.querySelector('#fill-accounts button').click()");
    const filled = await until(() => page.executeJavaScript("document.querySelector('input[type=password]').value.length > 0"), 'The saved login did not fill');
    assert.equal(filled, true);
    assert.equal(await page.executeJavaScript(`document.querySelector('input[name=username]').value === 'fixture-user' && document.querySelector('input[type=password]').value === ${JSON.stringify(dummy)}`), true);
    assert.equal(submissions, 0);

    const offOrigin = await visit(other + '/start');
    assert.equal(await api.tools.testFill(documentFor(api.live()), account.id), false);
    assert.equal(await offOrigin.executeJavaScript("document.querySelector('input[type=password]').value.length"), 0);
    const form = await visit(origin + '/foreign-form');
    assert.equal(await api.tools.testFill(documentFor(api.live()), account.id), false);
    assert.equal(await form.executeJavaScript("document.querySelector('input[type=password]').value.length"), 0);
    const framePage = await visit(origin + '/frames');
    const children = framePage.mainFrame.frames;
    assert.ok(children.some((child) => child.url.startsWith(other)));
    assert.equal(await framePage.executeJavaScript("document.querySelector('input[type=password]').value.length"), 0);
    const previousDocument = documentFor(api.live());
    const downloadPage = await visit(origin + '/download');
    assert.equal(await api.tools.testFill(previousDocument, account.id), false);
    api.vault.lock();
    log('The previous DPAPI-backed vault could still unlock and fill its own HTTPS login. Cross-origin and stale forms stayed empty.');

    await downloadPage.executeJavaScript("document.querySelector('#test-download').click(); true;");
    await until(() => missedDownload, 'The test download without a gesture was not rejected');
    assert.equal(api.downloads.list().length, 0);
    await downloadPage.executeJavaScript("document.querySelector('#test-download').click(); true;", true);
    const download = await until(() => api.downloads.list().find((item) => item.active && item.received > 0), 'The user-initiated download did not reach the manager');
    const panel = await api.tools.show('downloads');
    const row = `[data-download="${download.id}"]`;
    await until(() => panel.webContents.executeJavaScript(`Boolean(document.querySelector(${JSON.stringify(row)}))`), 'The download was missing in the manager');
    const savedScreenshot = await panel.webContents.capturePage();
    fs.writeFileSync(path.join(api.data, 'Nivo-2.7-Downloads.png'), savedScreenshot.toPNG());
    await toolCall(panel, 'download-pause', download.id);
    await until(() => api.downloads.list().some((item) => item.id === download.id && item.state === 'paused'), 'The download did not pause');
    await toolCall(panel, 'download-resume', download.id);
    await until(() => api.downloads.list().some((item) => item.id === download.id && item.state === 'completed' && item.canShow), 'The download did not resume and finish', 12000);
    assert.equal(fs.statSync(downloadTo).size, downBytes);
    log('The Downloads window showed progress for a user-initiated file and paused, resumed and saved it. An automatic download was blocked.');
    api.tools.close();
    for (const [index, site] of [origin, origin, other, other].entries()) {
      const cachePage = await visit(site + '/cache-page?' + index);
      assert.equal(await cachePage.executeJavaScript('document.querySelector("img").naturalWidth'), 1);
      assert.equal(cacheRequests, index < 2 ? 1 : 2);
    }
    log('A public HTTPS resource was cached within each test site and fetched separately across the two sites.');
    const firstParty = await visit(other + '/privacy-login');
    assert.equal(await firstParty.executeJavaScript("fetch('/privacy-frame').then(r => r.text()).then(text => text.includes('window.loginCookie = true'))"), true);
    const frame = (parent, value) => parent.executeJavaScript(`new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      const timer = setTimeout(() => reject(new Error('Partition frame timed out')), 2500);
      addEventListener('message', function receive(event) {
        if (event.source !== frame.contentWindow || event.origin !== ${JSON.stringify(other)}) return;
        removeEventListener('message', receive);
        clearTimeout(timer);
        frame.remove();
        resolve(event.data);
      });
      frame.src = ${JSON.stringify(other + '/privacy-frame' + (value ? '#' + value : ''))};
      document.body.append(frame);
    })`);
    const firstTop = await visit(origin + '/start');
    assert.deepEqual(await frame(firstTop, 'first-site'), { cookie: false, value: null });
    assert.deepEqual(await frame(firstTop, ''), { cookie: false, value: 'first-site' });
    const secondTop = await visit(makeOrigin('asset.test') + '/start');
    assert.deepEqual(await frame(secondTop, ''), { cookie: false, value: null });
    log('First-party login cookies worked, third-party cookies were blocked and embedded storage was partitioned.');

    const policyPage = await visit(origin + '/policy/main?fixture');
    await until(async () => {
      const notices = await policyPage.executeJavaScript('window.notices');
      return notices.includes('self') && notices.includes('sandbox-scripts');
    }, 'Allowed frames or scripts failed under CSP');
    assert.deepEqual((await policyPage.executeJavaScript('window.notices')).sort(), ['sandbox-scripts', 'self']);
    const policy = await policyPage.executeJavaScript(`(async () => {
      for (const url of [${JSON.stringify(other + '/policy/form')}, '/policy/form']) {
        const form = document.body.appendChild(document.createElement('form'));
        form.action = url; form.method = 'post'; form.target = 'result'; form.requestSubmit();
      }
      const cors = await new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open('GET', ${JSON.stringify(other + '/policy/cors')});
        request.onload = () => resolve({
          headers: [request.getResponseHeader('content-type'), request.getResponseHeader('content-length')],
          ...JSON.parse(request.responseText)
        });
        request.onerror = reject;
        request.send();
      });
      const worker = await new Promise((resolve) => {
        const worker = new Worker('/policy/worker');
        worker.onmessage = (event) => { worker.terminate(); resolve(event.data); };
        worker.onerror = () => resolve('error');
        setTimeout(() => { worker.terminate(); resolve('timeout'); }, 2000);
      });
      const sharedWorker = await new Promise((resolve) => {
        const shared = new SharedWorker('/policy/shared-worker');
        const timer = setTimeout(() => { shared.port.close(); resolve('timeout'); }, 2000);
        shared.port.onmessage = (event) => {
          clearTimeout(timer); shared.port.close(); resolve(event.data);
        };
      });
      const referrerChecks = [
        ['origin-self', 'origin', location.origin], ['origin-other', 'origin', ${JSON.stringify(other)}],
        ['same-origin', 'same-origin', location.origin], ['cross-policy-self', 'origin-when-cross-origin', location.origin],
        ['cross-policy-other', 'origin-when-cross-origin', ${JSON.stringify(other)}], ['unsafe-url', 'unsafe-url', ${JSON.stringify(other)}]
      ];
      await Promise.all(referrerChecks.map(([id, policy, host]) => new Promise((resolve, reject) => {
        const image = new Image();
        image.referrerPolicy = policy;
        image.onload = resolve;
        image.onerror = reject;
        image.src = host + '/policy/referrer?' + id;
      })));
      return { ...cors, worker, sharedWorker };
    })()`);
    await until(() => policyForms.length, 'The same-origin form did not submit');
    assert.deepEqual(policyForms, [new URL(origin).host]);
    assert.deepEqual(sandboxForms.sort(), ['GET', 'POST']);
    assert.equal(policy.headers[0], 'application/json');
    assert.match(policy.headers[1], /^\d+$/u);
    assert.equal(policy.referer, origin + '/');
    assert.equal(policy.worker, 'worker-ready');
    assert.equal(policy.sharedWorker, 'shared-worker-ready');
    assert.deepEqual(Object.fromEntries(policyReferrers), {
      'origin-self': origin + '/', 'origin-other': origin + '/', 'same-origin': origin + '/policy/main?fixture',
      'cross-policy-self': origin + '/policy/main?fixture', 'cross-policy-other': origin + '/',
      'unsafe-url': origin + '/policy/main?fixture'
    });
    log('CSP framing, sandboxed scripts and forms, form-action, Worker and SharedWorker passed with local pages. CORS safelisted headers and six image referrers verified.');
  } finally {
    contentSession.off('will-download', saveFixture);
    contentSession.setCertificateVerifyProc(null);
    api.closeTabSet(testTab);
    api.selectTab(previous);
    api.tools.close();
    server.closeAllConnections();
    server.close();
  }
}

module.exports = { checkSecurity };
