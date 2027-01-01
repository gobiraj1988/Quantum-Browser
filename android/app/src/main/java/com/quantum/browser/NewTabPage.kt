package com.quantum.browser

import android.content.Context
import android.text.Html
import com.quantum.browser.data.Prefs
import com.quantum.browser.shields.Shields

/**
 * Quantum home screen: live clock and greeting, the QUANTUM logo, a search box, colourful
 * shortcut tiles and a quiet privacy summary, on a night-sky background.
 */
object NewTabPage {

    /** Shortcut tile: label, address, glyph and tile background (CSS). */
    private data class Tile(val label: String, val url: String, val glyph: String, val bg: String)

    private val TILES = listOf(
        Tile("YouTube", "https://m.youtube.com/", "▶", "linear-gradient(145deg,#ff4b4b,#c4161c)"),
        Tile("Instagram", "https://www.instagram.com/", "IG", "linear-gradient(145deg,#f9a03f,#d62976 55%,#962fbf)"),
        Tile("Facebook", "https://m.facebook.com/", "f", "linear-gradient(145deg,#3ea0ff,#1863e6)"),
        Tile("Telegram", "https://web.telegram.org/", "✈", "linear-gradient(145deg,#5ad1ff,#229ed9)"),
        Tile("X", "https://x.com/", "X", "linear-gradient(145deg,#2a2a2e,#050505)"),
        Tile("Reddit", "https://www.reddit.com/", "r", "linear-gradient(145deg,#ff8a3d,#ff4500)"),
        Tile("GitHub", "https://github.com/", "GH", "linear-gradient(145deg,#3b3f47,#1b1f24)"),
        Tile("Wikipedia", "https://en.m.wikipedia.org/", "W", "linear-gradient(145deg,#6b7280,#374151)"),
    )

    private fun esc(s: String) = Html.escapeHtml(s)

    fun formatBytes(b: Long): String = when {
        b >= 1L shl 30 -> String.format("%.1f GB", b / (1L shl 30).toDouble())
        b >= 1L shl 20 -> String.format("%.1f MB", b / (1L shl 20).toDouble())
        b >= 1L shl 10 -> "${b / 1024} KB"
        else -> "$b B"
    }

    fun formatSeconds(s: Long): String = when {
        s >= 86_400 -> "${s / 86_400}d ${(s % 86_400) / 3600}h"
        s >= 3600 -> "${s / 3600}h ${(s % 3600) / 60}m"
        s >= 60 -> "${s / 60}m"
        else -> "${s}s"
    }

    private fun tileHtml(t: Tile) =
        "<a class='tile' href='${esc(t.url)}'><span class='ic' style='background:${t.bg}'>${esc(t.glyph)}</span>" +
            "<span class='lb'>${esc(t.label)}</span></a>"

