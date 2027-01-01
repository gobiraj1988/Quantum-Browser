'use strict'
// Scripts and styles put into pages. Each one can run twice without harm. The same set as the phone app, with
// the fingerprint noise working on a copy so that a page's own canvas is never changed.

const fingerprint = (seed) => `(function(){
  if (window.__qbFp) return; Object.defineProperty(window, '__qbFp', { value: 1 });
  var seed = ${Number(seed) || 1};
  function rnd(i){ var x = Math.sin(seed + i) * 10000; return x - Math.floor(x); }
  function noise(d){ for (var i = 0; i < d.length; i += 97) if ((i & 3) !== 3 && rnd(i) > 0.5) d[i] ^= 1; return d; }
  try {
    var getImageData = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function(){ var r = getImageData.apply(this, arguments); noise(r.data); return r; };
    ['toDataURL', 'toBlob'].forEach(function(name){
      var orig = HTMLCanvasElement.prototype[name];
      HTMLCanvasElement.prototype[name] = function(){
        try {
          if (this.width && this.height && this.width * this.height < 4e6) {
            var c = document.createElement('canvas'); c.width = this.width; c.height = this.height;
            var x = c.getContext('2d'); x.drawImage(this, 0, 0);
            var d = getImageData.call(x, 0, 0, Math.min(16, c.width), Math.min(16, c.height)); noise(d.data); x.putImageData(d, 0, 0);
            return orig.apply(c, arguments);
          }
        } catch (e) {}
        return orig.apply(this, arguments);
      };
    });
  } catch (e) {}
  try {
    var gcd = AudioBuffer.prototype.getChannelData, seen = new WeakSet();
    AudioBuffer.prototype.getChannelData = function(){ var d = gcd.apply(this, arguments);
      if (!seen.has(d)) { seen.add(d); for (var i = 0; i < d.length; i += 500) d[i] += rnd(i) * 1e-7; } return d; };
  } catch (e) {}
  try {
    Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { get: function(){ return 8; } });
    Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: function(){ return 8; } });
    delete Navigator.prototype.getBattery;
  } catch (e) {}
})();`

const GPC = `(function(){ try { Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: function(){ return true; } }); } catch (e) {} })();`

const COSMETIC_CSS = `ins.adsbygoogle,.adsbygoogle,[id^='google_ads_'],[id^='div-gpt-ad'],iframe[src*='doubleclick.net'],iframe[src*='googlesyndication'],
.ad-banner,.ad-container,.ad-slot,.adbox,.ad-wrapper,.advertisement,[class*='sponsored-content'],.taboola,#taboola-below-article,[id^='taboola-'],.OUTBRAIN,
[data-widget-id^='outbrain'],amp-ad,amp-embed,.mgid,[id^='mgid_'],.revcontent,[aria-label='Advertisement'],.sticky-ad,.adsense,[data-ad-slot],[data-ad-unit],
[data-google-query-id],iframe[id^='google_ads_iframe'],iframe[src*='amazon-adsystem'],.adthrive-ad,.ezoic-ad,[id^='ezoic-pub-ad'],.mediavine-ad,.zergnet-widget,
.trc_related_container,.teads-inread{display:none!important}`

const COOKIE_BANNER_CSS = `#onetrust-banner-sdk,#onetrust-consent-sdk,.onetrust-pc-dark-filter,#CybotCookiebotDialog,#CybotCookiebotDialogBodyUnderlay,.fc-consent-root,
#qc-cmp2-container,.qc-cmp2-container,.cc-window,.cc-banner,#cookie-law-info-bar,#didomi-host,#usercentrics-root,.cmp-root,#cmpbox,#cmpbox2,.cookie-notice,
#cookie-notice,#cookieConsent,.cookie-consent,#gdpr-cookie-message,.truste_box_overlay,#truste-consent-track,[id^='sp_message_container']{display:none!important}`

const NIGHT_CSS = `html{background:#111!important;filter:invert(.91) hue-rotate(180deg)!important}
img,video,picture,canvas,iframe,embed,object,[style*='background-image']{filter:invert(1) hue-rotate(180deg)!important}`

/**
 * YouTube: video ads are muted and skipped instead of blocked, because blocking the ad stream leaves the player
 * on a black screen. Runs on a timer because YouTube never reloads the page.
 */
const YOUTUBE = `(function(){
  if (window.__qbYt) return; window.__qbYt = 1;
  var SKIP = '.ytp-ad-skip-button,.ytp-ad-skip-button-modern,.ytp-skip-ad-button,button[class*="skip-ad"],.ytp-ad-overlay-close-button';
  var weMuted = false, fast = false;
  setInterval(function(){
    if (document.hidden) return;
    try {
      var v = document.querySelector('video.html5-main-video') || document.querySelector('video');
      if (document.querySelector('.ad-showing,.ad-interrupting')) {
        document.querySelectorAll(SKIP).forEach(function(b){ b.click(); });
        if (v) {
          if (!v.muted) { v.muted = true; weMuted = true; }
          v.playbackRate = 16; fast = true;
          if (isFinite(v.duration) && v.duration > 0 && v.currentTime < v.duration - 0.2) v.currentTime = v.duration - 0.1;
        }
        return;
      }
      if (v && fast) { v.playbackRate = 1; fast = false; }
      if (v && weMuted) { v.muted = false; weMuted = false; }
    } catch (e) {}
  }, 300);
})();`
const YOUTUBE_CSS = `ytd-ad-slot-renderer,ad-slot-renderer,ytd-in-feed-ad-layout-renderer,ytd-banner-promo-renderer,ytd-promoted-sparkles-web-renderer,
ytd-display-ad-renderer,#player-ads,#masthead-ad,.ytp-ad-overlay-container{display:none!important}`

