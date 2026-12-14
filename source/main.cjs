'use strict';

const { app, BrowserWindow, WebContentsView, Menu, dialog, ipcMain, nativeTheme, net, powerMonitor, protocol, safeStorage, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { uiFonts, wallpaperTypes, normalizeTint, tabLimit, webUrl, addressFromInput, searchAddress, searchQuery, cleanTitle, mergeImported,
  makeTab, current, pushVisit, readState } = require('./state.cjs');
const { createAnswerEngine } = require('./local-answer.cjs');
const { createViewport } = require('./viewport.cjs');
const { profileStore, createVault } = require('./private-store.cjs');
const { createDownloads } = require('./downloads.cjs');
const { scheme, browserUi, configureUi, protectUi, isUi, allowedNavigation, publicToLocal,
  configurePermissions, navigationError, cleanTrackingUrl, literalPrivateHost } = require('./security.cjs');

const { uiLocales, webLocales, zoomLevels, acceptLanguages } = require('./languages.cjs');

const { version, displayVersion = version } = require('./package.json');
const appIcon = path.join(__dirname, 'logo.png');
const test = fs.existsSync(path.join(__dirname, 'qa.cjs'))
  ? process.env.NIVO_TEST_FOLDER || path.join(path.dirname(process.execPath), `desktop-test-${Date.now()}`) : null;
const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local');
const data = test || path.join(localAppData, 'Nivo Browser');
const wallpaperFile = (type) => path.join(data, 'NewTabWallpaper.' + type);
let wallpaperRevision = 0;
let choosingWallpaper = false;
const answers = createAnswerEngine(path.join(__dirname, '..', 'ai'));
const profile = path.join(data, 'Chromium');
const MiB = 1024 * 1024;
const searchCacheAge = 240000;
const glassAvailable = process.platform === 'win32' && Number(os.release().split('.')[2]) >= 22621;
const probe = path.join(path.dirname(process.execPath), 'MemoryProbe.exe');

fs.mkdirSync(profile, { recursive: true });
app.setName('Nivo');
app.setAppUserModelId(test ? 'Nivo.Browser.QA' : 'Nivo.Browser');
app.setPath('userData', profile);
protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.commandLine.appendSwitch('disable-features', 'BackForwardCache,SpareRendererForSitePerProcess,Prerender2');
app.commandLine.appendSwitch('enable-features', [
  'SplitCacheByNetworkIsolationKey', 'SplitCodeCacheByNetworkIsolationKey', 'PartitionConnectionsByNetworkIsolationKey',
  'ForceThirdPartyCookieBlockingEnabled', 'ThirdPartyStoragePartitioning',
  // Bound the renderer cache that keeps otherwise unused resources alive.
  `MemoryCacheStrongReference:memory_cache_strong_ref_total_size_threshold/${8 * MiB}` +
    `/memory_cache_strong_ref_resource_size_threshold/${3 * MiB}`
].join(','));
app.commandLine.appendSwitch('lang', 'en-US');
app.commandLine.appendSwitch('enable-low-end-device-mode');
// Keep full-precision alpha for the Windows acrylic frame in low-memory mode.
app.commandLine.appendSwitch('disable-rgba-4444-textures');
app.commandLine.appendSwitch('mse-video-buffer-size-limit-mb', '64');
app.commandLine.appendSwitch('mse-audio-buffer-size-limit-mb', '8');
if (test) {
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.test 127.0.0.1, MAP ad.doubleclick.net 127.0.0.1');
  app.commandLine.appendSwitch('no-proxy-server');
}

const recentlyClosed = [];
const resident = new Map();
const renderers = new Map();
const searchCache = new Map();
const settingsSections = ['appearance', 'privacy', 'languages', 'sites', 'data', 'about'];
let state;
let viewport;
let storage;
let chromeSession;
let vault;
let downloads;
let tools;
let activeDownloads = 0;
let window;
let webSession;
let binding;
let engine;
let requestFactory;
let pendingFilters;
let filterFailed = false;
let blocked = 0;
let scheduledSave;
let displayCounter = 0;
let phase = 'home';
let settingsSection = null;
let memoryPanel = null;
let statusTitle = '';
let statusDetail = '';
let uiReady = false;
let contentFullscreen = false;
let searchRun;
let queryState = null;
let budgetTimer;
let checkingMemory = false;
let opacityTimer;
let fadeOnRestore = false;
let reducedMotion = false;
let selectedViewTab;
let sentPosition;
let closing = false;
let releaseTimer;
let idleReleasePending = false;
let minimizedTrimTimer;

function selectedTab() { return state.tabs.find((tab) => tab.id === state.active); }

function launchAddress(args) {
  const position = args.indexOf('--url');
  return position >= 0 ? webUrl(args[position + 1]) : null;
}

function persist() {
  if (scheduledSave) clearTimeout(scheduledSave);
  scheduledSave = null;
  try { return storage.write(state); }
  catch { console.error('Could not save the encrypted Nivo session.'); return false; }
}

function laterSave() {
  if (scheduledSave) clearTimeout(scheduledSave);
  scheduledSave = setTimeout(() => {
    scheduledSave = null;
    storage.writeInBackground(state).catch(() => console.error('Could not save the encrypted Nivo session.'));
  }, 500);
}

function snapshot(includeMenu = false) {
  const active = selectedTab();
  const visit = current(active);
  const live = phase === 'page' && binding?.tab.id === active.id && Boolean(visit.url) ? 1 : 0;
  const quiet = quietBackground();
  const playing = [...resident.values()].filter((page) => page !== binding && hasMedia(page)).length;
  return {
    tabs: state.tabs.map((tab) => {
      const entry = current(tab);
      const page = resident.get(tab.id);
      return { id: tab.id, url: searchQuery(entry.url) || entry.url, title: entry.title,
        search: Boolean(searchQuery(entry.url)),
        activity: page && page !== binding ? (hasMedia(page) ? 'playing' : hasOpenPopup(page) ? '' : 'sleeping') : '' };
    }),
    active: state.active,
    back: active.index > 0,
    forward: active.index < active.history.length - 1,
    canReopen: recentlyClosed.length > 0 && state.tabs.length < tabLimit,
    blocking: state.blockAds && !filterFailed,
    filterAvailable: !filterFailed,
    blockedRequests: blocked,
    ...(includeMenu ? { savedLogins: vault.status().exists } : {}),
    live,
    sleeping: quiet.length,
    playing,
    unloaded: state.tabs.filter((tab) => webUrl(current(tab).url) && !resident.has(tab.id)).length,
    glass: glassAvailable && state.glass,
    glassAvailable,
    tint: state.tint,
    uiFont: state.uiFont,
    wallpaper: state.wallpaper,
    wallpaperRevision,
    minimized: window.isMinimized(),
    aiAnswers: answers.available && state.aiAnswers,
    answersAvailable: answers.available,
    settingsSection,
    uiLanguage: state.uiLanguage, websiteLanguage: state.websiteLanguage, websiteZoom: state.websiteZoom,
    sitePopups: state.sitePopups,
    memoryPanel,
    version: displayVersion,
    chromium: process.versions.chrome,
    sidebarCollapsed: state.sidebarCollapsed,
    importHint: state.importHint,
    activeDownloads,
    surfacePosition: viewport.position(),
    pageLoading: phase === 'page' && Boolean(binding?.loading),
    queryState,
    phase, statusTitle, statusDetail
  };
}

function publish() {
  if (uiReady && window && !window.isDestroyed()) window.webContents.send('nivo:state', snapshot());
}

function setPhase(value, heading = '', message = '') {
  phase = value;
  statusTitle = heading;
  statusDetail = message;
  scheduleIdleRelease();
  publish();
}

function cancelSearch() {
  if (searchRun) searchRun.abort();
  searchRun = null;
  queryState = null;
}

async function showSearch(query, display, recheck) {
  const { siteShortcut, localResults, webResults, supplementalResults, mergeResults, groupResults } = require('./search.cjs');
  const { popularSites } = require('./destinations.cjs');
  const { quickAnswer, supportedAnswer, isGeneralQuestion, mayAnswerWithoutSources, relevantEvidence } = require('./quick-answer.cjs');
  const { localAnswer } = require('./instant-answer.cjs');
  const { isPriceQuery } = require('./price-answer.cjs');
  const { evidenceFor } = require('./local-answer.cjs');
  const shortcut = siteShortcut(query);
  const popular = shortcut ? [] : popularSites(query);
  const local = localResults(query, state);
  const controller = new AbortController();
  searchRun = controller;
  const stillSelected = () => !controller.signal.aborted && display === displayCounter;
  const withAnswer = state.aiAnswers;
  const price = isPriceQuery(query);
  const knownAnswer = withAnswer ? localAnswer(query) || (shortcut ? quickAnswer(query, shortcut, []) : null) : null;
  const withModel = withAnswer && answers.available && !knownAnswer && !price;
  const cached = !recheck && searchCache.get(query);
  let found = cached && Date.now() - cached.time < searchCacheAge ? cached : null;
  const prepared = withModel && !found?.answer ? answers.prepare(controller.signal) : null;
  if (!found) {
    queryState = { query, shortcut, groups: groupResults(shortcut, local, [], popular), pending: true,
      unavailable: false, answer: knownAnswer || (withAnswer ? { phase: 'collecting' } : null) };
    setPhase('search');
    const online = await webResults(net.fetch, query, controller.signal);
    if (!stillSelected()) return;
    found = { ...online, time: Date.now() };
  }
  let groups = groupResults(shortcut, local, found.items, popular);
  let sources = [...groups.web, ...groups.reference];
  let immediate = withAnswer ? knownAnswer || quickAnswer(query, null, price ? found.items : sources) : null;
  const supplement = withAnswer && !knownAnswer && !found.checkedSupplement && !found.unavailable &&
    (price ? (immediate?.offers || 0) < 2 : isGeneralQuestion(query) && (!immediate || immediate.label === 'From a search result'));
  if (supplement) {
    queryState = { query, shortcut, groups, pending: false, unavailable: found.unavailable,
      answer: immediate ? { ...immediate, refining: price ? 'Checking more listings' : 'Looking for more sources' } : { phase: 'collecting' } };
    setPhase('search');
    const extra = await supplementalResults(net.fetch, query, controller.signal);
    if (!stillSelected()) return;
    found.checkedSupplement = true;
    if (extra.length) {
      found.items = mergeResults(found.items, extra);
      groups = groupResults(shortcut, local, found.items, popular);
      sources = [...groups.web, ...groups.reference];
      immediate = quickAnswer(query, null, price ? found.items : sources) || immediate;
    }
  }
  if (shortcut || (found.items.length && !found.unavailable)) {
    const expiredBefore = Date.now() - searchCacheAge;
    for (const [key, entry] of searchCache) {
      if (entry.time <= expiredBefore) searchCache.delete(key);
    }
    searchCache.delete(query);
    searchCache.set(query, found);
    if (searchCache.size > 24) searchCache.delete(searchCache.keys().next().value);
  }
  let evidence = prepared ? relevantEvidence(query, evidenceFor(sources, query)) : [];
  const standalone = Boolean(prepared && !evidence.length && mayAnswerWithoutSources(query));
  const generating = evidence.length > 0 || standalone;
  const badge = standalone ? 'Local model working' : 'AI refining';
  const answer = withAnswer ? found.answer || (immediate ? { ...immediate, refining: generating ? badge : '' }
    : { phase: generating ? 'writing' : 'no-sources' }) : null;
  if (!generating) prepared?.cancel();
  queryState = { query, shortcut, groups, pending: false, unavailable: found.unavailable, answer };
  setPhase('search');
  if (generating) {
    const qualifies = (generated) => standalone ? Boolean(generated?.text && generated.sources?.length === 0) : supportedAnswer(generated, evidence);
    const showAnswer = (generated) => {
      if (!stillSelected() || found.answer || !qualifies(generated)) return;
      found.answer = { phase: 'ready', ...generated, ...(standalone ? { label: 'Local model answer · unverified' } : {}) };
      queryState.answer = found.answer;
      publish();
    };
    const showDraft = (draft) => {
      if (immediate || standalone || !stillSelected() || found.answer || !qualifies(draft)) return;
      queryState.answer = { phase: 'draft', ...draft };
      publish();
    };
    const fromWorker = await prepared.generate(query, evidence, showAnswer, showDraft);
    if (!stillSelected()) return;
    showAnswer(fromWorker);
    if (!standalone && !immediate && !found.answer) {
      const wider = relevantEvidence(query, evidenceFor(sources));
      if (wider.length > evidence.length) {
        evidence = wider;
        const retried = await answers.generate(query, wider, controller.signal, showAnswer, showDraft);
        if (!stillSelected()) return;
        showAnswer(retried);
      }
    }
    if (!found.answer) {
      queryState.answer = immediate || { phase: 'unavailable' };
      publish();
    }
  }
  if (stillSelected()) searchRun = null;
}

function applyWebsiteLanguage() {
  if (webSession) webSession.setUserAgent(webSession.getUserAgent(), acceptLanguages(state.websiteLanguage));
}

function loadFilters() {
  pendingFilters ??= fs.promises.readFile(path.join(__dirname, 'filters.bin')).then((bytes) => {
    const { FiltersEngine, Request } = require('@ghostery/adblocker');
    engine = FiltersEngine.deserialize(bytes);
    requestFactory = Request;
  }).catch((error) => {
    filterFailed = true;
    console.error('Could not load the bundled network filters:', error.message);
    publish();
  });
  return pendingFilters;
}

function matchRequest(details, source, callback) {
  let cancel = false;
  try {
    if (state.blockAds && engine) {
      cancel = engine.match(requestFactory.fromRawDetails({
        requestId: String(details.id), url: details.url, type: details.resourceType || 'other', sourceUrl: source
      })).match;
      if (cancel) blocked++;
    }
  } catch { /* A malformed filter request must not interrupt browsing. */ }
  callback({ cancel });
}

function configureSession() {
  if (webSession) return;
  webSession = session.fromPartition('persist:nivo-content');
  applyWebsiteLanguage();
  webSession.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'login-preload.cjs'), matches: ['https://*/*'] });

  configurePermissions(webSession, () => chromeOverlayOpen() ? null : binding, async (origin, purpose) => {
    if (!window || window.isDestroyed()) return false;
    const { response } = await dialog.showMessageBox(window, { type: 'question', title: 'Site permission',
      message: `Allow ${origin} to ${purpose}?`, buttons: ['Deny', 'Allow on this page'], defaultId: 0, cancelId: 0 });
    return response === 1;
  });

  webSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, callback) => {
    try {
      const target = new URL(details.url);
      const page = renderers.get(details.webContentsId);
      const tabUrl = page?.entry.url;
      if (literalPrivateHost(target.hostname) &&
          ([details.initiatorOrigin, details.referrer, tabUrl, page?.popupFrom?.entry.url]
            .some((source) => publicToLocal(target, source)) ||
            publicToLocal(target, details.frame?.url))) { callback({ cancel: true }); return; }
      if (state.blockAds && details.resourceType === 'mainFrame' && details.method === 'GET') {
        const clean = cleanTrackingUrl(details.url);
        if (clean !== details.url) { callback({ redirectURL: clean }); return; }
      }
      if (!state.blockAds || details.resourceType === 'mainFrame') { callback({ cancel: false }); return; }
      const source = webUrl(details.referrer) || webUrl(details.initiatorOrigin) || webUrl(details.frame?.url) || tabUrl || '';
      if ((isMusicPage(tabUrl) || isMusicPage(source)) && isMusicAdRequest(target)) {
        blocked++;
        callback({ cancel: true });
        return;
      }
      // Let the first document connect while the lists load. Its subresources wait for the blocker.
      if (!engine && !filterFailed) {
        loadFilters().then(() => matchRequest(details, source, callback));
        return;
      }
      matchRequest(details, source, callback);
    } catch {
      callback({ cancel: false });
    }
  });
  webSession.on('will-download', downloads.accept);
  if (state.blockAds) loadFilters();
}

