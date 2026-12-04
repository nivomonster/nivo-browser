'use strict';

const { randomUUID } = require('node:crypto');

const { uiLocales, webLocales, zoomLevels } = require('./languages.cjs');

const tabLimit = 64;
const bookmarkLimit = 2500;
const importedHistoryLimit = 2500;
const historyLimit = 32;
const maxUrl = 8192;
const maxQuery = 260;
const defaultBookmarks = [
  { title: 'YouTube', url: 'https://www.youtube.com/' },
  { title: 'Wikipedia', url: 'https://en.wikipedia.org/' },
  { title: 'Steam', url: 'https://store.steampowered.com/' }
];

function webUrl(value) {
  if (typeof value !== 'string' || !value || value.length > maxUrl) return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname || url.username || url.password || url.href.length > maxUrl) return null;
    return url.href;
  } catch { return null; }
}

function secureOrigin(value) {
  const address = webUrl(value);
  if (!address) return null;
  const url = new URL(address);
  return url.protocol === 'https:' ? url.origin : null;
}

function addressFromInput(value) {
  if (typeof value !== 'string' || value.length > maxUrl) return null;
  const input = value.trim();
  if (!input) return null;
  const site = webUrl(input);
  if (site) return site;
  if (input.includes('://') || /^(?:javascript|data|file|about|nivo(?:-ui|-search)?|chrome|chrome-extension):/i.test(input)) return null;
  if (/^[\d+*/^×÷.,()\-\s]+$/u.test(input) && /[+*/^×÷()-]/u.test(input) && !/^\d{1,3}(?:\.\d{1,3}){3}(?:\/|$)/u.test(input)) return searchAddress(input);

  if (!/\s/.test(input)) {
    try {
      const guess = new URL('https://' + input);
      if (!guess.username && !guess.password && (guess.hostname.includes('.') || guess.hostname === 'localhost' || guess.hostname === '[::1]')) {
        if (guess.hostname === 'localhost' || guess.hostname === '[::1]' || guess.hostname.startsWith('127.')) guess.protocol = 'http:';
        const address = webUrl(guess.href);
        if (address) return address;
      }
    } catch { /* Search terms can contain URL punctuation. */ }
  }
  return searchAddress(input);
}

function searchAddress(query) {
  return typeof query === 'string' && query.trim()
    ? 'nivo-search:?' + new URLSearchParams({ q: query.trim().slice(0, maxQuery) }).toString() : null;
}

function searchQuery(address) {
  if (typeof address !== 'string' || !address.startsWith('nivo-search:?') || address.length > maxUrl) return null;
  const query = new URLSearchParams(address.slice('nivo-search:?'.length)).get('q')?.trim();
  return query && query.length <= maxQuery ? query : null;
}

function savedAddress(input) {
  return input === '' ? '' : webUrl(input) || searchAddress(searchQuery(input));
}

function cleanTitle(value, url = '') {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ').trim().slice(0, 160) : '';
  const query = searchQuery(url);
  return text || (query ? query.slice(0, 155) : url ? new URL(url).hostname : 'New tab');
}

function bookmarkEntry(entry) {
  const url = webUrl(entry?.url ?? entry?.Url);
  if (!url) return null;
  const item = { url, title: cleanTitle(entry.title ?? entry.Title, url) };
  if (typeof entry.folder === 'string' && entry.folder.trim()) item.folder = cleanTitle(entry.folder);
  return item;
}

function historyEntry(entry) {
  const url = webUrl(entry?.url);
  if (!url || url.length > 4096 || !Number.isInteger(entry.time) || entry.time <= 0 || entry.time > Date.now() + 86400000) return null;
  return { url, title: cleanTitle(entry.title, url), time: entry.time };
}

function mergeImported(bookmarks, history, incoming) {
  const seen = new Set(bookmarks.map((item) => item.url));
  const nextBookmarks = [...bookmarks];
  for (const raw of incoming.bookmarks) {
    if (nextBookmarks.length >= bookmarkLimit) break;
    const item = bookmarkEntry(raw);
    if (!item || seen.has(item.url)) continue;
    seen.add(item.url);
    nextBookmarks.push(item);
  }
  const previous = new Map(history.map((item) => [item.url, item]));
  const recent = new Map(previous);
  for (const raw of incoming.history) {
    const item = historyEntry(raw);
    if (item && (recent.get(item.url)?.time || 0) < item.time) recent.set(item.url, item);
  }
  const nextHistory = [...recent.values()].sort((a, b) => b.time - a.time).slice(0, importedHistoryLimit);
  return { nextBookmarks, nextHistory, bookmarksAdded: nextBookmarks.length - bookmarks.length,
    historyAdded: nextHistory.filter((item) => !previous.has(item.url)).length,
    historyChanged: nextHistory.length !== history.length || nextHistory.some((item, index) => item !== history[index]) };
}

