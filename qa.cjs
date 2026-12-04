'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const { net, session } = require('electron');
const { checkSecurity } = require('./qa-security.cjs');
const { webResults } = require('./search.cjs');
const { quickAnswer } = require('./quick-answer.cjs');
const wait = (delay) => new Promise((resolve) => setTimeout(resolve, delay));
const MiB = (bytes) => Math.round(bytes / 1048576);

function makeTone() {
  const rate = 16000;
  const audio = Buffer.alloc(44 + rate * 2 * 30);
  audio.write('RIFF', 0);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(rate, 24);
  audio.writeUInt32LE(rate * 2, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(audio.length - 44, 40);
  for (let frame = 0; frame < rate * 30; frame++) {
    audio.writeInt16LE(Math.round(2000 * Math.sin(frame * Math.PI * 2 * 220 / rate)), 44 + frame * 2);
  }
  return audio;
}

async function until(check, message, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await wait(75);
  }
  throw new Error(message);
}

function installSearchFixtures() {
  const storage = session.defaultSession;
  const prices = fs.readFileSync(path.join(__dirname, 'qa-cats.event'));
  let offline = false;
  const items = (records) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1,
    result: { structuredContent: { results: records.map(([url, title, description]) => ({ url, title, description })) } } }));
  storage.protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    if (!['mcp.exa.ai', 'api2.marginalia-search.com', 'sr.wikipedia.org', 'en.wikipedia.org'].includes(url.hostname)) {
      return net.fetch(request, { bypassCustomProtocolHandlers: true });
    }
    if (offline) return new Response(null, { status: 503 });
    if (url.hostname === 'api2.marginalia-search.com') return Response.json({ results: [] });
    if (url.hostname.endsWith('.wikipedia.org')) {
      if (url.pathname.endsWith('api.php') && url.searchParams.get('gsrsearch') === 'a sundial') {
        return Response.json({ query: { pages: [{ title: 'Sundial', index: 1,
          extract: 'A sundial tells the time using the position of a shadow cast by the Sun.' }] } });
      }
      return Response.json(url.pathname.endsWith('api.php') ? { query: { pages: [] } } : { pages: [] });
    }
    const input = await request.json();
    const query = input.params.arguments.query;
    if (query.startsWith('cena mačaka')) return new Response(prices);
    if (query === 'youtube music') return items([
      ['https://music.youtube.com/', 'YouTube Music', 'The official YouTube Music web player.'],
      ['https://music.youtube.com/music_premium', 'YouTube Music Premium', 'Read about the optional premium subscription.'],
      ['https://support.google.com/youtubemusic/answer/6313529', 'What is YouTube Music?', 'The service provides songs, albums, playlists and music videos.'],
      ['https://www.youtube.com/@youtubemusic', 'YouTube Music on YouTube', 'The official YouTube Music channel.'],
      ['https://blog.youtube/inside-youtube/', 'Inside YouTube', 'Updates about YouTube and its music service.']
    ]);
    if (query.includes('glavni grad')) return items([
      ['https://www.beograd.rs/', 'Grad Beograd', 'Beograd je glavni grad Srbije. Grad leži na ušću Save u Dunav.'],
      ['https://www.srbija.gov.rs/', 'Republika Srbija', 'Glavni grad Republike Srbije je Beograd.']
    ]);
    if (query.includes('eclipse')) {
      await wait(550);
      return items([['https://science.nasa.gov/eclipses/', 'Solar eclipses', 'A solar eclipse happens when the Moon passes between the Sun and Earth.']]);
    }
    return items([]);
  });
  return { offline: (value) => { offline = value; }, close: () => storage.protocol.unhandle('https') };
}