function isMusicPage(address) {
  if (!address) return false;
  return /^https?:\/\/music\.youtube\.com(?=[:/]|$)/iu.test(address) ||
    Boolean(test && /^http:\/\/music-shield\.test(?=[:/]|$)/iu.test(address));
}

function isMusicAdRequest(target) {
  const host = target.hostname;
  if (host === 'adservice.google.com' || ['doubleclick.net', 'googlesyndication.com', 'googleadservices.com']
    .some((domain) => host === domain || host.endsWith('.' + domain))) return true;
  return (isMusicPage(target.href) || host === 'www.youtube.com') &&
    (/^\/pagead(?:\/|$)/u.test(target.pathname) || target.pathname === '/api/stats/ads');
}

function fitPage() {
  if (!binding || !window || window.isDestroyed()) return;
  const [width, height] = window.getContentSize();
  binding.view.setBounds(viewport.bounds(width, height, contentFullscreen));
  // Electron reapplies the existing clip path when the view's bounds change.
  if (binding.fullscreenClip !== contentFullscreen) {
    binding.fullscreenClip = contentFullscreen;
    binding.view.setBorderRadius(contentFullscreen ? 0 : 11);
  }
}

function refreshViewport() {
  fitPage();
  const position = viewport.position();
  if (!uiReady || !window || window.isDestroyed() || (sentPosition?.x === position.x && sentPosition?.y === position.y)) return;
  sentPosition = position;
  window.webContents.send('nivo:viewport', position);
}

