'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { toUrl } = require('../../src/main/search')
const { read } = require('../../src/main/vpn')
const { Shields, siteOf, sameParty } = require('../../src/main/shields')
const { normalise } = require('../../src/main/shields/normalise')
const { Settings } = require('../../src/main/settings')
const { PageStore, Playlists } = require('../../src/main/stores')
const { refusedDownload, refusesVideo } = require('../../src/main/downloads/refused')

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d }

test('address bar tells links from searches', () => {
  const u = (s) => toUrl(s, 'GOOGLE')
  assert.equal(u('example.com'), 'https://example.com')
  assert.equal(u('https://a.b/c d'.replace(' ', '')), 'https://a.b/cd')
  assert.equal(u('192.168.1.1'), 'http://192.168.1.1')
  assert.equal(u('erp/login'), 'http://erp/login')
  assert.equal(u('server:8080'), 'http://server:8080')
  assert.equal(u('சிங்கம்.இந்தியா'), 'https://சிங்கம்.இந்தியா')
  assert.equal(u('yt lofi music'), 'https://www.youtube.com/results?search_query=lofi%20music')
  assert.equal(u('!w Muscat'), 'https://en.wikipedia.org/w/index.php?search=Muscat')
  assert.match(u('w Muscat'), /google\.com\/search\?q=w%20Muscat/)
  assert.match(u('what is 3.5'), /google\.com\/search/)
  assert.match(u('தமிழ் பாடல்'), /google\.com\/search\?q=%E0/)
  assert.match(u('javascript:alert(1)'), /google\.com\/search/)
  assert.match(u('file:///c:/x'), /google\.com\/search/)
  assert.equal(u('quantum://history'), 'quantum://history/')
  assert.equal(u('quantum://ui/layer.html'), 'https://www.google.com/search?q=quantum%3A%2F%2Fui%2Flayer.html')
  assert.equal(u('!constructor x'), 'https://www.google.com/search?q=!constructor%20x')
})

test('VPN state from what Windows answers', () => {
  const adapters = [{ name: 'Wi-Fi', desc: 'Intel(R) Wi-Fi 6 AX201' }, { name: 'WAN', desc: 'WAN Miniport (IKEv2)' }]
  assert.deepEqual(read(JSON.stringify({ profiles: [], adapters })), { connected: false, names: [], profiles: [] })
  assert.deepEqual(read(JSON.stringify({ profiles: [{ name: 'Office', on: true }, { name: 'Home', on: false }], adapters })).names, ['Office'])
  // PowerShell writes a list of one as a single object.
  assert.equal(read(JSON.stringify({ profiles: { name: 'Office', on: false }, adapters: adapters[0] })).profiles.length, 1)
  for (const desc of ['Cisco AnyConnect Virtual Miniport Adapter for Windows x64', 'Fortinet SSL VPN Virtual Ethernet Adapter', 'PANGP Virtual Ethernet Adapter', 'WireGuard Tunnel']) {
    assert.equal(read(JSON.stringify({ profiles: [], adapters: [...adapters, { name: 'Ethernet 3', desc }] })).connected, true, desc)
  }
  assert.equal(read('nonsense'), null)
})

test('Shields block ad sites, and leave a site\'s own files and YouTube\'s player alone', async (t) => {
  const settings = new Settings(path.join(tmp(t), 's.json'))
  const s = new Shields({ dir: tmp(t), settings, download: async () => { throw new Error('offline') } })
  const page = 'https://news.example.com/a'
  assert.equal(s.blocks('https://ad.doubleclick.net/x.js', page, 'script'), true)
  assert.equal(s.blocks('https://cdn.example.com/x.js', page, 'script'), false)
  assert.equal(s.blocks('https://r1.googlevideo.com/videoplayback', 'https://www.youtube.com/watch', 'media'), false)
  settings.set('sitesDown', { 'example.com': 1 })
  assert.equal(s.blocks('https://ad.doubleclick.net/x.js', page, 'script'), false)
  settings.set('sitesDown', {})
  settings.set('adBlockMode', 'OFF')
  assert.equal(s.blocks('https://ad.doubleclick.net/x.js', page, 'script'), false)
  settings.set('adBlockMode', 'STANDARD')
  // No internet: the lists that came with the app stay.
  assert.match(await s.update(), /could not be downloaded/)
  assert.equal(s.blocks('https://ad.doubleclick.net/x.js', page, 'script'), true)
})

