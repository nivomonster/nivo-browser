'use strict';

const icons = {
  back: '<path d="m11 5-6 5 6 5M5 10h10"/>',
  forward: '<path d="m9 5 6 5-6 5m6-5H5"/>',
  reload: '<path d="M15.3 7.1A6 6 0 1 0 16 12M15.5 3.8v4.1h-4"/>',
  stop: '<path d="M5 5h10v10H5z"/>',
  home: '<path d="m3.5 9.5 6.5-6 6.5 6M5.5 8v8h9V8"/>',
  sidebar: '<rect x="2.8" y="4" width="14.4" height="12" rx="2"/><path d="M8 4v12M5 7h1M5 10h1"/>',
  search: '<circle cx="8.4" cy="8.4" r="4.7"/><path d="m11.8 11.8 3.8 3.8"/>',
  tab: '<rect x="3.3" y="4" width="13.4" height="12" rx="2.2"/><path d="M3.3 7h13.4"/>',
  restore: '<path d="M5 7a6 6 0 1 1-.4 5.4M5 3.5v4.1h4.1"/>',
  history: '<circle cx="10" cy="10" r="6.7"/><path d="M10 6.3V10l2.4 1.7"/>',
  import: '<path d="M10.8 4.2h4.5a1 1 0 0 1 1 1v9.6a1 1 0 0 1-1 1h-4.5M3.7 10h8.7m-3-3 3 3-3 3"/>',
  lock: '<rect x="4.8" y="8.7" width="10.4" height="7.6" rx="1.7"/><path d="M7 8.7V6.5a3 3 0 0 1 6 0v2.2m-3 3.4v1.1"/>',
  key: '<circle cx="12.8" cy="7.2" r="3.9"/><path d="m10 10-6.3 6.3m0 0H6v-2.2h2.2v-2.2"/>',
  settings: '<path d="m8.5 3.2-.5 1.7-1.3.8L5 5.2 3.5 7.7l1.2 1.2v2.2l-1.2 1.2L5 14.8l1.7-.5 1.3.8.5 1.7h3l.5-1.7 1.3-.8 1.7.5 1.5-2.5-1.2-1.2V8.9l1.2-1.2L15 5.2l-1.7.5-1.3-.8-.5-1.7Z"/><circle cx="10" cy="10" r="2.35"/>',
  memory: '<rect x="4.8" y="4.8" width="10.4" height="10.4" rx="1.6"/><rect x="7.6" y="7.6" width="4.8" height="4.8" rx=".7"/><path d="M8 2.8v2m4-2v2m-4 10.4v2m4-2v2M2.8 8h2m-2 4h2m10.4-4h2m-2 4h2"/>',
  info: '<circle cx="10" cy="10" r="6.6"/><path d="M10 9.5v3.8M10 6.5v.2"/>',
  appearance: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="m7 13 5-6m-.6 6 4-4"/>',
  folder: '<path d="M3.1 6a1.2 1.2 0 0 1 1.2-1.2h3.6L9.6 6.5h6.1a1.2 1.2 0 0 1 1.2 1.2v6.2a1.2 1.2 0 0 1-1.2 1.2H4.3a1.2 1.2 0 0 1-1.2-1.2Z"/>',
  chevron: '<path d="m8 5 5 5-5 5"/>',
  shield: '<path d="m10 2.8 5.9 2.35v4.2c0 3-2.4 5.7-5.9 7.6-3.5-1.9-5.9-4.6-5.9-7.6v-4.2z"/><path d="m7.1 9.5 1.9 2 3.8-4"/>',
  shieldOff: '<path d="m10 2.8 5.9 2.35v4.2c0 3-2.4 5.7-5.9 7.6-3.5-1.9-5.9-4.6-5.9-7.6v-4.2z"/>',
  download: '<path d="M10 3.5v8m-3.3-3.2 3.3 3.4 3.3-3.4M4.5 13v3h11v-3"/>',
  plus: '<path d="M10 4.5v11m-5.5-5.5h11"/>',
  cross: '<path d="m5.7 5.7 8.6 8.6m0-8.6-8.6 8.6"/>',
  globe: '<circle cx="10" cy="10" r="6.4"/><ellipse cx="10" cy="10" rx="3" ry="6.4"/><path d="M3.6 10h12.8"/>',
  more: '<circle cx="4.8" cy="10" r="1"/><circle cx="10" cy="10" r="1"/><circle cx="15.2" cy="10" r="1"/>',
  arrow: '<path d="M5 10h10m-4-4 4 4-4 4"/>',
  sparkles: '<path d="M9 2.5 10.6 7.3 15.5 9 10.6 10.6 9 15.5 7.3 10.6 2.5 9 7.3 7.3 9 2.5ZM15.7 12.9v4.7m-2.35-2.35h4.7"/>',
  moon: '<path d="M15.9 12.1a6.3 6.3 0 0 1-8.2-8.2 6.5 6.5 0 1 0 8.2 8.2Z"/>',
  playing: '<path d="M4.5 8H7l3.5-3v10L7 12H4.5Zm8.6-1.1a4.6 4.6 0 0 1 0 6.2m2-8.7a7.6 7.6 0 0 1 0 11.2"/>'
};