function setSidebarCollapsed(collapsed) {
  if (state.sidebarCollapsed === collapsed) return;
  state.sidebarCollapsed = collapsed;
  viewport.sidebar(collapsed, !reducedMotion);
  publish();
  laterSave();
}

function toggleSidebar() { setSidebarCollapsed(!state.sidebarCollapsed); }

function fadeWindow(to, duration, done = () => {}) {
  clearInterval(opacityTimer);
  const target = window;
  const from = target.getOpacity();
  const start = performance.now();
  opacityTimer = setInterval(() => {
    if (target.isDestroyed()) { clearInterval(opacityTimer); return; }
    const progress = Math.min(1, (performance.now() - start) / duration);
    target.setOpacity(from + (to - from) * progress * (2 - progress));
    if (progress === 1) {
      clearInterval(opacityTimer);
      done();
    }
  }, 16);
}

function dismissWindow(action, reduceMotion) {
  // Electron's setOpacity puts Windows windows back in the layered mode.
  if (process.platform === 'win32') {
    if (action === 'close') window.close();
    else window.minimize();
    return;
  }
  const animate = !reduceMotion && window.isVisible() && !window.isMinimized();
  const finish = () => {
    if (action === 'close') window.close();
    else {
      fadeOnRestore = animate;
      window.minimize();
    }
  };
  if (animate) fadeWindow(0.14, 155, finish);
  else {
    clearInterval(opacityTimer);
    window.setOpacity(1);
    finish();
  }
}

function resizeWindow(reduceMotion) {
  const maximize = !window.isMaximized();
  const resize = () => {
    if (maximize) window.maximize();
    else window.unmaximize();
  };
  if (process.platform === 'win32') { resize(); return; }
  if (reduceMotion || !window.isVisible() || window.isMinimized()) {
    clearInterval(opacityTimer);
    window.setOpacity(1);
    resize();
    return;
  }
  fadeWindow(0.58, 70, () => {
    resize();
    fadeWindow(1, 135);
  });
}

function revealPage(page, animate = page.animateOnReveal) {
  page.animateOnReveal = false;
  if (chromeOverlayOpen()) return;
  if (animate && !reducedMotion && !contentFullscreen) viewport.tab(true);
  page.view.setVisible(true);
}

function isResident(page) {
  return Boolean(page && resident.get(page.tab.id) === page && !page.contents.isDestroyed());
}

function hasMedia(page) {
  return !page.contents.isDestroyed() && (page.playing || page.contents.isCurrentlyAudible());
}

function quietBackground() {
  return [...resident.values()].filter((page) => page !== binding && !hasMedia(page) && !hasOpenPopup(page));
}

function hasOpenPopup(page) {
  return Boolean(page.popupChild || page.popupFrom);
}

function stopFullscreen() {
  if (contentFullscreen && window && !window.isDestroyed()) window.setFullScreen(false);
  contentFullscreen = false;
}

function forget(page) {
  if (!page) return;
  clearTimeout(page.timer);
  if (resident.get(page.tab.id) === page) resident.delete(page.tab.id);
  renderers.delete(page.id);
  if (page.popupFrom?.popupChild === page) {
    page.popupFrom.popupChild = null;
    scheduleSleep(page.popupFrom);
  }
  if (page.popupChild?.popupFrom === page) {
    page.popupChild.popupFrom = null;
    scheduleSleep(page.popupChild);
  }
  if (binding === page) { binding = null; stopFullscreen(); }
  if (window && !window.isDestroyed()) window.contentView.removeChildView(page.view);
  if (!page.contents.isDestroyed()) page.contents.close({ waitForBeforeUnload: false });
  if (!resident.size && !closing) {
    idleReleasePending = true;
    scheduleIdleRelease();
  }
}