function visit(url = '') { return { url, title: cleanTitle('', url), x: 0, y: 0, mediaTime: 0 }; }
function makeTab(url = '') { return { id: randomUUID(), history: [visit(url)], index: 0 }; }
function current(tab) { return tab.history[tab.index]; }

function pushVisit(tab, url) {
  if (current(tab).url === url) return current(tab);
  tab.history = tab.history.slice(0, tab.index + 1);
  tab.history.push(visit(url));
  if (tab.history.length > historyLimit) tab.history.shift();
  tab.index = tab.history.length - 1;
  return current(tab);
}

function readState(raw) {
  const sourceTabs = Array.isArray(raw?.tabs ?? raw?.Tabs) ? raw.tabs ?? raw.Tabs : [];
  const open = [];
  for (const original of sourceTabs.slice(0, tabLimit)) {
    const sourceHistory = original?.history ?? original?.History;
    if (!Array.isArray(sourceHistory)) continue;
    const history = [];
    for (const entry of sourceHistory.slice(0, historyLimit)) {
      const address = entry?.url ?? entry?.Url;
      const url = savedAddress(address);
      if (url === null) continue;
      const x = entry.x ?? entry.ScrollX;
      const y = entry.y ?? entry.ScrollY;
      history.push({ url, title: cleanTitle(entry.title ?? entry.Title, url),
        x: Number.isFinite(x) ? Math.round(x) : 0, y: Number.isFinite(y) ? Math.round(y) : 0,
        mediaTime: Number.isFinite(entry.mediaTime) && entry.mediaTime > 0 && entry.mediaTime < 86400 ? entry.mediaTime : 0 });
    }
    if (!history.length) continue;
    const index = original.index ?? original.Position;
    const id = typeof original.id === 'string' && /^[0-9a-f-]{36}$/i.test(original.id) && !open.some((tab) => tab.id === original.id)
      ? original.id : randomUUID();
    open.push({ id, history, index: Number.isInteger(index) ? Math.max(0, Math.min(history.length - 1, index)) : 0 });
  }
  if (!open.length) open.push(makeTab());
  const bookmarkSource = raw?.bookmarks ?? raw?.Bookmarks;
  const bookmarks = Array.isArray(bookmarkSource) ? bookmarkSource.slice(0, bookmarkLimit).map(bookmarkEntry).filter(Boolean)
    : defaultBookmarks.map((entry) => ({ ...entry }));
  const importedHistory = Array.isArray(raw?.importedHistory) ? raw.importedHistory.slice(0, importedHistoryLimit).map(historyEntry).filter(Boolean) : [];
  const selectedIndex = Number.isInteger(raw?.Selected) ? Math.min(open.length - 1, Math.max(0, raw.Selected)) : 0;
  const active = open.some((tab) => tab.id === raw?.active) ? raw.active : open[selectedIndex].id;
  return { tabs: open, active, bookmarks, importedHistory, blockAds: (raw?.blockAds ?? raw?.BlockAds) !== false,
    tint: normalizeTint(raw?.tint),
    uiFont: uiFonts.includes(raw?.uiFont) ? raw.uiFont : 'cabin-sketch',
    wallpaper: wallpaperTypes.has(raw?.wallpaper) ? raw.wallpaper : null,
    glass: raw?.glass !== false, aiAnswers: raw?.aiAnswers !== false, sidebarCollapsed: raw?.sidebarCollapsed === true,
    uiLanguage: uiLocales.includes(raw?.uiLanguage) ? raw.uiLanguage : 'en',
    websiteLanguage: webLocales.includes(raw?.websiteLanguage) ? raw.websiteLanguage : 'en-US',
    websiteZoom: zoomLevels.includes(raw?.websiteZoom) ? raw.websiteZoom : 100,
    sitePopups: raw?.sitePopups !== false,
    importHint: raw?.importHint !== false };
}

function normalizeTint(value) {
  return ['lavender', 'blue', 'rose', 'sage', 'amber'].includes(value) ? value : 'original';
}

const wallpaperTypes = new Map([["mp4", "video/mp4"], ["webm", "video/webm"], ["gif", "image/gif"]]);

const uiFonts = ['cabin-sketch', 'brooke-dots', 'imaginary-friend', 'system'];

module.exports = { uiFonts, wallpaperTypes, normalizeTint, tabLimit, bookmarkLimit, importedHistoryLimit, webUrl, secureOrigin, addressFromInput, searchAddress, searchQuery,
  cleanTitle, bookmarkEntry, historyEntry, mergeImported, makeTab, current, pushVisit, readState };
