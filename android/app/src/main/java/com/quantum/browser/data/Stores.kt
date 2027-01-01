package com.quantum.browser.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class PageEntry(val title: String, val url: String, val time: Long = System.currentTimeMillis())

/** Small JSON-file list store; good enough for bookmarks and a capped history. */
open class PageStore(context: Context, fileName: String, private val cap: Int) {

    private val file = File(context.filesDir, fileName)
    private val items = ArrayList<PageEntry>()

    init {
        runCatching {
            if (file.exists()) {
                val arr = JSONArray(file.readText())
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    items.add(PageEntry(o.optString("t"), o.optString("u"), o.optLong("ts")))
                }
            }
        }
    }

    @Synchronized fun all(): List<PageEntry> = items.toList()

    @Synchronized fun contains(url: String) = items.any { it.url == url }

    @Synchronized fun add(entry: PageEntry, dedupe: Boolean = true) {
        if (dedupe) items.removeAll { it.url == entry.url }
        items.add(0, entry)
        while (items.size > cap) items.removeAt(items.size - 1)
        save()
    }

    @Synchronized fun remove(url: String) {
        items.removeAll { it.url == url }; save()
    }

    @Synchronized fun clear() {
        items.clear(); save()
    }

    @Synchronized fun search(q: String, limit: Int = 8): List<PageEntry> {
        val s = q.lowercase()
        return items.asSequence().filter { it.url.lowercase().contains(s) || it.title.lowercase().contains(s) }.take(limit).toList()
    }

    private fun save() {
        val arr = JSONArray()
        items.forEach { arr.put(JSONObject().put("t", it.title).put("u", it.url).put("ts", it.time)) }
        runCatching { file.writeText(arr.toString()) }
    }
}

class Bookmarks(context: Context) : PageStore(context, "bookmarks.json", 5000)
class History(context: Context) : PageStore(context, "history.json", 3000)

/** Lifetime Shields counters shown on the new tab page, like Brave's stats widget. */
class Stats(context: Context) {
    private val sp = context.getSharedPreferences("quantum_stats", Context.MODE_PRIVATE)

    @Volatile var blocked = sp.getLong("blocked", 0); private set
    @Volatile var httpsUpgrades = sp.getLong("https", 0); private set

    @Synchronized fun addBlocked() { blocked++ ; if (blocked % 25 == 0L) flush() }
    @Synchronized fun addHttpsUpgrade() { httpsUpgrades++; flush() }

    /** Average blocked ad/tracker payload ≈ 50 KB and ≈ 50 ms of load time (Brave uses similar estimates). */
    val bytesSaved get() = blocked * 50_000L
    val secondsSaved get() = blocked * 50L / 1000L

    fun flush() = sp.edit().putLong("blocked", blocked).putLong("https", httpsUpgrades).apply()

    fun reset() { blocked = 0; httpsUpgrades = 0; flush() }
}

/** Named video playlists. Each holds pages (YouTube or any site) that play on their own site, in order. */
class Playlists(context: Context) {
    private val file = File(context.filesDir, "playlists.json")
    private val lists = LinkedHashMap<String, ArrayList<PageEntry>>()

    init {
        runCatching {
            if (file.exists()) {
                val root = JSONObject(file.readText())
                root.keys().forEach { name ->
                    val arr = root.getJSONArray(name)
                    lists[name] = ArrayList((0 until arr.length()).map {
                        val o = arr.getJSONObject(it); PageEntry(o.optString("t"), o.optString("u"), o.optLong("ts"))
                    })
                }
            }
        }
    }

    @Synchronized fun names(): List<String> = lists.keys.toList()

    @Synchronized fun items(name: String): List<PageEntry> = lists[name]?.toList() ?: emptyList()

    @Synchronized fun create(name: String) { lists.getOrPut(name) { ArrayList() }; save() }

    /** Adds the page to the end of the list, creating it if needed. Returns false if it was already there. */
    @Synchronized fun add(name: String, entry: PageEntry): Boolean {
        val l = lists.getOrPut(name) { ArrayList() }
        if (l.any { it.url == entry.url }) return false
        l.add(entry); save(); return true
    }

    @Synchronized fun remove(name: String, url: String) { lists[name]?.removeAll { it.url == url }; save() }

    @Synchronized fun delete(name: String) { lists.remove(name); save() }

    private fun save() {
        val root = JSONObject()
        lists.forEach { (name, l) ->
            val arr = JSONArray()
            l.forEach { arr.put(JSONObject().put("t", it.title).put("u", it.url).put("ts", it.time)) }
            root.put(name, arr)
        }
        runCatching { file.writeText(root.toString()) }
    }
}

/**
 * Search shortcuts typed in the address bar, like "!yt lofi music" or "yt lofi music".
 * Returns the search address, or null when the input doesn't start with a shortcut.
 */
object SearchShortcuts {
    val ALL = linkedMapOf(
        "yt" to ("YouTube" to "https://m.youtube.com/results?search_query="),
        "g" to ("Google" to "https://www.google.com/search?q="),
        "w" to ("Wikipedia" to "https://en.m.wikipedia.org/w/index.php?search="),
        "ta" to ("Tamil Wikipedia" to "https://ta.m.wikipedia.org/w/index.php?search="),
        "img" to ("Images" to "https://www.google.com/search?tbm=isch&q="),
        "news" to ("News" to "https://news.google.com/search?q="),
        "map" to ("Maps" to "https://www.google.com/maps/search/"),
        "gh" to ("GitHub" to "https://github.com/search?q="),
        "r" to ("Reddit" to "https://www.reddit.com/search/?q="),
        "x" to ("X" to "https://x.com/search?q="),
        "a" to ("Amazon" to "https://www.amazon.com/s?k="),
        "ddg" to ("DuckDuckGo" to "https://duckduckgo.com/?q="),
        "brave" to ("Brave Search" to "https://search.brave.com/search?q="),
        "tr" to ("Translate to Tamil" to "https://translate.google.com/?sl=auto&tl=ta&text="),
    )

    fun resolve(input: String): String? {
        val s = input.trim()
        val space = s.indexOf(' ')
        if (space <= 0) return null
        val head = s.substring(0, space).lowercase()
        val bang = head.startsWith("!")
        val key = head.removePrefix("!")
        // Without "!", only "yt" counts, so ordinary searches that start with "a" or "w" stay searches.
        if (!bang && key != "yt") return null
        val target = ALL[key] ?: return null
        val q = s.substring(space + 1).trim()
        if (q.isEmpty()) return null
        return target.second + java.net.URLEncoder.encode(q, "UTF-8")
    }

    fun help(): String = ALL.entries.joinToString("\n") { "!${it.key}  ${it.value.first}" }
}