function lifecycle(page, freeze) {
  page.wantFrozen = freeze;
  page.lifecycleJob = (page.lifecycleJob || Promise.resolve()).then(async () => {
    if (!isResident(page) || page.wantFrozen !== freeze || page.frozen === freeze) return;
    if (freeze && (page === binding || hasMedia(page) || hasOpenPopup(page))) return;
    const port = page.contents.debugger;
    try {
      if (!port.isAttached()) port.attach('1.3');
      await port.sendCommand('Page.setWebLifecycleState', { state: freeze ? 'frozen' : 'active' });
      page.frozen = freeze;
    } catch { /* Chromium still throttles the hidden view if freezing is unavailable. */ }
    finally { if (!page.frozen && port.isAttached()) port.detach(); }
  }).catch(() => {});
  return page.lifecycleJob;
}

function capturePosition(page) {
  if (!page.loaded || page.frozen || page.contents.isDestroyed()) return;
  const entry = page.entry;
  page.contents.executeJavaScript(`(() => {
    const player = [...document.querySelectorAll('video, audio')].filter(item => item.readyState && item.duration > 10)
      .sort((a, b) => Number(a.paused) - Number(b.paused) || b.duration - a.duration)[0];
    return [Math.round(scrollX), Math.round(scrollY), player?.currentTime || 0];
  })()`).then((position) => {
    if (page.entry === entry && Array.isArray(position) && position.length === 3 && position.every(Number.isFinite)) {
      [entry.x, entry.y, entry.mediaTime] = position;
      laterSave();
    }
  }).catch(() => {});
}

function park(page) {
  if (!isResident(page)) return;
  page.view.setVisible(false);
  page.parkedAt = Date.now();
  page.trimmed = undefined;
  page.memoryCheckAfter = 0;
  capturePosition(page);
  scheduleSleep(page);
  if (hasMedia(page) && isMusicPage(page.contents.getURL()) && !page.musicTrimmed) {
    const parkedAt = page.parkedAt;
    setTimeout(() => {
      if (!isResident(page) || page === binding || page.parkedAt !== parkedAt ||
          page.musicTrimmed || !hasMedia(page) || hasOpenPopup(page) ||
          !isMusicPage(page.contents.getURL())) return;
      const pids = exclusiveRendererPids(page);
      if (!pids.length) return;
      page.musicTrimmed = true;
      void probeMemory(['--trim', ...pids]);
    }, 12000).unref();
  }
}

function scheduleSleep(page) {
  clearTimeout(page.timer);
  if (page === binding || !page.loaded || page.loading || hasMedia(page) || hasOpenPopup(page)) return;
  page.timer = setTimeout(() => {
    lifecycle(page, true);
  }, 850);
}

function afterMediaChange(page) {
  if (!isResident(page)) return;
  if (hasMedia(page)) {
    clearTimeout(page.timer);
    lifecycle(page, false);
  } else { scheduleSleep(page); capQuietTabs(); }
  publish();
}

function capQuietTabs() {
  const quiet = quietBackground().sort((a, b) => a.parkedAt - b.parkedAt);
  while (quiet.length > 1) forget(quiet.shift());
}

function probeMemory(args) {
  return new Promise((resolve) => execFile(probe, args, { windowsHide: true, timeout: 2200, encoding: 'utf8' }, (error, stdout) => {
    if (error) return resolve(null);
    try { resolve(JSON.parse(stdout)); }
    catch { resolve(null); }
  }));
}

async function measureAppMemory() {
  const pids = appProcesses().map((item) => String(item.pid));
  const sample = await probeMemory(pids);
  return sample?.processes === pids.length && sample.resident > 0 ? sample : null;
}

async function measurePrivateRam() {
  return (await measureAppMemory())?.resident ?? null;
}

function canReleaseIdleMemory() {
  return !closing && window && !window.isDestroyed() && phase === 'home' &&
    resident.size === 0 && !searchRun && !activeDownloads;
}

function scheduleIdleRelease() {
  if (!idleReleasePending || releaseTimer || !canReleaseIdleMemory()) return;
  releaseTimer = setTimeout(releaseIdleMemory, 8000).unref();
}

async function releaseIdleMemory() {
  releaseTimer = undefined;
  if (!canReleaseIdleMemory()) return;
  const display = displayCounter;
  const memory = await measureAppMemory();
  if (!canReleaseIdleMemory() || display !== displayCounter) return;
  idleReleasePending = false;
  if (!memory || (memory.resident < 320 * MiB && memory.commit < 448 * MiB)) return;
  const port = window.webContents.debugger;
  if (port.isAttached()) return;
  try {
    // Let Chromium reclaim its own unused caches after the last web view is gone.
    port.attach('1.3');
    await port.sendCommand('Memory.simulatePressureNotification', { level: 'moderate' });
  } catch { /* Older runtimes can continue with their normal reclamation. */ }
  finally { if (!window.isDestroyed() && port.isAttached()) port.detach(); }
}

function appProcesses() {
  const processes = app.getAppMetrics();
  const pid = answers.pid();
  return pid ? [...processes, { pid, type: 'AI' }] : processes;
}

function trimMinimizedMemory() {
  minimizedTrimTimer = undefined;
  if (closing || !window || window.isDestroyed() || !window.isMinimized() ||
      searchRun || activeDownloads || [...resident.values()].some(page => page.loading || hasMedia(page))) return;
  const pids = app.getAppMetrics().map(({ pid }) => String(pid));
  if (pids.length) void probeMemory(['--trim', ...pids]);
}

function exclusiveRendererPids(page) {
  try {
    const pids = (contents) => contents.mainFrame.framesInSubtree.map((frame) => frame.osProcessId);
    const reserved = new Set(pids(window.webContents));
    for (const other of resident.values()) {
      if (other !== page) pids(other.contents).forEach((pid) => reserved.add(pid));
    }
    return [...new Set(pids(page.contents))].filter((pid) => pid > 0 && !reserved.has(pid)).map(String);
  } catch { return []; }
}

async function enforceMemoryBudget() {
  if (checkingMemory) return;
  const quiet = quietBackground()[0];
  if (!quiet?.frozen || Date.now() - quiet.parkedAt < 4500) return;
  const lowSystemRam = () => os.freemem() < Math.min(768 * MiB, os.totalmem() * 0.08);
  const now = Date.now();
  const cold = now - quiet.parkedAt >= 45000;
  if (!lowSystemRam() && (now < quiet.memoryCheckAfter || (quiet.trimmed !== undefined && !cold))) return;
  const parkedAt = quiet.parkedAt;
  const stillAsleep = () => isResident(quiet) && quiet !== binding && quiet.frozen &&
    quiet.parkedAt === parkedAt && !hasMedia(quiet) && !hasOpenPopup(quiet);
  checkingMemory = true;
  try {
    const ram = await measurePrivateRam();
    if (!stillAsleep()) return;
    const warmTab = Date.now() - parkedAt < 15000;
    if (!lowSystemRam() && (!ram || ram < (warmTab ? 560 : 500) * MiB)) {
      // Avoid starting the Windows memory helper again on every budget tick.
      quiet.memoryCheckAfter = warmTab ? parkedAt + 15000 : Date.now() + 16000;
      return;
    }
    if (quiet.trimmed === undefined) {
      const pids = exclusiveRendererPids(quiet);
      // Return cold physical pages to Windows while keeping the suspended renderer and its state.
      const sample = pids.length ? await probeMemory(['--trim', ...pids]) : null;
      if (stillAsleep()) quiet.trimmed = sample?.trimmed || 0;
    }
    if (!stillAsleep()) return;
    if (cold && (lowSystemRam() || (quiet.trimmed !== undefined && ram >= 720 * MiB))) {
      // Reclaim a quiet tab only after measuring the app again after a previous trim.
      forget(quiet);
      publish();
    } else if (quiet.trimmed !== undefined) {
      quiet.memoryCheckAfter = Math.max(parkedAt + 45000, Date.now() + 16000);
    }
  } finally { checkingMemory = false; }
}