function icon(name) {
  return '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[name] + '</svg>';
}

const byId = (name) => document.getElementById(name);
const address = byId('address');
const search = byId('search');
const tabs = byId('tab-list');
const settings = byId('settings-page');
const settingsPanels = [...settings.querySelectorAll('[data-settings-panel]')];
const settingsNav = [...settings.querySelectorAll('.settings-nav button')];
const memoryDialog = byId('memory-dialog');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let active;
let lastTabs;
let sidebarCollapsed;
let sidebarEffect;
let pageEffect;
let drawnResults;
let drawnAnswer;
let drawnShortcut;
let lastQuery;
let menuTrigger;
let settingsSection;
let drawnLoading;
let drawnProtection;

for (const node of document.querySelectorAll('[data-icon]')) node.innerHTML = icon(node.dataset.icon);

const languages = globalThis.NivoLanguages;
const languageNodes = [];
const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
while (walker.nextNode()) {
  const node = walker.currentNode;
  if (node.textContent.trim()) languageNodes.push([node, node.textContent]);
}
const languageAttributes = [];
for (const element of document.querySelectorAll('[title], [aria-label], [placeholder]')) {
  for (const attribute of ['title', 'aria-label', 'placeholder']) {
    if (element.hasAttribute(attribute)) languageAttributes.push([element, attribute, element.getAttribute(attribute)]);
  }
}

let uiLocale;
const tr = (source) => languages.text(uiLocale, source);

function translateUi(locale) {
  if (uiLocale === locale) return;
  uiLocale = locale;
  document.documentElement.lang = locale;
  for (const [node, original] of languageNodes) node.textContent = original.replace(original.trim(), tr(original.trim()));
  for (const [element, attribute, original] of languageAttributes) {
    const names = original.match(/^(.*?)( \(.*\))?$/u);
    const value = tr(names[1]) + (names[2] || '');
    if (languages.hasTranslation(names[1])) element.setAttribute(attribute, value);
  }
  lastTabs = undefined;
  sidebarCollapsed = undefined;
}

function addOption(id, value, label) {
  byId(id).add(new Option(label, value));
}
function languageName(locale) {
  const name = new Intl.DisplayNames(locale, { type: 'language' }).of(locale);
  return name === locale ? languages.webLabels[locale] || new Intl.DisplayNames('en', { type: 'language' }).of(locale) : name;
}
function populateLanguageOptions() {
  if (byId('ui-language').options.length) return;
  for (const locale of languages.uiLocales) addOption('ui-language', locale, languageName(locale));
  for (const locale of languages.webLocales) addOption('website-language', locale, languageName(locale));
}
for (const zoom of languages.zoomLevels) addOption('website-zoom', zoom, zoom + '%');
for (const id of ['ui-font', 'theme-tint', 'ui-language', 'website-language', 'website-zoom']) {
  byId(id).addEventListener('change', (event) => act(id, id === 'website-zoom' ? Number(event.target.value) : event.target.value));
}

function act(action, value) {
  window.nivo.act(action, value).catch(() => {});
}

function menuItems(trigger) {
  return [...byId(trigger.dataset.menu).querySelectorAll('button:not(:disabled):not([hidden])')];
}

function closeMenu(restoreFocus = false) {
  if (!menuTrigger) return;
  const trigger = menuTrigger;
  menuTrigger = undefined;
  byId(trigger.dataset.menu).hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  if (restoreFocus && !sidebarCollapsed) trigger.focus({ preventScroll: true });
}

