'use strict';

const $ = (id) => document.getElementById(id);
const api = window.nivoTools;
const notice = $('tool-message');
const downloadRows = new Map();
let current;
let historyCount = 60;
let accountCount = 35;
let pending = false;
let renderedProfiles;
let lastPreferred;
const dateLabel = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });

function node(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(label, action, value, className = 'button mini') {
  const control = node('button', className, label);
  control.type = 'button';
  control.addEventListener('click', () => act(action, value));
  return control;
}

function message(text, error = false) {
  notice.hidden = !text;
  notice.classList.toggle('error', error);
  notice.textContent = text || '';
}

async function act(action, value) {
  if (pending) return;
  const long = ['refresh-profiles', 'import-profile', 'vault-unlock', 'vault-remove', 'fill'].includes(action);
  pending = long;
  if (long) $('tool-content').setAttribute('aria-busy', 'true');
  message();
  try {
    const reply = await api.act(action, value);
    if (reply?.error || reply?.message) message(reply.error || reply.message, Boolean(reply.error));
  } catch { message('Nivo could not complete this operation.', true); }
  finally { pending = false; $('tool-content').removeAttribute('aria-busy'); }
}

function readableSize(value) {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return Math.floor(value) + ' B';
  const index = Math.min(3, Math.floor(Math.log(value) / Math.log(1024)));
  return (value / (1024 ** index)).toFixed(index === 1 ? 0 : 1) + ' ' + ['B', 'KB', 'MB', 'GB'][index];
}

function downloadRow(item) {
  const wrapper = node('article', 'card download-card');
  const mark = node('div', 'file-mark');
  mark.setAttribute('aria-hidden', 'true');
  const content = node('div', 'download-content');
  const top = node('div', 'download-head');
  const name = node('span', 'download-name');
  const state = node('span', 'download-state');
  const details = node('p', 'download-details');
  const meter = node('progress', '');
  meter.setAttribute('aria-label', 'Download progress');
  const controls = node('div', 'button-row');
  top.append(name, state);
  content.append(top, details, meter, controls);
  wrapper.append(mark, content);
  wrapper.dataset.download = item.id;
  return { wrapper, mark, name, state, details, meter, controls, signature: null };
}

function renderDownloads(items) {
  const list = $('download-list');
  const active = items.filter((item) => item.active).length;
  $('download-summary').textContent = active ? `${active} in progress · ${items.length} this session` : `${items.length} this session`;
  $('download-empty').hidden = Boolean(items.length);
  const present = new Set(items.map((item) => item.id));
  for (const [id, row] of downloadRows) {
    if (present.has(id)) continue;
    row.wrapper.remove();
    downloadRows.delete(id);
  }
  items.forEach((item, index) => {
    let row = downloadRows.get(item.id);
    if (!row) { row = downloadRow(item); downloadRows.set(item.id, row); }
    if (list.children[index] !== row.wrapper) list.insertBefore(row.wrapper, list.children[index] || null);
    row.name.textContent = item.name;
    row.mark.textContent = item.name.match(/\.([a-z0-9]{1,4})$/iu)?.[1].toUpperCase() || '↓';
    row.state.textContent = ({ progressing: 'Downloading', paused: 'Paused', completed: 'Saved',
      cancelled: 'Cancelled', interrupted: 'Interrupted' })[item.state] || 'Waiting';
    const details = [item.site, readableSize(item.received) + (item.active && item.total ? ' / ' + readableSize(item.total) : '')];
    if (item.speed > 0 && item.state === 'progressing') details.push(readableSize(item.speed) + '/s');
    if (item.executable) details.push('Can run code');
    row.details.textContent = details.join(' · ');
    row.meter.hidden = !item.active;
    if (item.total > 0) { row.meter.max = item.total; row.meter.value = item.received; }
    else row.meter.removeAttribute('value');
    const signature = [item.state, item.active, item.canShow, item.canResume].join();
    if (signature === row.signature) return;
    row.signature = signature;
    const controls = [];
    if (item.active && item.state === 'progressing') controls.push(button('Pause', 'download-pause', item.id));
    if (item.active && ['paused', 'interrupted'].includes(item.state) && item.canResume) controls.push(button('Resume', 'download-resume', item.id));
    if (item.active) controls.push(button('Cancel', 'download-cancel', item.id));
    if (item.canShow) controls.push(button('Show in folder', 'download-show', item.id));
    row.controls.replaceChildren(...controls);
  });
}

function renderHistory(entries) {
  const phrase = $('find-history').value.trim().toLowerCase();
  const matches = entries.filter((item) => [item.title, item.url].some((text) => text.toLowerCase().includes(phrase)));
  $('history-count').textContent = phrase ? `${matches.length} of ${entries.length}` : `${entries.length} imported`;
  const rows = matches.slice(0, historyCount).map((item) => {
    const row = button('', 'saved-open', item.url, 'saved-bookmark');
    const text = node('span', 'account-text');
    const caption = [new URL(item.url).hostname, dateLabel.format(item.time)].join(' · ');
    text.append(node('strong', '', item.title), node('span', '', caption));
    row.append(text);
    return row;
  });
  $('history-list').replaceChildren(...rows);
  $('more-history').hidden = historyCount >= matches.length;
}

function accountRow(account, fill) {
  const row = node('div', 'account');
  const text = node('span', 'account-text');
  text.append(node('strong', '', account.username || 'Saved login'), node('span', '', new URL(account.origin).host));
  row.append(text, fill ? button('Fill', 'fill', account.id, 'button primary mini') : button('Remove', 'vault-remove', account.id));
  return row;
}

function renderAccounts(entries) {
  const phrase = $('find-login').value.trim().toLowerCase();
  const matches = entries.filter((item) => item.username.toLowerCase().includes(phrase) || item.origin.toLowerCase().includes(phrase));
  const rows = matches.slice(0, accountCount).map((item) => accountRow(item, false));
  if (!rows.length) rows.push(node('p', '', phrase ? 'No matching logins.' : 'The vault is empty.'));
  $('managed-accounts').replaceChildren(...rows);
  $('more-logins').hidden = accountCount >= matches.length;
}

function renderLogins(state) {
  const { available, exists, unlocked } = state.vault;
  $('vault-unavailable').hidden = available;
  $('vault-indicator').hidden = !exists;
  $('vault-indicator').textContent = unlocked ? 'Unlocked' : 'Locked';
  $('unlock-logins').hidden = !available || !exists || unlocked;
  $('vault-open').hidden = !available || !exists || !unlocked;
  if (unlocked) renderAccounts(state.accounts);
  else $('managed-accounts').replaceChildren();
}

const source = $('profile-source');
const profileBookmarks = $('profile-bookmarks');
const profileHistory = $('profile-history');
function syncProfileFields(state, reset = false) {
  const profile = state.profiles.find((item) => item.id === source.value);
  const disabled = state.scanState !== 'ready' || state.transfer?.working === true;
  $('profile-types').disabled = disabled || !profile;
  profileBookmarks.disabled = !profile?.bookmarks;
  profileHistory.disabled = !profile?.history;
  if (reset) {
    const preferred = state.choice?.id === profile?.id ? state.choice : null;
    profileBookmarks.checked = Boolean(profile?.bookmarks && (!preferred || preferred.bookmarks));
    profileHistory.checked = Boolean(profile?.history && (!preferred || preferred.history));
  }
  $('profile-import').disabled = disabled || !profile || !(profileBookmarks.checked || profileHistory.checked);
}

function renderImport(state) {
  const stamp = JSON.stringify([state.choice, state.profiles]);
  const refresh = stamp !== renderedProfiles;
  if (refresh) {
    const preferred = state.choice?.id;
    const selected = preferred && preferred !== lastPreferred ? preferred : source.value || preferred;
    const empty = node('option', '', 'Select a browser and profile');
    empty.value = '';
    source.replaceChildren(empty, ...state.profiles.map((profile) => {
      const option = node('option', '', `${profile.browser} — ${profile.name}`);
      option.value = profile.id;
      return option;
    }));
    source.value = state.profiles.some((profile) => profile.id === selected) ? selected : '';
    renderedProfiles = stamp;
    lastPreferred = preferred;
  }
  const scanning = state.scanState === 'loading';
  const working = state.transfer?.working === true;
  source.disabled = scanning || working || !state.profiles.length;
  $('refresh-profiles').disabled = scanning || working;
  const status = $('profile-status');
  status.textContent = working ? 'Importing from the selected profile…' : scanning ? 'Finding browser profiles…'
    : state.scanState === 'error' ? 'Could not list browser profiles. Try refreshing.'
      : state.scanState === 'ready' && !state.profiles.length ? 'No supported profiles found on this PC.' : '';
  status.hidden = !status.textContent;
  const result = $('profile-result');
  result.textContent = [state.transfer?.message, state.transfer?.error].filter(Boolean).join(' ');
  result.hidden = !result.textContent;
  result.classList.toggle('error', Boolean(state.transfer?.error));
  syncProfileFields(state, refresh);
}

function renderFill(state) {
  const { available, exists, unlocked } = state.vault;
  $('fill-origin').textContent = state.origin || '';
  $('unlock-fill').hidden = !state.origin || !available || !exists || unlocked;
  $('fill-status').textContent = !state.origin ? 'Switch to the sign-in page, then open Fill saved login from the Nivo menu.'
    : !available ? 'Windows encryption is unavailable.' : !exists ? 'There are no previously saved logins.'
      : !unlocked ? 'Unlock the vault to see logins for this site.'
        : state.accounts.length ? 'Choose the account to fill on this site.' : 'No saved logins for this site.';
  $('fill-accounts').replaceChildren(...state.accounts.map((account) => accountRow(account, true)));
}

function render(snapshot) {
  if (!snapshot) return;
  if (snapshot.panel !== current?.panel) {
    message();
    document.querySelector('.tool-content').scrollTop = 0;
    document.querySelectorAll('input[type="password"]').forEach((input) => { input.value = ''; });
    if (snapshot.panel === 'import') { renderedProfiles = lastPreferred = null; source.value = ''; }
  }
  current = snapshot;
  for (const panel of document.querySelectorAll('main > section')) panel.hidden = panel.id !== snapshot.panel;
  for (const control of document.querySelectorAll('[data-panel]')) {
    if (control.dataset.panel === 'logins') control.hidden = !snapshot.vaultExists;
    if (control.dataset.panel === snapshot.panel) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }
  if (snapshot.panel === 'downloads') renderDownloads(snapshot.downloads);
  if (snapshot.panel === 'history') renderHistory(snapshot.history);
  if (snapshot.panel === 'import') renderImport(snapshot);
  if (snapshot.panel === 'logins') renderLogins(snapshot);
  if (snapshot.panel === 'fill') renderFill(snapshot);
}

for (const control of document.querySelectorAll('[data-panel]')) control.addEventListener('click', () => act('panel', control.dataset.panel));
$('open-folder').addEventListener('click', () => act('folder'));
$('refresh-profiles').addEventListener('click', () => act('refresh-profiles'));
source.addEventListener('change', () => syncProfileFields(current, true));
profileBookmarks.addEventListener('change', () => syncProfileFields(current));
profileHistory.addEventListener('change', () => syncProfileFields(current));
$('import-profile-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!$('profile-import').disabled) act('import-profile', { id: source.value, bookmarks: profileBookmarks.checked, history: profileHistory.checked });
});
$('lock-vault').addEventListener('click', () => act('vault-lock'));
$('fill-manage').addEventListener('click', () => act('panel', 'logins'));
$('find-history').addEventListener('input', () => { historyCount = 60; renderHistory(current.history); });
$('more-history').addEventListener('click', () => { historyCount += 60; renderHistory(current.history); });
$('find-login').addEventListener('input', () => { accountCount = 35; renderAccounts(current.accounts); });
$('more-logins').addEventListener('click', () => { accountCount += 35; renderAccounts(current.accounts); });
for (const [form, field] of [['unlock-logins', 'logins-passphrase'], ['unlock-fill', 'fill-passphrase']]) {
  $(form).addEventListener('submit', (event) => {
    event.preventDefault();
    const value = $(field).value;
    event.currentTarget.reset();
    act('vault-unlock', value);
  });
}
api.onUpdate(render);
api.read().then(render).catch(() => message('Nivo could not load this window.', true));
