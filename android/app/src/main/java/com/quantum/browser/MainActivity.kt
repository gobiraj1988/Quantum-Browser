package com.quantum.browser

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.app.KeyguardManager
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.hardware.biometrics.BiometricPrompt
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.text.format.DateUtils
import android.util.Patterns
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.speech.RecognizerIntent
import android.webkit.GeolocationPermissions
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebStorage
import android.webkit.WebView
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.AutoCompleteTextView
import android.widget.BaseAdapter
import android.widget.EditText
import android.widget.Filter
import android.widget.Filterable
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import com.quantum.browser.ai.QuantumAi
import com.quantum.browser.data.PageEntry
import com.quantum.browser.data.SearchShortcuts
import com.quantum.browser.shields.FilterMatcher
import com.quantum.browser.shields.PrivacyScripts
import com.quantum.browser.shields.Shields
import com.quantum.browser.ui.SwipeBar
import com.quantum.browser.ui.Ui
import com.quantum.browser.ui.Ui.dp

class MainActivity : Activity(), TabHost {

    private val prefs get() = QuantumApp.prefs
    private val tabs = ArrayList<BrowserTab>()
    private var current: BrowserTab? = null

    private lateinit var root: LinearLayout
    private lateinit var topBar: LinearLayout
    private lateinit var urlBar: AutoCompleteTextView
    private lateinit var siteIcon: TextView
    private lateinit var shieldsBtn: TextView
    private lateinit var progress: ProgressBar
    private lateinit var findBar: LinearLayout
    private lateinit var findInput: EditText
    private lateinit var findCount: TextView
    private lateinit var content: FrameLayout
    private lateinit var fullscreen: FrameLayout
    private lateinit var tabsBtn: TextView
    private lateinit var backBtn: TextView
    private lateinit var fwdBtn: TextView
    private lateinit var bottomBar: LinearLayout
    /** Side button shown on YouTube while the browser bars are hidden: tap for home, hold for the menu. */
    private lateinit var homeBtn: TextView

    private var customView: View? = null

    // Playlist that is playing: the next item opens when the current video ends.
    private var queue: List<PageEntry> = emptyList()
    private var queueIndex = -1
    private var queueName = ""
    private var queueTab: BrowserTab? = null
    private var queueAdvancedAt = 0L
    private val queueHandler = Handler(Looper.getMainLooper())
    private val queueTick = object : Runnable {
        override fun run() {
            checkQueue()
            if (queueIndex >= 0) queueHandler.postDelayed(this, 1500)
        }
    }
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    /** Private tabs lock when the app goes to the background, if the phone has a screen lock. */
    private var privateLocked = false
    private var unlocking = false
    /** Set while our own voice or file picker is open, so coming back from it doesn't lock private tabs. */
    private var keepUnlocked = false
    private lateinit var lockCover: LinearLayout
    private var pendingPermission: PermissionRequest? = null
    private var pendingGeo: Pair<String, GeolocationPermissions.Callback>? = null

    // ── Lifecycle ────────────────────────────────────────────────────────────────────────────
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        buildUi()
        setContentView(root)
        registerBack()
        BrowserTab.clearPrivateProfile()   // nothing private survives a restart

        if (!handleIntent(intent)) restoreTabsOrNew()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onPause() {
        super.onPause()
        current?.webView?.onPause()
        current?.webView?.pauseTimers()   // stops JS timers and layout in every tab while in the background
        saveTabs()
        QuantumApp.stats.flush()
        CookieManager.getInstance().flush()
    }

    override fun onResume() {
        super.onResume()
        tabs.forEach { it.configure() }   // pick up changes made in Settings
        placeAddressBar()
        current?.webView?.resumeTimers()
        current?.webView?.onResume()
        keepUnlocked = false
        updateLock()
    }

    override fun onStop() {
        super.onStop()
        if (keepUnlocked || unlocking) return
        if (prefs.lockPrivateTabs && tabs.any { it.isPrivate } && canLock()) { privateLocked = true; updateLock(prompt = false) }
    }

    override fun onDestroy() {
        stopQueue()
        if (isFinishing && prefs.clearOnExit) clearBrowsingData(silent = true)
        tabs.forEach { it.destroy() }
        tabs.clear()
        super.onDestroy()
    }

    private fun handleIntent(i: Intent?): Boolean {
        val target = when (i?.action) {
            Intent.ACTION_VIEW -> i.dataString
            Intent.ACTION_SEND -> i.getStringExtra(Intent.EXTRA_TEXT)?.let { toUrl(it) }
            Intent.ACTION_WEB_SEARCH -> i.getStringExtra("query")?.let { prefs.searchEngine.queryUrl(it) }
            else -> null
        } ?: return false
        openInNewTab(target, false)
        return true
    }