function setVisitUrl(entry, url) {
  if (entry.url === url) return;
  entry.url = url;
  entry.title = cleanTitle('', url);
}

function commit(newBinding, target, sameDocument = false) {
  const url = webUrl(target);
  if (!url || !isResident(newBinding)) return;
  if (newBinding.initial) {
    setVisitUrl(newBinding.entry, url);
    newBinding.initial = false;
  } else if (newBinding.entry.url !== url) {
    newBinding.entry = pushVisit(newBinding.tab, url);
  }
  if (sameDocument) newBinding.entry.title = cleanTitle(newBinding.contents.getTitle(), url);
  laterSave();
  return true;
}

function listenPage(currentBinding) {
  const contents = currentBinding.contents;
  const safeTarget = (event, legacyUrl) => {
    const details = event.url ? event : { url: legacyUrl };
    if (currentBinding.popupFrom && !currentBinding.committed && details.url === 'about:blank') return;
    if (!allowedNavigation(details)) event.preventDefault();
  };
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.on('will-navigate', safeTarget);
  contents.on('will-frame-navigate', safeTarget);
  contents.on('will-redirect', safeTarget);
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      currentBinding.documentEpoch++;
      currentBinding.grants.clear();
      currentBinding.denials.clear();
      currentBinding.pendingPermission = null;
      currentBinding.loaded = false;
    }
  });
  contents.on('did-navigate', (_event, url) => {
    if (!isResident(currentBinding) || !webUrl(url)) return;
    currentBinding.committed = true;
    currentBinding.loaded = false;
    currentBinding.error = false;
    if (contents.getZoomFactor() !== state.websiteZoom / 100) contents.setZoomFactor(state.websiteZoom / 100);
    commit(currentBinding, url);
    if (binding === currentBinding) {
      revealPage(currentBinding);
      setPhase('page');
    } else publish();
  });
  for (const [event, loading] of [['did-start-loading', true], ['did-stop-loading', false]]) {
    contents.on(event, () => {
      if (!isResident(currentBinding)) return;
      currentBinding.loading = loading;
      if (binding === currentBinding) publish();
      else if (!loading) scheduleSleep(currentBinding);
    });
  }
  contents.on('did-navigate-in-page', (_event, url, mainFrame) => {
    if (mainFrame && commit(currentBinding, url, true)) publish();
  });
  contents.on('page-title-updated', (_event, title) => {
    if (!isResident(currentBinding) || currentBinding.initial) return;
    const cleaned = cleanTitle(title, currentBinding.entry.url);
    if (currentBinding.entry.title === cleaned) return;
    currentBinding.entry.title = cleaned;
    publish();
    laterSave();
  });
  contents.on('dom-ready', () => {
    if (!isResident(currentBinding) || currentBinding.error || !webUrl(contents.getURL())) return;
    currentBinding.loaded = true;
    currentBinding.committed = true;
    if (currentBinding.initial) commit(currentBinding, contents.getURL());
    const visit = currentBinding.entry;
    visit.title = cleanTitle(contents.getTitle(), visit.url);
    if (!currentBinding.restored && (visit.x || visit.y || visit.mediaTime)) {
      currentBinding.restored = true;
      contents.executeJavaScript(`(() => {
        window.scrollTo(${visit.x || 0}, ${visit.y || 0});
        const time = ${visit.mediaTime || 0};
        if (!time) return;
        const media = document.querySelector('video, audio');
        if (!media) return;
        const seek = () => { if (media.paused && media.currentTime < 1 && media.duration > time + 1) media.currentTime = time; };
        if (media.readyState) seek(); else media.addEventListener('loadedmetadata', seek, {once: true});
      })()`).catch(() => {});
    }
    if (binding === currentBinding) {
      revealPage(currentBinding);
      setPhase('page');
    } else {
      scheduleSleep(currentBinding);
      publish();
    }
    laterSave();
  });
  contents.on('render-process-gone', () => {
    if (resident.get(currentBinding.tab.id) !== currentBinding) return;
    const active = binding === currentBinding;
    forget(currentBinding);
    if (active) setPhase('error', 'This tab stopped', 'Reload the page to continue.');
    else publish();
  });
  contents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
    if (mainFrame) showNavigationError(currentBinding, code);
  });
  contents.on('media-started-playing', () => { currentBinding.playing = true; afterMediaChange(currentBinding); });
  contents.on('media-paused', () => { currentBinding.playing = false; afterMediaChange(currentBinding); });
  contents.on('audio-state-changed', () => afterMediaChange(currentBinding));
  contents.setWindowOpenHandler(({ url, disposition, postBody, features }) => {
    const address = webUrl(url);
    const blank = url === 'about:blank';
    const sized = /(?:^|,)\s*(?:popup|left|top|width|height)(?:\s*=|,|$)/iu.test(features || '');
    const popup = blank || Boolean(postBody) || sized || !['foreground-tab', 'background-tab'].includes(disposition);
    if (closing || chromeOverlayOpen() || binding !== currentBinding || (!address && !blank) ||
        state.tabs.length >= tabLimit || (popup && (!state.sitePopups || currentBinding.popupChild || currentBinding.popupFrom ||
          [...resident.values()].some((page) => page.popupFrom)))) {
      return { action: 'deny' };
    }
    if (blank && !currentBinding.committed) return { action: 'deny' };
    return {
      action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions: { webPreferences: pagePreferences() },
      createWindow(options) {
        const view = new WebContentsView({ webContents: options.webContents });
        const tab = makeTab(address || '');
        state.tabs.push(tab);
        const page = attachPage(tab, view);
        if (popup) {
          page.popupFrom = currentBinding;
          currentBinding.popupChild = page;
        }
        page.contents.once('destroyed', () => {
          if (!closing && resident.get(tab.id) === page) {
            const opener = page.popupFrom;
            if (tab.id === state.active && isResident(opener)) {
              state.active = opener.tab.id;
              closeTabSet(tab.id, false);
              displaySelected();
            } else closeTabSet(tab.id, !popup);
          }
        });
        if (disposition !== 'background-tab') selectTab(tab.id);
        else { page.parkedAt = Date.now(); publish(); laterSave(); }
        return page.contents;
      }
    };
  });
  contents.on('enter-html-full-screen', () => {
    if (chromeOverlayOpen() || binding !== currentBinding || !window || window.isDestroyed()) return;
    contentFullscreen = true;
    window.setFullScreen(true);
    fitPage();
  });
  contents.on('leave-html-full-screen', () => {
    if (binding !== currentBinding || !window || window.isDestroyed()) return;
    contentFullscreen = false;
    window.setFullScreen(false);
    fitPage();
  });
  contents.on('before-input-event', onShortcut);
  contents.on('context-menu', (_event, params) => {
    const link = webUrl(params.linkURL);
    const items = [];
    if (link) items.push({ label: 'Open link in new tab', click: () => addTab(link) }, { label: 'Copy link', click: () => require('electron').clipboard.writeText(link) });
    if (params.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' });
    else if (params.selectionText) items.push({ role: 'copy' });
    if (items.length) items.push({ type: 'separator' });
    items.push({ label: 'Back', enabled: selectedTab().index > 0, click: () => stepHistory(-1) }, { label: 'Reload', click: () => displaySelected(true) });
    Menu.buildFromTemplate(items).popup({ window });
  });
}