function updateShieldCount(state) {
  byId('shield-count').textContent = state.filterAvailable
    ? `${state.blockedRequests} requests blocked this session` : 'The filter lists could not load';
}

function updateSavedLogins(state) {
  if (typeof state.savedLogins !== 'boolean') return;
  for (const row of document.querySelectorAll('[data-saved-logins]')) row.hidden = !state.savedLogins;
}

function openMenu(trigger, last = false) {
  if (sidebarCollapsed) return;
  closeMenu();
  menuTrigger = trigger;
  byId(trigger.dataset.menu).hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
  const items = menuItems(trigger);
  (last ? items.at(-1) : items[0])?.focus();
  window.nivo.read().then((state) => {
    if (!state || menuTrigger !== trigger) return;
    if (trigger.id === 'shield') updateShieldCount(state);
    else updateSavedLogins(state);
  }).catch(() => {});
}

for (const trigger of document.querySelectorAll('[data-menu]')) {
  trigger.addEventListener('click', () => {
    if (menuTrigger === trigger) closeMenu(true);
    else openMenu(trigger);
  });
  trigger.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    openMenu(trigger, event.key === 'ArrowUp');
  });
}

document.addEventListener('pointerdown', (event) => {
  if (menuTrigger && !menuTrigger.contains(event.target) && !byId(menuTrigger.dataset.menu).contains(event.target)) closeMenu();
});
window.addEventListener('blur', () => closeMenu());
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || memoryDialog.open) return;
  if (menuTrigger) {
    if (event.key === 'Tab') { closeMenu(true); return; }
    if (event.key === 'Escape') { event.preventDefault(); closeMenu(true); return; }
    const items = menuItems(menuTrigger);
    const index = items.indexOf(document.activeElement);
    const next = { Home: 0, End: items.length - 1, ArrowDown: (index + 1) % items.length,
      ArrowUp: (index < 0 ? items.length - 1 : (index + items.length - 1) % items.length) }[event.key];
    if (next !== undefined) { event.preventDefault(); items[next]?.focus(); }
  } else if (event.key === 'Escape' && settingsSection) {
    event.preventDefault();
    act('close-settings');
  }
});

memoryDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  act('close-memory');
});
memoryDialog.addEventListener('click', (event) => {
  if (event.target === memoryDialog) act('close-memory');
});

function settingSwitch(id, checked, available = true) {
  const button = byId(id);
  button.setAttribute('aria-checked', String(checked));
  button.disabled = !available;
}

function renderSettings(state) {
  if (settingsSection !== state.settingsSection) {
    const wasOpen = Boolean(settingsSection);
    const restoreFocus = document.hasFocus() && settings.contains(document.activeElement);
    settingsSection = state.settingsSection;
    settings.hidden = !settingsSection;
    if (settingsSection) {
      for (const panel of settingsPanels) panel.hidden = panel.dataset.settingsPanel !== settingsSection;
      for (const button of settingsNav) {
        if (button.dataset.value === settingsSection) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      }
      settings.scrollTop = 0;
      if (!wasOpen) byId('close-settings').focus({ preventScroll: true });
    } else if (restoreFocus) {
      byId(sidebarCollapsed ? 'sidebar-toggle' : 'main-menu-button').focus({ preventScroll: true });
    }
  }
  if (!settingsSection) return;
  if (settingsSection === 'languages') {
    populateLanguageOptions();
    byId('ui-language').value = state.uiLanguage;
    byId('website-language').value = state.websiteLanguage;
  }
  byId('website-zoom').value = String(state.websiteZoom);
  settingSwitch('site-popups', state.sitePopups);
  settingSwitch('setting-glass', state.glass, state.glassAvailable);
  byId('theme-tint').value = state.tint;
  byId('ui-font').value = state.uiFont;
  byId('remove-wallpaper').hidden = !state.wallpaper;
  settingSwitch('setting-sidebar', !state.sidebarCollapsed);
  settingSwitch('setting-blocking', state.blocking, state.filterAvailable);
  settingSwitch('setting-answers', state.aiAnswers, state.answersAvailable);
  byId('glass-detail').textContent = tr(state.glassAvailable ? 'Use Windows acrylic on the browser frame.' : 'Requires Windows 11 version 22H2 or later.');
  byId('blocking-detail').textContent = tr(state.filterAvailable ? 'Use Nivo Shield to block ads and known tracking requests.' : 'The filter lists could not load.');
  byId('answers-detail').textContent = tr(state.answersAvailable ? 'Show an answer above Nivo Search results when available.' : 'The local answer model is unavailable.');
  byId('settings-version').textContent = tr('Version') + ' ' + state.version;
  byId('settings-engine').textContent = 'Chromium ' + state.chromium;
}

