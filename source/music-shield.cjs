'use strict';

function setMusicShield(enabled, fixtureHost) {
  const key = Symbol.for('nivo.music-shield');
  const existing = window[key];
  if (existing) { existing.enabled = enabled; return; }
  if (!enabled) return;

  const settings = { enabled: true };
  Object.defineProperty(window, key, { value: settings });
  const adFields = ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams'];
  const adRenderers = ['adSlotRenderer', 'promotedSparklesWebRenderer', 'promotedVideoRenderer', 'displayAdRenderer', 'inFeedAdLayoutRenderer'];
  const adMarkers = new RegExp('"(?:' + [...adFields, ...adRenderers, 'adClientParams'].join('|') + ')"', 'u');
  const own = Object.hasOwn;
  const musicHosts = new Set(['music.youtube.com', 'www.youtube.com', 'youtubei.googleapis.com']);
  if (fixtureHost) musicHosts.add(fixtureHost);

  function payloadType(address) {
    if (!settings.enabled || !address) return '';
    const url = new URL(address);
    if (!musicHosts.has(url.hostname) || (url.protocol !== 'https:' && url.hostname !== fixtureHost)) return '';
    if (/^\/youtubei\/v1\/(?:player|get_watch)$/u.test(url.pathname)) return 'player';
    return /^\/youtubei\/v1\/(?:next|browse|search|reel_watch_sequence)$/u.test(url.pathname) ? 'feed' : '';
  }

  function prunePlayer(value, knownPlayer) {
    if (!value || typeof value !== 'object') return false;
    if (!knownPlayer && !own(value, 'videoDetails') && !own(value, 'playabilityStatus') && !own(value, 'streamingData')) return false;
    let changed = false;
    for (const field of adFields) {
      if (own(value, field) && Reflect.deleteProperty(value, field)) changed = true;
    }
    return changed;
  }

  function adEntry(value) {
    if (!value || typeof value !== 'object') return false;
    const card = value.richItemRenderer?.content || value;
    if (adRenderers.some((name) => own(card, name))) return true;
    const endpoint = card.command?.reelWatchEndpoint || card.reelWatchEndpoint;
    return endpoint?.adClientParams?.isAd === true;
  }

  function pruneFeed(value) {
    const queue = [value];
    let changed = false;
    for (let index = 0; index < queue.length; index++) {
      const node = queue[index];
      if (Array.isArray(node) && !Object.isFrozen(node)) {
        let write = 0;
        for (let read = 0; read < node.length; read++) {
          if (!(read in node) || adEntry(node[read])) continue;
          if (write !== read) node[write] = node[read];
          write++;
        }
        if (write !== node.length) {
          node.length = write;
          changed = true;
        }
      }
      if (prunePlayer(node, false)) changed = true;
      for (const name of adRenderers) {
        if (own(node, name) && Reflect.deleteProperty(node, name)) changed = true;
      }
      for (const name in node) {
        if (queue.length >= 1800) break;
        if (name === 'streamingData' || !own(node, name)) continue;
        const child = node[name];
        if (child && typeof child === 'object') queue.push(child);
      }
    }
    return changed;
  }

  function strip(value, type) {
    if (!settings.enabled || !value || typeof value !== 'object') return false;
    let changed = false;
    const pages = Array.isArray(value) ? value.slice(0, 24) : [value];
    for (const page of pages) {
      if (!page || typeof page !== 'object') continue;
      if (prunePlayer(page, type === 'player')) changed = true;
      if (own(page, 'playerResponse') && prunePlayer(page.playerResponse, true)) changed = true;
      if (type === 'feed' && pruneFeed(page)) changed = true;
    }
    return changed;
  }

  function filter(value, type) {
    strip(value, type);
    return value;
  }

  const parse = JSON.parse;
  const stringify = JSON.stringify;
  function filterText(value, type) {
    if (value.length > 2 * 1024 * 1024 || !adMarkers.test(value)) return value;
    const prefix = value.match(/^\)\]\}'(?:\r?\n)?/u)?.[0] || '';
    try {
      const body = parse(value.slice(prefix.length));
      return strip(body, type) ? prefix + stringify(body) : value;
    } catch {
      return value;
    }
  }

  JSON.parse = new Proxy(parse, { apply: (original, receiver, args) => filter(Reflect.apply(original, receiver, args)) });
  for (const [method, transform] of [['json', filter], ['text', filterText]]) {
    Response.prototype[method] = new Proxy(Response.prototype[method], {
      apply(original, response, args) {
        const result = Reflect.apply(original, response, args);
        const type = payloadType(response?.url);
        return type ? result.then((value) => settings.enabled ? transform(value, type) : value) : result;
      }
    });
  }

  const rewritten = new WeakMap();
  const xhr = XMLHttpRequest.prototype;
  for (const name of ['response', 'responseText']) {
    const property = Object.getOwnPropertyDescriptor(xhr, name);
    if (!property?.configurable || !property.get) continue;
    Object.defineProperty(xhr, name, { ...property, get() {
      const value = Reflect.apply(property.get, this, []);
      if (this.readyState !== 4 || !['', 'text', 'json'].includes(this.responseType)) return value;
      const url = this.responseURL;
      const type = payloadType(url);
      if (!type) return value;
      const cached = rewritten.get(this);
      if (cached?.url === url && cached.value === value) return cached.result;
      if (typeof value !== 'string') return filter(value, type);
      const result = filterText(value, type);
      if (result !== value) rewritten.set(this, { url, value, result });
      return result;
    } });
  }

  for (const [name, type] of [['ytInitialPlayerResponse', 'player'], ['ytInitialData', 'feed']]) {
    const initial = Object.getOwnPropertyDescriptor(window, name);
    if (initial && (!initial.configurable || !own(initial, 'value'))) continue;
    let value = filter(initial?.value, type);
    Object.defineProperty(window, name, {
      configurable: true, enumerable: initial?.enumerable ?? true,
      get: () => value, set: (result) => { value = filter(result, type); }
    });
  }
}

const fixtureHost = process.argv.includes('--nivo-test-music-shield') ? 'music-shield.test' : '';
if (location.hostname === 'music.youtube.com' || (fixtureHost && location.hostname === fixtureHost)) {
  const { contextBridge, ipcRenderer } = require('electron');
  const update = (enabled) => contextBridge.executeInMainWorld({ func: setMusicShield, args: [enabled === true, fixtureHost] });
  update(process.argv.includes('--nivo-music-shield'));
  ipcRenderer.on('nivo:music-shield', (_event, enabled) => update(enabled));
}