function pagePreferences() {
  return {
    session: webSession, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
    spellcheck: false, devTools: false, backgroundThrottling: true, preload: path.join(__dirname, 'music-shield.cjs'),
    additionalArguments: [...(state.blockAds ? ['--nivo-music-shield'] : []), ...(test ? ['--nivo-test-music-shield'] : [])]
  };
}

function attachPage(tab, view, animateOnReveal = false) {
  clearTimeout(releaseTimer);
  releaseTimer = undefined;
  view.setBackgroundColor('#191b26');
  view.setVisible(false);
  const contents = view.webContents;
  const page = { view, contents, id: contents.id, tab, entry: current(tab), initial: true,
    committed: false, loaded: false, loading: true, animateOnReveal, frozen: false, wantFrozen: false, playing: false,
    parkedAt: 0, documentEpoch: 0, grants: new Set(), denials: new Set(), pendingPermission: null };
  resident.set(tab.id, page);
  renderers.set(page.id, page);
  listenPage(page);
  window.contentView.addChildView(view);
  return page;
}

function showNavigationError(page, code) {
  if (!isResident(page) || page.error || code === -3) return;
  page.error = true;
  page.loading = false;
  page.view.setVisible(false);
  if (binding === page) setPhase('error', ...navigationError(code));
}

async function displaySelected(force = false) {
  const display = ++displayCounter;
  const tab = selectedTab();
  const visit = current(tab);
  if (!window || window.isDestroyed()) return;
  const changedTabs = Boolean(selectedViewTab && selectedViewTab !== tab.id);
  selectedViewTab = tab.id;
  viewport.tab(false);
  cancelSearch();
  let cached = resident.get(tab.id);
  if (cached && (force || cached.error || cached.entry !== visit)) { forget(cached); cached = null; }
  const old = binding;
  if (old !== cached) {
    binding = null;
    if (old) { stopFullscreen(); park(old); }
  }
  if (cached) {
    binding = cached;
    clearTimeout(cached.timer);
    fitPage();
    capQuietTabs();
    if (cached.frozen || cached.wantFrozen) {
      setPhase('loading');
      await lifecycle(cached, false);
    }
    if (display !== displayCounter || binding !== cached || !isResident(cached)) return;
    cached.animateOnReveal = changedTabs;
    if (cached.committed) {
      revealPage(cached);
      if (!chromeOverlayOpen()) cached.contents.focus();
    } else cached.view.setVisible(false);
    setPhase(cached.committed ? 'page' : 'loading');
    laterSave();
    return;
  }

  capQuietTabs();
  if (!visit.url) { setPhase('home'); laterSave(); return; }
  const query = searchQuery(visit.url);
  if (query) {
    laterSave();
    await showSearch(query, display, force);
    return;
  }

  setPhase('loading');
  laterSave();
  try {
    configureSession();
    const view = new WebContentsView({ webPreferences: pagePreferences() });
    const showing = binding = attachPage(tab, view, changedTabs);
    fitPage();
    showing.contents.loadURL(visit.url).catch((error) => {
      if (error.code !== 'ERR_ABORTED') showNavigationError(showing, error.errno);
    });
  } catch (error) {
    forget(binding);
    console.error('Could not create page:', error.message);
    setPhase('error', 'Could not open this tab', 'Try loading the page again.');
  }
}

function addTab(url = '', activate = true) {
  if (state.tabs.length >= tabLimit) return;
  const tab = makeTab(url);
  state.tabs.push(tab);
  if (activate) { settingsSection = null; state.active = tab.id; displaySelected(); }
  else { publish(); laterSave(); }
}

function selectTab(id) {
  if (id === state.active) { closeSettings(); return; }
  if (state.tabs.some((tab) => tab.id === id)) {
    settingsSection = null;
    state.active = id;
    displaySelected();
  }
}

function closeTabSet(id = state.active, remember = true) {
  const index = state.tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return;
  const [closed] = state.tabs.splice(index, 1);
  forget(resident.get(closed.id));
  if (remember && (current(closed).url || closed.history.length > 1)) recentlyClosed.push(closed);
  if (recentlyClosed.length > 8) recentlyClosed.shift();
  if (!state.tabs.length) state.tabs.push(makeTab());
  if (closed.id === state.active) {
    settingsSection = null;
    state.active = state.tabs[Math.min(index, state.tabs.length - 1)].id;
    displaySelected();
  } else { publish(); laterSave(); }
}

function undoClose() {
  if (!recentlyClosed.length || state.tabs.length >= tabLimit) return;
  const tab = recentlyClosed.pop();
  state.tabs.push(tab);
  state.active = tab.id;
  settingsSection = null;
  displaySelected();
}

function navigate(address) { settingsSection = null; pushVisit(selectedTab(), address); displaySelected(); }

function stepHistory(delta) {
  const tab = selectedTab();
  const next = tab.index + delta;
  if (next >= 0 && next < tab.history.length) { settingsSection = null; tab.index = next; displaySelected(); }
}

function reloadOrStop() {
  if (!current(selectedTab()).url) return;
  if (phase === 'page' && binding?.loading) {
    binding.contents.stop();
    binding.loading = false;
    publish();
    return;
  }
  if (phase !== 'loading') {
    if (binding?.committed && !binding.error) binding.contents.reload();
    else displaySelected(true);
    return;
  }
  displayCounter++;
  forget(binding);
  setPhase('error', 'Loading stopped');
}

function focusAddress() {
  if (!window || window.isDestroyed()) return;
  setSidebarCollapsed(false);
  window.webContents.focus();
  window.webContents.send('nivo:focus-address');
}

function chromeOverlayOpen() { return Boolean(settingsSection || memoryPanel); }

function focusChromeOverlay() {
  stopFullscreen();
  binding?.view.setVisible(false);
  window.webContents.focus();
}

function restoreAfterOverlay() {
  if (!chromeOverlayOpen() && phase === 'page' && binding?.committed && !binding.error) {
    revealPage(binding, false);
    binding.contents.focus();
  }
  publish();
}

function showSettings(section) {
  if (section !== undefined && !settingsSections.includes(section)) return;
  if (!chromeOverlayOpen()) focusChromeOverlay();
  settingsSection = section || 'appearance';
  publish();
}

function closeSettings() {
  if (!settingsSection) return;
  settingsSection = null;
  restoreAfterOverlay();
}

function focusMenu() {
  setSidebarCollapsed(false);
  window.webContents.focus();
  window.webContents.send('nivo:show-menu');
}