    fun html(ctx: Context, prefs: Prefs, private: Boolean): String {
        val stats = QuantumApp.stats
        val engine = prefs.searchEngine
        val tiles = TILES.joinToString("") { tileHtml(it) }
        val known = TILES.map { it.url }.toSet()
        val bookmarks = QuantumApp.bookmarks.all().filter { it.url !in known }.take(4)
        val bookmarkHtml = if (bookmarks.isEmpty()) "" else
            "<div class='sec'>Bookmarks</div><div class='grid'>" + bookmarks.joinToString("") { b ->
                val name = b.title.ifBlank { b.url }
                tileHtml(Tile(name.take(14), b.url, name.trim().take(1).uppercase(), "linear-gradient(145deg,#3a2f7a,#211a4d)"))
            } + "</div>"
        val glow = if (private) "#c026d3" else "#7c5cff"
        val actions = "<div class='acts'>" + listOf(
            Triple("🕘", "History", "quantum://history"), Triple("🎵", "Playlists", "quantum://playlists"),
            Triple("🔖", "Bookmarks", "quantum://bookmarks"), Triple("⬇", "Downloads", "quantum://downloads"),
        ).joinToString("") { (i, l, u) -> "<a href='$u'><span>$i</span>$l</a>" } + "</div>"
        val recent = if (private) "" else QuantumApp.history.all().take(5).let { r ->
            if (r.isEmpty()) "" else "<div class='sec'>Continue</div><div class='recent'>" + r.joinToString("") { e ->
                val host = android.net.Uri.parse(e.url).host.orEmpty().removePrefix("www.").removePrefix("m.")
                "<a href='${esc(e.url)}'><b>${esc(e.title.ifBlank { e.url }.take(70))}</b><i>${esc(host)}</i></a>"
            } + "</div>"
        }
        val note = if (private) {
            val cookies = if (BrowserTab.privateProfileSupported)
                "Cookies and site data are kept apart from normal tabs and wiped when you close the last private tab."
            else
                "On this phone, cookies are shared with normal tabs. Updating Android System WebView keeps them apart."
            "<div class='priv glass'><b>🕶 Private tab</b><br>Pages here aren't saved to history, cache or form data. Shields stay up. $cookies</div>"
        } else
            "<div class='chips'><span>🛡 ${stats.blocked} blocked</span><span>${formatBytes(stats.bytesSaved)} saved</span>" +
                "<span>${formatSeconds(stats.secondsSaved)} faster</span></div>"
        return """<!doctype html><html><head><meta charset='utf-8'>
<meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'>
<title>${if (private) "Private tab" else "New tab"}</title>
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;min-height:100%}
body{font-family:'Google Sans',Roboto,sans-serif;color:#eeecff;padding:40px 18px 28px;min-height:100vh;overflow-x:hidden;
 background:linear-gradient(180deg,#120e2e,#0b0920 70%,#07061a)}
#sky{position:fixed;left:0;top:0;width:100%;height:100%;z-index:-1;pointer-events:none}
.orb{position:fixed;border-radius:50%;z-index:-2;pointer-events:none;will-change:transform}
.o1{width:120vw;height:120vw;left:-45vw;top:-55vw;background:radial-gradient(circle,${glow}55 0%,transparent 62%);animation:drift1 18s ease-in-out infinite alternate}
.o2{width:100vw;height:100vw;right:-50vw;top:30vh;background:radial-gradient(circle,#22d3ee30 0%,transparent 62%);animation:drift2 22s ease-in-out infinite alternate}
.o3{width:90vw;height:90vw;left:-30vw;bottom:-40vw;background:radial-gradient(circle,#c026d328 0%,transparent 62%);animation:drift1 26s ease-in-out infinite alternate-reverse}
@keyframes drift1{from{transform:translate(0,0) scale(1)}to{transform:translate(14vw,8vh) scale(1.15)}}
@keyframes drift2{from{transform:translate(0,0) scale(1.1)}to{transform:translate(-16vw,-6vh) scale(.95)}}
@keyframes rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes shine{from{background-position:0% 50%}to{background-position:200% 50%}}
.in{opacity:0;animation:rise .6s cubic-bezier(.2,.8,.2,1) forwards}
.d1{animation-delay:.05s}.d2{animation-delay:.12s}.d3{animation-delay:.2s}.d4{animation-delay:.28s}.d5{animation-delay:.36s}.d6{animation-delay:.44s}
.glass{background:linear-gradient(145deg,#ffffff14,#ffffff06);border:1px solid #ffffff1f;border-radius:24px;
 box-shadow:0 10px 30px #0006,inset 0 1px 0 #ffffff22}
.blur{-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
.clock{text-align:center;font-size:78px;font-weight:800;letter-spacing:-2px;line-height:1;
 background:linear-gradient(90deg,#8b5cf6,#60a5fa,#22d3ee,#8b5cf6);background-size:200% 100%;animation:shine 8s linear infinite;
 -webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 0 18px ${glow}55)}
.date{text-align:center;color:#c9c5ef;font-size:15px;margin-top:10px;letter-spacing:.3px}
.hello{text-align:center;font-size:18px;margin-top:10px;color:#e6e3ff}
.logo{text-align:center;margin:26px 0 4px;font-size:32px;font-weight:800;letter-spacing:8px;
 background:linear-gradient(90deg,#8b5cf6,#22d3ee);-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{text-align:center;font-size:11px;letter-spacing:7px;color:#8f8bc0;margin-bottom:22px}
form{display:flex;align-items:center;padding:5px;margin-bottom:14px;border-radius:32px;box-shadow:0 0 30px ${glow}33,0 10px 30px #0006}
input{flex:1;min-width:0;background:transparent;border:0;outline:none;color:#fff;font-size:16px;padding:12px 16px}
input::placeholder{color:#a7a3d6}
.mic,button{flex:none;width:44px;height:44px;border-radius:50%;display:flex;align-items:center;justify-content:center;
 border:0;color:#fff;font-size:19px;text-decoration:none}
.mic{background:#ffffff14;margin-right:6px}
button{background:linear-gradient(135deg,#8b5cf6,#22d3ee)}
.chips{display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin-bottom:22px}
.chips span{font-size:11px;color:#b9b5e6;background:#ffffff0a;border:1px solid #ffffff12;padding:5px 10px;border-radius:20px}
.priv{padding:14px 16px;font-size:13px;line-height:1.55;margin-bottom:22px;border-color:#c026d366}
.dock{padding:18px 12px 14px;margin-bottom:6px}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:18px 8px}
.tile{display:flex;flex-direction:column;align-items:center;text-decoration:none;color:#dcd9f7}
.ic{width:58px;height:58px;border-radius:19px;display:flex;align-items:center;justify-content:center;font-size:22px;
 font-weight:800;color:#fff;box-shadow:0 8px 18px #0009,inset 0 1px 0 #ffffff40;transition:transform .15s}
.tile:active .ic{transform:scale(.9)}
.lb{font-size:12px;margin-top:8px;max-width:76px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.sec{margin:26px 4px 12px;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#8f8bc0}
.acts{display:flex;gap:8px;margin:0 0 16px}
.acts a{flex:1;display:flex;flex-direction:column;align-items:center;gap:5px;text-decoration:none;color:#cfcaf7;font-size:11px;
 padding:12px 0;border-radius:18px;background:linear-gradient(145deg,#ffffff12,#ffffff05);border:1px solid #ffffff1a;transition:transform .15s}
.acts a:active{transform:scale(.94)}
.acts a span{font-size:19px}
.recent a{display:flex;flex-direction:column;text-decoration:none;padding:12px 16px;margin-bottom:8px;border-radius:18px;
 background:linear-gradient(145deg,#ffffff10,#ffffff04);border:1px solid #ffffff14}
.recent b{color:#eeecff;font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.recent i{color:#8f8bc0;font-size:11px;font-style:normal;margin-top:3px}
.tip{display:block;margin-top:22px;text-align:center;font-size:12px;color:#9b97c4;text-decoration:none}
.tip b{color:#22d3ee}
.foot{margin-top:30px;text-align:center;font-size:11px;color:#7d79ad}
@media (prefers-reduced-motion:reduce){.orb,.clock{animation:none}.in{animation:none;opacity:1}}
</style></head><body>
<div class='orb o1'></div><div class='orb o2'></div><div class='orb o3'></div>
<canvas id='sky'></canvas>
<div class='in d1'><div class='clock' id='clock'>--:--</div><div class='date' id='date'></div><div class='hello' id='hello'></div></div>
<div class='in d2'><div class='logo'>QUANTUM</div><div class='sub'>PRIVATE BROWSER</div></div>
<form class='glass blur in d3' action='${esc(engine.url)}' method='get'>
 <input name='${engine.param}' placeholder='Search ${esc(engine.label)} or type a link' autocomplete='off' enterkeyhint='go'>
 <a class='mic' href='quantum://voice' aria-label='Search by voice'>🎤</a>
 <button aria-label='Search'>⌕</button></form>
<div class='in d3'>$note</div>
<div class='in d4'>$actions</div>
<div class='glass blur dock in d5'><div class='grid'>$tiles</div></div>
<div class='in d6'>$recent
$bookmarkHtml
<a class='tip' href='quantum://shortcuts'>Tip: tap 🎤 and speak in Tamil, or type <b>yt</b> and your words to search YouTube</a>
<div class='foot'>Shields on · ${Shields.ruleCount} filter rules · ${stats.httpsUpgrades} HTTPS upgrades</div></div>
<script>
(function(){
  function pad(n){ return (n < 10 ? '0' : '') + n; }
  function tick(){
    var d = new Date(), h = d.getHours();
    document.getElementById('clock').textContent = pad(h) + ':' + pad(d.getMinutes());
    document.getElementById('date').textContent = d.toLocaleDateString('en-GB', {weekday:'long', day:'numeric', month:'short'});
    document.getElementById('hello').textContent =
      h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 21 ? 'Good evening' : 'Good night';
  }
  tick(); setInterval(tick, 10000);
  var c = document.getElementById('sky'), x = c.getContext('2d');
  function draw(){
    var s = window.devicePixelRatio || 1, w = c.width = innerWidth * s, ht = c.height = innerHeight * s;
    var seed = 7; function rnd(){ seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }
    var p = []; for (var i = 0; i < 46; i++) p.push([rnd() * w, rnd() * ht]);
    var lim = 120 * s;
    x.lineWidth = s * 0.6;
    for (var a = 0; a < p.length; a++) for (var b = a + 1; b < p.length; b++) {
      var dx = p[a][0] - p[b][0], dy = p[a][1] - p[b][1], dd = Math.sqrt(dx * dx + dy * dy);
      if (dd < lim) { x.strokeStyle = 'rgba(124,92,255,' + (0.22 * (1 - dd / lim)) + ')';
        x.beginPath(); x.moveTo(p[a][0], p[a][1]); x.lineTo(p[b][0], p[b][1]); x.stroke(); }
    }
    x.fillStyle = 'rgba(160,150,255,0.55)';
    for (var k = 0; k < p.length; k++) { x.beginPath(); x.arc(p[k][0], p[k][1], (1 + (k % 3)) * s, 0, 6.3); x.fill(); }
  }
  draw(); addEventListener('resize', draw);
})();
</script>
</body></html>"""
    }
}
