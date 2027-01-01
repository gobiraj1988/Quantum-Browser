'use strict'
const p = new URLSearchParams(location.search), url = p.get('u') || '', code = p.get('c'), host = hostOf(url)
const n = Math.abs(+code)
const [title, text] = code === 'crash' ? ['This page stopped working', 'Open it again. Your other tabs are fine.']
  : n === 106 ? ['No internet connection', 'Check the Wi-Fi or the cable, then try again.']
  : n === 105 || n === 137 ? ['This address was not found', `There is no site at ${host}. Check the spelling.`]
  : n >= 200 && n < 220 ? ['This connection is not safe', `The certificate of ${host} is not valid, so Quantum stopped here to protect you. Someone could be reading the connection.`]
  : n === 118 || n === 7 ? ['The site is taking too long', `${host} didn't answer. It may be busy or down.`]
  : n === 102 ? ['The site refused the connection', `${host} is there but didn't let the page open.`]
  : ['This page didn\'t open', `${host || 'The site'} could not be shown.`]
fill($('#main'), h('div.empty', { style: 'padding-top:16vh' }, icon(n >= 200 && n < 220 ? 'lock' : 'warn', 64), h('b', { style: 'font-size:24px' }, title), h('p', { style: 'max-width:480px;margin:0 auto 22px;line-height:1.6' }, text),
  /^https?:/.test(url) ? h('button.btn.main', { onclick: () => window.quantum.call('open', url) }, icon('reload', 17), 'Try again') : null, h('p', { style: 'margin-top:26px;font-size:12px' }, p.get('d') || '')))