function onShortcut(event, input) {
  if (input.type !== 'keyDown' || input.isAutoRepeat || memoryPanel) return;
  const key = input.key.toLowerCase();
  let action;
  if (input.control && !input.alt) {
    action = { l: focusAddress, t: input.shift ? undoClose : () => { addTab(); focusAddress(); },
      w: closeTabSet, r: reloadOrStop, j: showDownloads, h: () => getTools().show('history').catch(() => {}),
      ',': () => showSettings(),
      b: input.shift ? toggleSidebar : undefined,
      tab: () => {
        const index = state.tabs.findIndex((tab) => tab.id === state.active);
        selectTab(state.tabs[(index + (input.shift ? -1 : 1) + state.tabs.length) % state.tabs.length].id);
      } }[key];
  } else if (input.alt && !input.control) {
    action = { arrowleft: () => stepHistory(-1), arrowright: () => stepHistory(1), home: () => navigate(''), f: focusMenu }[key];
  } else if (key === 'f5') action = reloadOrStop;
  if (action) { event.preventDefault(); action(); }
}

function toggleProtection() {
  state.blockAds = !state.blockAds;
  for (const page of resident.values()) {
    if (!page.contents.isDestroyed() && isMusicPage(page.contents.getURL())) page.contents.send('nivo:music-shield', state.blockAds);
  }
  publish();
  laterSave();
  if (webUrl(current(selectedTab()).url)) displaySelected(true);
}

function showDownloads() {
  getTools().show('downloads').catch(() => {});
}

function saveImported(records) {
  const previous = { bookmarks: state.bookmarks, importedHistory: state.importedHistory, importHint: state.importHint };
  const { nextBookmarks, nextHistory, bookmarksAdded, historyAdded, historyChanged } =
    mergeImported(previous.bookmarks, previous.importedHistory, records);
  const counts = { bookmarks: bookmarksAdded, history: historyAdded };
  if (!bookmarksAdded && !historyChanged) return counts;
  state.bookmarks = nextBookmarks;
  state.importedHistory = nextHistory;
  state.importHint = false;
  if (!persist()) { Object.assign(state, previous); return null; }
  publish();
  return counts;
}

async function showMemory() {
  if (memoryPanel) return;
  const pending = {};
  memoryPanel = pending;
  const measurement = measurePrivateRam().catch(() => null);
  focusChromeOverlay();
  publish();
  const ram = await measurement;
  if (memoryPanel !== pending || window.isDestroyed()) return;
  const workingSet = ram === null
    ? app.getAppMetrics().reduce((total, process) => total + (process.memory?.workingSetSize || 0), 0) : 0;
  memoryPanel = { mib: ram === null ? Math.round(workingSet / 1024) : Math.round(ram / MiB), private: ram !== null };
  publish();
}

function closeMemory() {
  if (!memoryPanel) return;
  memoryPanel = null;
  restoreAfterOverlay();
}

function updateGlass() {
  const enabled = glassAvailable && state.glass;
  window.setBackgroundMaterial(enabled ? 'acrylic' : 'none');
  window.setBackgroundColor(enabled ? '#00000000' : '#181b25');
  publish();
}

async function chooseWallpaper() {
  choosingWallpaper = true;
  try {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: 'Choose an animated background',
      properties: ['openFile'],
      filters: [{ name: 'Animated backgrounds', extensions: [...wallpaperTypes.keys()] }]
    });
    if (canceled || closing) return;
    const file = filePaths[0];
    const type = path.extname(file).slice(1).toLowerCase();
    const info = fs.statSync(file);
    if (!wallpaperTypes.has(type) || !info.isFile() || info.size > 24 * MiB || info.size === 0) {
      throw new Error('Unsupported animated background');
    }
    const previous = state.wallpaper;
    const temp = wallpaperFile('tmp');
    try {
      fs.copyFileSync(file, temp);
      fs.renameSync(temp, wallpaperFile(type));
    } finally {
      fs.rmSync(temp, { force: true });
    }
    state.wallpaper = type;
    wallpaperRevision++;
    laterSave();
    publish();
    if (previous && previous !== type) fs.rmSync(wallpaperFile(previous), { force: true });
  } catch {
    if (!closing) dialog.showMessageBox(window, {
      title: 'Animated background', message: 'Choose a GIF, MP4 or WebM file up to 24 MiB.'
    });
  } finally {
    choosingWallpaper = false;
  }
}

function handleAction(action, value) {
  switch (action) {
    case 'navigate': {
      const url = addressFromInput(value);
      if (url) navigate(url);
      else if (typeof value === 'string' && value.trim()) dialog.showMessageBox(window, { title: 'Address', message: 'Enter an HTTP or HTTPS address.', buttons: ['Close'] });
      break;
    }
    case 'new-tab': addTab(); focusAddress(); break;
    case 'reopen-tab': undoClose(); break;
    case 'toggle-sidebar': toggleSidebar(); break;
    case 'settings': showSettings(value); break;
    case 'settings-section': if (settingsSection && settingsSections.includes(value)) showSettings(value); break;
    case 'close-settings': closeSettings(); break;
    case 'ui-language':
      if (settingsSection === 'languages' && uiLocales.includes(value)) { state.uiLanguage = value; laterSave(); publish(); }
      break;
    case 'website-language':
      if (settingsSection === 'languages' && webLocales.includes(value)) {
        state.websiteLanguage = value;
        applyWebsiteLanguage();
        laterSave();
        publish();
      }
      break;
    case 'website-zoom':
      if (settingsSection === 'sites' && zoomLevels.includes(value)) {
        state.websiteZoom = value;
        for (const page of resident.values()) {
          if (isResident(page) && page.committed) page.contents.setZoomFactor(value / 100);
        }
        laterSave();
        publish();
      }
      break;
    case 'site-popups':
      if (settingsSection === 'sites') { state.sitePopups = !state.sitePopups; laterSave(); publish(); }
      break;
    case 'choose-wallpaper':
      if (settingsSection === 'appearance' && !choosingWallpaper) chooseWallpaper();
      break;
    case 'remove-wallpaper':
      if (settingsSection === 'appearance' && !choosingWallpaper && state.wallpaper) {
        try { fs.rmSync(wallpaperFile(state.wallpaper), { force: true }); }
        catch { break; }
        state.wallpaper = null;
        wallpaperRevision++;
        laterSave();
        publish();
      }
      break;
    case 'ui-font':
      if (settingsSection === 'appearance' && uiFonts.includes(value)) {
        state.uiFont = value;
        laterSave();
        publish();
      }
      break;
    case 'theme-tint':
      if (settingsSection === 'appearance' && normalizeTint(value) === value) {
        state.tint = value;
        laterSave();
        publish();
      }
      break;
    case 'toggle-glass':
      if (glassAvailable) { state.glass = !state.glass; updateGlass(); laterSave(); }
      break;
    case 'toggle-answers':
      if (answers.available) {
        state.aiAnswers = !state.aiAnswers;
        if (phase === 'search') displaySelected();
        else publish();
        laterSave();
      }
      break;
    case 'motion-preference': {
      reducedMotion = value === true;
      if (reducedMotion) {
        viewport.sidebar(state.sidebarCollapsed, false);
        viewport.tab(false);
      }
      break;
    }
    case 'select-tab': if (typeof value === 'string') selectTab(value); break;
    case 'close-tab': if (typeof value === 'string') closeTabSet(value); break;
    case 'back': stepHistory(-1); break;
    case 'forward': stepHistory(1); break;
    case 'reload': reloadOrStop(); break;
    case 'home': navigate(''); break;
    case 'search': {
      const address = searchAddress(value);
      if (address) navigate(address);
      break;
    }
    case 'open-search-result': {
      const url = webUrl(value?.url);
      if (!url) break;
      if (value.mode === 'background' || value.mode === 'foreground') addTab(url, value.mode === 'foreground');
      else navigate(url);
      break;
    }
    case 'retry-search': if (searchQuery(current(selectedTab()).url)) displaySelected(true); break;
    case 'toggle-blocking': if (!filterFailed) toggleProtection(); break;
    case 'downloads': showDownloads(); break;
    case 'history': getTools().show('history').catch(() => {}); break;
    case 'import-data': getTools().show('import').catch(() => {}); break;
    case 'fill-login': if (vault.status().exists) getTools().show('fill').catch(() => {}); break;
    case 'saved-logins': if (vault.status().exists) getTools().show('logins').catch(() => {}); break;
    case 'skip-import': state.importHint = false; publish(); laterSave(); break;
    case 'memory': showMemory(); break;
    case 'close-memory': closeMemory(); break;
    case 'window:minimize': dismissWindow('minimize', value === true); break;
    case 'window:maximize': resizeWindow(value === true || reducedMotion); break;
    case 'window:close': dismissWindow('close', value === true); break;
  }
}