function renderMemory(state) {
  if (!state.memoryPanel) {
    if (memoryDialog.open) memoryDialog.close();
    return;
  }
  const { mib, private: privateRam } = state.memoryPanel;
  const measured = Number.isInteger(mib);
  const lines = {
    'memory-kind': measured ? (privateRam ? 'RAM used by Nivo' : 'Windows working set') : 'Measuring RAM…',
    'memory-value': measured ? String(mib) : '',
    'memory-sleeping': String(state.sleeping),
    'memory-playing': String(state.playing),
    'memory-unloaded': String(state.unloaded)
  };
  for (const [id, value] of Object.entries(lines)) {
    const node = byId(id);
    if (node.textContent !== value) node.textContent = value;
  }
  byId('memory-amount').hidden = !measured;
  if (!memoryDialog.open) {
    closeMenu();
    memoryDialog.showModal();
  }
}

function focusAddress() {
  address.focus();
  address.select();
}

const drawnTabs = new WeakMap();

function drawTabs(state) {
  const signature = JSON.stringify([state.active, state.tabs]);
  if (signature === lastTabs) return;
  const animateNew = Boolean(lastTabs) && !reduceMotion.matches;
  lastTabs = signature;
  const remaining = new Map([...tabs.children].map((row) => [row.dataset.tabId, row]));
  for (const [index, item] of state.tabs.entries()) {
    const existing = remaining.get(item.id);
    const row = existing || createTabRow(item.id);
    remaining.delete(item.id);
    const [select, close] = row.children;
    const [symbol, name, indicator] = select.children;
    const selected = item.id === state.active;
    const before = drawnTabs.get(row);
    if (!before || before.selected !== selected) {
      row.classList.toggle('active', selected);
      if (selected) select.setAttribute('aria-current', 'page');
      else select.removeAttribute('aria-current');
    }
    if (!before || before.title !== item.title) {
      name.textContent = item.title;
      close.title = 'Close ' + item.title;
      close.setAttribute('aria-label', close.title);
    }
    const symbolName = item.search ? 'search' : item.url ? 'globe' : 'home';
    if (before?.symbolName !== symbolName) symbol.innerHTML = icon(symbolName);
    if (!before || before.activity !== item.activity) {
      indicator.hidden = !item.activity;
      if (item.activity) {
        indicator.innerHTML = icon(item.activity === 'playing' ? 'playing' : 'moon');
        indicator.setAttribute('aria-label', item.activity);
      }
    }
    if (!before || before.url !== item.url || before.activity !== item.activity || before.title !== item.title) {
      select.title = item.url ? item.title + (item.activity ? ' · ' + item.activity : '') + '\n' + item.url : 'New tab';
    }
    if (!before || before.selected !== selected || before.symbolName !== symbolName ||
        before.title !== item.title || before.activity !== item.activity || before.url !== item.url) {
      drawnTabs.set(row, { selected, symbolName, title: item.title, activity: item.activity, url: item.url });
    }
    if (tabs.children[index] !== row) tabs.insertBefore(row, tabs.children[index] || null);
    if (!existing && animateNew) row.animate([{ opacity: 0, transform: 'translateX(-8px) scale(.98)' },
      { opacity: 1, transform: 'translateX(0) scale(1)' }], { duration: 175, easing: 'ease-out' });
  }
  for (const row of remaining.values()) row.remove();
}

function createTabRow(id) {
  const row = document.createElement('div');
  row.className = 'tab';
  row.dataset.tabId = id;
  const select = document.createElement('button');
  select.type = 'button';
  select.className = 'tab-activate';
  for (const className of ['tab-icon', 'tab-text', 'tab-activity']) {
    const span = document.createElement('span');
    span.className = className;
    select.append(span);
  }
  select.addEventListener('click', () => act('select-tab', id));
  select.addEventListener('auxclick', (event) => { if (event.button === 1) act('close-tab', id); });
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'tab-close';
  close.innerHTML = icon('cross');
  close.addEventListener('click', () => act('close-tab', id));
  row.append(select, close);
  return row;
}

