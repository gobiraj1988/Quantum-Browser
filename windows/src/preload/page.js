'use strict'
// Runs in every tab before the page's own scripts. Quantum's own screens (quantum://) get a small bridge to the
// app; web pages get nothing, only the Shields styles and scripts for their address.
const { contextBridge, ipcRenderer, webFrame } = require('electron')

if (location.protocol === 'quantum:') {
  contextBridge.exposeInMainWorld('quantum', {
    call: (name, ...args) => ipcRenderer.invoke('q:call', name, args),
    on: (name, fn) => ipcRenderer.on('q:event', (_e, n, data) => { if (n === name) fn(data) }),
  })
} else if (/^https?:$/.test(location.protocol)) {
  const d = ipcRenderer.sendSync('q:doc', location.href)
  if (d) {
    if (d.css) webFrame.insertCSS(d.css, { cssOrigin: 'user' })
    for (const js of d.scripts) webFrame.executeJavaScript(js).catch(() => {})
    if (d.dom) {
      // Most ad-box rules are by class or id, so the app is told which ones this page uses.
      const seen = new Set()
      const look = async () => {
        const classes = [], ids = []
        for (const el of document.querySelectorAll('[class],[id]')) {
          if (el.id && !seen.has('#' + el.id)) { seen.add('#' + el.id); ids.push(el.id) }
          for (const c of el.classList) if (!seen.has('.' + c)) { seen.add('.' + c); classes.push(c) }
          if (seen.size > 8000) break
        }
        if (!classes.length && !ids.length) return
        const css = await ipcRenderer.invoke('q:dom', location.href, { classes, ids })
        if (css) webFrame.insertCSS(css, { cssOrigin: 'user' })
      }
      document.addEventListener('DOMContentLoaded', look, { once: true })
      window.addEventListener('load', () => setTimeout(look, 1200), { once: true })
    }
  }
}