async function createWindow() {
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(null);
  const firstAddress = launchAddress(process.argv);
  if (firstAddress && state.tabs.length < tabLimit) {
    const tab = makeTab(firstAddress);
    state.tabs.push(tab);
    state.active = tab.id;
  }
  // Let DWM draw the acrylic without making this a layered window that Windows cannot snap.
  window = new BrowserWindow({
    width: 1240, height: 770, minWidth: 480, minHeight: 400, title: test ? 'Nivo QA' : 'Nivo',
    frame: false, thickFrame: true, resizable: true, maximizable: true,
    roundedCorners: true, show: false, icon: appIcon,
    backgroundMaterial: glassAvailable && state.glass ? 'acrylic' : 'none',
    backgroundColor: glassAvailable && state.glass ? '#00000000' : '#181b25',
    webPreferences: { session: chromeSession, preload: path.join(__dirname, 'preload.cjs'), sandbox: true,
      contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false, devTools: false }
  });
  window.on('resize', fitPage);
  window.on('enter-full-screen', fitPage);
  window.on('leave-full-screen', fitPage);
  window.on('minimize', () => {
    publish();
    clearTimeout(minimizedTrimTimer);
    minimizedTrimTimer = setTimeout(trimMinimizedMemory, 15000).unref();
    clearInterval(opacityTimer);
    if (!fadeOnRestore && window.getOpacity() < 1) window.setOpacity(1);
  });
  window.on('restore', () => {
    clearTimeout(minimizedTrimTimer);
    publish();
    if (!fadeOnRestore) return;
    fadeOnRestore = false;
    fadeWindow(1, 145);
  });
  window.on('close', () => {
    closing = true;
    clearTimeout(minimizedTrimTimer);
    clearTimeout(releaseTimer);
    clearInterval(opacityTimer);
    viewport.close();
    clearInterval(budgetTimer);
    cancelSearch();
    tools?.close();
    vault.lock();
    persist();
    displayCounter++;
    for (const page of [...resident.values()]) forget(page);
  });
  protectUi(window.webContents);
  window.webContents.on('before-input-event', onShortcut);
  await window.loadURL(browserUi);
  uiReady = true;
  window.show();
  openRequestedImport(process.argv, true);
  await displaySelected();
  budgetTimer = setInterval(enforceMemoryBudget, 3600);
  if (test) {
    await require('./qa.cjs').run({ data, window, state, current, selectedTab, navigate, addTab, selectTab, closeTabSet,
      undoClose, stepHistory, toggleProtection, persist, storage, vault, downloads, get tools() { return getTools(); },
      lookup: (id) => resident.get(id), quiet: quietBackground, search: () => queryState,
      live: () => binding, phase: () => phase, status: () => statusTitle, metrics: appProcesses, quit: () => app.quit() });
  }
}

function downloadFolder() { return test ? path.join(test, 'Downloads') : app.getPath('downloads'); }

function getTools() {
  if (tools) return tools;
  const { createTools } = require('./browser-tools.cjs');
  const { createProfileTransfer } = require('./migration.cjs');
  const profiles = createProfileTransfer(path.join(path.dirname(process.execPath), 'NivoProfiles.exe'), test ? () => {
    try { return JSON.parse(fs.readFileSync(path.join(test, 'qa-profiles.json'), 'utf8')); }
    catch { return []; }
  } : null);
  tools = createTools({ parent: () => window, page: () => binding, icon: appIcon, session: chromeSession,
    downloads, folder: downloadFolder(), vault, history: () => state.importedHistory,
    profiles, saveImported, navigate, testing: Boolean(test) });
  return tools;
}

function openRequestedImport(args, starting) {
  const choice = args.includes('--import-profile') ? require('./migration.cjs').setupChoice(args) : null;
  if (choice) getTools().setupImport(choice, starting).catch(() => {});
  else if (args.includes('--import')) getTools().show('import').catch(() => {});
}

async function start() {
  chromeSession = session.fromPartition('nivo-ui', { cache: false });
  configureUi(chromeSession, wallpaperFile);
  storage = profileStore(data, safeStorage);
  state = readState(storage.read());
  viewport = createViewport(state.sidebarCollapsed, refreshViewport);
  vault = createVault(data, safeStorage, () => tools?.publish());
  downloads = createDownloads({ folder: downloadFolder(), activePage: () => binding, reveal: (file) => shell.showItemInFolder(file), changed: () => {
    const active = downloads.active();
    if (active !== activeDownloads) { activeDownloads = active; scheduleIdleRelease(); publish(); }
    tools?.downloadsChanged();
  } });
  powerMonitor.on('lock-screen', vault.lock);
  powerMonitor.on('suspend', vault.lock);
  if (!storage.writable) dialog.showErrorBox('Nivo session protection', 'Windows could not unlock the saved browsing session. The existing session file will be kept.');
  await createWindow();
  if (!test) require('./updates.cjs').startUpdates({
    app, version, directory: path.join(data, 'Updates'), installation: path.join(localAppData, 'Programs', 'NivoBrowser'),
    getFetch: () => {
      const updateSession = session.fromPartition('nivo-updates', { cache: false });
      return updateSession.fetch.bind(updateSession);
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  ipcMain.handle('nivo:read', (event) => isUi(event, window, browserUi) ? snapshot(true) : null);
  ipcMain.handle('nivo:act', (event, action, value) => { if (isUi(event, window, browserUi)) handleAction(action, value); });
  app.on('second-instance', (_event, argumentsList) => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    const url = launchAddress(argumentsList);
    if (url) addTab(url);
    openRequestedImport(argumentsList, false);
  });
  app.whenReady().then(start).catch((error) => {
    if (test) fs.writeFileSync(path.join(test, 'startup-error.txt'), String(error.stack || error));
    else dialog.showErrorBox('Could not start Nivo', error.message);
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
}