test('new lists are read, kept and used after a restart', async (t) => {
  const dir = tmp(t), settings = new Settings(path.join(dir, 's.json'))
  const filler = '! list\n'.repeat(400)
  const download = async (u) => (u.includes('StevenBlack') ? filler + '0.0.0.0 tracker.bad-one.test\n' : u.includes('easylist.txt') ? filler + '||banner.test/ads/$image\nexample.com##.promo\n##.big-ad-box\n' : filler)
  const s = new Shields({ dir, settings, download })
  assert.match(await s.update(), /5 of 5/)
  const check = (x) => {
    assert.equal(x.blocks('https://tracker.bad-one.test/p.gif', 'https://a.com/', 'image'), true)
    assert.equal(x.blocks('https://banner.test/ads/1.png', 'https://a.com/', 'image'), true)
    assert.equal(x.blocks('https://banner.test/logo.png', 'https://a.com/', 'image'), false)
    assert.match(x.css('https://example.com/'), /\.promo/)
    assert.match(x.css('https://example.com/', { classes: ['big-ad-box'], ids: [] }), /big-ad-box/)
  }
  check(s)
  check(new Shields({ dir, settings, download }))
})

test('sites and families', () => {
  assert.equal(siteOf('www.news.co.uk'), 'news.co.uk')
  assert.equal(siteOf('10.0.0.5'), '10.0.0.5')
  assert.equal(sameParty('www.youtube.com', 'accounts.google.com'), true)
  assert.equal(sameParty('news.com', 'facebook.com'), false)
  assert.equal(normalise('127.0.0.1 ads.x.com\n# note\nplain.y.com\n@@||z.com^'), '||ads.x.com^\n# note\n||plain.y.com^\n@@||z.com^')
})

test('screens can change only known settings, to sane values', (t) => {
  const s = new Settings(path.join(tmp(t), 's.json'))
  assert.equal(s.edit('maxConnections', 16), true)
  for (const [k, v] of [['maxConnections', 999], ['maxConnections', '8'], ['aiKey', 'x'], ['privatePin', 'x'], ['downloadFolder', 'C:\\Windows'], ['__proto__', {}], ['nightMode', 'yes'], ['schedule', { enabled: true, start: '25:00', stop: '01:00' }]]) assert.equal(s.edit(k, v), false, k)
  assert.equal('privatePin' in s.forUi(), false)
  assert.equal(new Settings(s.file).get('maxConnections'), 16)
})

test('history and playlists', (t) => {
  const d = tmp(t), h = new PageStore(path.join(d, 'h.json'), 3)
  for (const n of [1, 2, 3, 4, 2]) h.add('Page ' + n, 'https://x.com/' + n)
  assert.deepEqual(h.all().map((i) => i.t), ['Page 2', 'Page 4', 'Page 3'])
  assert.equal(h.search('page 4').length, 1)
  h.flush()
  assert.equal(new PageStore(path.join(d, 'h.json'), 3).all().length, 3)
  const p = new Playlists(path.join(d, 'p.json'))
  assert.equal(p.add('தமிழ்', 'A', 'https://a'), true)
  assert.equal(p.add('தமிழ்', 'A', 'https://a'), false)
  p.add('தமிழ்', 'B', 'https://b'); p.moveItem('தமிழ்', 'https://b', -1)
  assert.deepEqual(new Playlists(path.join(d, 'p.json')).get('தமிழ்').items.map((i) => i.t), ['B', 'A'])
})

test('sites whose terms don\'t allow saving videos', () => {
  for (const u of ['https://www.youtube.com/watch?v=1', 'https://m.youtube.com/shorts/1', 'https://www.instagram.com/reel/abc/', 'https://scontent.fbcdn.net/v/x.mp4?a=1']) assert.ok(refusedDownload(u), u)
  for (const u of ['https://scontent.fbcdn.net/v/photo.jpg', 'https://archive.org/x.mp4', 'https://notyoutube.com/a.mp4']) assert.equal(refusedDownload(u), null, u)
  assert.equal(refusesVideo('https://www.youtube.com/'), true)
  assert.equal(refusesVideo('https://archive.org/'), false)
})