function applyViewport(position) {
  if (!position) return;
  document.body.style.setProperty('--surface-left', position.x + 'px');
  document.body.style.setProperty('--surface-top', position.y + 'px');
}

function renderSidebar(collapsed) {
  if (sidebarCollapsed === collapsed) return;
  const animate = sidebarCollapsed !== undefined && !reduceMotion.matches;
  sidebarCollapsed = collapsed;
  const panel = byId('sidebar-panel');
  const opacity = panel.hidden ? 0 : Number(getComputedStyle(panel).opacity);
  sidebarEffect?.cancel();
  document.body.classList.toggle('sidebar-hidden', collapsed);
  panel.inert = collapsed;
  panel.classList.toggle('sidebar-leaving', animate && collapsed);
  panel.hidden = collapsed && !animate;
  if (!animate) return;
  const effect = panel.animate([{ opacity, transform: `translateX(${opacity < 1 ? -9 : 0}px)` },
    { opacity: collapsed ? 0 : 1, transform: `translateX(${collapsed ? -12 : 0}px)` }],
  { duration: 170, easing: 'ease-out' });
  sidebarEffect = effect;
  effect.finished.then(() => {
    if (sidebarEffect !== effect) return;
    panel.hidden = collapsed;
    panel.classList.remove('sidebar-leaving');
  }).catch(() => {});
}

function openResult(url, mode) {
  act('open-search-result', { url, mode });
}

function bindResultLink(anchor, url) {
  anchor.href = url;
  anchor.addEventListener('click', (event) => {
    event.preventDefault();
    openResult(url, event.shiftKey ? 'foreground' : event.ctrlKey || event.metaKey ? 'background' : 'current');
  });
  anchor.addEventListener('auxclick', (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    openResult(url, 'background');
  });
}

function resultText(className, text) {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

function suggestSites(input) {
  const list = document.createElement('div');
  list.id = input.id + '-suggestions';
  list.className = 'suggestions';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Popular sites');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.form.append(list);
  let sites = [];
  let selected = -1;

  function choose(index) {
    const site = sites[index];
    if (!site) return;
    input.blur();
    openResult(site.url, 'current');
  }

  function select(index) {
    selected = index;
    for (const [position, row] of Array.from(list.children).entries()) {
      row.setAttribute('aria-selected', String(position === index));
    }
    if (index < 0) input.removeAttribute('aria-activedescendant');
    else input.setAttribute('aria-activedescendant', list.children[index].id);
  }

  function display(matches) {
    sites = matches;
    list.hidden = !sites.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    list.replaceChildren(...sites.map((site, index) => {
      const row = document.createElement('button');
      row.id = list.id + '-' + index;
      row.type = 'button';
      row.tabIndex = -1;
      row.setAttribute('role', 'option');
      row.append(resultText('suggestion-mark', site.mark), resultText('suggestion-title', site.title),
        resultText('suggestion-host', new URL(site.url).hostname.replace(/^www\./u, '')));
      row.addEventListener('mousedown', (event) => event.preventDefault());
      row.addEventListener('click', () => choose(index));
      return row;
    }));
    select(-1);
  }

  const refresh = () => display(window.nivoCatalog.popularSites(input.value, 5));
  const close = () => display([]);
  input.addEventListener('input', refresh);
  input.addEventListener('blur', close);
  input.form.addEventListener('submit', close);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (list.hidden && event.key === 'ArrowDown') refresh();
    if (list.hidden) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      event.preventDefault();
      select((selected < 0 && direction < 0 ? sites.length - 1 : selected + direction + sites.length) % sites.length);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter' && selected >= 0) {
      event.preventDefault();
      choose(selected);
    }
  });
  close();
}

