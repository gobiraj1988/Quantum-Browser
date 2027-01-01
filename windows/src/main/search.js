'use strict'

const ENGINES = {
  BRAVE: { label: 'Brave Search', url: 'https://search.brave.com/search', param: 'q' },
  DUCKDUCKGO: { label: 'DuckDuckGo', url: 'https://duckduckgo.com/', param: 'q' },
  STARTPAGE: { label: 'Startpage', url: 'https://www.startpage.com/sp/search', param: 'query' },
  GOOGLE: { label: 'Google', url: 'https://www.google.com/search', param: 'q' },
  BING: { label: 'Bing', url: 'https://www.bing.com/search', param: 'q' },
}
const queryUrl = (engine, q) => { const e = ENGINES[engine] || ENGINES.BRAVE; return `${e.url}?${e.param}=${encodeURIComponent(q)}` }

/** Search shortcuts typed in the address bar, like "yt lofi music" or "!w Muscat". */
const SHORTCUTS = {
  yt: ['YouTube', 'https://www.youtube.com/results?search_query='],
  g: ['Google', 'https://www.google.com/search?q='],
  w: ['Wikipedia', 'https://en.wikipedia.org/w/index.php?search='],
  ta: ['Tamil Wikipedia', 'https://ta.wikipedia.org/w/index.php?search='],
  img: ['Images', 'https://www.google.com/search?tbm=isch&q='],
  news: ['News', 'https://news.google.com/search?q='],
  map: ['Maps', 'https://www.google.com/maps/search/'],
  gh: ['GitHub', 'https://github.com/search?q='],
  r: ['Reddit', 'https://www.reddit.com/search/?q='],
  x: ['X', 'https://x.com/search?q='],
  a: ['Amazon', 'https://www.amazon.com/s?k='],
  ddg: ['DuckDuckGo', 'https://duckduckgo.com/?q='],
  brave: ['Brave Search', 'https://search.brave.com/search?q='],
  tr: ['Translate to Tamil', 'https://translate.google.com/?sl=auto&tl=ta&text='],
}

function shortcut(input) {
  const m = /^(!?)([a-z]+)\s+(.+)$/is.exec(input.trim())
  if (!m) return null
  const key = m[2].toLowerCase()
  // Without "!", only "yt" counts, so ordinary searches that start with "a" or "w" stay searches.
  if (!m[1] && key !== 'yt') return null
  return Object.hasOwn(SHORTCUTS, key) ? SHORTCUTS[key][1] + encodeURIComponent(m[3].trim()) : null
}

const HOME = 'quantum://home/'
const PAGES = ['home', 'history', 'bookmarks', 'playlists', 'downloads', 'settings']

/** Turns what was typed into an address: a link, a search shortcut or a search. */
function toUrl(input, engine) {
  const s = String(input || '').trim()
  if (!s) return HOME
  const own = /^quantum:\/\/([a-z]+)\/?$/i.exec(s)
  if (own) return PAGES.includes(own[1].toLowerCase()) ? `quantum://${own[1].toLowerCase()}/` : HOME
  if (/^https?:\/\/\S+$/i.test(s)) return s
  const sc = shortcut(s)
  if (sc) return sc
  if (!/\s/.test(s)) {
    const host = s.split(/[/?#]/)[0]
    const local = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?$/i.test(host)
    // "erp/" or "server:8080" is how office sites without a full name are typed.
    const office = /^[a-z0-9-]+:\d{2,5}$/i.test(host) || (/^[a-z0-9-]+$/i.test(host) && s[host.length] === '/')
    if (local || office) return 'http://' + s
    if (/^([\p{L}\p{M}\p{N}_-]+\.)+([\p{L}\p{M}]{2,}|xn--[a-z0-9-]+)(:\d+)?$/iu.test(host)) return 'https://' + s
  }
  return queryUrl(engine, s)
}

module.exports = { ENGINES, SHORTCUTS, HOME, toUrl, queryUrl, shortcut }
