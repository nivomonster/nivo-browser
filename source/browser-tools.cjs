'use strict';

const { BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { toolsUi, protectUi, isUi, documentFor, isCurrentDocument } = require('./security.cjs');

function createTools(options) {
  const panels = ['downloads', 'history', 'import', 'logins'];
  let window;
  let ready;
  let panel = 'downloads';
  let activeDocument;
  let busy = false;
  let awaiting;
  let profiles = [];
  let scanning = null;
  let scanState = 'idle';
  let transfer = null;
  let choice = null;

  const sameWindow = (candidate) => candidate && candidate === window && !candidate.isDestroyed();
  const slot = () => isCurrentDocument(activeDocument, options.page()) ? activeDocument : null;

  function snapshot() {
    const vault = options.vault.status();
    const view = { panel, vaultExists: vault.exists };
    if (panel === 'downloads') return { ...view, downloads: options.downloads.list() };
    if (panel === 'history') return { ...view, history: options.history() };
    if (panel === 'import') return { ...view, profiles, scanState, transfer, choice };
    if (panel === 'fill') {
      const target = slot();
      return { ...view, vault, origin: target?.origin, accounts: target && vault.unlocked ? options.vault.accounts(target.origin) : [] };
    }
    return { ...view, vault, accounts: vault.unlocked ? options.vault.accounts() : [] };
  }

  function publish() {
    if (sameWindow(window) && window.webContents.getURL() === toolsUi) {
      window.webContents.send('nivo:tools-update', snapshot());
    }
  }

  function refreshProfiles() {
    if (scanning) return scanning;
    scanState = 'loading';
    publish();
    scanning = options.profiles.list().then((items) => { profiles = items; scanState = 'ready'; },
      () => { profiles = []; scanState = 'error'; }).finally(() => { scanning = null; publish(); });
    return scanning;
  }

  async function show(kind, preferred = null) {
    const parent = options.parent();
    if (!parent || parent.isDestroyed()) return null;
    panel = kind;
    if (kind === 'import') { choice = preferred; transfer = null; }
    activeDocument = kind === 'fill' ? documentFor(options.page()) : null;
    if (!sameWindow(window)) {
      const created = new BrowserWindow({ parent, show: false, title: 'Nivo Tools', width: 620, height: 670,
        minWidth: 470, minHeight: 420, backgroundColor: '#1c2030', icon: options.icon, titleBarStyle: 'hidden',
        titleBarOverlay: { color: '#191d2b', symbolColor: '#e1e6fb', height: 46 }, fullscreenable: false,
        webPreferences: { session: options.session, preload: path.join(__dirname, 'preload.cjs'), sandbox: true,
          contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false, devTools: false } });
      window = created;
      protectUi(created.webContents);
      created.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); created.close(); }
      });
      created.on('focus', publish);
      created.on('closed', () => {
        if (window !== created) return;
        window = null;
        ready = null;
        activeDocument = null;
      });
      ready = created.loadURL(toolsUi).catch(() => { if (sameWindow(created)) created.destroy(); });
    }
    const target = window;
    await ready;
    if (!sameWindow(target)) return null;
    target.setContentProtection(['import', 'history', 'logins', 'fill'].includes(panel));
    if (target.isMinimized()) target.restore();
    target.show();
    target.focus();
    publish();
    if (panel === 'import') await refreshProfiles();
    return target;
  }

  async function importProfile(request, target) {
    if (transfer?.working) return;
    const source = profiles.find(({ id }) => id === request?.id);
    if (!source) {
      transfer = { error: 'The selected profile is unavailable. Select a browser and profile.' };
      publish();
      return;
    }
    const types = { bookmarks: source.bookmarks && request.bookmarks === true, history: source.history && request.history === true };
    if (!types.bookmarks && !types.history) return;
    transfer = { working: true };
    publish();
    try {
      const records = await options.profiles.import({ id: source.id, ...types });
      if (!sameWindow(target) || panel !== 'import') return;
      if (!records) throw new Error();
      const requested = ['bookmarks', 'history'].filter((type) => types[type]);
      const imported = options.saveImported(records);
      if (!imported) {
        transfer = { error: 'Nivo could not save the imported data to its protected profile.' };
        return;
      }
      const completed = requested.filter((type) => !records.incomplete.includes(type));
      const counts = completed.map((type) => type === 'bookmarks' ? `${imported.bookmarks} bookmarks added` : `${imported.history} history entries added`);
      const note = records.incomplete.length ? `Close ${source.browser} and retry to read ${records.incomplete.join(' and ')}.` : '';
      transfer = { message: counts.length ? counts.join(' · ') + '.' : '', error: note };
    } catch {
      if (sameWindow(target)) transfer = { error: `Close ${source.browser} and try the import again.` };
    } finally { if (transfer?.working) transfer = null; publish(); }
  }

  async function setupImport(preferred, automatic) {
    const target = await show('import', preferred);
    if (automatic && sameWindow(target) && panel === 'import' && !busy) {
      busy = true;
      try { await importProfile(preferred, target); }
      finally { busy = false; }
    }
  }

  function fill(token, id) {
    if (awaiting || !isCurrentDocument(token, options.page())) return Promise.resolve(false);
    const login = options.vault.login(id, token.origin);
    if (!login) return Promise.resolve(false);
    return new Promise((resolve) => {
      const request = randomUUID();
      const timer = setTimeout(() => finish(false), 1400);
      function finish(filled) {
        clearTimeout(timer);
        awaiting = null;
        resolve(filled);
      }
      awaiting = { request, token, finish };
      try { token.frame.send('nivo:fill-login', { id: request, origin: token.origin, username: login.username, password: login.password }); }
      catch { finish(false); }
    });
  }

  ipcMain.on('nivo:fill-result', (event, id, filled) => {
    if (!awaiting || awaiting.request !== id || awaiting.token.frame !== event.senderFrame ||
        awaiting.token.page.contents !== event.sender) return;
    awaiting.finish(filled === true && isCurrentDocument(awaiting.token, options.page()));
  });
  ipcMain.handle('nivo:tools-read', (event) => isUi(event, window, toolsUi) ? snapshot() : null);
  ipcMain.handle('nivo:tools-act', async (event, action, value) => {
    const target = window;
    if (!isUi(event, target, toolsUi) || typeof action !== 'string') return null;
    if (action === 'panel' && panels.includes(value)) {
      if (!busy && (value !== 'logins' || options.vault.status().exists)) await show(value);
      return {};
    }
    if (action === 'folder' && panel === 'downloads') { await shell.openPath(options.folder); return {}; }
    if (action.startsWith('download-') && panel === 'downloads' && typeof value === 'string') {
      options.downloads.control(action.slice('download-'.length), value);
      return {};
    }
    if (action === 'saved-open' && panel === 'history' && typeof value === 'string') {
      if (options.history().some((entry) => entry.url === value)) { target.close(); options.navigate(value); }
      return {};
    }
    if (busy) return { error: 'Finish the current operation first.' };
    busy = true;
    try {
      if (action === 'refresh-profiles' && panel === 'import') { await refreshProfiles(); return {}; }
      if (action === 'import-profile' && panel === 'import') { await importProfile(value, target); return {}; }
      if (action === 'vault-lock' && ['logins', 'fill'].includes(panel)) { options.vault.lock(); return {}; }
      if (action === 'vault-unlock' && ['logins', 'fill'].includes(panel)) {
        const unlocked = await options.vault.unlock(value);
        if (!sameWindow(target) && unlocked) options.vault.lock();
        return unlocked ? {} : { error: 'Could not unlock. Check your passphrase and try again in a moment.' };
      }
      if (action === 'vault-remove' && panel === 'logins' && typeof value === 'string') {
        if (!options.vault.accounts().some((account) => account.id === value)) return {};
        const decision = await dialog.showMessageBox(target, { type: 'warning', title: 'Remove saved login',
          message: 'Remove this login from Nivo?', buttons: ['Keep login', 'Remove'], defaultId: 0, cancelId: 0 });
        if (decision.response === 1 && sameWindow(target) && options.vault.remove(value)) return { message: 'Login removed.' };
        return {};
      }
      if (action === 'fill' && panel === 'fill' && typeof value === 'string') {
        const token = slot();
        if (!token) return { error: 'The active page changed. Open Fill saved login again.' };
        if (!await fill(token, value)) return { error: 'Open a compatible sign-in form on this site, then try again.' };
        if (sameWindow(target)) target.close();
        if (isCurrentDocument(token, options.page())) token.page.contents.focus();
      }
      return {};
    } catch {
      return { error: 'Nivo could not complete this operation.' };
    } finally { busy = false; publish(); }
  });

  return { show, setupImport, publish,
    downloadsChanged: () => { if (panel === 'downloads') publish(); },
    close: () => { if (sameWindow(window)) window.destroy(); },
    ...(options.testing ? { testFill: fill } : {})
  };
}

module.exports = { createTools };