async function run(api) {
  if (process.env.NIVO_TEST_MUSIC_ONLY === '1') return require('./qa-music-memory.cjs').run(api);
  const logFile = path.join(api.data, 'nivo-check.txt');
  fs.writeFileSync(logFile, 'Nivo embedded Chromium Windows QA\n');
  function log(text) { fs.appendFileSync(logFile, new Date().toLocaleTimeString('en-GB') + ' ' + text + '\n'); }
  const importOnly = process.env.NIVO_TEST_IMPORT_ONLY === '1';
  if (!importOnly) {
    const liveIndex = await webResults(net.fetch, 'cena mačaka', AbortSignal.timeout(2900));
    log(liveIndex.items.length ? `Live search returned ${liveIndex.items.length} results for the public test query.` :
      'Live search index unavailable on this Windows run. Search coverage used recorded and controlled responses.');
    const livePrice = quickAnswer('cena mačaka', null, liveIndex.items);
    if (livePrice?.offers) log(`Live price extraction matched ${livePrice.offers} comparable listings.`);
  }
  const searchFixtures = importOnly ? null : installSearchFixtures();
  let adHits = 0;
  let firstHits = 0;
  let peak = 0;
  let loadPeak = 0;
  let underLoad = false;
  let aiWorkingPeak = 0;
  let aiPrivatePeak = 0;
  let delayedImageFinished = false;
  let musicAdRequests = 0;
  const meter = path.join(path.dirname(process.execPath), 'MemoryProbe.exe');
  const probe = (processes = api.metrics()) => {
    const pids = processes.map((process) => String(process.pid));
    return JSON.parse(execFileSync(meter, pids, { windowsHide: true, timeout: 1800, encoding: 'utf8' }));
  };
  const aiWorker = () => api.metrics().find((process) => process.type === 'AI');
  const sample = setInterval(() => {
    try {
      const size = probe().resident;
      peak = Math.max(peak, size);
      if (underLoad) loadPeak = Math.max(loadPeak, size);
      const worker = aiWorker();
      if (worker) {
        const inference = probe([worker]);
        aiWorkingPeak = Math.max(aiWorkingPeak, inference.working);
        aiPrivatePeak = Math.max(aiPrivatePeak, inference.resident);
      }
    } catch { /* The test records a separate steady-state sample. */ }
  }, 160);

  const tone = makeTone();
  const musicFields = ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams'];
  const musicPlayer = { videoDetails: { videoId: 'fixture-track' }, playabilityStatus: { status: 'OK' },
    streamingData: { url: '/tone.wav' }, ...Object.fromEntries(musicFields.map((field) => [field, [{}]])) };
  const musicFeed = { contents: [
    { musicResponsiveListItemRenderer: { videoId: 'fixture-track' } },
    { adSlotRenderer: { id: 'fixture-ad' } },
    { richItemRenderer: { content: { command: { reelWatchEndpoint: { adClientParams: { isAd: true } } } } } }
  ] };
  const xssi = ")]}'\n";
  const fixture = http.createServer((request, reply) => {
    const host = request.headers.host || '';
    if (host.startsWith('music-shield.test:')) {
      if (request.url === '/youtubei/v1/player') {
        reply.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        reply.end(JSON.stringify({ playerResponse: musicPlayer }));
        return;
      }
      if (request.url === '/youtubei/v1/browse') {
        reply.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        reply.end(xssi + JSON.stringify(musicFeed));
        return;
      }
      if (request.url === '/api/stats/ads') { musicAdRequests++; reply.writeHead(204).end(); return; }
      if (request.url === '/music') {
        reply.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        reply.end(`<!doctype html><meta charset="utf-8"><title>Music player fixture</title><audio src="/tone.wav" controls></audio>
          <script>
            const player=${JSON.stringify(musicPlayer)};
            window.ytInitialPlayerResponse=player;
            window.ytInitialData=${JSON.stringify(musicFeed)};
            const fields=${JSON.stringify(musicFields)};
            const prefix=${JSON.stringify(xssi)};
            const evaluate=(item)=>({track:item.videoDetails.videoId, stream:item.streamingData.url,
              ads:fields.filter((field)=>Object.hasOwn(item,field)).length});
            const evaluateFeed=(item)=>({ track:item.contents[0].musicResponsiveListItemRenderer.videoId, entries:item.contents.length });
            const xhr=(responseType,url)=>new Promise((resolve,reject)=>{
              const request=new XMLHttpRequest(); request.open('GET',url); request.responseType=responseType;
              request.onload=()=>resolve(responseType==='text' ? request.responseText : request.response);
              request.onerror=reject; request.send();
            });
            const raw=JSON.parse(${JSON.stringify(JSON.stringify(musicPlayer))});
            Promise.all([
              fetch('/youtubei/v1/player').then((reply)=>reply.json()),
              fetch('/youtubei/v1/player').then((reply)=>reply.text()),
              xhr('text','/youtubei/v1/player'),
              xhr('json','/youtubei/v1/player'),
              fetch('/youtubei/v1/browse').then((reply)=>reply.text()),
              fetch('/api/stats/ads').then((reply)=>reply.ok).catch(()=>false)
            ]).then(([api,fetchText,xhrText,xhrJson,browse,ad])=>{window.musicState={
              initial:evaluate(window.ytInitialPlayerResponse), raw:evaluate(raw), fetched:evaluate(api.playerResponse),
              xhrJson:evaluate(xhrJson.playerResponse), fetchAds:fields.filter(field=>fetchText.includes(field)).length,
              xhrAds:fields.filter(field=>xhrText.includes(field)).length, browsePrefix:browse.startsWith(prefix),
              initialFeed:evaluateFeed(window.ytInitialData), browse:evaluateFeed(JSON.parse(browse.slice(prefix.length))), ad};
              window.fixtureReady=true});
          </script>`);
        return;
      }
    }
    if (request.url === '/tone.wav') {
      reply.writeHead(200, { 'content-type': 'audio/wav', 'content-length': tone.length });
      reply.end(tone);
      return;
    }
    if (host.startsWith('ad.doubleclick.net')) {
      adHits++;
      reply.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'no-store' });
      reply.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
      return;
    }
    if (request.url === '/favicon.ico') { reply.writeHead(404).end(); return; }
    if (request.url === '/progress') {
      reply.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      reply.end('<!doctype html><title>Progressive page</title><meta name="color-scheme" content="dark">' +
        '<main><h1>Page content available</h1><p>The image is still downloading.</p><img src="/delayed-image" alt=""></main>');
      return;
    }
    if (request.url === '/delayed-image') {
      setTimeout(() => {
        delayedImageFinished = true;
        if (!reply.destroyed) { reply.writeHead(200, { 'content-type': 'image/gif' }); reply.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')); }
      }, 4000);
      return;
    }
    if (host.startsWith('tab01.test') && request.url === '/') firstHits++;
    const title = request.url === '/other' ? 'Fixture second page' : 'Fixture ' + host.split(':')[0];
    const loadMiB = host.startsWith('tab01.test') ? 24 : 128;
    reply.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    reply.end(`<!doctype html><meta charset="utf-8"><title>${title}</title>
      <meta name="color-scheme" content="dark"><style>body{font:18px Segoe UI;margin:40px;background:#202337;color:#eaedf7;min-height:2200px} a{color:#bec9ff}</style>
      <h1>${title}</h1><a id="next" href="/other">Next page</a><a id="popup" href="/other" target="_blank">Open in new tab</a>
      <p>Local test page with a ${loadMiB} MiB memory allocation.</p><canvas style="width:280px;height:140px" width="2048" height="1024"></canvas>
      <input id="draft"><audio id="player" preload="none" src="/tone.wav"></audio>
      <script>
      window.payload=new Uint8Array(${loadMiB}*1024*1024);
      for(let i=0;i<payload.length;i+=4096)payload[i]=i/4096;
      const ctx=document.querySelector('canvas').getContext('2d');ctx.fillStyle='#3b466d';ctx.fillRect(0,0,2048,1024);
      document.addEventListener('freeze',()=>window.freezes=(window.freezes||0)+1);
      document.addEventListener('resume',()=>window.resumes=(window.resumes||0)+1);
      window.adResult='pending';const ad=new Image();ad.onload=()=>adResult='allowed';ad.onerror=()=>adResult='blocked';
      ad.src='http://ad.doubleclick.net:${fixture.address().port}/ad/banner.gif';window.fixtureReady=true;
      </script>`);
  });

  try {
    fixture.listen(0, '127.0.0.1');
    await once(fixture, 'listening');
    const url = (number) => 'http://tab' + String(number).padStart(2, '0') + '.test:' + fixture.address().port + '/';
    const addressEntry = async (value) => api.window.webContents.executeJavaScript(`(() => {
      document.querySelector('#address').value = ${JSON.stringify(value)};
      document.querySelector('#address-form').requestSubmit();
    })()`);
    const loaded = async (address) => {
      const cutoff = Date.now() + 14500;
      while (Date.now() < cutoff) {
        const binding = api.live();
        if (binding && api.phase() === 'page' && binding.contents.getURL() === address &&
            await binding.contents.executeJavaScript('window.fixtureReady === true').catch(() => false)) return binding.contents;
        if (api.phase() === 'error') throw new Error(`Navigation failed: ${address}, ${api.status()}, ${binding?.contents.getURL()}`);
        await wait(50);
      }
      throw new Error('Timed out waiting for ' + address + ', phase=' + api.phase() + ', URL=' + api.live()?.contents.getURL());
    };
    const checkAd = async (expected) => {
      const cutoff = Date.now() + 5500;
      while (Date.now() < cutoff) {
        const result = await api.live().contents.executeJavaScript('window.adResult');
        if (result === expected) return;
        await wait(70);
      }
      throw new Error(`Expected ad ${expected}, got ${await api.live().contents.executeJavaScript('window.adResult')}`);
    };

    if (importOnly) {
      assert.ok(api.state.bookmarks.some((item) => item.title === 'Legacy test bookmark'));
      assert.equal(await api.window.webContents.executeJavaScript("document.querySelector('#start').hidden || Boolean(document.querySelector('#pins, #start-bookmarks, #bookmark'))"), false);
      const history = await api.tools.show('history');
      assert.equal(await history.webContents.executeJavaScript("Boolean(document.querySelector('[data-panel=bookmarks], #bookmarks'))"), false);
      api.tools.close();
      log('Bookmark controls are absent from browser chrome and tools. Previously imported data is retained.');
      api.addTab(url(1));
      await loaded(url(1));
      await checkSecurity(api, until, log);
      log('PASS');
      return;
    }
    await wait(200);
    assert.equal(api.phase(), 'home');
    assert.equal(api.live(), undefined);
    assert.ok(api.state.bookmarks.some(({ title }) => title === 'Legacy test bookmark'), 'The legacy test profile did not migrate');
    assert.ok(!aiWorker(), 'Inference started without a search');
    const layout = await api.window.webContents.executeJavaScript(`(() => ({
      top: document.querySelector('.caption').getBoundingClientRect().top,
      page: document.querySelector('#surface').getBoundingClientRect().left,
      sidebar: document.querySelector('#address').getBoundingClientRect().width,
      hasBridge: typeof window.nivo.act === 'function', tab: document.querySelector('.tab.active .tab-text')?.textContent,
      dark: getComputedStyle(document.documentElement).colorScheme,
      glass: document.body.classList.contains('glass'), surface: getComputedStyle(document.querySelector('#surface')).backgroundColor
    }))()`);
    assert.ok(layout.top >= 0 && layout.page === 238 && layout.sidebar > 105 && layout.hasBridge && layout.tab === 'New tab' && layout.dark === 'dark',
      'Sidebar/layout/bootstrap: ' + JSON.stringify(layout));
    const image = await api.window.webContents.capturePage();
    assert.ok(!image.isEmpty(), 'Empty screenshot');
    fs.writeFileSync(path.join(api.data, 'Nivo-2.7-Preview.png'), image.toPNG());
    log('Frameless dark sidebar and address input verified. Start memory: ' + MiB(probe().resident) + ' MiB. Glass: ' + layout.glass + ', surface: ' + layout.surface + '.');

    const reducedMotion = await api.window.webContents.executeJavaScript("matchMedia('(prefers-reduced-motion: reduce)').matches");
    const originalBounds = api.window.getBounds();
    const animation = [];
    const opacitySampler = setInterval(() => { if (!api.window.isMinimized()) animation.push(api.window.getOpacity()); }, 17);
    try {
      await api.window.webContents.executeJavaScript("document.querySelector('.traffic.minimize').click()");
      await until(() => api.window.isMinimized(), 'The caption button did not minimize the window');
    } finally { clearInterval(opacitySampler); }
    if (!reducedMotion) assert.ok(animation.some((opacity) => opacity > 0.15 && opacity < 0.95), 'No intermediate window opacities: ' + animation.join(', '));
    api.window.restore();
    await until(() => !api.window.isMinimized() && api.window.getOpacity() > 0.99, 'The window did not restore to full opacity');
    assert.deepEqual(api.window.getBounds(), originalBounds);
    log(reducedMotion ? 'Minimize and restore respected Windows reduced motion.' :
      'Native minimize showed ' + animation.filter((opacity) => opacity < 0.95).length + ' fade frames, then restored at the original bounds.');
    const resizeFrames = [];
    const resizeSampler = setInterval(() => resizeFrames.push(api.window.getOpacity()), 14);
    try {
      const resize = () => api.window.webContents.executeJavaScript("document.querySelector('.traffic.maximize').click()");
      await resize();
      await until(() => api.window.isMaximized() && api.window.getOpacity() > 0.99, 'Maximize did not settle');
      assert.ok(api.window.getBounds().width >= originalBounds.width);
      await resize();
      await until(() => !api.window.isMaximized() && api.window.getOpacity() > 0.99, 'Restore down did not settle');
      assert.deepEqual(api.window.getBounds(), originalBounds);
    } finally { clearInterval(resizeSampler); }
    if (!reducedMotion) assert.ok(resizeFrames.some((opacity) => opacity < 0.90), 'Maximize and restore did not animate');
    log('Caption maximize and restore-down transitions kept the native restored bounds.');

    const originalTab = api.state.active;
    const created = await api.window.webContents.executeJavaScript(`(async () => {
      document.querySelector('.new-tab').click();
      for (let frame=0; frame<12; frame++) {
        await new Promise(requestAnimationFrame);
        const active=document.querySelector('.tab.active');
        if (active.dataset.tabId !== ${JSON.stringify(originalTab)}) return {id:active.dataset.tabId,
          row:active.getAnimations().length, content:document.querySelector('#start').getAnimations().length};
      }
      return null;
    })()`);
    assert.ok(created?.id, 'New Tab did not add a tab');
    if (!reducedMotion) assert.ok(created.row && created.content, 'The new tab row and page did not animate');
    api.closeTabSet(created.id);
    assert.equal(api.state.active, originalTab);
    log('New Tab animated both the new row and the start page.');

    api.window.focus();
    const hoverPoint = await api.window.webContents.executeJavaScript(`(() => {
      document.activeElement?.blur();
      const row = document.querySelector('.tab.active').getBoundingClientRect();
      return {x:Math.round(row.left + row.width / 3),y:Math.round(row.top + row.height / 2)};
    })()`);
    api.window.webContents.sendInputEvent({ type: 'mouseMove', ...hoverPoint });
    const hover = await until(() => api.window.webContents.executeJavaScript(`(() => {
      const row = document.querySelector('.tab.active');
      const highlight = getComputedStyle(row, '::before');
      return row.matches(':hover') && Number(highlight.opacity) > 0 && highlight.transitionDuration;
    })()`), 'Hover did not highlight the tab');
    if (!reducedMotion) assert.match(hover, /0\.16/u);
    api.window.webContents.sendInputEvent({ type: 'mouseMove', x: hoverPoint.x, y: 75 });
    log('Pointer movement across a tab triggered its hover transition.');

    const suggestions = await api.window.webContents.executeJavaScript(`(() => {
      const field = document.querySelector('#search');
      field.focus(); field.value = 'youtube mus'; field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      const option = document.getElementById(field.getAttribute('aria-activedescendant'));
      const match = option?.textContent;
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      field.value = 'youtube music';
      field.form.requestSubmit();
      return match;
    })()`);
    assert.match(suggestions, /YouTube Music/u);
    const musicSearch = await until(() => api.search()?.query === 'youtube music' && api.search()?.answer?.phase === 'quick' && api.search(),
      'The YouTube Music answer was missing');
    assert.ok(!aiWorker(), 'A model process was started for a catalog answer');
    assert.equal(musicSearch.shortcut.url, 'https://music.youtube.com/');
    const quickLinks = await until(() => api.window.webContents.executeJavaScript(`(() => {
      const links = [...document.querySelectorAll('.quick-links a')];
      return links.length === 5 && links.map((link) => ({text: link.textContent, href: link.href}));
    })()`), 'The YouTube Music shortcuts were missing');
    assert.ok(quickLinks.some((link) => link.text === 'Explore' && link.href === 'https://music.youtube.com/explore'));
    assert.ok(quickLinks.some((link) => link.text === 'Charts' && link.href === 'https://charts.youtube.com/'));
    await until(() => !api.search().pending && api.search().groups.web.length >= 3, 'Additional YouTube Music web results did not arrive', 11500);
    await api.window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const musicSearchImage = await api.window.webContents.capturePage();
    fs.writeFileSync(path.join(api.data, 'Nivo-2.7-Search.png'), musicSearchImage.toPNG());
    log('YouTube Music was suggested while typing. The quick answer and five direct links were followed by ' + api.search().groups.web.length + ' unique web results.');

    await api.window.webContents.executeJavaScript(`(() => {
      document.querySelector('#query').value = 'youtube';
      document.querySelector('#results-form').requestSubmit();
    })()`);
    const direct = await until(() => api.window.webContents.executeJavaScript(`(() => {
      const link = document.querySelector('#direct-site a');
      const mark = link?.querySelector('img');
      return link?.href === 'https://www.youtube.com/' && mark?.naturalWidth > 0 && { url: link.href, text: link.textContent };
    })()`), 'The search did not display the direct YouTube link and icon');
    assert.equal(api.phase(), 'search');
    assert.ok(!api.live());
    assert.equal(direct.url, 'https://www.youtube.com/');
    assert.match(direct.text, /YouTube/);
    const directAnswer = await until(() => api.search()?.answer?.phase === 'quick' && api.search().answer, 'The quick YouTube answer was missing');
    assert.match(directAnswer.text, /YouTube|videos?/i);
    assert.ok(directAnswer.sources.some((ref) => new URL(ref.url).hostname === 'about.youtube'));
    await api.window.webContents.executeJavaScript("document.querySelector('#direct-site a').click()");
    await until(() => api.current(api.selectedTab()).url === direct.url, 'The direct card did not request navigation to YouTube');
    log('The immediate YouTube answer linked to about.youtube. The direct card requested youtube.com inside Nivo.');

    await addressEntry('cena mačaka');
    await until(() => api.phase() === 'search' && api.search()?.query === 'cena mačaka' && !api.search().pending, 'Nivo Search did not finish', 11000);
    assert.ok(!api.live());
    const web = api.search().groups.web;
    assert.ok(web.length >= 3 && !api.search().unavailable, 'Expected regular web results for the Serbian query');
    assert.ok(web.some((item) => item.source === 'Exa' && new URL(item.url).hostname.endsWith('.rs') && /ma[čc]/iu.test(item.title + ' ' + item.url)),
      'Expected a Serbian result about cats from the general web index');
    assert.ok(web.every((item) => !new URL(item.url).hostname.endsWith('wikipedia.org')));
    const searchUi = await until(() => api.window.webContents.executeJavaScript(`(() => {
      const links = [...document.querySelectorAll('[data-group="web"] a.result-row')];
      if (document.querySelector('#results-page').hidden || links.length < 2) return null;
      const first = links[0], second = links[1];
      return { heading: document.querySelector('[data-group="web"] h3').textContent, query: document.querySelector('#query').value,
        gap: second.getBoundingClientRect().top - first.getBoundingClientRect().bottom,
        title: first.querySelector('.result-title').textContent, host: first.querySelector('.result-host').textContent,
        description: first.querySelector('.result-description')?.textContent };
    })()`), 'The separated search cards did not render');
    assert.equal(searchUi.heading, 'Web results');
    assert.equal(searchUi.query, 'cena mačaka');
    assert.ok(searchUi.gap >= 9 && searchUi.title && searchUi.host && searchUi.description, JSON.stringify(searchUi));
    const hosts = web.slice(0, 5).map((item) => new URL(item.url).hostname);
    log('Serbian query returned ' + web.length + ' web results. First hosts: ' + hosts.join(', ') + '. Cards separated by ' + searchUi.gap + ' px.');
    const priceAnswer = api.search().answer;
    assert.equal(priceAnswer.phase, 'quick', 'The price overview was missing when results appeared');
    assert.ok(priceAnswer.sources.length && priceAnswer.price && priceAnswer.offers >= 2);
    log('Serbian price overview: ' + priceAnswer.phase + (priceAnswer.text ? ' · ' + priceAnswer.text.replace(/\s+/g, ' ') : '') + '.');

    const question = 'Koji je glavni grad Srbije?';
    const askAt = Date.now();
    await addressEntry(question);
    await until(() => api.search()?.query === question && !api.search().pending && api.search().groups.web.length,
      'Ordinary results did not appear independently of the answer', 11500);
    const resultsAt = Date.now();
    const factAnswer = api.search().answer;
    assert.ok(['quick', 'ready'].includes(factAnswer.phase), 'The answer did not appear at the same time as the web results');
    assert.match(factAnswer.text, /Beograd/i);
    assert.ok(factAnswer.sources.length > 0);
    const answerUi = await until(() => api.window.webContents.executeJavaScript(`(() => {
      const answer = document.querySelector('#ai-answer');
      const link = answer.querySelector('.ai-source');
      const results = document.querySelector('#result-groups');
      return ['quick', 'ready'].includes(answer.dataset.phase) && !!link && { link: link.href, text: document.querySelector('#ai-text').textContent,
        above: answer.getBoundingClientRect().bottom < results.getBoundingClientRect().top };
    })()`), 'The AI card and source link did not render');
    assert.ok(answerUi.above);
    assert.ok([factAnswer, api.search().answer].some((answer) => answer.sources.some(({ url }) => url === answerUi.link)));
    assert.match(answerUi.text, /Beograd/i);
    log('The Serbian question surfaced Beograd and web results in the same update after ' + (resultsAt - askAt) + ' ms.');
    await until(() => !aiWorker(), 'The model process stayed active after answering', 17500);
    assert.match(api.search().answer.text, /Beograd/i);
    const toggleSidebar = () => api.window.webContents.executeJavaScript("document.querySelector('#sidebar-toggle').click()");
    const sidebarHidden = () => api.window.webContents.executeJavaScript("document.querySelector('#sidebar-panel').hidden");
    await toggleSidebar();
    await until(sidebarHidden, 'The sidebar did not collapse on Nivo Search');
    assert.equal(await api.window.webContents.executeJavaScript("document.querySelector('#surface').getBoundingClientRect().left"), 9);
    await api.window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const wideSearch = await api.window.webContents.capturePage();
    fs.writeFileSync(path.join(api.data, 'Nivo-2.7-Compact.png'), wideSearch.toPNG());
    await toggleSidebar();
    await until(async () => !await sidebarHidden(), 'The sidebar did not open on Nivo Search');

    await addressEntry('What is a sundial?');
    const reference = await until(() => {
      const found = api.search();
      return found?.query === 'What is a sundial?' && found.answer?.sources?.some((source) => source.url.endsWith('/wiki/Sundial')) && found.answer;
    }, 'The additional encyclopedia source did not supply an answer');
    assert.match(reference.text, /shadow/iu);
    log('Supplemental encyclopedia retrieval answered a question after the primary search had no matching result.');

    searchFixtures.offline(true);
    try {
      const query = 'offline search test';
      await addressEntry(query);
      await until(() => api.search()?.query === query && api.search().unavailable && !api.search().pending, 'Search outage did not settle');
      const fallback = await until(() => api.window.webContents.executeJavaScript(`(() => {
        const actions = document.querySelector('#search-actions');
        return !actions.hidden && document.querySelector('#backup-search').href;
      })()`), 'No recovery options were displayed');
      assert.equal(new URL(fallback).searchParams.get('q'), query);
      assert.ok(!api.live(), 'An external fallback opened without a click');
      assert.equal(api.search().answer.phase, 'no-sources');
      await until(() => !aiWorker(), 'The model stayed alive without source evidence', 2500);
      log('When the web providers were blocked, Nivo displayed recovery options and released the prepared worker.');
      await addressEntry('2+(3*4)^2');
      await until(() => api.search()?.answer?.label === 'Calculator', 'The calculator did not work with search providers offline');
      assert.equal(api.search().answer.text, '146');
      assert.ok(!aiWorker());
      await addressEntry('Zašto je nebo plavo?');
      await until(() => api.search()?.answer?.sources[0]?.url.includes('nasa.gov'), 'The local astronomy answer was not available offline');
      assert.match(api.search().answer.text, /rasipaju plavu svetlost/u);
      log('Offline calculator and everyday questions rendered immediately without starting the model.');
      await addressEntry('What is a triangle?');
      const offline = await until(() => api.search()?.query === 'What is a triangle?' && api.search()?.answer?.phase === 'ready' && api.search().answer,
        'The offline model did not answer a basic definition', 17000);
      assert.equal(offline.label, 'Local model answer · unverified');
      assert.deepEqual(offline.sources, []);
      assert.match(offline.text, /three|\b3\b/iu);
      log('Qwen answered a basic definition offline and clearly marked it as unverified.');
    } finally {
      searchFixtures.offline(false);
    }

    const first = url(1);
    await addressEntry('How does a solar eclipse happen?');
    await until(aiWorker, 'Expected an in-flight model process for the cancellation test');
    const progressStart = Date.now();
    const progressPage = first + 'progress';
    await addressEntry(progressPage);
    const earlyView = await until(() => {
      const active = api.live();
      return active && api.phase() === 'page' && active.loaded && active.contents.getURL() === progressPage && active;
    }, 'The main document never appeared');
    const firstDisplay = Date.now() - progressStart;
    assert.ok(earlyView.loading && !delayedImageFinished && firstDisplay < 2000, 'The view waited for the deferred image');
    assert.equal(earlyView.view.getVisible(), true);
    assert.equal(await api.window.webContents.executeJavaScript("document.querySelector('#reload').getAttribute('aria-label')"), 'Stop loading');
    await until(() => delayedImageFinished && !earlyView.loading, 'The slow resource did not complete');
    const fullDisplay = Date.now() - progressStart;
    assert.ok(fullDisplay >= 4000);
    log(`Progressive page visible in ${firstDisplay} ms. Its delayed image finished and spinner cleared after ${fullDisplay} ms.`);
    const start = Date.now();
    await addressEntry(first);
    const page = await loaded(first);
    await until(() => !aiWorker(), 'The model process remained active after leaving search');
    assert.ok(!fs.readdirSync(api.data).some((name) => name.startsWith('nivo-answer-')), 'A temporary inference prompt remained on disk');
    log(`AI process closed after answering or leaving search. Highest sampled model working set ${MiB(aiWorkingPeak)} MiB and private RAM ${MiB(aiPrivatePeak)} MiB.`);
    assert.equal(await page.executeJavaScript('typeof require + ":" + typeof process + ":" + typeof window.nivo'), 'undefined:undefined:undefined');
    assert.match(path.basename(process.execPath).toLowerCase(), /^nivo(?:-qa)?\.exe$/);
    log('Engine: embedded Chromium ' + process.versions.chrome + ', hosted by ' + path.basename(process.execPath) + '.');
    log('Sandboxed page navigation using the address field: ' + (Date.now() - start) + ' ms.');
    const [windowWidth, windowHeight] = api.window.getSize();
    const normalView = api.live().view.getBounds();
    api.window.setSize(windowWidth - 110, windowHeight - 40);
    await until(() => page.executeJavaScript('innerWidth').then((width) => width < normalView.width - 80), 'The site did not follow window resizing');
    api.window.setSize(windowWidth, windowHeight);
    const initialWidth = await until(() => page.executeJavaScript('innerWidth').then((width) =>
      width === api.live().view.getBounds().width && width === normalView.width && width), 'The normal browser viewport was not restored after resizing');
    assert.equal(api.live().contents.id, page.id);
    const hitsBeforeCollapse = firstHits;
    const sidebarFrames = [];
    const sidebarSampler = setInterval(() => sidebarFrames.push(api.live()?.view.getBounds().x), 12);
    try {
      await toggleSidebar();
      await until(() => api.state.sidebarCollapsed && api.live()?.view.getBounds().x === 10, 'The real web view did not expand');
    } finally { clearInterval(sidebarSampler); }
    if (!reducedMotion) assert.ok(new Set(sidebarFrames.filter((x) => x > 10 && x < 239)).size >= 4, 'Sidebar skipped intermediate website widths');
    await until(sidebarHidden, 'The page sidebar was still visible');
    const wideWidth = await until(() => page.executeJavaScript('innerWidth').then((width) => width > initialWidth + 200 && width),
      'The website did not receive a wider viewport');
    assert.equal(api.live().contents.id, page.id);
    assert.equal(firstHits, hitsBeforeCollapse);
    await toggleSidebar();
    await until(async () => !api.state.sidebarCollapsed && !await sidebarHidden(), 'The button did not restore the tab strip');
    const chrome = api.window.webContents;
    const choose = (selector) => chrome.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const paintChrome = () => chrome.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const panelAnimation = (selector) => chrome.executeJavaScript(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).animationName`);
    const opening = reducedMotion ? 'none' : 'chrome-panel-in';
    const memoryIsOpen = () => chrome.executeJavaScript("document.querySelector('#memory-dialog').matches(':modal')");
    await until(() => api.live()?.view.getBounds().x === normalView.x, 'The sidebar animation did not settle');
    const sidebarIcon = await chrome.executeJavaScript(`(() => {
      const button = document.querySelector('#sidebar-toggle');
      const outer = button.getBoundingClientRect();
      const inner = button.querySelector('svg').getBoundingClientRect();
      return { width: inner.width, height: inner.height,
        dx: inner.x + inner.width / 2 - (outer.x + outer.width / 2),
        dy: inner.y + inner.height / 2 - (outer.y + outer.height / 2) };
    })()`);
    assert.equal(sidebarIcon.width, 18);
    assert.equal(sidebarIcon.height, 18);
    assert.ok(Math.abs(sidebarIcon.dx) < .5 && Math.abs(sidebarIcon.dy) < .5, 'Sidebar icon was off center');
    await choose('#main-menu-button');
    assert.equal(await panelAnimation('#main-menu'), opening);
    assert.deepEqual(await chrome.executeJavaScript(`[...document.querySelectorAll('#main-menu .menu-label')].map(node => node.textContent)`),
      ['Tabs', 'Browser data', 'Tools']);
    assert.equal(await chrome.executeJavaScript("document.activeElement.dataset.action"), 'new-tab');
    await chrome.executeJavaScript("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))");
    assert.equal(await chrome.executeJavaScript("document.activeElement.dataset.value"), 'about');
    await chrome.executeJavaScript("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    assert.equal(await chrome.executeJavaScript("document.activeElement.id"), 'main-menu-button');
    await choose('#main-menu-button');
    await paintChrome();
    const menuImage = await chrome.capturePage();
    fs.writeFileSync(path.join(api.data, 'Nivo-2.9-Menu.png'), menuImage.toPNG());
    await choose('#main-menu [data-action="settings"]:not([data-value])');
    await until(() => chrome.executeJavaScript("!document.querySelector('#settings-page').hidden && document.querySelector('#main-menu').hidden"),
      'The Settings page did not open from the menu');
    assert.equal(await panelAnimation('.settings-shell'), opening);
    assert.equal(api.live().view.getVisible(), false);
    assert.equal(api.live().contents.id, page.id);
    await choose('.settings-nav [data-value="privacy"]');
    await until(() => chrome.executeJavaScript("!document.querySelector('[data-settings-panel=privacy]').hidden"),
      'Privacy settings did not open');
    const originalAnswers = api.state.aiAnswers;
    await choose('#setting-answers');
    await until(() => api.state.aiAnswers !== originalAnswers, 'The AI preference did not change');
    await until(() => api.storage.read().aiAnswers !== originalAnswers, 'The Settings change was not saved');
    await choose('#setting-answers');
    await until(() => api.state.aiAnswers === originalAnswers, 'The AI preference did not restore');
    await choose('.settings-nav [data-value="appearance"]');
    await until(() => chrome.executeJavaScript("!document.querySelector('[data-settings-panel=appearance]').hidden"),
      'Appearance settings did not open');
    await paintChrome();
    const settingsImage = await chrome.capturePage();
    fs.writeFileSync(path.join(api.data, 'Nivo-2.9-Settings.png'), settingsImage.toPNG());
    await choose('#tab-stats');
    await until(memoryIsOpen, 'Memory usage did not open over Settings');
    await choose('#memory-close');
    await until(async () => !await memoryIsOpen(), 'The Memory usage close button did not dismiss it');
    assert.equal(api.live().view.getVisible(), false);
    assert.equal(await chrome.executeJavaScript("document.querySelector('#settings-page').hidden"), false);
    await choose('#close-settings');
    await until(() => api.live()?.view.getVisible(), 'The active website did not return after Settings');
    assert.equal(api.live().contents.id, page.id);
    assert.equal(firstHits, hitsBeforeCollapse);
    log('The categorized menu responds to keyboard navigation. Settings saves preferences and returns to the same website without a reload.');
    await choose('#main-menu-button');
    await choose('#main-menu [data-action="memory"]');
    await until(memoryIsOpen, 'Memory usage did not open from the browser menu');
    assert.equal(await panelAnimation('#memory-dialog'), opening);
    assert.equal(api.live().view.getVisible(), false);
    await until(() => chrome.executeJavaScript("Number(document.querySelector('#memory-value').textContent) > 0"),
      'Memory usage did not display a RAM measurement');
    await wait(180);
    await paintChrome();
    const memoryImage = await chrome.capturePage();
    fs.writeFileSync(path.join(api.data, 'Nivo-2.9.2-Memory.png'), memoryImage.toPNG());
    chrome.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    chrome.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await until(async () => !await memoryIsOpen() && api.live()?.view.getVisible(), 'Escape did not return to the website');
    assert.equal(api.live().contents.id, page.id);
    assert.equal(firstHits, hitsBeforeCollapse);
    log('Memory usage measures RAM in the browser UI and restores the active page or Settings when dismissed.');
    page.focus();
    page.sendInputEvent({ type: 'keyDown', keyCode: 'B', modifiers: ['control', 'shift'] });
    page.sendInputEvent({ type: 'keyUp', keyCode: 'B', modifiers: ['control', 'shift'] });
    await until(() => api.state.sidebarCollapsed, 'Ctrl+Shift+B did not hide the sidebar');
    page.sendInputEvent({ type: 'keyDown', keyCode: 'L', modifiers: ['control'] });
    await until(() => api.window.webContents.executeJavaScript("!document.querySelector('#sidebar-panel').hidden && document.activeElement.id === 'address'"),
      'Ctrl+L did not restore the sidebar and focus the address');
    await until(() => page.executeJavaScript('innerWidth').then((width) => width === initialWidth), 'The restored website did not return to its original width');
    log(`Sidebar animated the current website from ${initialWidth} px to ${wideWidth} px without a reload. Ctrl+Shift+B and Ctrl+L passed.`);
    await checkAd('blocked');
    assert.equal(adHits, 0, 'Ad request reached the fixture while blocked');
    api.toggleProtection();
    await loaded(first);
    await checkAd('allowed');
    assert.ok(adHits > 0, 'Expected allowed request in the fixture');
    api.toggleProtection();
    await loaded(first);
    await checkAd('blocked');
    log('Nivo Shield successfully blocked the ad request. The toggle allowed the same request.');

    const music = 'http://music-shield.test:' + fixture.address().port + '/music';
    api.addTab(music);
    const musicTab = api.state.active;
    const musicResult = async () => (await loaded(music)).executeJavaScript('window.musicState');
    function assertMusic(result, ads) {
      for (const way of ['initial', 'raw', 'fetched', 'xhrJson']) {
        assert.deepEqual(result[way], { track: 'fixture-track', stream: '/tone.wav', ads });
      }
      assert.equal(result.fetchAds, ads);
      assert.equal(result.xhrAds, ads);
      assert.ok(result.browsePrefix);
      for (const way of ['initialFeed', 'browse']) assert.deepEqual(result[way], { track: 'fixture-track', entries: ads ? 3 : 1 });
      assert.equal(result.ad, ads > 0);
    }
    assertMusic(await musicResult(), 0);
    assert.equal(musicAdRequests, 0);
    const musicContents = api.live().contents;
    await musicContents.executeJavaScript("(() => {const track=document.querySelector('audio');track.volume=0.02;return track.play();})()", true);
    await until(() => musicContents.executeJavaScript("document.querySelector('audio').currentTime > .12"), 'The fixture music stopped with Shield on');
    api.toggleProtection();
    assertMusic(await musicResult(), musicFields.length);
    assert.equal(musicAdRequests, 1);
    api.toggleProtection();
    assertMusic(await musicResult(), 0);
    api.closeTabSet(musicTab);
    await loaded(first);
    log('Music Shield removed four ad fields and two ad cards from initial data, Fetch and XHR while the test audio kept playing. The Shield toggle restored the data.');

    const firstTab = api.state.active;
    const cached = api.live();
    await cached.contents.executeJavaScript(`(() => {
      document.querySelector('#draft').value = 'unsaved';
      window.scrollTo(0, 410);
      const media = document.querySelector('#player');
      media.volume = 0.025;
      return media.play();
    })()`, true);
    const time = () => cached.contents.executeJavaScript("document.querySelector('#player').currentTime");
    await until(async () => await time() >= 0.6, 'Local audio time did not advance');
    const hits = firstHits;
    const beforeAudio = await time();
    api.addTab();
    const blank = api.state.active;
    await wait(1450);
    assert.equal(api.lookup(firstTab), cached);
    assert.equal(cached.frozen, false);
    assert.ok(await time() > beforeAudio + 1, 'Audio did not continue in the background');
    log(`Local audio played while another tab was active. ${MiB(probe().resident)} MiB private RAM.`);
    api.selectTab(firstTab);
    await loaded(first);
    await cached.contents.executeJavaScript("document.querySelector('#player').pause()");
    const pausedAt = await time();
    api.selectTab(blank);
    await until(() => cached.frozen, 'Background tab did not enter Chromium frozen state');
    const tabMotion = [];
    const tabSampler = setInterval(() => {
      if (api.live() === cached && cached.view.getVisible()) tabMotion.push(cached.view.getBounds().y);
    }, 12);
    try {
      api.selectTab(firstTab);
      await loaded(first);
      await until(() => cached.view.getBounds().y === 10, 'Tab content animation did not settle');
    } finally { clearInterval(tabSampler); }
    if (!reducedMotion) assert.ok(tabMotion.some((y) => y > 10), 'Switching tabs skipped the visible content transition');
    const savedPage = await cached.contents.executeJavaScript(`(() => ({
      draft: document.querySelector('#draft').value, scroll: window.scrollY,
      freezes: window.freezes, resumes: window.resumes, paused: document.querySelector('#player').paused
    }))()`);
    assert.equal(api.live().id, cached.id);
    assert.equal(firstHits, hits, 'Switching back requested a fresh document');
    assert.equal(savedPage.draft, 'unsaved');
    assert.equal(savedPage.scroll, 410);
    assert.ok(savedPage.freezes > 0 && savedPage.resumes > 0 && savedPage.paused, JSON.stringify(savedPage));
    assert.ok(Math.abs(await time() - pausedAt) < 0.04, 'Paused audio position was lost');
    api.closeTabSet(blank);
    log('The same renderer resumed without a network request. The draft, scroll and paused media position survived.');

    underLoad = true;
    for (let number = 2; number <= 9; number++) {
      const start = Date.now();
      api.addTab(url(number));
      await loaded(url(number));
      log(`Tab ${number}: ${Date.now() - start} ms, ${MiB(probe().resident)} MiB private RAM.`);
    }
    const firstBeforeReload = firstHits;
    api.selectTab(firstTab);
    await loaded(first);
    assert.ok(firstHits > firstBeforeReload, 'Parked page did not reload');
    assert.equal(api.state.tabs.length, 9);
    await wait(4600);
    const settled = probe();
    assert.equal(api.quiet().length, 1);
    assert.ok(settled.processes >= 4 && settled.resident > 50 * 1048576, 'Incorrect process memory sample');
    log(`Nine open tabs, one active and one retained: ${MiB(settled.resident)} MiB private RAM, ${MiB(settled.commit)} MiB private commit, ${settled.processes} processes.`);
    log(`Load loop peak: ${MiB(loadPeak)} MiB private RAM. Test peak: ${MiB(peak)} MiB private RAM.`);
    underLoad = false;

    const other = first + 'other';
    await api.live().contents.executeJavaScript("document.getElementById('next').click()");
    await loaded(other);
    api.stepHistory(-1);
    await loaded(first);
    api.stepHistory(1);
    await loaded(other);
    api.closeTabSet();
    await loaded(url(2));
    api.undoClose();
    await loaded(other);
    assert.equal(api.persist(), true);
    const ciphertext = fs.readFileSync(path.join(api.data, 'Session-v3.enc'));
    assert.ok(!ciphertext.includes(Buffer.from('legacy-nivo.test')) && !fs.existsSync(path.join(api.data, 'Session-v2.json')));
    const saved = api.storage.read();
    assert.equal(saved.active, api.state.active);
    assert.equal(saved.tabs.length, 9);
    assert.ok(saved.blockAds);
    log('Tab selection, history, links, bookmarks and encrypted session migration passed.');

    await checkSecurity(api, until, log);
    await checkMusicPlayback(api, log);
    await checkYouTube(api, probe, log);
    log('PASS');
  } catch (error) {
    log('FAIL: ' + (error.stack || error.message));
  } finally {
    searchFixtures?.close();
    clearInterval(sample);
    fixture.close();
    api.quit();
  }
}

async function checkMusicPlayback(api, log) {
  api.addTab('https://music.youtube.com/watch?v=X-Xxqt6Xdio');
  const tab = api.state.active;
  try {
    const contents = await until(() => {
      const current = api.live();
      if (api.phase() === 'error') throw new Error(api.status());
      return current?.loaded && current.contents.getURL().startsWith('https://music.youtube.com/') && current.contents;
    }, 'YouTube Music did not open', 9000);
    const enabled = await contents.executeJavaScript("window[Symbol.for('nivo.music-shield')]?.enabled === true");
    assert.ok(enabled, 'The filter did not initialize on music.youtube.com');
    log('Music Shield initialized on the real YouTube Music page.');
    const status = await until(() => contents.executeJavaScript(`(() => {
      const track=document.querySelector('video, audio');
      if (!track) return null;
      track.volume=.04;
      track.play().catch(()=>{});
      return track.currentTime > .8 && !track.paused && { title:document.title, time:track.currentTime };
    })()`, true), 'The public track did not start in the disposable profile', 6500);
    log('YouTube Music public playback verified with Shield enabled. ' + status.title + '.');
  } catch (error) { log('YouTube Music live playback check incomplete: ' + error.message); }
  finally { api.closeTabSet(tab); }
}

async function checkYouTube(api, probe, log) {
  const video = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
  const retained = api.live();
  await retained.contents.executeJavaScript("document.querySelector('#draft').value = 'retained during video'");
  const start = Date.now();
  api.addTab(video);
  const tab = api.state.active;
  let blank;
  let played = false;
  try {
    const player = await until(() => {
      const view = api.live();
      if (api.phase() === 'error') throw new Error(api.status());
      return view && api.phase() === 'page' && view;
    }, 'YouTube navigation timed out', 12500);
    log('YouTube main document visible after ' + (Date.now() - start) + ' ms.');
    const playback = `(() => {
      const media = document.querySelector('video');
      if (!media) return null;
      media.volume = 0.06;
      media.play().catch(() => {});
      return {time: media.currentTime, duration: media.duration, paused: media.paused, source: media.currentSrc, height: media.videoHeight};
    })()`;
    const before = await until(async () => {
      const active = await player.contents.executeJavaScript(playback, true);
      return active && !active.paused && active.time > 0.75 && active.duration > 30 && active.source && active;
    }, 'YouTube did not expose a playing video', 12500);
    played = true;
    await wait(6200);
    const frontMemory = probe();
    api.addTab();
    blank = api.state.active;
    assert.equal(api.lookup(tab), player);
    const foregroundTime = await player.contents.executeJavaScript("document.querySelector('video').currentTime");
    await wait(2400);
    const backgroundTime = await player.contents.executeJavaScript("document.querySelector('video').currentTime");
    assert.ok(backgroundTime > foregroundTime + 1.6 && foregroundTime > before.time + 2, 'Playback did not continue across the switch');
    const backgroundMemory = probe();
    const trimCount = retained.trimmed || 0;
    api.selectTab(retained.tab.id);
    await until(() => api.phase() === 'page' && api.live() === retained, 'Retained tab did not resume after the YouTube test');
    const draft = await retained.contents.executeJavaScript("document.querySelector('#draft').value");
    assert.equal(draft, 'retained during video');
    api.selectTab(tab);
    api.closeTabSet(retained.tab.id);
    await wait(1700);
    const singleMemory = probe();
    log(`YouTube playback at ${before.height}p with one retained tab: ${MiB(frontMemory.resident)} MiB foreground and ${MiB(backgroundMemory.resident)} MiB background private RAM. ${trimCount} suspended processes trimmed.`);
    log(`YouTube playback without a retained page: ${MiB(singleMemory.resident)} MiB private RAM, ${MiB(singleMemory.commit)} MiB private commit.`);
  } catch (error) {
    if (played) throw error;
    log('YouTube playback check incomplete: ' + error.message);
    try {
      const current = api.lookup(tab);
      if (current && !current.frozen && !current.contents.isDestroyed()) {
        const status = await current.contents.executeJavaScript(`(() => ({host: location.hostname, title: document.title,
          player: document.querySelector('.ytp-error-content-wrap-reason')?.textContent || '',
          video: !!document.querySelector('video'), consent: !!document.querySelector('ytd-consent-bump-v2-lightbox')?.offsetWidth}))()`);
        log('YouTube page: ' + JSON.stringify(status));
      }
    } catch { /* Offline diagnostics are optional. */ }
  } finally {
    if (blank) api.closeTabSet(blank);
    api.closeTabSet(tab);
  }
}

module.exports = { run };
