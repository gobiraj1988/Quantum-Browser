'use strict'

/**
 * Sites whose own terms don't allow saving their videos. Quantum doesn't offer a download there and doesn't
 * take their video links, whichever way they arrive. Every other site is left to its own files and rules.
 */
const SITES = {
  YouTube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'googlevideo.com'],
  Instagram: ['instagram.com', 'cdninstagram.com'],
  Facebook: ['facebook.com', 'fb.watch', 'fbcdn.net'],
  TikTok: ['tiktok.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokv.com'],
  Netflix: ['netflix.com', 'nflxvideo.net'],
  'Prime Video': ['primevideo.com', 'aiv-cdn.net'],
  Spotify: ['spotify.com', 'scdn.co', 'spotifycdn.com'],
}

const under = (host, domain) => host === domain || host.endsWith('.' + domain)

function siteOf(url) {
  let host
  try { host = new URL(url).hostname.toLowerCase() } catch { return null }
  for (const [name, domains] of Object.entries(SITES)) if (domains.some((d) => under(host, d))) return name
  return null
}

const MEDIA = /\.(mp4|webm|m4v|mov|mkv|m4a|mp3|ogg|opus|aac|m3u8|mpd|ts)(\?|#|$)/i

/** True on pages where no video button is shown. */
const refusesVideo = (pageUrl) => siteOf(pageUrl) !== null

/**
 * Message when this link must not be downloaded, or null. Only video and audio are refused: a photo or a
 * document that someone sent over Facebook, say, still downloads.
 */
function refusedDownload(url, mime = '') {
  const site = url && siteOf(url)
  if (!site) return null
  const host = new URL(url).hostname
  const video = /^(video|audio)\//i.test(mime) || MEDIA.test(url) || /googlevideo|youtu\.?be|youtube/.test(host) ||
    /\/(reel|reels|video|videos|watch)(\/|\?|$)/i.test(url)
  return video ? `${site}'s terms don't allow downloading its videos, so Quantum can't save this one` : null
}

module.exports = { refusedDownload, refusesVideo, siteOf }