/** Simple readability: keeps the block with the most paragraph text and gives it a calm layout. */
const READER = `(function(){
  var best = null, bestScore = 0;
  document.querySelectorAll('article, main, section, div').forEach(function(el){
    var score = 0; el.querySelectorAll(':scope > p, :scope > div > p').forEach(function(p){ score += p.innerText.length; });
    if (score > bestScore) { bestScore = score; best = el; }
  });
  if (!best || bestScore < 400) return false;
  var h = document.querySelector('h1'), title = (h && h.innerText.trim()) || document.title, url = location.href;
  var body = document.createElement('body'), t = document.createElement('h1'); t.textContent = title; body.appendChild(t);
  var OK = { H2:1, H3:1, P:1, IMG:1, BLOCKQUOTE:1, UL:1, OL:1, PRE:1, TABLE:1 };
  best.querySelectorAll('h2, h3, p, img, blockquote, ul, ol, pre, table').forEach(function(n){
    if (!OK[n.tagName] || (n.parentElement && n.parentElement.closest('ul,ol,blockquote,table,nav,footer,aside') && best.contains(n.parentElement.closest('ul,ol,blockquote,table,nav,footer,aside')))) return;
    if (n.tagName === 'IMG') { if (n.src && n.naturalWidth > 200) { var i = document.createElement('img'); i.src = n.currentSrc || n.src; body.appendChild(i); } return; }
    var c = n.cloneNode(true); c.querySelectorAll('script,style,iframe,form,button').forEach(function(x){ x.remove(); });
    c.querySelectorAll('*').forEach(function(x){ x.removeAttribute('style'); x.removeAttribute('class'); });
    c.removeAttribute('style'); c.removeAttribute('class'); if (c.textContent.trim()) body.appendChild(c);
  });
  document.querySelectorAll('link[rel~="stylesheet"],style').forEach(function(x){ x.remove(); });
  document.documentElement.removeAttribute('class'); document.documentElement.removeAttribute('style');
  document.body.replaceWith(body);
  return true;
})();`
const READER_CSS = `html{background:#14112a!important;color-scheme:dark}body{max-width:760px!important;margin:0 auto!important;padding:48px 24px 120px!important;
font:19px/1.75 Georgia,'Nirmala UI',serif!important;background:#14112a!important;color:#e9e6ff!important}h1{font:700 32px/1.3 'Segoe UI',sans-serif!important}
h2,h3{font-family:'Segoe UI',sans-serif!important;line-height:1.35!important}img{max-width:100%!important;height:auto!important;border-radius:12px}a{color:#8fd8ff!important}
pre{overflow:auto;background:#0e0b22;padding:14px;border-radius:10px}blockquote{border-left:3px solid #7c5cff;margin:0;padding-left:16px;color:#bdb8e6}
table{border-collapse:collapse}td,th{border:1px solid #3a3466;padding:6px 10px}`

/** Direct video and audio files on the page (not stream pieces). */
const MEDIA_LINKS = `(function(){
  var out = [], seen = {};
  function add(u, kind){ if (!u) return; try { u = new URL(u, location.href).href; } catch (e) { return; }
    if (!/^https?:/.test(u) || seen[u] || /\\.(m3u8|mpd|ts|m4s)(\\?|#|$)/i.test(u)) return; seen[u] = 1; out.push({ url: u, kind: kind, title: document.title }); }
  document.querySelectorAll('video,audio').forEach(function(v){ var k = v.tagName === 'AUDIO' ? 'audio' : 'video';
    add(v.currentSrc || v.src, k); v.querySelectorAll('source').forEach(function(s){ add(s.src, k); }); });
  document.querySelectorAll('a[href]').forEach(function(a){
    if (/\\.(mp4|webm|mov|m4v|mkv|avi)(\\?|#|$)/i.test(a.href)) add(a.href, 'video');
    else if (/\\.(mp3|m4a|flac|wav|ogg|opus)(\\?|#|$)/i.test(a.href)) add(a.href, 'audio'); });
  return out.slice(0, 30);
})();`

const VIDEO_ENDED = `(function(){ var v = document.querySelector('video,audio'); return !!(v && v.ended && v.duration > 0); })();`
const PAGE_TEXT = `(function(){ return (document.title + '\\n\\n' + (document.body ? document.body.innerText : '')).substring(0, 15000); })();`

module.exports = { fingerprint, GPC, COSMETIC_CSS, COOKIE_BANNER_CSS, NIGHT_CSS, YOUTUBE, YOUTUBE_CSS, READER, READER_CSS, MEDIA_LINKS, VIDEO_ENDED, PAGE_TEXT }