    // ── UI construction ──────────────────────────────────────────────────────────────────────
    private fun buildUi() {
        root = Ui.vertical(this).apply { setBackgroundColor(Ui.BG) }

        // Top bar: site security icon · URL field · Shields button
        topBar = SwipeBar(this) { swipeTab(it) }.apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(6), dp(6), dp(6), dp(6))
            setBackgroundColor(Ui.BG)
        }
        siteIcon = Ui.iconButton(this, "🔍", "Site information") { showSiteInfo() }.apply { textSize = 16f }
        urlBar = AutoCompleteTextView(this).apply {
            hint = "Search or enter address"
            setHintTextColor(Ui.MUTED)
            setTextColor(Ui.TEXT)
            textSize = 15f
            isSingleLine = true
            imeOptions = EditorInfo.IME_ACTION_GO
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            background = Ui.rounded(Ui.SURFACE, dp(22).toFloat())
            setPadding(dp(16), dp(10), dp(16), dp(10))
            setSelectAllOnFocus(true)
            threshold = 1
            setDropDownBackgroundDrawable(Ui.rounded(Ui.SURFACE, dp(12).toFloat()))
            setAdapter(SuggestionAdapter())
            onItemClickListener = AdapterView.OnItemClickListener { parent, _, pos, _ ->
                val e = parent.getItemAtPosition(pos) as PageEntry
                navigate(e.url)
            }
            setOnEditorActionListener { v, actionId, event ->
                if (actionId == EditorInfo.IME_ACTION_GO || event?.keyCode == KeyEvent.KEYCODE_ENTER) {
                    navigate(v.text.toString()); true
                } else false
            }
            setOnFocusChangeListener { _, has ->
                if (!has) setText(current?.displayUrl ?: "", false)
            }
        }
        shieldsBtn = Ui.iconButton(this, "🛡", "Shields") { showShieldsPanel() }.apply {
            textSize = 15f
            setTextColor(Color.WHITE)
            setPadding(dp(10), 0, dp(10), 0)
        }
        topBar.addView(siteIcon)
        topBar.addView(urlBar, LinearLayout.LayoutParams(0, dp(44), 1f).apply { marginStart = dp(2); marginEnd = dp(2) })
        topBar.addView(Ui.iconButton(this, "🎤", "Search by voice") { startVoice() }.apply { textSize = 17f })
        topBar.addView(shieldsBtn)
        root.addView(topBar)

        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressTintList = android.content.res.ColorStateList.valueOf(Ui.ACCENT)
            visibility = View.INVISIBLE
        }
        buildFindBar()
        root.addView(findBar)

        val stack = FrameLayout(this)
        content = FrameLayout(this)
        fullscreen = FrameLayout(this).apply { setBackgroundColor(Color.BLACK); visibility = View.GONE }
        stack.addView(content, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        stack.addView(fullscreen, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        // The progress bar floats over the page. When it sat in the layout, showing and hiding it
        // resized the WebView by 3 dp on every load, and full-height pages like YouTube Shorts
        // re-snapped and jumped while scrolling.
        stack.addView(progress, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3), Gravity.TOP))
        lockCover = Ui.vertical(this).apply {
            gravity = Gravity.CENTER
            setBackgroundColor(Ui.PRIVATE)
            visibility = View.GONE
            isClickable = true   // nothing under it can be touched while locked
            addView(Ui.text(this@MainActivity, "🔒", 44f).apply { gravity = Gravity.CENTER })
            addView(Ui.text(this@MainActivity, "Private tabs are locked", 18f, Ui.TEXT, bold = true).apply {
                gravity = Gravity.CENTER; setPadding(0, dp(12), 0, dp(20))
            })
            addView(Ui.text(this@MainActivity, "Unlock", 16f, Color.WHITE, bold = true).apply {
                gravity = Gravity.CENTER
                background = Ui.rounded(Ui.PRIVATE_ACCENT, dp(24).toFloat())
                setPadding(dp(36), dp(12), dp(36), dp(12))
                setOnClickListener { promptUnlock() }
            })
        }
        stack.addView(lockCover, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(stack, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        // Bottom bar like Brave mobile: back · forward · new tab · tabs · menu
        bottomBar = SwipeBar(this) { swipeTab(it) }.apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Ui.BG)
            gravity = Gravity.CENTER_VERTICAL
        }
        backBtn = Ui.iconButton(this, "←", "Back") { current?.webView?.takeIf { it.canGoBack() }?.goBack() }
        fwdBtn = Ui.iconButton(this, "→", "Forward") { current?.webView?.takeIf { it.canGoForward() }?.goForward() }
        val newTab = Ui.iconButton(this, "＋", "New tab") { openInNewTab(null, current?.isPrivate == true) }
        tabsBtn = Ui.iconButton(this, "1", "Tabs") { showTabSwitcher() }.apply {
            textSize = 14f
            background = Ui.rounded(Color.TRANSPARENT, dp(6).toFloat())
        }
        val menu = Ui.iconButton(this, "⋮", "Menu") { showMenu(it) }
        newTab.setOnLongClickListener { openInNewTab(null, true); true }
        listOf(backBtn, fwdBtn, newTab, tabsBtn, menu).forEach {
            bottomBar.addView(it, LinearLayout.LayoutParams(0, dp(52), 1f))
        }
        root.addView(bottomBar)

        homeBtn = TextView(this).apply {
            text = "Q"
            setTextColor(Color.WHITE)
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            contentDescription = "Quantum home"
            background = GradientDrawable().apply {
                setColor(0xD97C5CFF.toInt())
                val r = dp(28).toFloat()
                cornerRadii = floatArrayOf(0f, 0f, r, r, r, r, 0f, 0f)
            }
            elevation = dp(6).toFloat()
            visibility = View.GONE
            setOnClickListener { goHome() }
            setOnLongClickListener { showMenu(it); true }
        }
        stack.addView(homeBtn, FrameLayout.LayoutParams(dp(30), dp(56), Gravity.START or Gravity.CENTER_VERTICAL))

        placeAddressBar()
        applyInsets()
    }

    /** Puts the address bar above the bottom buttons (one-hand use) or at the top, as set in Settings. */
    private fun placeAddressBar() {
        root.removeView(topBar)
        val index = if (prefs.addressBarBottom) root.childCount - 1 else 0
        root.addView(topBar, index)
    }

    private fun buildFindBar() {
        findBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Ui.SURFACE)
            setPadding(dp(10), dp(4), dp(4), dp(4))
            visibility = View.GONE
        }
        findInput = EditText(this).apply {
            hint = "Find in page"; setHintTextColor(Ui.MUTED); setTextColor(Ui.TEXT); isSingleLine = true
            background = null
            addTextChangedListener(object : android.text.TextWatcher {
                override fun afterTextChanged(s: android.text.Editable?) { current?.webView?.findAllAsync(s.toString()) }
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            })
        }
        findCount = Ui.text(this, "", 13f, Ui.MUTED)
        findBar.addView(findInput, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        findBar.addView(findCount)
        findBar.addView(Ui.iconButton(this, "↑", "Previous match") { current?.webView?.findNext(false) })
        findBar.addView(Ui.iconButton(this, "↓", "Next match") { current?.webView?.findNext(true) })
        findBar.addView(Ui.iconButton(this, "✕", "Close find") { closeFind() })
    }

    /** targetSdk 35+ is edge-to-edge: pad for system bars and the keyboard ourselves. */
    @Suppress("DEPRECATION")
    private fun applyInsets() {
        root.setOnApplyWindowInsetsListener { v, insets ->
            if (customView != null) {
                v.setPadding(0, 0, 0, 0)   // full-screen video uses the whole screen
            } else if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime() or WindowInsets.Type.displayCutout())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            } else {
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
    }

    private fun registerBack() {
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { handleBack() }
        }
    }

    /** Below API 33 there is no OnBackInvokedDispatcher, so the back key arrives here. */
    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK && Build.VERSION.SDK_INT < 33) { handleBack(); return true }
        return super.onKeyDown(keyCode, event)
    }

    private fun handleBack() {
        val tab = current
        when {
            customView != null -> hideCustomView()
            findBar.visibility == View.VISIBLE -> closeFind()
            tab != null && tab.webView.canGoBack() -> tab.webView.goBack()
            tab != null && tab.isPrivate -> closeTab(tab)
            else -> moveTaskToBack(true)
        }
    }

    // ── Tabs ─────────────────────────────────────────────────────────────────────────────────
    override fun openInNewTab(url: String?, private: Boolean, transport: Message?) {
        val tab = BrowserTab(this, private, prefs, this)
        tabs.add(tab)
        switchTo(tab)
        when {
            transport != null -> {
                (transport.obj as WebView.WebViewTransport).webView = tab.webView
                transport.sendToTarget()
            }
            url != null -> tab.load(url)
            else -> { tab.showNewTab(); urlBar.requestFocus(); showKeyboard() }
        }
    }

    private fun switchTo(tab: BrowserTab) {
        current?.takeIf { it !== tab }?.captureThumb()
        current?.webView?.onPause()
        content.removeAllViews()
        content.addView(tab.webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        current = tab
        tab.webView.onResume()
        tab.loadDeferred()
        refreshChrome()
        updateLock()
    }

    /** Swipe on the address bar or bottom bar: +1 next tab, -1 previous tab, with a short slide. */
    private fun swipeTab(dir: Int) {
        val i = tabs.indexOf(current ?: return)
        val next = tabs.getOrNull(i + dir) ?: run { toast(if (dir > 0) "This is the last tab" else "This is the first tab"); return }
        switchTo(next)
        content.translationX = dir * content.width * 0.25f
        content.alpha = 0.4f
        content.animate().translationX(0f).alpha(1f).setDuration(220).start()
        toast("Tab ${i + dir + 1} of ${tabs.size}")
    }

    private fun closeTab(tab: BrowserTab) {
        val idx = tabs.indexOf(tab)
        tabs.remove(tab)
        content.removeView(tab.webView)
        val wasPrivate = tab.isPrivate
        tab.destroy()
        if (wasPrivate && tabs.none { it.isPrivate }) {
            Toast.makeText(this, "Private session closed", Toast.LENGTH_SHORT).show()
            privateLocked = false
            content.postDelayed({ if (tabs.none { it.isPrivate }) BrowserTab.clearPrivateProfile() }, 800)
        }
        if (tabs.isEmpty()) { current = null; openInNewTab(null, false); return }
        if (current === tab) switchTo(tabs[(idx - 1).coerceAtLeast(0)]) else refreshChrome()
    }

    private fun saveTabs() {
        val urls = tabs.filter { !it.isPrivate && !it.isNewTab }.map { it.url }
        prefs.sp.edit().putString("open_tabs", urls.joinToString("\n")).apply()
    }

    private fun restoreTabsOrNew() {
        val saved = if (prefs.restoreTabs) prefs.sp.getString("open_tabs", "").orEmpty().lines().filter { it.isNotBlank() } else emptyList()
        saved.forEach { u ->
            val tab = BrowserTab(this, false, prefs, this)
            tabs.add(tab); tab.defer(u)
        }
        // A fresh start lands on the Quantum home screen. Saved tabs wait in the tab view and load
        // only when opened. Anyone who wants YouTube first can turn that on in Settings.
        val youtube = if (prefs.startWithYouTube) tabs.lastOrNull { isYouTubeTab(it) } else null
        if ((applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0)
            android.util.Log.i("QuantumNav", "launch saved=${saved.size} youtubeFirst=${prefs.startWithYouTube}")
        when {
            youtube != null -> switchTo(youtube)
            prefs.startWithYouTube -> openInNewTab(YOUTUBE_URL, false)
            else -> goHome()
        }
    }

    private fun isYouTubeTab(t: BrowserTab) = !t.isPrivate && Uri.parse(t.url).host?.let { BrowserTab.isYouTube(it) } == true

    /** Shows the Quantum home screen, keeping the other tabs (YouTube included) open behind it. */
    private fun goHome() {
        val home = tabs.lastOrNull { it.isNewTab && it.isPrivate == (current?.isPrivate == true) }
        if (home != null) { if (home !== current) switchTo(home); return }
        val tab = BrowserTab(this, current?.isPrivate == true, prefs, this)
        tabs.add(tab)
        switchTo(tab)
        tab.showNewTab()
    }

    /** A tile on the home screen goes back to the site's open tab, as an app would, instead of loading it again. */
    override fun openFromHome(tab: BrowserTab, url: String): Boolean {
        val uri = Uri.parse(url)
        if (!(uri.path.isNullOrEmpty() || uri.path == "/") || uri.query != null) return false
        val key = siteKey(uri.host ?: return false)
        val open = tabs.lastOrNull {
            it !== tab && it.isPrivate == tab.isPrivate && !it.isNewTab && siteKey(Uri.parse(it.url).host.orEmpty()) == key
        } ?: return false
        switchTo(open)
        return true
    }

    private fun siteKey(h: String) = h.lowercase().removePrefix("www.").removePrefix("m.")

    /** On YouTube the browser bars step aside so it looks like the YouTube app; the side button brings them back. */
    private fun applyChromeMode() {
        val tab = current ?: return
        if (customView != null) return
        val app = prefs.youtubeAppMode && !tab.isPrivate && tab.pageHost?.let { BrowserTab.isYouTube(it) } == true
        topBar.visibility = if (app) View.GONE else View.VISIBLE
        bottomBar.visibility = if (app) View.GONE else View.VISIBLE
        homeBtn.visibility = if (app) View.VISIBLE else View.GONE
        if (app) root.setBackgroundColor(YOUTUBE_BG)
    }

    private fun downloadVideo(tab: BrowserTab) {
        val h = tab.pageHost
        if (h != null && BrowserTab.isYouTube(h)) { showYouTubeDownloadNote(); return }
        tab.webView.evaluateJavascript(PrivacyScripts.VIDEO_SOURCES) { raw ->
            val list = runCatching {
                val arr = org.json.JSONArray(org.json.JSONArray("[$raw]").getString(0))
                List(arr.length()) { arr.getString(it) }
            }.getOrDefault(emptyList())
            val ua = tab.webView.settings.userAgentString
            fun save(u: String) {
                val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(MimeTypeMap.getFileExtensionFromUrl(u)) ?: "video/mp4"
                onDownload(tab, u, ua, "", mime)
            }
            when {
                list.isEmpty() -> toast("No downloadable video on this page. Many sites stream videos in pieces that can't be saved.")
                list.size == 1 -> save(list[0])
                else -> AlertDialog.Builder(this).setTitle("Choose a video")
                    .setItems(list.map { Uri.parse(it).lastPathSegment ?: it }.toTypedArray()) { _, i -> save(list[i]) }
                    .setNegativeButton("Cancel", null).show()
            }
        }
    }

    /** Tabs as picture cards, two to a row. Private tabs show no picture, and nothing while locked. */
    private fun showTabSwitcher() {
        current?.captureThumb()
        val dialog = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        val page = Ui.vertical(this).apply { setBackgroundColor(Ui.BG); setPadding(dp(12), dp(20), dp(12), dp(12)) }
        val header = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val title = Ui.text(this, "", 20f, Ui.TEXT, bold = true)
        header.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(6) })
        header.addView(Ui.iconButton(this, "✕", "Close tab view") { dialog.dismiss() })
        page.addView(header)
        val grid = GridLayout(this).apply { columnCount = 2 }
        fun render() {
            title.text = if (tabs.size == 1) "1 tab" else "${tabs.size} tabs"
            grid.removeAllViews()
            tabs.forEach { t ->
                val locked = t.isPrivate && privateLocked
                val card = Ui.vertical(this).apply {
                    setPadding(dp(6), dp(6), dp(6), dp(8))
                    background = Ui.rounded(
                        if (t === current) (if (t.isPrivate) Ui.PRIVATE_ACCENT else Ui.ACCENT) else if (t.isPrivate) Ui.PRIVATE else Ui.SURFACE,
                        dp(18).toFloat())
                    setOnClickListener { switchTo(t); dialog.dismiss() }
                }
                val pic = FrameLayout(this).apply { background = Ui.rounded(Ui.SURFACE_2, dp(12).toFloat()); clipToOutline = true }
                val bmp = t.thumb
                if (bmp != null && !t.isPrivate) {
                    pic.addView(ImageView(this).apply { setImageBitmap(bmp); scaleType = ImageView.ScaleType.CENTER_CROP },
                        FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                } else {
                    val glyph = when { locked -> "🔒"; t.isPrivate -> "🕶"; t.isNewTab -> "⌂"; else -> (Uri.parse(t.url).host ?: "?").removePrefix("www.").take(1).uppercase() }
                    pic.addView(Ui.text(this, glyph, 34f, Ui.MUTED).apply { gravity = Gravity.CENTER },
                        FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                }
                pic.addView(Ui.text(this, "✕", 14f, Color.WHITE, bold = true).apply {
                    gravity = Gravity.CENTER; contentDescription = "Close tab"
                    background = Ui.rounded(Color.argb(150, 0, 0, 0), dp(14).toFloat())
                    setOnClickListener {
                        closeTab(t)
                        if (tabs.size <= 1 && tabs.firstOrNull()?.isNewTab == true) dialog.dismiss() else render()
                    }
                }, FrameLayout.LayoutParams(dp(28), dp(28), Gravity.END or Gravity.TOP).apply { setMargins(0, dp(6), dp(6), 0) })
                card.addView(pic, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(190)))
                val label = when { locked -> "Private tab"; t.isPrivate -> "🕶 " + t.title; else -> t.title }
                card.addView(Ui.text(this, label, 13f, Ui.TEXT).apply { isSingleLine = true; setPadding(dp(4), dp(8), dp(4), 0) })
                grid.addView(card, GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED), GridLayout.spec(GridLayout.UNDEFINED, 1f)).apply {
                    width = 0; setMargins(dp(6), dp(6), dp(6), dp(6))
                })
            }
        }
        render()
        page.addView(ScrollView(this).apply { addView(grid) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, dp(10), 0, 0) }
        listOf(
            Triple("＋ New tab", Ui.ACCENT) { dialog.dismiss(); openInNewTab(null, false) },
            Triple("🕶 Private", Ui.PRIVATE_ACCENT) { dialog.dismiss(); openInNewTab(null, true) },
            Triple("Close all", Ui.SURFACE_2) {
                AlertDialog.Builder(this).setMessage("Close all ${tabs.size} tabs?")
                    .setPositiveButton("Close all") { _, _ -> dialog.dismiss(); tabs.toList().forEach { closeTab(it) } }
                    .setNegativeButton("Cancel", null).show()
            },
        ).forEach { (label, color, act) ->
            actions.addView(Ui.text(this, label, 14f, Color.WHITE, bold = true).apply {
                gravity = Gravity.CENTER; background = Ui.rounded(color, dp(22).toFloat())
                setPadding(0, dp(12), 0, dp(12)); setOnClickListener { act() }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(4), 0, dp(4), 0) })
        }
        page.addView(actions)
        dialog.setContentView(page)
        dialog.window?.let { w ->
            w.decorView.setOnApplyWindowInsetsListener { v, insets ->
                @Suppress("DEPRECATION")
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
                insets
            }
            if (tabs.any { it.isPrivate }) w.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
        dialog.show()
    }

    // ── Navigation ───────────────────────────────────────────────────────────────────────────
    private fun toUrl(input: String): String {
        val s = input.trim()
        if (s.isEmpty()) return BrowserTab.NEWTAB_URL
        if (s.startsWith("http://") || s.startsWith("https://") || s.startsWith("quantum://")) return s
        SearchShortcuts.resolve(s)?.let { return it }
        if (!s.contains(' ') && (Patterns.WEB_URL.matcher(s).matches() || s.startsWith("localhost"))) return "https://$s"
        return prefs.searchEngine.queryUrl(s)
    }

    private fun navigate(input: String) {
        val tab = current ?: return
        tab.load(toUrl(input))
        urlBar.dismissDropDown()
        urlBar.clearFocus()
        hideKeyboard()
    }

    private fun refreshChrome() {
        val tab = current ?: return
        if (!urlBar.hasFocus()) urlBar.setText(tab.displayUrl, false)
        val private = tab.isPrivate
        topBar.setBackgroundColor(if (private) Ui.PRIVATE else Ui.BG)
        root.setBackgroundColor(if (private) Ui.PRIVATE else Ui.BG)   // fills the status-bar inset
        siteIcon.text = when {
            tab.isNewTab -> if (private) "🕶" else "🔍"
            tab.url.startsWith("https://") -> "🔒"
            else -> "⚠"
        }
        tabsBtn.text = if (tabs.size > 99) ":D" else tabs.size.toString()
        backBtn.alpha = if (tab.webView.canGoBack()) 1f else 0.35f
        fwdBtn.alpha = if (tab.webView.canGoForward()) 1f else 0.35f
        onShieldsCount(tab)
        applyChromeMode()
        // Private pages stay out of screenshots and the recent-apps preview.
        if (private) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    // ── TabHost callbacks ────────────────────────────────────────────────────────────────────
    override fun onTabChanged(tab: BrowserTab) { if (tab === current) refreshChrome() }

    override fun onProgress(tab: BrowserTab, progress: Int) {
        if (tab !== current) return
        this.progress.progress = progress
        this.progress.visibility = if (progress in 1..99) View.VISIBLE else View.INVISIBLE
    }

    override fun onShieldsCount(tab: BrowserTab) {
        if (tab !== current) return
        val h = tab.pageHost
        val up = h == null || prefs.shieldsUp(h)
        val n = tab.blockedOnPage.get()
        shieldsBtn.text = if (n > 0) "🛡 $n" else "🛡"
        shieldsBtn.background = Ui.rounded(
            if (!up) Ui.SURFACE_2 else if (tab.isPrivate) Ui.PRIVATE_ACCENT else Ui.ACCENT, dp(18).toFloat())
        shieldsBtn.alpha = if (up) 1f else 0.6f
    }

    override fun onPageFinished(tab: BrowserTab) {
        if (!tab.isPrivate && !tab.isNewTab) QuantumApp.history.add(PageEntry(tab.title, tab.url))
        if (tab === current) refreshChrome()
    }

    override fun onDownload(tab: BrowserTab, url: String, userAgent: String, contentDisposition: String, mimeType: String) {
        val name = URLUtil.guessFileName(url, contentDisposition, mimeType)
        AlertDialog.Builder(this)
            .setTitle("Download file?")
            .setMessage(name)
            .setPositiveButton("Download") { _, _ -> startDownload(url, userAgent, name, mimeType) }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun startDownload(url: String, ua: String, name: String, mime: String?) {
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            Toast.makeText(this, "This download type isn't supported yet", Toast.LENGTH_LONG).show(); return
        }
        runCatching {
            val req = DownloadManager.Request(Uri.parse(url))
                .setTitle(name)
                .setMimeType(mime)
                .addRequestHeader("User-Agent", ua)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            CookieManager.getInstance().getCookie(url)?.let { req.addRequestHeader("Cookie", it) }
            (getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
            Toast.makeText(this, "Downloading $name", Toast.LENGTH_SHORT).show()
        }.onFailure { Toast.makeText(this, "Download failed: ${it.message}", Toast.LENGTH_LONG).show() }
    }

    @Suppress("DEPRECATION")
    override fun showCustomView(view: View, callback: WebChromeClient.CustomViewCallback) {
        if (customView != null) { callback.onCustomViewHidden(); return }
        customView = view; customViewCallback = callback
        fullscreen.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        fullscreen.visibility = View.VISIBLE
        // The video only filled the page area before: hide the browser bars so it takes the whole screen.
        topBar.visibility = View.GONE
        bottomBar.visibility = View.GONE
        findBar.visibility = View.GONE
        homeBtn.visibility = View.GONE
        root.setPadding(0, 0, 0, 0)
        root.setBackgroundColor(Color.BLACK)
        // Wide videos turn the phone sideways, as YouTube does; tall ones like Shorts stay upright.
        current?.webView?.evaluateJavascript(PrivacyScripts.VIDEO_SIZE) { r ->
            val size = r.trim('"').split('x').mapNotNull { it.toIntOrNull() }
            if (customView != null && size.size == 2 && size[0] > size[1]) {
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            }
        }
        if (Build.VERSION.SDK_INT >= 30) {
            window.insetsController?.let {
                it.hide(WindowInsets.Type.systemBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        }
    }

    @Suppress("DEPRECATION")
    override fun hideCustomView() {
        val v = customView ?: return
        fullscreen.removeView(v)
        fullscreen.visibility = View.GONE
        customView = null
        customViewCallback?.onCustomViewHidden(); customViewCallback = null
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        if (Build.VERSION.SDK_INT >= 30) window.insetsController?.show(WindowInsets.Type.systemBars())
        else window.decorView.systemUiVisibility = 0
        refreshChrome()
        root.requestApplyInsets()
    }

    override fun showFileChooser(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
        fileCallback?.onReceiveValue(null)
        fileCallback = callback
        return try {
            keepUnlocked = true
            startActivityForResult(params.createIntent(), REQ_FILE); true
        } catch (e: ActivityNotFoundException) {
            fileCallback = null; false
        }
    }

    @Deprecated("Framework Activity result API")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == REQ_FILE) {
            fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            fileCallback = null
        } else if (requestCode == REQ_VOICE) {
            val said = data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.trim()
            if (resultCode == RESULT_OK && !said.isNullOrEmpty()) { urlBar.setText(said, false); navigate(said) }
        } else super.onActivityResult(requestCode, resultCode, data)
    }

    override fun onSitePermission(tab: BrowserTab, request: PermissionRequest) {
        val wanted = request.resources.filter {
            it == PermissionRequest.RESOURCE_VIDEO_CAPTURE || it == PermissionRequest.RESOURCE_AUDIO_CAPTURE
        }
        if (wanted.isEmpty()) { request.deny(); return }
        val what = wanted.joinToString(" and ") { if (it == PermissionRequest.RESOURCE_VIDEO_CAPTURE) "camera" else "microphone" }
        AlertDialog.Builder(this)
            .setTitle("${request.origin.host} wants to use your $what")
            .setPositiveButton("Allow") { _, _ ->
                val perms = wanted.map {
                    if (it == PermissionRequest.RESOURCE_VIDEO_CAPTURE) Manifest.permission.CAMERA else Manifest.permission.RECORD_AUDIO
                }.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
                if (perms.isEmpty()) request.grant(wanted.toTypedArray())
                else { pendingPermission = request; requestPermissions(perms.toTypedArray(), REQ_MEDIA) }
            }
            .setNegativeButton("Block") { _, _ -> request.deny() }
            .setOnCancelListener { request.deny() }
            .show()
    }

    override fun onGeolocation(origin: String, callback: GeolocationPermissions.Callback) {
        AlertDialog.Builder(this)
            .setTitle("${Uri.parse(origin).host ?: origin} wants your location")
            .setPositiveButton("Allow") { _, _ ->
                if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) callback.invoke(origin, true, false)
                else { pendingGeo = origin to callback; requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), REQ_GEO) }
            }
            .setNegativeButton("Block") { _, _ -> callback.invoke(origin, false, false) }
            .setOnCancelListener { callback.invoke(origin, false, false) }
            .show()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        val granted = grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }
        when (requestCode) {
            REQ_MEDIA -> pendingPermission?.let { r ->
                if (granted) r.grant(r.resources.filter { it == PermissionRequest.RESOURCE_VIDEO_CAPTURE || it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }.toTypedArray())
                else r.deny()
                pendingPermission = null
            }
            REQ_GEO -> pendingGeo?.let { (o, cb) ->
                cb.invoke(o, grantResults.any { it == PackageManager.PERMISSION_GRANTED }, false); pendingGeo = null
            }
        }
    }

    override fun onLongPress(tab: BrowserTab, result: WebView.HitTestResult) {
        val link = result.extra ?: return
        val isImage = result.type == WebView.HitTestResult.IMAGE_TYPE || result.type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE
        val options = mutableListOf("Open in new tab", "Open in private tab", "Copy link", "Share link", "Add to playlist")
        options += if (isImage) "Download image" else "Download link"
        AlertDialog.Builder(this)
            .setTitle(link.take(120))
            .setItems(options.toTypedArray()) { _, which ->
                when (options[which]) {
                    "Open in new tab" -> { openInNewTab(link, false); }
                    "Open in private tab" -> openInNewTab(link, true)
                    "Copy link" -> copy(link)
                    "Share link" -> share(link, link)
                    "Download image" -> startDownload(link, tab.webView.settings.userAgentString,
                        URLUtil.guessFileName(link, null, null), null)
                    "Download link" -> downloadLink(link)
                    "Add to playlist" -> addToPlaylist(link, link)
                }
            }.show()
    }

    override fun onSslError(tab: BrowserTab, url: String) {
        AlertDialog.Builder(this)
            .setTitle("Connection not secure")
            .setMessage("The certificate for ${Uri.parse(url).host} is not valid, so Quantum stopped loading it to protect you.")
            .setPositiveButton("OK", null)
            .show()
    }

    override fun launchExternal(uri: Uri): Boolean {
        if (uri.scheme == "quantum") {   // buttons on the home screen
            when (uri.host) {
                "history" -> showHistory()
                "playlists" -> showPlaylists()
                "bookmarks" -> showPageList("Bookmarks", QuantumApp.bookmarks)
                "downloads" -> runCatching { startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS)) }
                "shortcuts" -> showShortcutHelp()
                "voice" -> startVoice()
            }
            return true
        }
        return try {
            val intent = if (uri.scheme == "intent") Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).apply {
                addCategory(Intent.CATEGORY_BROWSABLE); component = null; selector = null
            } else Intent(Intent.ACTION_VIEW, uri)
            startActivity(intent); true
        } catch (e: Exception) {
            // intent:// links usually carry a browser fallback URL
            if (uri.scheme == "intent") runCatching {
                Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).getStringExtra("browser_fallback_url")
            }.getOrNull()?.let { current?.load(it) }
            true
        }
    }

    // ── Shields panel ────────────────────────────────────────────────────────────────────────
    private fun showShieldsPanel() {
        val tab = current ?: return
        val h = tab.pageHost
        val box = Ui.vertical(this, 4)
        if (h == null) {
            box.addView(Ui.text(this, "Shields protect every site you visit.\n${Shields.ruleCount} filter rules active.", 15f).apply { setPadding(dp(18), dp(8), dp(18), dp(8)) })
        } else {
            val site = FilterMatcher.registrableDomain(h)
            box.addView(Ui.text(this, site, 20f, bold = true).apply { setPadding(dp(18), dp(4), dp(18), 0) })
            box.addView(Ui.text(this, "${tab.blockedOnPage.get()} trackers, ads & pop-ups blocked on this page", 13f, Ui.MUTED).apply { setPadding(dp(18), 0, dp(18), dp(8)) })
            box.addView(Ui.switchRow(this, "Shields for this site", if (prefs.shieldsUp(h)) "UP — blocking trackers & ads" else "DOWN — site may track you", prefs.shieldsUp(h)) {
                prefs.setShieldsUp(h, it); tab.reload()
            })
            box.addView(Ui.switchRow(this, "Block scripts on this site", "Strongest protection; may break pages", prefs.blockScripts(h)) {
                prefs.setBlockScripts(h, it); tab.load(tab.url)
            })
        }
        box.addView(Ui.header(this, "Global Shields"))
        val modes = FilterMatcher.Mode.values()
        box.addView(Ui.valueRow(this, "Trackers & ads blocking", modeLabel(prefs.adBlockMode)) { v ->
            AlertDialog.Builder(this).setTitle("Trackers & ads blocking")
                .setSingleChoiceItems(modes.map { modeLabel(it) }.toTypedArray(), prefs.adBlockMode.ordinal) { d, i ->
                    prefs.adBlockMode = modes[i]; v.text = modeLabel(modes[i]); d.dismiss(); tab.reload()
                }.show()
        })
        box.addView(Ui.switchRow(this, "Upgrade connections to HTTPS", null, prefs.httpsUpgrade) { prefs.httpsUpgrade = it })
        box.addView(Ui.switchRow(this, "Block fingerprinting", "Randomises canvas, audio & hardware info", prefs.fingerprintProtection) { prefs.fingerprintProtection = it })
        box.addView(Ui.switchRow(this, "Block cross-site cookies", null, prefs.blockThirdPartyCookies) {
            prefs.blockThirdPartyCookies = it; tabs.forEach { t -> t.configure() }
        })
        box.addView(Ui.switchRow(this, "Hide cookie consent banners", null, prefs.hideCookieBanners) { prefs.hideCookieBanners = it })
        box.addView(Ui.switchRow(this, "Block pop-ups", null, prefs.blockPopups) { prefs.blockPopups = it; tabs.forEach { t -> t.configure() } })
        AlertDialog.Builder(this).setView(ScrollView(this).apply { addView(box) }).setPositiveButton("Done", null).show()
    }

    private fun modeLabel(m: FilterMatcher.Mode) = when (m) {
        FilterMatcher.Mode.OFF -> "Off"
        FilterMatcher.Mode.STANDARD -> "Standard (recommended)"
        FilterMatcher.Mode.AGGRESSIVE -> "Aggressive (also blocks first-party trackers)"
    }

    private fun showSiteInfo() {
        val tab = current ?: return
        if (tab.isNewTab) { urlBar.requestFocus(); showKeyboard(); return }
        val secure = tab.url.startsWith("https://")
        AlertDialog.Builder(this)
            .setTitle(Uri.parse(tab.url).host)
            .setMessage(if (secure) "🔒 Connection is secure (HTTPS). Information you send is private." else "⚠ Connection is not secure. Don't enter passwords or payment details.")
            .setPositiveButton("OK", null)
            .setNeutralButton("Shields") { _, _ -> showShieldsPanel() }
            .show()
    }

    // ── Main menu ────────────────────────────────────────────────────────────────────────────
    /** One item of the main menu sheet. */
    private class MenuAction(val icon: String, val label: String, val enabled: Boolean = true, val run: () -> Unit)

    /** Main menu as a bottom sheet of round icons, easier to scan and tap than a long list. */
    private fun showMenu(@Suppress("UNUSED_PARAMETER") anchor: View) {
        val tab = current ?: return
        val page = !tab.isNewTab
        val saved = page && QuantumApp.bookmarks.contains(tab.url)
        val actions = listOfNotNull(
            if (queueIndex >= 0) MenuAction("⏭", "Next in playlist") { playNext() } else null,
            MenuAction("⌂", "Home") { goHome() },
            MenuAction("＋", "New tab") { openInNewTab(null, false) },
            MenuAction("🕶", "Private tab") { openInNewTab(null, true) },
            MenuAction(if (saved) "★" else "☆", if (saved) "Saved" else "Bookmark", page) { toggleBookmark(tab) },
            MenuAction("🔖", "Bookmarks") { showPageList("Bookmarks", QuantumApp.bookmarks) },
            MenuAction("🕘", "History") { showHistory() },
            MenuAction("🎵", "Playlists") { showPlaylists() },
            MenuAction("➕", "Add to playlist", page) { addToPlaylist(tab.title, tab.url) },
            MenuAction("⬇", "Download video", page) { downloadVideo(tab) },
            MenuAction("🔗", "Download link") { promptDownloadLink() },
            MenuAction("📂", "Downloads") { runCatching { startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS)) } },
            MenuAction("🔍", "Find in page", page) { openFind() },
            MenuAction("📖", if (tab.readerMode) "Exit reader" else "Reader", page) { toggleReader(tab) },
            MenuAction("✨", "AI summary", page) { askAi(tab, "Summarize this page.") },
            MenuAction("த", "Tamil summary", page) { askAi(tab, "Summarize this page in Tamil (தமிழ்). Use short, simple bullet points.") },
            MenuAction("🌐", "Translate Tamil", page) {
                askAi(tab, "Translate the main content of this page into natural, simple Tamil (தமிழ்). " +
                    "Keep names, numbers and links as they are. Skip menus, ads and footers.")
            },
            MenuAction("💬", "Ask AI", page) { promptAiQuestion(tab) },
            MenuAction("🖥", if (tab.desktopMode) "Mobile site" else "Desktop site") { tab.setDesktop(!tab.desktopMode) },
            MenuAction("🌙", if (prefs.nightMode) "Night off" else "Night mode") {
                prefs.nightMode = !prefs.nightMode; tabs.forEach { it.applyNightMode() }
            },
            MenuAction("↗", "Share", page) { share(tab.title, tab.url) },
            MenuAction("⟳", "Reload") { tab.reload() },
            MenuAction("🧹", "Clear data") { confirmClearData() },
            MenuAction("⚙", "Settings") { startActivity(Intent(this, SettingsActivity::class.java)) },
        )

        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val sheet = Ui.vertical(this).apply {
            setPadding(dp(14), dp(10), dp(14), dp(18))
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(Ui.SURFACE_2, Ui.SURFACE)).apply {
                val r = dp(26).toFloat()
                cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
            }
        }
        sheet.addView(View(this).apply { background = Ui.rounded(Ui.MUTED, dp(3).toFloat()); alpha = 0.5f },
            LinearLayout.LayoutParams(dp(40), dp(4)).apply { gravity = Gravity.CENTER_HORIZONTAL; bottomMargin = dp(10) })
        if (page) {
            sheet.addView(Ui.text(this, tab.title, 15f, Ui.TEXT, bold = true).apply { isSingleLine = true; setPadding(dp(6), 0, dp(6), 0) })
            sheet.addView(Ui.text(this, Uri.parse(tab.url).host ?: tab.url, 12f, Ui.MUTED).apply {
                isSingleLine = true; setPadding(dp(6), dp(2), dp(6), dp(10))
            })
        }
        // The six used most come first; everything else is one tap away under More.
        val mainLabels = setOf("Next in playlist", "Home", "New tab", "Private tab", "History", "Playlists", "Download video")
        val grid = GridLayout(this).apply { columnCount = 4 }
        fun cell(icon: String, label: String, enabled: Boolean, onTap: () -> Unit): View {
            val c = Ui.vertical(this).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                setPadding(dp(2), dp(8), dp(2), dp(6))
                isEnabled = enabled
                alpha = if (enabled) 1f else 0.35f
                contentDescription = label
                setOnClickListener { if (enabled) onTap() }
            }
            c.addView(TextView(this).apply {
                text = icon; textSize = 20f; gravity = Gravity.CENTER; setTextColor(Color.WHITE)
                background = GradientDrawable(GradientDrawable.Orientation.TL_BR,
                    intArrayOf(Color.argb(90, 124, 92, 255), Color.argb(50, 34, 211, 238))).apply { cornerRadius = dp(24).toFloat() }
            }, LinearLayout.LayoutParams(dp(48), dp(48)))
            c.addView(Ui.text(this, label, 11f, Ui.TEXT).apply { gravity = Gravity.CENTER; maxLines = 2; setPadding(0, dp(6), 0, 0) })
            return c
        }
        fun fill(all: Boolean) {
            grid.removeAllViews()
            val shown = if (all) actions.sortedBy { if (it.label in mainLabels) 0 else 1 } else actions.filter { it.label in mainLabels }
            val cells = shown.map { a -> cell(a.icon, a.label, a.enabled) { dialog.dismiss(); a.run() } }.toMutableList()
            if (!all) cells += cell("⋯", "More", true) { fill(true) }
            cells.forEach { v ->
                grid.addView(v, GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED), GridLayout.spec(GridLayout.UNDEFINED, 1f)).apply { width = 0 })
            }
        }
        fill(false)
        sheet.addView(ScrollView(this).apply { addView(grid) })
        dialog.setContentView(sheet)
        dialog.window?.apply {
            setBackgroundDrawable(android.graphics.drawable.ColorDrawable(Color.TRANSPARENT))
            setGravity(Gravity.BOTTOM)
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        dialog.show()
    }

    // ── History, playlists, downloads ────────────────────────────────────────────────────────
    /** History you can search, open, add to a playlist or delete one by one. */
    private fun showHistory() {
        val all = QuantumApp.history.all()
        if (all.isEmpty()) { toast("No history yet"); return }
        var shown = all
        val box = Ui.vertical(this).apply { setPadding(dp(16), dp(8), dp(16), 0) }
        val search = EditText(this).apply {
            hint = "Search history"; isSingleLine = true
            setTextColor(Ui.TEXT); setHintTextColor(Ui.MUTED)
            background = Ui.rounded(Ui.SURFACE, dp(18).toFloat())
            setPadding(dp(14), dp(10), dp(14), dp(10))
        }
        val list = ListView(this).apply { divider = null }
        val adapter = object : BaseAdapter() {
            override fun getCount() = shown.size
            override fun getItem(p: Int) = shown[p]
            override fun getItemId(p: Int) = p.toLong()
            override fun getView(p: Int, convertView: View?, parent: ViewGroup?): View {
                val e = shown[p]
                return Ui.vertical(this@MainActivity).apply {
                    setPadding(dp(6), dp(10), dp(6), dp(10))
                    addView(Ui.text(this@MainActivity, e.title.ifBlank { e.url }, 14f).apply { isSingleLine = true })
                    val ago = DateUtils.getRelativeTimeSpanString(e.time, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS)
                    addView(Ui.text(this@MainActivity, "$ago · ${Uri.parse(e.url).host ?: e.url}", 12f, Ui.MUTED).apply { isSingleLine = true })
                }
            }
        }
        list.adapter = adapter
        search.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(t: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(t: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun afterTextChanged(e: Editable?) {
                val q = e?.toString().orEmpty().trim().lowercase()
                shown = if (q.isEmpty()) all else all.filter { it.title.lowercase().contains(q) || it.url.lowercase().contains(q) }
                adapter.notifyDataSetChanged()
            }
        })
        box.addView(search)
        box.addView(list, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(420)))
        val dialog = AlertDialog.Builder(this).setTitle("History").setView(box)
            .setPositiveButton("Close", null)
            .setNegativeButton("Clear all") { _, _ ->
                AlertDialog.Builder(this).setMessage("Delete all history?")
                    .setPositiveButton("Delete") { _, _ -> QuantumApp.history.clear() }.setNegativeButton("Cancel", null).show()
            }.show()
        list.setOnItemClickListener { _, _, p, _ -> dialog.dismiss(); current?.load(shown[p].url) }
        list.setOnItemLongClickListener { _, _, p, _ ->
            val e = shown[p]
            val opts = arrayOf("Open in new tab", "Add to playlist", "Copy link", "Delete from history")
            AlertDialog.Builder(this).setTitle(e.title.ifBlank { e.url }.take(80)).setItems(opts) { _, w ->
                when (w) {
                    0 -> { dialog.dismiss(); openInNewTab(e.url, false) }
                    1 -> addToPlaylist(e.title, e.url)
                    2 -> copy(e.url)
                    3 -> { QuantumApp.history.remove(e.url); shown = shown.filter { it.url != e.url }; adapter.notifyDataSetChanged() }
                }
            }.show()
            true
        }
    }

    private fun showPlaylists() {
        val store = QuantumApp.playlists
        val names = store.names()
        val labels = names.map { "🎵  $it  (${store.items(it).size})" } + "＋  New playlist"
        AlertDialog.Builder(this).setTitle("Playlists")
            .setItems(labels.toTypedArray()) { _, i -> if (i == names.size) promptNewPlaylist(null) else showPlaylist(names[i]) }
            .setPositiveButton("Close", null).show()
    }

    private fun showPlaylist(name: String) {
        val store = QuantumApp.playlists
        val items = store.items(name)
        if (items.isEmpty()) {
            AlertDialog.Builder(this).setTitle(name)
                .setMessage("This playlist is empty. Open a video, then choose Add to playlist in the menu.")
                .setNeutralButton("Delete playlist") { _, _ -> store.delete(name) }
                .setPositiveButton("Close", null).show()
            return
        }
        val labels = items.mapIndexed { i, e -> "${i + 1}.  ${e.title.ifBlank { e.url }}" }
        val dialog = AlertDialog.Builder(this).setTitle("$name · ${items.size}")
            .setItems(labels.toTypedArray()) { _, i -> startQueue(name, items, i) }
            .setPositiveButton("▶ Play all") { _, _ -> startQueue(name, items, 0) }
            .setNeutralButton("Delete playlist") { _, _ ->
                AlertDialog.Builder(this).setMessage("Delete the playlist $name?")
                    .setPositiveButton("Delete") { _, _ -> store.delete(name) }.setNegativeButton("Cancel", null).show()
            }
            .setNegativeButton("Close", null).show()
        dialog.listView?.setOnItemLongClickListener { _, _, p, _ ->
            AlertDialog.Builder(this).setMessage("Remove \"${items[p].title.take(60)}\" from $name?")
                .setPositiveButton("Remove") { _, _ -> store.remove(name, items[p].url); dialog.dismiss(); showPlaylist(name) }
                .setNegativeButton("Cancel", null).show()
            true
        }
    }

    private fun promptNewPlaylist(thenAdd: PageEntry?) {
        val input = EditText(this).apply { hint = "Playlist name"; isSingleLine = true; setPadding(dp(20), dp(12), dp(20), dp(12)) }
        AlertDialog.Builder(this).setTitle("New playlist").setView(input)
            .setPositiveButton("Create") { _, _ ->
                val n = input.text.toString().trim()
                if (n.isEmpty()) return@setPositiveButton
                QuantumApp.playlists.create(n)
                if (thenAdd != null) { QuantumApp.playlists.add(n, thenAdd); toast("Added to $n") } else toast("Playlist $n created")
            }
            .setNegativeButton("Cancel", null).show()
    }

    private fun addToPlaylist(title: String, url: String) {
        if (!url.startsWith("http")) return
        val entry = PageEntry(title.ifBlank { url }, url)
        val names = QuantumApp.playlists.names()
        if (names.isEmpty()) { promptNewPlaylist(entry); return }
        AlertDialog.Builder(this).setTitle("Add to playlist")
            .setItems((names + "＋  New playlist").toTypedArray()) { _, i ->
                if (i == names.size) promptNewPlaylist(entry)
                else toast(if (QuantumApp.playlists.add(names[i], entry)) "Added to ${names[i]}" else "Already in ${names[i]}")
            }.show()
    }

    private fun startQueue(name: String, items: List<PageEntry>, start: Int) {
        val tab = current ?: return
        queue = items; queueIndex = start; queueName = name; queueTab = tab
        queueAdvancedAt = System.currentTimeMillis()
        tab.load(items[start].url)
        toast("Playing ${start + 1} of ${items.size} · $name")
        queueHandler.removeCallbacks(queueTick)
        queueHandler.postDelayed(queueTick, 3000)
    }

    private fun checkQueue() {
        val tab = queueTab
        if (tab == null || !tabs.contains(tab)) { stopQueue(); return }
        if (tab !== current || System.currentTimeMillis() - queueAdvancedAt < 5000) return
        tab.webView.evaluateJavascript(PrivacyScripts.VIDEO_ENDED) { r -> if (r.contains("1")) playNext() }
    }

    private fun playNext() {
        if (queueIndex < 0) return
        if (queueIndex + 1 >= queue.size) { toast("Playlist $queueName finished"); stopQueue(); return }
        queueIndex++
        queueAdvancedAt = System.currentTimeMillis()
        queueTab?.load(queue[queueIndex].url)
        toast("Playing ${queueIndex + 1} of ${queue.size} · $queueName")
    }

    private fun stopQueue() {
        queueIndex = -1; queue = emptyList(); queueTab = null
        queueHandler.removeCallbacks(queueTick)
    }

    private fun showYouTubeDownloadNote() {
        AlertDialog.Builder(this).setTitle("Download video")
            .setMessage("YouTube doesn't allow its videos to be saved from a browser, so Quantum can't download them. " +
                "You can add YouTube videos to a playlist instead, or keep them offline in the YouTube app with YouTube Premium.")
            .setPositiveButton("OK", null).show()
    }

    /** Downloads any file or video link the site offers directly. */
    private fun downloadLink(u: String) {
        val tab = current ?: return
        val uri = Uri.parse(u)
        if (uri.scheme != "http" && uri.scheme != "https") { toast("That isn't a web link"); return }
        if (uri.host?.let { BrowserTab.isYouTube(it) || it == "youtu.be" } == true) { showYouTubeDownloadNote(); return }
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(MimeTypeMap.getFileExtensionFromUrl(u)) ?: ""
        onDownload(tab, u, tab.webView.settings.userAgentString, "", mime)
    }

    private fun promptDownloadLink() {
        val clip = (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip
            ?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()?.trim().orEmpty()
        val input = EditText(this).apply {
            hint = "Paste a file or video link"; isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            if (clip.startsWith("http")) setText(clip)
            setPadding(dp(20), dp(12), dp(20), dp(12))
        }
        AlertDialog.Builder(this).setTitle("Download from a link").setView(input)
            .setPositiveButton("Download") { _, _ -> downloadLink(input.text.toString().trim()) }
            .setNegativeButton("Cancel", null).show()
    }

    private fun showShortcutHelp() {
        AlertDialog.Builder(this).setTitle("Search shortcuts")
            .setMessage("Type a shortcut, a space and your words in the address bar.\nExample: yt tamil songs\n\n" + SearchShortcuts.help())
            .setPositiveButton("OK", null).show()
    }

    // ── Voice search and private-tab lock ───────────────────────────────────────────────────
    /** Opens the phone's speech input in Tamil (or the language set in Settings) and searches what was said. */
    @Suppress("DEPRECATION")
    private fun startVoice() {
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, prefs.voiceLanguage)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, prefs.voiceLanguage)
            putExtra(RecognizerIntent.EXTRA_PROMPT, if (prefs.voiceLanguage.startsWith("ta")) "பேசுங்கள்…" else "Speak now…")
        }
        try {
            keepUnlocked = true
            startActivityForResult(i, REQ_VOICE)
        } catch (e: ActivityNotFoundException) {
            AlertDialog.Builder(this).setTitle("Voice search")
                .setMessage("This phone has no voice typing app. Turn on Google voice typing (part of the Google app), then try again.")
                .setPositiveButton("OK", null).show()
        }
    }

    private fun canLock(): Boolean = (getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isDeviceSecure

    /** Covers a locked private tab and, when [prompt] is set, asks for the fingerprint or screen lock. */
    private fun updateLock(prompt: Boolean = true) {
        val show = privateLocked && current?.isPrivate == true
        lockCover.visibility = if (show) View.VISIBLE else View.GONE
        if (show && prompt) promptUnlock()
    }

    private fun promptUnlock() {
        if (unlocking) return
        if (!canLock()) { privateLocked = false; updateLock(); return }
        unlocking = true
        val b = BiometricPrompt.Builder(this)
            .setTitle("Unlock private tabs")
            .setSubtitle("Use your fingerprint, face or screen lock")
        if (Build.VERSION.SDK_INT >= 30) {
            b.setAllowedAuthenticators(
                android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK or
                    android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL)
        } else {
            @Suppress("DEPRECATION") b.setDeviceCredentialAllowed(true)
        }
        b.build().authenticate(CancellationSignal(), mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) {
                unlocking = false; privateLocked = false; updateLock()
            }
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
                unlocking = false   // stays locked; the Unlock button asks again
            }
        })
    }

    private fun toggleBookmark(tab: BrowserTab) {
        if (QuantumApp.bookmarks.contains(tab.url)) {
            QuantumApp.bookmarks.remove(tab.url); toast("Bookmark removed")
        } else {
            QuantumApp.bookmarks.add(PageEntry(tab.title, tab.url)); toast("Bookmarked")
        }
    }

    private fun showPageList(title: String, store: com.quantum.browser.data.PageStore) {
        val items = store.all()
        if (items.isEmpty()) { toast("No $title yet".lowercase().replaceFirstChar { it.uppercase() }); return }
        val adapter = object : ArrayAdapter<PageEntry>(this, android.R.layout.simple_list_item_2, android.R.id.text1, items) {
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val v = super.getView(position, convertView, parent)
                val e = items[position]
                v.findViewById<TextView>(android.R.id.text1).apply { text = e.title.ifBlank { e.url }; isSingleLine = true }
                v.findViewById<TextView>(android.R.id.text2).apply { text = e.url; isSingleLine = true; setTextColor(Ui.MUTED) }
                return v
            }
        }
        AlertDialog.Builder(this)
            .setTitle(title)
            .setAdapter(adapter) { _, which -> current?.load(items[which].url) }
            .setNegativeButton("Clear all") { _, _ ->
                AlertDialog.Builder(this).setMessage("Delete all ${title.lowercase()}?")
                    .setPositiveButton("Delete") { _, _ -> store.clear() }.setNegativeButton("Cancel", null).show()
            }
            .setPositiveButton("Close", null)
            .show()
    }

    private fun openFind() {
        findBar.visibility = View.VISIBLE
        findInput.requestFocus(); showKeyboard()
        current?.webView?.setFindListener { active, count, _ -> findCount.text = if (count == 0) "0/0" else "${active + 1}/$count" }
    }

    private fun closeFind() {
        findBar.visibility = View.GONE
        findInput.setText("")
        current?.webView?.clearMatches()
        hideKeyboard()
    }

    private fun toggleReader(tab: BrowserTab) {
        if (tab.readerMode) { tab.readerMode = false; tab.webView.reload(); return }
        tab.webView.evaluateJavascript(PrivacyScripts.READER_MODE) { r ->
            if (r.contains("ok")) tab.readerMode = true else toast("Reader mode isn't available for this page")
        }
    }

    // ── Quantum AI (Leo-style assistant) ────────────────────────────────────────────────────
    private fun promptAiQuestion(tab: BrowserTab) {
        val input = EditText(this).apply { hint = "Ask anything about this page"; setPadding(dp(20), dp(12), dp(20), dp(12)) }
        AlertDialog.Builder(this).setTitle("Quantum AI").setView(input)
            .setPositiveButton("Ask") { _, _ -> input.text.toString().takeIf { it.isNotBlank() }?.let { askAi(tab, it) } }
            .setNegativeButton("Cancel", null).show()
    }

    private fun askAi(tab: BrowserTab, question: String) {
        val key = prefs.aiApiKey
        if (key.isBlank()) {
            AlertDialog.Builder(this).setTitle("Quantum AI")
                .setMessage("Add your Anthropic API key in Settings → Quantum AI to use the page assistant. Page text is only sent when you ask.")
                .setPositiveButton("Open settings") { _, _ -> startActivity(Intent(this, SettingsActivity::class.java)) }
                .setNegativeButton("Cancel", null).show()
            return
        }
        val waiting = AlertDialog.Builder(this).setTitle("Quantum AI").setMessage("Thinking…").setCancelable(true).show()
        tab.webView.evaluateJavascript(PrivacyScripts.PAGE_TEXT) { raw ->
            val text = runCatching { org.json.JSONArray("[$raw]").getString(0) }.getOrDefault("")
            QuantumAi.ask(key, text, question) { result ->
                if (!waiting.isShowing) return@ask
                waiting.dismiss()
                val answer = result.getOrElse { "⚠ ${it.message}" }
                AlertDialog.Builder(this).setTitle("Quantum AI")
                    .setMessage(answer)
                    .setPositiveButton("Close", null)
                    .setNeutralButton("Copy") { _, _ -> copy(answer) }
                    .show()
            }
        }
    }

    // ── Data ─────────────────────────────────────────────────────────────────────────────────
    private fun confirmClearData() {
        AlertDialog.Builder(this).setTitle("Clear browsing data?")
            .setMessage("Deletes history, cookies, site data and cache. Bookmarks are kept.")
            .setPositiveButton("Clear") { _, _ -> clearBrowsingData(silent = false) }
            .setNegativeButton("Cancel", null).show()
    }

    fun clearBrowsingData(silent: Boolean) {
        QuantumApp.history.clear()
        CookieManager.getInstance().removeAllCookies(null)
        WebStorage.getInstance().deleteAllData()
        tabs.forEach { it.webView.clearCache(true); it.webView.clearHistory(); it.webView.clearFormData() }
        BrowserTab.clearPrivateProfile()
        if (!silent) toast("Browsing data cleared")
    }

    private fun copy(s: String) {
        (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("text", s))
        if (Build.VERSION.SDK_INT < 33) toast("Copied")
    }

    private fun share(subject: String, url: String) {
        startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"; putExtra(Intent.EXTRA_SUBJECT, subject); putExtra(Intent.EXTRA_TEXT, url)
        }, "Share"))
    }

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()

    private fun showKeyboard() {
        val v = currentFocus ?: urlBar
        v.post { (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(v, InputMethodManager.SHOW_IMPLICIT) }
    }

    private fun hideKeyboard() {
        (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(root.windowToken, 0)
    }

    /** URL-bar suggestions from bookmarks first, then history. */
    private inner class SuggestionAdapter : BaseAdapter(), Filterable {
        private var items: List<PageEntry> = emptyList()
        override fun getCount() = items.size
        override fun getItem(position: Int) = items[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup?): View {
            val e = items[position]
            return Ui.vertical(this@MainActivity).apply {
                setPadding(dp(16), dp(10), dp(16), dp(10))
                addView(Ui.text(this@MainActivity, e.title.ifBlank { e.url }, 15f).apply { isSingleLine = true })
                addView(Ui.text(this@MainActivity, e.url, 12f, Ui.MUTED).apply { isSingleLine = true })
            }
        }
        override fun getFilter() = object : Filter() {
            override fun performFiltering(c: CharSequence?): FilterResults {
                val q = c?.toString().orEmpty()
                val list = if (q.isBlank()) emptyList()
                else (QuantumApp.bookmarks.search(q, 3) + QuantumApp.history.search(q, 6)).distinctBy { it.url }
                return FilterResults().apply { values = list; count = list.size }
            }
            @Suppress("UNCHECKED_CAST")
            override fun publishResults(c: CharSequence?, r: FilterResults?) {
                items = (r?.values as? List<PageEntry>).orEmpty(); notifyDataSetChanged()
            }
            override fun convertResultToString(resultValue: Any?) = (resultValue as? PageEntry)?.url ?: ""
        }
    }

    companion object {
        private const val REQ_FILE = 101
        private const val REQ_MEDIA = 102
        private const val REQ_GEO = 103
        private const val REQ_VOICE = 104
        private const val YOUTUBE_URL = "https://m.youtube.com/"
        private val YOUTUBE_BG = Color.rgb(15, 15, 15)
    }
}
