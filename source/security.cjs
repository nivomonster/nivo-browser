'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { webUrl, secureOrigin, wallpaperTypes } = require('./state.cjs');

const scheme = 'nivo-ui';
const browserUi = scheme + '://app/index.html';
const toolsUi = scheme + '://app/tools.html';
const assets = new Map([
  ['index.html', 'text/html; charset=utf-8'], ['tools.html', 'text/html; charset=utf-8'],
  ['night.css', 'text/css; charset=utf-8'], ['tools.css', 'text/css; charset=utf-8'],
  ['cabin-sketch.ttf', 'font/ttf'],
  ['delius.ttf', 'font/ttf'],
  ['coveredbyyourgrace.ttf', 'font/ttf'],
  ['languages.cjs', 'text/javascript; charset=utf-8'], ['chrome.cjs', 'text/javascript; charset=utf-8'], ['destinations.cjs', 'text/javascript; charset=utf-8'],
  ['tools-ui.cjs', 'text/javascript; charset=utf-8'], ['logo.png', 'image/png'], ['youtube.ico', 'image/x-icon']
]);
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; media-src blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

function configureUi(session, wallpaperFile) {
  session.setPermissionCheckHandler(() => false);
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.protocol.handle(scheme, async (request) => {
    const address = new URL(request.url);
    const file = address.pathname.slice(1);
    const wallpaperType = file.startsWith("wallpaper.") && wallpaperTypes.get(file.slice(10));
    const type = assets.get(file) || (wallpaperFile && wallpaperType);
    if (request.method !== 'GET' || address.host !== 'app' || address.username || address.password || address.search || !type) {
      return new Response(null, { status: 404 });
    }
    try {
      const bytes = await fs.readFile(wallpaperType ? wallpaperFile(file.slice(10)) : path.join(__dirname, file));
      return new Response(bytes, { headers: { 'Content-Type': type, 'Content-Security-Policy': csp,
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' } });
    } catch { return new Response(null, { status: 404 }); }
  });
}

function protectUi(contents) {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview']) {
    contents.on(event, (request) => request.preventDefault());
  }
}

function isUi(event, target, url) {
  if (!target || target.isDestroyed() || event.sender !== target.webContents) return false;
  const frame = event.senderFrame;
  return Boolean(frame && !frame.detached && frame === target.webContents.mainFrame && frame.url === url);
}

function allowedNavigation(details) {
  if (webUrl(details?.url)) return true;
  if (details?.isMainFrame !== false) return false;
  const address = details.url;
  return typeof address === 'string' && /^(?:about:(?:blank|srcdoc)(?:#|$)|data:|blob:https?:\/\/)/iu.test(address);
}

function navigationError(code) {
  switch (code) {
    case -200: return ['Certificate name mismatch', 'The certificate belongs to a different address. Nivo blocked the connection.'];
    case -201: return ['Certificate date is invalid', 'The certificate has expired or is not yet valid. Check your system clock.'];
    case -202: return ['Certificate is untrusted', 'Nivo could not verify who issued the certificate and blocked the connection.'];
    case -206: return ['Certificate was revoked', 'The issuer revoked the certificate. Nivo blocked the connection.'];
    case -113: return ['Unsupported secure connection', 'The site and Nivo could not agree on a supported TLS version or cipher.'];
    default:
      if (code < -200 && code > -219) return ['Certificate could not be verified', 'Nivo blocked the connection.'];
      return ['This page could not load', 'Check the address and your connection.'];
  }
}

const trackingKeys = new Set(['fbclid', 'gclid', 'dclid', 'msclkid', 'yclid', 'ttclid', 'twclid', 'li_fat_id',
  'mc_eid', 'mkt_tok', '_hsenc', '_hsmi', 's_cid', 'oly_anon_id', 'oly_enc_id', '_openstat', 'vero_conv',
  'vero_id', 'wickedid', 'rb_clickid', 'ml_subscriber', 'ml_subscriber_hash', '__hssc', '__hstc', '__hsfp', 'hsctatracking']);
const signedKey = /^(?:x-amz-|x-goog-|signature$|sig$|hmac$|policy$|token$|access_token$|auth$|code$|state$|samlrequest$|samlresponse$)/iu;

function cleanTrackingUrl(address) {
  const query = address.indexOf('?');
  const hash = address.indexOf('#');
  if (query === -1 || (hash !== -1 && hash < query)) return address;
  const end = hash === -1 ? address.length : hash;
  const params = address.slice(query + 1, end).split('&');
  const keys = params.map((param) => new URLSearchParams(param).keys().next().value?.toLowerCase() || '');
  if (keys.some((key) => signedKey.test(key))) return address;
  const kept = params.filter((_param, index) => !trackingKeys.has(keys[index]));
  if (kept.length === params.length) return address;
  return address.slice(0, query) + (kept.length ? '?' + kept.join('&') : '') + address.slice(end);
}

function literalPrivateHost(host) {
  host = host.toLowerCase().replace(/\.$/u, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host.startsWith('[')) return /^\[(?:::1\]|::\]|::ffff:|f[cd]|fe[89ab])/u.test(host);
  if (!/^\d+\.\d+\.\d+\.\d+$/u.test(host)) return false;
  const [a, b] = host.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
}

function publicToLocal(target, source) {
  const destination = typeof target === 'string' ? new URL(target) : target;
  if (!literalPrivateHost(destination.hostname)) return false;
  const address = webUrl(source);
  return Boolean(address && !literalPrivateHost(new URL(address).hostname));
}

function documentFor(page) {
  if (!page?.loaded || page.loading || page.contents.isDestroyed()) return null;
  const frame = page.contents.mainFrame;
  if (!frame || frame.detached) return null;
  const origin = secureOrigin(frame.url);
  return origin ? { page, frame, origin, epoch: page.documentEpoch } : null;
}

function isCurrentDocument(token, page) {
  const active = documentFor(page);
  return Boolean(token && active && token.page === active.page && token.frame === active.frame &&
    token.origin === active.origin && token.epoch === active.epoch);
}

function configurePermissions(session, getActive, prompt) {
  const check = (contents, details, origin) => {
    const active = getActive();
    if (!active || active.contents !== contents || details?.isMainFrame !== true || contents.isDestroyed()) return null;
    const address = webUrl(details.requestingUrl || origin);
    const frame = contents.mainFrame;
    const top = frame && !frame.detached && webUrl(frame.url);
    if (!top || !address || new URL(top).origin !== new URL(address).origin) return null;
    return active;
  };
  session.setPermissionCheckHandler((contents, permission, origin, details) => {
    const page = check(contents, details, origin);
    if (!page) return false;
    if (permission === 'fullscreen') return true;
    if (permission === 'media') return details.mediaType === 'audio' || details.mediaType === 'video'
      ? page.grants.has('media:' + details.mediaType) : page.grants.has('media:audio') && page.grants.has('media:video');
    return page.grants.has(permission);
  });
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const page = check(contents, details);
    if (!page) { callback(false); return; }
    if (permission === 'fullscreen') { callback(true); return; }
    const token = documentFor(page);
    if (!token) { callback(false); return; }
    const types = permission === 'media' && Array.isArray(details.mediaTypes) ? [...new Set(details.mediaTypes)] : [];
    const keys = permission === 'media' ? types.map((type) => 'media:' + type) : [permission];
    const cameras = { audio: 'use your microphone', video: 'use your camera' };
    const siteAccess = { geolocation: 'use your location', notifications: 'show notifications' };
    const purpose = permission === 'media' && types.length && types.every((type) => Object.hasOwn(cameras, type))
      ? types.map((type) => cameras[type]).join(' and ') : Object.hasOwn(siteAccess, permission) ? siteAccess[permission] : '';
    if (!purpose || page.pendingPermission || keys.some((key) => page.denials.has(key))) { callback(false); return; }
    if (keys.every((key) => page.grants.has(key))) { callback(true); return; }
    const pending = {};
    page.pendingPermission = pending;
    function settle(approved) {
      if (page.pendingPermission === pending) page.pendingPermission = null;
      const current = isCurrentDocument(token, getActive());
      if (current) keys.forEach((key) => (approved === true ? page.grants : page.denials).add(key));
      callback(current && approved === true);
    }
    Promise.resolve().then(() => isCurrentDocument(token, getActive()) && prompt(token.origin, purpose))
      .then(settle, () => settle(false));
  });
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  for (const event of ['select-hid-device', 'select-serial-port', 'select-usb-device']) {
    session.on(event, (request, _details, callback) => { request.preventDefault(); callback(); });
  }
}

module.exports = { scheme, browserUi, toolsUi, configureUi, protectUi, isUi, allowedNavigation, publicToLocal,
  configurePermissions, documentFor, isCurrentDocument, navigationError, cleanTrackingUrl, literalPrivateHost };
