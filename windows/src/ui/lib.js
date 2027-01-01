'use strict'
/* Shared by every Quantum screen: small element builder, icons and number formats. */

const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>', forward: '<path d="M9 5l7 7-7 7"/>', reload: '<path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 4v7h-7"/>',
  stop: '<path d="M6 6l12 12M18 6L6 18"/>', close: '<path d="M7 7l10 10M17 7L7 17"/>', home: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', star: '<path d="M12 4l2.5 5.1 5.6.8-4 4 1 5.6-5.1-2.7-5 2.7.9-5.6-4-4 5.6-.8z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>', shield: '<path d="M12 3l7 2.6V11c0 5-3 8.4-7 10-4-1.6-7-5-7-10V5.6z"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5"/><path d="M5 20h14"/>', grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  more: '<circle cx="12" cy="5.5" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="18.5" r="1.2" fill="currentColor"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.1"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>', mask: '<path d="M3 9c3-1.5 6-1.5 9 0 3-1.5 6-1.5 9 0 0 5-2 8-5 8-2 0-3-2-4-2s-2 2-4 2c-3 0-5-3-5-8z"/><path d="M7 12h2M15 12h2"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>', music: '<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  bookmark: '<path d="M7 4h10v16l-5-4-5 4z"/>', gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="M16 11l5-3v8l-5-3z"/>', link: '<path d="M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  book: '<path d="M4 5c3-1 5.5-.5 8 1 2.5-1.5 5-2 8-1v14c-3-1-5.5-.5-8 1-2.5-1.5-5-2-8-1z"/><path d="M12 6v14"/>', moon: '<path d="M20 14A8.5 8.5 0 1 1 10 4a7 7 0 0 0 10 10z"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16v4M17 18h4"/>', globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17"/>',
  chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>', print: '<path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v6H7z"/>',
  broom: '<path d="M14 4l6 6M17 7l-6 6"/><path d="M11 13c-3-1-6 1-7 7 6 0 9-2 9-5z"/>', vpn: '<path d="M12 3l7 2.6V11c0 5-3 8.4-7 10-4-1.6-7-5-7-10V5.6z"/><circle cx="12" cy="10.5" r="1.8"/><path d="M12 12.3V16"/>',
  play: '<path d="M8 5l11 7-11 7z"/>', pause: '<path d="M8 5v14M16 5v14"/>', next: '<path d="M6 5l9 7-9 7zM18 5v14"/>', folder: '<path d="M3 7V5h6l2 2h10v12H3z"/>', trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', file: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>', image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M5 18l5-5 3 3 3-3 4 4"/>',
  box: '<path d="M4 8l8-4 8 4v9l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v9"/>', app: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 9h16"/>', volume: '<path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16 9c1.5 2 1.5 4 0 6"/>',
  mute: '<path d="M4 10v4h4l5 4V6L8 10z"/><path d="M17 10l4 4M21 10l-4 4"/>', keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.1M11 10h.1M15 10h.1M8 14h8"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', refresh: '<path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 4v7h-7"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', translate: '<path d="M4 6h9M8.5 4v2M6 11c3-1 5-3 5.5-5M6.5 8c1 2 3 3.5 5 4"/><path d="M12 20l4-9 4 9M13.5 17h5"/>',
}
function icon(name, size = 20, fill = false) {
  const t = document.createElement('template')
  t.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`
  return t.content.firstChild
}

/** h('button.main', { onclick }, 'Text', child…). Text always goes in as text, never as markup. */
function h(tag, props, ...kids) {
  const [name, ...classes] = tag.split('.')
  const el = document.createElement(name || 'div')
  if (classes.length) el.className = classes.join(' ')
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'style') el.style.cssText = v
    else if (k === 'class') el.className += ' ' + v
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const c of kids.flat(9)) if (c != null && c !== false) el.append(c)
  return el
}
const $ = (s, root = document) => root.querySelector(s)
const fill = (el, ...kids) => { el.replaceChildren(...kids.flat(9).filter((c) => c != null && c !== false)); return el }

function bytes(n) {
  if (n == null) return ''
  if (n >= 2 ** 30) return (n / 2 ** 30).toFixed(2) + ' GB'
  if (n >= 2 ** 20) return (n / 2 ** 20).toFixed(1) + ' MB'
  if (n >= 1024) return Math.round(n / 1024) + ' KB'
  return n + ' B'
}
function duration(s) {
  if (!isFinite(s) || s < 0) return ''
  s = Math.ceil(s)
  if (s >= 86400) return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`
  return s + 's'
}
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' } }
function timeOfDay(ts) { return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }
function dayName(ts) {
  const d = new Date(ts), t = new Date()
  const days = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}
/** A round letter for a site, coloured by its name. */
function letter(text, url, size = 34) {
  const host = hostOf(url) || text || '?'
  let n = 0
  for (const c of host) n = (n * 31 + c.charCodeAt(0)) >>> 0
  const hue = 200 + (n % 130)
  return h('span.letter', { style: `width:${size}px;height:${size}px;font-size:${size * 0.44}px;background:linear-gradient(145deg,hsl(${hue} 70% 58%),hsl(${hue + 30} 65% 38%))` }, (host[0] || '?').toUpperCase())
}
const CATEGORY_ICON = { Video: 'video', Music: 'music', Documents: 'file', Compressed: 'box', Programs: 'app', Pictures: 'image', Other: 'file' }
