'use strict'
// Bridge for the toolbar, the menu layer and the small floating notes.
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('quantum', {
  call: (name, ...args) => ipcRenderer.invoke('q:call', name, args),
  on: (name, fn) => ipcRenderer.on('q:event', (_e, n, data) => { if (n === name) fn(data) }),
})