function renderShortcut(item) {
  if ((item?.title || null) === drawnShortcut) return;
  drawnShortcut = item?.title || null;
  const section = byId('direct-site');
  section.replaceChildren();
  section.hidden = !item;
  if (!item) return;
  const link = document.createElement('a');
  link.className = 'direct-link';
  bindResultLink(link, item.url);
  const mark = resultText('direct-icon', item.icon ? '' : item.mark);
  mark.setAttribute('aria-hidden', 'true');
  if (item.icon) {
    const image = document.createElement('img');
    image.src = item.icon;
    image.alt = '';
    image.width = 24;
    image.height = 24;
    mark.append(image);
  }
  const label = document.createElement('span');
  label.append(resultText('direct-title', item.title), resultText('result-host', new URL(item.url).hostname));
  const visit = resultText('direct-open', 'Open site');
  const arrow = document.createElement('span');
  arrow.innerHTML = icon('arrow');
  visit.append(arrow);
  link.append(mark, label, visit);
  section.append(link);
  if (item.links?.length) {
    const links = document.createElement('nav');
    links.className = 'quick-links';
    links.setAttribute('aria-label', item.title + ' shortcuts');
    for (const { title, url } of item.links) {
      const action = document.createElement('a');
      action.textContent = title;
      bindResultLink(action, url);
      links.append(action);
    }
    section.append(links);
  }
}

function renderResult(item, reference) {
  const link = document.createElement('a');
  link.className = 'result-row';
  bindResultLink(link, item.url);
  const url = new URL(item.url);
  const path = url.pathname.split('/').filter(Boolean).slice(0, 3);
  const site = [url.hostname.replace(/^www\./, ''), ...path].join(' › ');
  const mark = resultText('result-icon', item.mark || (reference ? 'W' : ''));
  mark.setAttribute('aria-hidden', 'true');
  if (!reference && !item.mark) mark.innerHTML = icon('globe');
  const text = document.createElement('span');
  text.className = 'result-copy';
  text.append(resultText('result-host', site), resultText('result-title', item.title));
  if (item.description) text.append(resultText('result-description', item.description));
  link.append(mark, text);
  return link;
}

function renderAnswer(answer) {
  const signature = JSON.stringify(answer);
  if (signature === drawnAnswer) return;
  drawnAnswer = signature;
  const card = byId('ai-answer');
  card.hidden = !answer;
  const text = byId('ai-text');
  const sources = byId('ai-sources');
  sources.replaceChildren();
  if (!answer) { text.replaceChildren(); return; }
  card.dataset.phase = answer.phase;
  byId('ai-heading').textContent = answer.label || 'AI answer';
  byId('ai-progress').hidden = !answer.refining;
  byId('ai-progress').textContent = answer.refining || '';
  const hasText = answer.phase === 'ready' || answer.phase === 'draft' || answer.phase === 'quick';
  sources.hidden = !hasText || !answer.sources?.length;
  if (!hasText) {
    const messages = { collecting: 'Reading web results…', writing: 'Writing an answer…',
      'no-sources': 'No source excerpts are available for this search.', unavailable: 'A sourced answer is unavailable for this search.' };
    text.textContent = messages[answer.phase];
    return;
  }

  const byNumber = new Map(answer.sources.map((item) => [item.number, item]));
  const parts = [];
  let offset = 0;
  for (const match of answer.text.matchAll(/\[(\d+)\]/gu)) {
    const item = byNumber.get(Number(match[1]));
    if (!item) continue;
    parts.push(document.createTextNode(answer.text.slice(offset, match.index)));
    const citation = document.createElement('a');
    citation.className = 'ai-citation';
    citation.textContent = match[0];
    citation.title = item.title;
    citation.setAttribute('aria-label', 'Source ' + item.number + ' · ' + item.title);
    bindResultLink(citation, item.url);
    parts.push(citation);
    offset = match.index + match[0].length;
  }
  parts.push(document.createTextNode(answer.text.slice(offset)));
  text.replaceChildren(...parts);
  for (const item of answer.sources) {
    const link = document.createElement('a');
    link.className = 'ai-source';
    link.title = item.title;
    link.append(resultText('ai-source-number', String(item.number)),
      document.createTextNode(new URL(item.url).hostname.replace(/^www\./, '')));
    bindResultLink(link, item.url);
    sources.append(link);
  }
}

