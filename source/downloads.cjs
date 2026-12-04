'use strict';

const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { webUrl } = require('./state.cjs');

function safeFileName(value) {
  const base = path.win32.basename(String(value || ''))
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/gu, '_').replace(/^[ .]+|[ .]+$/gu, '');
  const suffix = path.win32.extname(base).slice(0, 18);
  const stem = (suffix ? base.slice(0, -path.win32.extname(base).length) : base).slice(0, 160) || 'download';
  const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(stem);
  return (reserved ? '_' : '') + stem + suffix;
}

function fromSite(item, shown, owner) {
  if (!shown || shown.contents !== owner || owner.isDestroyed()) return null;
  const page = webUrl(owner.getURL());
  const nav = webUrl(shown.entry.url);
  const origin = webUrl(item.getInitiatorOrigin());
  const url = item.getURL();
  const pathDownload = webUrl(url);
  const sameOrigin = Boolean(origin && page && new URL(origin).origin === new URL(page).origin);
  const blob = url.startsWith('blob:') && origin && new URL(url).origin === new URL(origin).origin;
  const inline = url.startsWith('data:') || blob;
  if (sameOrigin && item.hasUserGesture() && (pathDownload || inline)) return new URL(origin).hostname;
  if (!page && shown.initial && nav && pathDownload && !origin && new URL(nav).origin === new URL(pathDownload).origin) {
    return new URL(nav).hostname;
  }
  return null;
}

const runnable = /\.(?:exe|msi|msix|msp|scr|com|lnk|url|bat|cmd|ps1|reg|hta|jar|js|jse|vbs|vbe|wsf|wsh|cpl|pif)$/iu;

function createDownloads(options) {
  const entries = [];
  let scheduled;
  const active = () => entries.filter((entry) => entry.item).length;
  function publish(immediate) {
    if (immediate) {
      clearTimeout(scheduled);
      scheduled = undefined;
      options.changed();
    } else if (!scheduled) {
      scheduled = setTimeout(() => { scheduled = undefined; options.changed(); }, 200);
      scheduled.unref();
    }
  }
  function accept(event, item, owner) {
    let site;
    try { site = fromSite(item, options.activePage(), owner); }
    catch { /* A detached frame may disappear before the download starts. */ }
    if (!site || active() >= 6) { event.preventDefault(); return; }
    const name = safeFileName(item.getFilename());
    const entry = { id: randomUUID(), name, site, state: 'progressing', received: 0, total: item.getTotalBytes(),
      speed: 0, executable: runnable.test(name), item, path: null };
    entries.unshift(entry);
    while (entries.length > 32) {
      const index = entries.findLastIndex((value) => !value.item);
      if (index < 0) break;
      entries.splice(index, 1);
    }
    item.setSaveDialogOptions({ title: 'Save file from ' + site, defaultPath: path.join(options.folder, name) });
    item.on('updated', (_event, state) => {
      entry.state = item.isPaused() ? 'paused' : state;
      entry.received = item.getReceivedBytes();
      entry.total = item.getTotalBytes();
      entry.speed = item.getCurrentBytesPerSecond();
      publish(false);
    });
    item.once('done', (_event, state) => {
      entry.state = state;
      entry.received = item.getReceivedBytes();
      entry.total = item.getTotalBytes();
      entry.speed = 0;
      if (state === 'completed') {
        const saved = item.getSavePath();
        if (typeof saved === 'string' && path.isAbsolute(saved)) {
          entry.path = saved;
          entry.name = safeFileName(path.basename(saved));
          entry.executable = runnable.test(saved);
        }
      }
      entry.item = null;
      publish(true);
    });
    publish(true);
  }
  return {
    accept, active,
    list: () => entries.map((entry) => ({ id: entry.id, name: entry.name, site: entry.site, state: entry.state,
      received: entry.received, total: entry.total, speed: entry.speed, executable: entry.executable,
      active: Boolean(entry.item), canResume: Boolean(entry.item?.canResume()), canShow: Boolean(entry.path) })),
    control(action, id) {
      const entry = entries.find((record) => record.id === id);
      if (!entry) return;
      const item = entry.item;
      if (action === 'show' && entry.path) options.reveal(entry.path);
      if (!item) return;
      if (action === 'pause' && entry.state === 'progressing') { item.pause(); entry.state = 'paused'; entry.speed = 0; }
      if (action === 'resume' && item.canResume()) { item.resume(); entry.state = 'progressing'; }
      if (action === 'cancel') item.cancel();
      publish(true);
    }
  };
}

module.exports = { createDownloads, safeFileName, fromSite };
