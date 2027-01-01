'use strict'
const q = window.quantum
const set = (k, v) => q.call('set', k, v)
const row = (t, s, control) => h('div.set', null, h('div.grow', null, h('div', null, t), s && h('div.s', null, s)), control)
const onoff = (v, k, t, s, after) => { const b = h('button.switch', { role: 'switch', 'aria-checked': String(!!v[k]), 'aria-label': t, onclick: async () => { const on = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(on)); await set(k, on); after?.(on) } }); return row(t, s, b) }
const choose = (v, k, list) => h('select.field', { 'aria-label': k, onchange: (e) => set(k, typeof v[k] === 'number' ? +e.target.value : e.target.value) }, list.map(([id, label]) => h('option', { value: String(id), selected: v[k] === id }, label)))
const button = (t, fn, cls = '') => h('button.btn.small', { class: cls, onclick: fn }, t)

async function draw() {
  const d = await q.call('settings'), v = d.values
  const key = h('input.field', { type: 'password', placeholder: v.hasAiKey ? 'A key is saved' : 'sk-ant-…', 'aria-label': 'Anthropic API key', style: 'width:230px' })
  const listNote = h('div.s', null, `${d.rules.toLocaleString('en')} rules on${d.listsUpdated ? ', updated ' + dayName(d.listsUpdated).toLowerCase() + ' at ' + timeOfDay(d.listsUpdated) : ''}`)
  const update = button('Update now', async () => { update.disabled = true; update.textContent = 'Updating…'; listNote.textContent = await q.call('update-lists'); update.disabled = false; update.textContent = 'Update now' })
  fill($('#main'), h('div.head', null, h('h1', null, 'Settings')),
    h('h2', { style: 'margin-top:0' }, 'General'), h('div.card', null,
      row('Search engine', null, choose(v, 'searchEngine', d.engines.map((e) => [e.id, e.label]))),
      onoff(v, 'restoreTabs', 'Keep my tabs', 'Tabs from last time come back and load when you open them'), onoff(v, 'startWithYouTube', 'Start with YouTube', 'Opens YouTube in place of the home screen'),
      onoff(v, 'nightMode', 'Night mode', 'Turns light pages dark'), row('Default browser', 'Windows asks you to choose Quantum in its own settings', button('Open Windows settings', () => q.call('default-browser')))),
    h('h2', null, 'Downloads'), h('div.card', null,
      row('Folder', d.folder, button('Change', async () => { await q.call('choose-folder'); draw() })),
      onoff(v, 'foldersByType', 'A folder for each kind of file', 'Video, Music, Documents, Compressed, Programs, Pictures'), onoff(v, 'askBeforeDownload', 'Ask before each download', 'Shows the name, size and folder first'),
      onoff(v, 'showVideoButton', 'Download button on pages with a video file', null), onoff(v, 'resumeOnStart', 'Go on with unfinished files when Quantum opens', null),
      row('Connections for one file', 'More can be faster. Some sites allow only a few', choose(v, 'maxConnections', [1, 2, 4, 8, 16, 24, 32].map((n) => [n, String(n)]))), row('Files at once', null, choose(v, 'maxActive', [1, 2, 3, 4, 5, 8].map((n) => [n, String(n)])))),
    h('h2', null, 'Shields'), h('div.card', null,
      row('Ads and trackers', null, choose(v, 'adBlockMode', [['STANDARD', 'Standard'], ['AGGRESSIVE', 'Strong, may break some sites'], ['OFF', 'Off']])),
      h('div.set', null, h('div.grow', null, h('div', null, 'Filter lists'), listNote), update),
      onoff(v, 'httpsUpgrade', 'Upgrade to HTTPS', 'Uses the secure address when a site has one'), onoff(v, 'fingerprintProtection', 'Hide from fingerprinting', 'Makes it harder for sites to recognise this computer'),
      onoff(v, 'blockThirdPartyCookies', 'Block cross-site cookies', null), onoff(v, 'blockWebRtcLeak', 'Hide the local address in calls', null), onoff(v, 'cosmeticFiltering', 'Hide empty ad boxes', null),
      onoff(v, 'hideCookieBanners', 'Hide cookie banners', null), onoff(v, 'blockPopups', 'Block pop-ups', null), onoff(v, 'sendGpc', 'Ask sites not to sell my data', 'Sends the Global Privacy Control signal')),
    h('h2', null, 'Private tabs'), h('div.card', null,
      v.hasPin ? onoff(v, 'lockPrivateTabs', 'Lock private tabs when the window is minimised', 'Your PIN opens them again') : null,
      row('PIN for private tabs', v.hasPin ? 'A PIN is saved' : 'Locks private tabs when you minimise the window', button(v.hasPin ? 'Change PIN' : 'Set a PIN', async () => { await q.call('set-pin'); draw() }))),
    h('h2', null, 'Quantum AI'), h('div.card', null, row('Anthropic API key', 'For page summaries and Tamil translation. Your own key, kept encrypted on this computer. Page text is sent only when you ask', h('div.row', null, key, button('Save', async () => { await q.call('set-key', key.value); draw() }, 'main')))),
    h('h2', null, 'VPN'), h('div.card', null, row(d.vpn.connected ? `On: ${d.vpn.names.join(', ')}` : 'Off', 'Quantum uses the VPN that Windows is connected to. It has no VPN service of its own', button('Open Windows VPN settings', () => q.call('vpn-settings')))),
    h('h2', null, 'Data'), h('div.card', null, onoff(v, 'clearOnExit', 'Clear browsing data when Quantum closes', 'You will have to sign in to sites again each time'), row('Clear browsing data', 'History, cookies, site data and cache. Bookmarks and playlists stay', button('Clear', () => q.call('clear-data'), 'danger'))),
    h('p.muted', { style: 'text-align:center;margin-top:30px' }, `Quantum Browser ${d.version} for Windows · Chromium ${d.chromium}`))
}
draw()
