'use strict'
const { readJson, writeJson } = require('./settings')

/** List of pages kept in a small JSON file, newest first. Same fields as the Android app: t, u, ts. */
class PageStore {
  constructor(file, cap) {
    Object.assign(this, { file, cap })
    const saved = readJson(file, [])
    this.items = Array.isArray(saved) ? saved.filter((i) => i && typeof i.u === 'string') : []
  }
  all() { return this.items }
  has(url) { return this.items.some((i) => i.u === url) }
  add(title, url) {
    this.items = this.items.filter((i) => i.u !== url)
    this.items.unshift({ t: title || url, u: url, ts: Date.now() })
    if (this.items.length > this.cap) this.items.length = this.cap
    this.save()
  }
  remove(url) { this.items = this.items.filter((i) => i.u !== url); this.save() }
  clear() { this.items = []; this.save(); this.flush() }
  search(q, limit = 8) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const out = []
    for (const i of this.items) {
      const s = (i.t + ' ' + i.u).toLowerCase()
      if (words.every((w) => s.includes(w))) out.push(i)
      if (out.length >= limit) break
    }
    return out
  }
  save() { this.timer ??= setTimeout(() => { this.timer = null; writeJson(this.file, this.items) }, 800) }
  flush() { clearTimeout(this.timer); this.timer = null; writeJson(this.file, this.items) }
}

/** Named video playlists. Pages play on their own site, in order. */
class Playlists {
  constructor(file) {
    this.file = file
    const saved = readJson(file, [])
    this.lists = Array.isArray(saved) ? saved.filter((l) => l && typeof l.name === 'string' && Array.isArray(l.items)) : []
  }
  all() { return this.lists }
  get(name) { return this.lists.find((l) => l.name === name) }
  create(name) {
    const n = String(name || '').trim().slice(0, 80)
    if (!n) return null
    let l = this.get(n)
    if (!l) { l = { name: n, items: [] }; this.lists.push(l); this.save() }
    return l
  }
  /** False when the page is already in the list. */
  add(name, title, url) {
    const l = this.create(name)
    if (!l || l.items.some((i) => i.u === url)) return false
    l.items.push({ t: title || url, u: url, ts: Date.now() })
    this.save()
    return true
  }
  removeItem(name, url) { const l = this.get(name); if (l) { l.items = l.items.filter((i) => i.u !== url); this.save() } }
  moveItem(name, url, dir) {
    const l = this.get(name)
    const from = l?.items.findIndex((i) => i.u === url) ?? -1
    const to = from + dir
    if (from < 0 || to < 0 || to >= l.items.length) return
    l.items.splice(to, 0, l.items.splice(from, 1)[0])
    this.save()
  }
  delete(name) { this.lists = this.lists.filter((l) => l.name !== name); this.save() }
  save() { writeJson(this.file, this.lists) }
}

/** Lifetime Shields counters for the home screen. */
class Stats {
  constructor(file) { this.file = file; Object.assign(this, { blocked: 0, httpsUpgrades: 0 }, readJson(file, {})); this.file = file }
  addBlocked() { if (++this.blocked % 25 === 0) this.flush() }
  addHttps() { this.httpsUpgrades++ }
  // The same rough averages as the phone app: 50 KB and 50 ms for each blocked request.
  get bytesSaved() { return this.blocked * 50000 }
  get secondsSaved() { return Math.floor(this.blocked * 50 / 1000) }
  flush() { writeJson(this.file, { blocked: this.blocked, httpsUpgrades: this.httpsUpgrades }) }
}

module.exports = { PageStore, Playlists, Stats }
