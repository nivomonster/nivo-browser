'use strict';

const { ipcRenderer } = require('electron');

function visible(field) {
  if (!(field instanceof HTMLInputElement) || field.matches(':disabled, [readonly], [hidden], [aria-hidden="true"]')) return false;
  const style = window.getComputedStyle(field);
  return field.getClientRects().length > 0 && style.visibility === 'visible' && Number(style.opacity) > 0;
}

function safeForm(field) {
  const form = field.form;
  if (!form) return currentPassword(field);
  const sameOrigin = (value) => {
    const address = new URL(value || document.URL, document.baseURI);
    return address.origin === location.origin && address.protocol === 'https:' && !address.username && !address.password;
  };
  if (form.method !== 'post' || !sameOrigin(form.getAttribute('action'))) return false;
  return Array.from(form.elements).every((element) => !element.hasAttribute('formaction') && !element.hasAttribute('formmethod') ||
    (!element.hasAttribute('formaction') || sameOrigin(element.getAttribute('formaction'))) &&
    (!element.hasAttribute('formmethod') || element.getAttribute('formmethod').toLowerCase() === 'post'));
}

function currentPassword(field) { return /(?:^|\s)current-password(?:\s|$)/iu.test(field.autocomplete); }

function setInput(field, value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

function fillLogin(origin, username, password) {
  if (location.protocol !== 'https:' || !window.isSecureContext || location.origin !== origin) return false;
  const passwords = Array.from(document.querySelectorAll('input[type="password"]')).filter(visible);
  const preferred = passwords.filter(currentPassword);
  const field = preferred.length === 1 ? preferred[0] : passwords.length === 1 ? passwords[0] : null;
  if (!field || /(?:^|\s)(?:new-password|one-time-code)(?:\s|$)/iu.test(field.autocomplete) || !safeForm(field)) return false;
  const candidates = (field.form ? Array.from(field.form.elements) : Array.from(document.querySelectorAll('input[autocomplete="username"]')))
    .filter((input) => visible(input) && ['text', 'email', 'tel'].includes(input.type));
  const account = candidates.find((input) => /(?:^|\s)username(?:\s|$)/iu.test(input.autocomplete)) ||
    candidates.find((input) => input.type === 'email' || /(?:user|login|email|account)/iu.test(input.name || input.id)) ||
    (candidates.length === 1 ? candidates[0] : null);
  if (account && username) setInput(account, username);
  if (!field.isConnected || !visible(field) || location.origin !== origin || !safeForm(field)) return false;
  setInput(field, password);
  return true;
}

if (process.isMainFrame) {
  ipcRenderer.on('nivo:fill-login', (_event, payload) => {
    let filled = false;
    try { filled = fillLogin(payload.origin, payload.username, payload.password); }
    catch { /* The site may remove or replace its form during input. */ }
    ipcRenderer.send('nivo:fill-result', payload.id, filled);
  });
}