function renderSearch(searchState) {
  if (!searchState) return;
  renderAnswer(searchState.answer);
  const signature = JSON.stringify([searchState.query, searchState.shortcut, searchState.groups, searchState.pending, searchState.unavailable]);
  if (signature === drawnResults) return;
  drawnResults = signature;
  if (lastQuery !== searchState.query) {
    lastQuery = searchState.query;
    byId('query').value = lastQuery;
    byId('results-page').scrollTop = 0;
  }
  renderShortcut(searchState.shortcut);
  const { popular, web, local, reference } = searchState.groups;
  const empty = !searchState.pending && !web.length;
  byId('search-notice').hidden = (!searchState.pending || Boolean(searchState.answer)) && !empty;
  byId('search-actions').hidden = !empty;
  byId('results-status').textContent = searchState.pending ? 'Searching the web…'
    : searchState.unavailable ? 'Web sources are temporarily unavailable.' : empty ? 'No web results for this query.' : '';
  if (empty) {
    const fallback = new URL('https://www.google.com/search');
    fallback.searchParams.set('q', searchState.query);
    fallback.searchParams.set('hl', 'en');
    byId('backup-search').href = fallback.href;
  }

  const groups = [];
  for (const [name, title, items] of [['popular', 'Popular sites', popular], ['web', 'Web results', web],
    ['local', 'Your browser data', local], ['reference', 'Wikipedia', reference]]) {
    if (items.length) {
      const group = document.createElement('section');
      group.className = 'result-group';
      group.dataset.group = name;
      const heading = document.createElement('h3');
      heading.id = 'result-heading-' + name;
      heading.textContent = title;
      group.setAttribute('aria-labelledby', heading.id);
      const list = document.createElement('div');
      list.className = 'result-list';
      list.append(...items.map((item) => renderResult(item, name === 'reference')));
      group.append(heading, list);
      groups.push(group);
    }
  }
  byId('result-groups').replaceChildren(...groups);
}

function render(state) {
  translateUi(state.uiLanguage || 'en');
  const selected = state.tabs.find((item) => item.id === state.active);
  if (!selected) return;
  document.body.classList.toggle('glass', state.glass);
  document.body.dataset.tint = state.tint;
  document.body.dataset.uiFont = state.uiFont;
  applyViewport(state.surfacePosition);
  renderSidebar(state.sidebarCollapsed);
  if (state.sidebarCollapsed) closeMenu();
  byId('menu-reopen').disabled = !state.canReopen;
  updateSavedLogins(state);
  const toggle = byId('sidebar-toggle');
  toggle.setAttribute('aria-expanded', String(!state.sidebarCollapsed));
  const sidebarLabel = state.sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar';
  toggle.setAttribute('aria-label', sidebarLabel);
  toggle.title = sidebarLabel + ' (Ctrl+Shift+B)';
  const switched = Boolean(active && active !== state.active);
  if (active !== state.active || document.activeElement !== address) address.value = selected.url || '';
  byId('connection-warning').hidden = selected.search || !selected.url.startsWith('http:');
  active = state.active;
  byId('back').disabled = !state.back;
  byId('forward').disabled = !state.forward;
  byId('reload').disabled = !selected.url;
  const loading = state.phase === 'loading' || state.pageLoading;
  if (drawnLoading !== loading) {
    drawnLoading = loading;
    const reload = byId('reload');
    reload.innerHTML = icon(loading ? 'stop' : 'reload');
    reload.setAttribute('aria-label', loading ? 'Stop loading' : 'Reload');
    reload.title = loading ? 'Stop loading (Ctrl+R)' : 'Reload (Ctrl+R)';
  }
  if (drawnProtection !== state.blocking) {
    drawnProtection = state.blocking;
    const shield = byId('shield');
    shield.classList.toggle('enabled', state.blocking);
    shield.innerHTML = icon(state.blocking ? 'shield' : 'shieldOff');
  }
  settingSwitch('shield-menu-toggle', state.blocking, state.filterAvailable);
  if (menuTrigger?.id === 'shield') updateShieldCount(state);
  byId('tab-stats').textContent = state.sleeping + ' asleep · ' + state.playing + ' playing';
  const downloads = byId('downloads-button');
  if (state.activeDownloads) downloads.dataset.active = String(state.activeDownloads);
  else delete downloads.dataset.active;
  downloads.setAttribute('aria-label', state.activeDownloads ? `${state.activeDownloads} active downloads` : 'Downloads');
  byId('import-hint').hidden = !state.importHint;
  renderSettings(state);
  byId('start').hidden = Boolean(settingsSection) || state.phase !== 'home';
  wallpaperState = state;
  syncWallpaper();
  byId('status').hidden = Boolean(settingsSection) || (state.phase !== 'loading' && state.phase !== 'error');
  byId('status-title').textContent = state.phase === 'error' ? state.statusTitle : 'Loading page';
  byId('status-detail').hidden = state.phase !== 'error' || !state.statusDetail;
  byId('status-detail').textContent = state.statusDetail || '';
  byId('retry').hidden = state.phase !== 'error';
  byId('results-page').hidden = Boolean(settingsSection) || state.phase !== 'search';
  if (state.phase === 'search') renderSearch(state.queryState);
  else if (drawnResults !== undefined) {
    drawnResults = undefined;
    lastQuery = undefined;
    renderAnswer(null);
    renderShortcut(null);
    byId('result-groups').replaceChildren();
  }
  if (switched && !reduceMotion.matches) {
    const panel = { home: 'start', search: 'results-page', error: 'status' }[state.phase];
    pageEffect?.cancel();
    if (panel) pageEffect = byId(panel).animate([{ opacity: 0.5, transform: 'translateY(7px)' },
      { opacity: 1, transform: 'translateY(0)' }], { duration: 160, easing: 'ease-out' });
  }
  drawTabs({ ...state, tabs: state.tabs.map(item => item.url ? item : { ...item, title: tr('New tab') }) });
  renderMemory(state);
}

