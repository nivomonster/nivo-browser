'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function listen(channel, callback) {
  if (typeof callback === 'function') ipcRenderer.on(channel, (_event, value) => callback(value));
}

if (process.isMainFrame && location.href === 'nivo-ui://app/index.html') {
  contextBridge.exposeInMainWorld('nivo', Object.freeze({
    read: () => ipcRenderer.invoke('nivo:read'),
    act: (action, value) => ipcRenderer.invoke('nivo:act', action, value),
    onState: (callback) => { listen('nivo:state', callback); },
    onViewport: (callback) => { listen('nivo:viewport', callback); },
    onFocusAddress: (callback) => { listen('nivo:focus-address', callback); },
    onShowMenu: (callback) => { listen('nivo:show-menu', callback); }
  }));
}

if (process.isMainFrame && location.href === 'nivo-ui://app/tools.html') {
  contextBridge.exposeInMainWorld('nivoTools', Object.freeze({
    read: () => ipcRenderer.invoke('nivo:tools-read'),
    act: (action, value) => ipcRenderer.invoke('nivo:tools-act', action, value),
    onUpdate: (callback) => { listen('nivo:tools-update', callback); }
  }));
}