for (const button of document.querySelectorAll('[data-action]')) {
  button.addEventListener('click', () => {
    const action = button.dataset.action;
    if (menuTrigger && byId(menuTrigger.dataset.menu).contains(button)) closeMenu(true);
    act(action, action.startsWith('window:') ? reduceMotion.matches : button.dataset.value);
  });
}
byId('backup-search').addEventListener('click', (event) => {
  event.preventDefault();
  openResult(event.currentTarget.href, 'current');
});
byId('address-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = address.value;
  address.blur();
  act('navigate', input);
});
byId('search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = search.value;
  if (!input.trim()) return;
  search.value = '';
  act('navigate', input);
});
byId('results-form').addEventListener('submit', (event) => {
  event.preventDefault();
  act('search', byId('query').value);
});
for (const input of [address, search, byId('query')]) suggestSites(input);
address.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  address.blur();
  window.nivo.read().then(render).catch(() => {});
});
window.nivo.onState(render);
window.nivo.onViewport(applyViewport);
window.nivo.onFocusAddress(focusAddress);
window.nivo.onShowMenu(() => {
  if (menuTrigger?.id === 'main-menu-button') closeMenu(true);
  else openMenu(byId('main-menu-button'));
});
let wallpaperState;
let activeWallpaper;
function syncWallpaper() {
  const state = wallpaperState;

  const type = state?.wallpaper;
  const key = type && !state.minimized && !document.hidden && !reduceMotion.matches
    ? type + ':' + state.wallpaperRevision : null;
  if (activeWallpaper?.key === key || (!activeWallpaper && !key)) return;
  if (activeWallpaper) {
    activeWallpaper.controller.abort();
    const element = activeWallpaper.element;
    if (element instanceof HTMLVideoElement) element.pause();
    element?.removeAttribute('src');
    if (element instanceof HTMLVideoElement) element.load();
    element?.remove();
    if (activeWallpaper.url) URL.revokeObjectURL(activeWallpaper.url);
    activeWallpaper = null;
    document.body.classList.remove('has-wallpaper');
  }
  if (!key) return;
  const request = { key, controller: new AbortController() };
  activeWallpaper = request;
  fetch('wallpaper.' + type, { signal: request.controller.signal }).then(response => {
    if (!response.ok) throw new Error('Background unavailable');
    return response.blob();
  }).then(blob => {
    if (activeWallpaper !== request) return;
    const element = document.createElement(type === 'gif' ? 'img' : 'video');
    request.element = element;
    request.url = URL.createObjectURL(blob);
    element.className = 'tab-wallpaper';
    element.setAttribute('aria-hidden', 'true');
    if (element instanceof HTMLVideoElement) {
      element.muted = true;
      element.loop = true;
      element.autoplay = true;
      element.playsInline = true;
    } else element.alt = '';
    element.src = request.url;
    document.body.prepend(element);
    document.body.classList.add('has-wallpaper');
  }).catch(() => {});
}
document.addEventListener('visibilitychange', syncWallpaper);
reduceMotion.addEventListener('change', syncWallpaper);
reduceMotion.addEventListener('change', () => act('motion-preference', reduceMotion.matches));
act('motion-preference', reduceMotion.matches);
window.nivo.read().then((state) => { if (state) render(state); }).catch(() => {});
