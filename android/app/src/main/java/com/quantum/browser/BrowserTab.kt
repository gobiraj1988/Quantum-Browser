package com.quantum.browser

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.View
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.net.http.SslError
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.quantum.browser.data.Prefs
import com.quantum.browser.shields.FilterMatcher
import com.quantum.browser.shields.PrivacyScripts
import com.quantum.browser.shields.Shields
import java.io.ByteArrayInputStream
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random

/** Callbacks from a tab to the browser UI. All are invoked on the main thread. */
interface TabHost {
    fun onTabChanged(tab: BrowserTab)
    fun onProgress(tab: BrowserTab, progress: Int)
    fun onShieldsCount(tab: BrowserTab)
    fun onPageFinished(tab: BrowserTab)
    fun openInNewTab(url: String?, private: Boolean, transport: Message? = null)
    fun onDownload(tab: BrowserTab, url: String, userAgent: String, contentDisposition: String, mimeType: String)
    fun showCustomView(view: View, callback: WebChromeClient.CustomViewCallback)
    fun hideCustomView()
    fun showFileChooser(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean
    fun onSitePermission(tab: BrowserTab, request: PermissionRequest)
    fun onGeolocation(origin: String, callback: GeolocationPermissions.Callback)
    fun onLongPress(tab: BrowserTab, result: WebView.HitTestResult)
    fun onSslError(tab: BrowserTab, url: String)
    fun launchExternal(uri: Uri): Boolean
    /** A link tapped on the home screen; returns true if an open tab of that site was shown instead. */
    fun openFromHome(tab: BrowserTab, url: String): Boolean
}

@SuppressLint("SetJavaScriptEnabled")
class BrowserTab(
    context: Context,
    val isPrivate: Boolean,
    private val prefs: Prefs,
    private val host: TabHost,
) {
    val id: Long = nextId.incrementAndGet().toLong()
    val webView = WebView(context)

    init {
        // Private tabs get their own cookie jar and site storage where this phone's WebView can do it.
        // This has to happen before the WebView is used for anything else.
        if (isPrivate && privateProfileSupported) runCatching {
            ProfileStore.getInstance().getOrCreateProfile(PRIVATE_PROFILE)
            WebViewCompat.setProfile(webView, PRIVATE_PROFILE)
        }
    }

    /** Test builds log which site each page is on (host only), so the emulator check can follow along. */
    private val debuggable = (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0

    /** Small picture of the page for the tab view. Private tabs never keep one. */
    var thumb: Bitmap? = null; private set

    fun captureThumb() {
        if (isPrivate || webView.width == 0 || webView.height == 0) { thumb = null; return }
        runCatching {
            val scale = 0.3f
            val bmp = Bitmap.createBitmap((webView.width * scale).toInt().coerceAtLeast(1),
                (webView.height * scale).toInt().coerceAtLeast(1), Bitmap.Config.RGB_565)
            val c = android.graphics.Canvas(bmp)
            c.scale(scale, scale)
            c.translate(-webView.scrollX.toFloat(), -webView.scrollY.toFloat())
            webView.draw(c)
            thumb = bmp
        }
    }

    var title: String = "New tab"; private set
    var url: String = NEWTAB_URL; private set
    var favicon: Bitmap? = null; private set
    var desktopMode = prefs.desktopModeDefault
    var readerMode = false
    val blockedOnPage = AtomicInteger(0)

    /** Host of the current top-level page; read from the network thread. */
    @Volatile var pageHost: String? = null; private set
    @Volatile private var pendingUpgradeHost: String? = null
    private val fingerprintSeed = Random.nextInt(1, 1_000_000)
    private val main = Handler(Looper.getMainLooper())
    private val mobileUa = WebSettings.getDefaultUserAgent(context)
        .replace("; wv", "").replace(Regex("Version/\\d+\\.\\d+ "), "")

    val isNewTab get() = url == NEWTAB_URL || url.startsWith("about:blank")
    val displayUrl get() = if (isNewTab) "" else url

    init {
        if (Build.VERSION.SDK_INT >= 26)
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true)
        configure()
        webView.webViewClient = ShieldsClient()
        webView.webChromeClient = ChromeClient()
        webView.setDownloadListener { u, ua, cd, mime, _ -> host.onDownload(this, u, ua, cd, mime) }
        webView.setOnLongClickListener {
            val r = webView.hitTestResult
            if (r.type == WebView.HitTestResult.SRC_ANCHOR_TYPE || r.type == WebView.HitTestResult.IMAGE_TYPE ||
                r.type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) { host.onLongPress(this, r); true } else false
        }
    }

    @Suppress("DEPRECATION")
    fun configure() {
        val s = webView.settings
        s.javaScriptEnabled = pageHost?.let { !(prefs.shieldsUp(it) && prefs.blockScripts(it)) } ?: true
        s.domStorageEnabled = true
        s.databaseEnabled = !isPrivate
        // Shorts and the next video after an ad must start on their own; a swipe is not a "gesture".
        s.mediaPlaybackRequiresUserGesture = false
        s.setSupportZoom(true); s.builtInZoomControls = true; s.displayZoomControls = false
        s.loadWithOverviewMode = true
        s.useWideViewPort = true
        s.setSupportMultipleWindows(true)
        s.javaScriptCanOpenWindowsAutomatically = !prefs.blockPopups
        s.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        s.allowFileAccess = false
        s.allowContentAccess = false
        s.safeBrowsingEnabled = true
        s.cacheMode = if (isPrivate) WebSettings.LOAD_NO_CACHE else WebSettings.LOAD_DEFAULT
        s.saveFormData = !isPrivate
        s.userAgentString = if (desktopMode) DESKTOP_UA else mobileUa
        applyNightMode()
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, !prefs.blockThirdPartyCookies)
        webView.setBackgroundColor(com.quantum.browser.ui.Ui.BG)
    }

    @Suppress("DEPRECATION")
    fun applyNightMode() {
        val s = webView.settings
        if (Build.VERSION.SDK_INT >= 33) s.isAlgorithmicDarkeningAllowed = prefs.nightMode
        else s.forceDark = if (prefs.nightMode) WebSettings.FORCE_DARK_ON else WebSettings.FORCE_DARK_OFF
    }

    fun setDesktop(on: Boolean) {
        desktopMode = on
        webView.settings.userAgentString = if (on) DESKTOP_UA else mobileUa
        if (!isNewTab) webView.reload()
    }

    /** Navigate from the URL bar / new-tab page. Applies HTTPS upgrade and privacy headers. */
    fun load(raw: String) {
        readerMode = false
        if (raw == NEWTAB_URL) { showNewTab(); return }
        val target = upgrade(raw)
        Uri.parse(target).host?.let { beforeNavigate(it) }
        webView.loadUrl(target, headers())
    }

    /** A tab restored at launch keeps its address but loads only when first shown, so start-up stays fast. */
    private var deferredUrl: String? = null

    fun defer(u: String) { deferredUrl = u; url = u; title = Uri.parse(u).host ?: u }

    fun loadDeferred() { deferredUrl?.let { deferredUrl = null; load(it) } }

    fun showNewTab() {
        url = NEWTAB_URL; title = if (isPrivate) "Private tab" else "New tab"; pageHost = null
        blockedOnPage.set(0)
        webView.loadDataWithBaseURL(NEWTAB_URL, NewTabPage.html(webView.context, prefs, isPrivate), "text/html", "utf-8", NEWTAB_URL)
        host.onTabChanged(this); host.onShieldsCount(this)
    }

    fun reload() = if (isNewTab) showNewTab() else webView.reload()

    fun destroy() {
        if (isPrivate) { webView.clearHistory(); webView.clearCache(true); webView.clearFormData() }
        webView.stopLoading(); webView.destroy()
    }

    private fun headers(): Map<String, String> =
        if (prefs.sendGpc) mapOf("Sec-GPC" to "1", "DNT" to "1") else emptyMap()

    private fun upgrade(u: String): String {
        if (!prefs.httpsUpgrade || !u.startsWith("http://")) return u
        val h = Uri.parse(u).host ?: return u
        if (h in httpFallbackHosts || isLocal(h)) return u
        pendingUpgradeHost = h
        QuantumApp.stats.addHttpsUpgrade()
        return "https://" + u.removePrefix("http://")
    }

    private fun beforeNavigate(h: String) {
        pageHost = h
        blockedOnPage.set(0)
        val shieldsUp = prefs.shieldsUp(h)
        webView.settings.javaScriptEnabled = !(shieldsUp && prefs.blockScripts(h))
        host.onShieldsCount(this)
    }

    private fun injectEarly(view: WebView, h: String?) {
        if (h == null || !prefs.shieldsUp(h)) return
        if (prefs.fingerprintProtection) view.evaluateJavascript(PrivacyScripts.fingerprint(fingerprintSeed), null)
        if (prefs.blockWebRtcLeak) view.evaluateJavascript(PrivacyScripts.WEBRTC_PROTECT, null)
        if (prefs.sendGpc) view.evaluateJavascript(PrivacyScripts.GPC, null)
    }

    private fun injectLate(view: WebView, h: String?) {
        if (h == null || !prefs.shieldsUp(h)) return
        if (prefs.cosmeticFiltering) view.evaluateJavascript(PrivacyScripts.COSMETIC, null)
        if (prefs.hideCookieBanners) view.evaluateJavascript(PrivacyScripts.COOKIE_BANNERS, null)
        if (isYouTube(h)) view.evaluateJavascript(PrivacyScripts.YOUTUBE_ADS, null)
    }

    // ── Shields: network blocking, HTTPS upgrade, script injection ───────────────────────────
    private inner class ShieldsClient : WebViewClient() {

        private val empty = ByteArray(0)

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            if (request.isForMainFrame) return null
            val page = pageHost ?: return null
            val reqHost = request.url.host ?: return null
            if (!prefs.shieldsUp(page)) return null
            if (!Shields.matcher.shouldBlock(reqHost, page, prefs.adBlockMode)) return null
            blockedOnPage.incrementAndGet()
            QuantumApp.stats.addBlocked()
            main.post { host.onShieldsCount(this@BrowserTab) }
            return WebResourceResponse("text/plain", "utf-8", 403, "Blocked by Shields", emptyMap(), ByteArrayInputStream(empty))
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            val scheme = uri.scheme?.lowercase() ?: return false
            if (scheme != "http" && scheme != "https") {
                if (scheme == "about" || scheme == "data" || scheme == "blob" || scheme == "javascript") return false
                return host.launchExternal(uri)   // tel:, mailto:, intent:, market:, app links …
            }
            if (!request.isForMainFrame) return false
            val s = uri.toString()
            if (isNewTab && host.openFromHome(this@BrowserTab, s)) return true
            // A page that sends you to an ad site by itself (no tap) is a pop-under ad: stay on the page.
            val target = uri.host
            val page = pageHost
            if (target != null && page != null && !request.hasGesture() && !request.isRedirect &&
                prefs.shieldsUp(page) && Shields.matcher.shouldBlock(target, page, prefs.adBlockMode)) {
                blockedOnPage.incrementAndGet(); QuantumApp.stats.addBlocked(); host.onShieldsCount(this@BrowserTab)
                return true
            }
            // Site redirected our HTTPS upgrade back to HTTP: it has no working HTTPS, stop upgrading it.
            if (request.isRedirect && scheme == "http" && uri.host != null && uri.host == pendingUpgradeHost) {
                pendingUpgradeHost = null
                httpFallbackHosts.add(uri.host!!)
            }
            val upgraded = upgrade(s)
            uri.host?.let { beforeNavigate(it) }
            if (upgraded != s) { view.loadUrl(upgraded, headers()); return true }
            return false
        }

        override fun onPageStarted(view: WebView, u: String, icon: Bitmap?) {
            if (u.startsWith("data:")) return
            if (debuggable) android.util.Log.i("QuantumNav", "page ${if (u == NEWTAB_URL) "home" else Uri.parse(u).host}")
            if (u == NEWTAB_URL) {   // e.g. navigating back to the new tab page
                url = u; pageHost = null; favicon = null; blockedOnPage.set(0)
                title = if (isPrivate) "Private tab" else "New tab"
                host.onTabChanged(this@BrowserTab); host.onShieldsCount(this@BrowserTab)
                return
            }
            url = u
            favicon = icon
            val h = Uri.parse(u).host
            if (h != pageHost) { pageHost = h; blockedOnPage.set(0) }
            injectEarly(view, h)
            host.onTabChanged(this@BrowserTab); host.onShieldsCount(this@BrowserTab)
        }

        override fun onPageCommitVisible(view: WebView, u: String) {
            injectEarly(view, pageHost); injectLate(view, pageHost)
        }

        override fun onPageFinished(view: WebView, u: String) {
            if (u.startsWith("data:")) return
            if (u != NEWTAB_URL) url = u
            injectLate(view, pageHost)
            view.title?.takeIf { it.isNotBlank() && !it.startsWith("data:") }?.let { title = it }
            if (pendingUpgradeHost == Uri.parse(u).host) pendingUpgradeHost = null
            host.onTabChanged(this@BrowserTab); host.onPageFinished(this@BrowserTab)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            // HTTPS upgrade failed for this host → fall back to plain HTTP once, like Brave.
            val h = request.url.host
            if (request.isForMainFrame && request.url.scheme == "https" && h != null && h == pendingUpgradeHost) {
                pendingUpgradeHost = null
                httpFallbackHosts.add(h)
                view.loadUrl(request.url.toString().replaceFirst("https://", "http://"), headers())
            }
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()   // never silently proceed on a bad certificate
            host.onSslError(this@BrowserTab, error.url)
        }
    }

    private inner class ChromeClient : WebChromeClient() {
        override fun onProgressChanged(view: WebView, newProgress: Int) = host.onProgress(this@BrowserTab, newProgress)

        override fun onReceivedTitle(view: WebView, t: String?) {
            if (!t.isNullOrBlank() && !isNewTab && !t.startsWith("data:")) { title = t; host.onTabChanged(this@BrowserTab) }
        }

        override fun onReceivedIcon(view: WebView, icon: Bitmap?) { favicon = icon; host.onTabChanged(this@BrowserTab) }

        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            if (prefs.blockPopups && !isUserGesture) {
                blockedOnPage.incrementAndGet(); host.onShieldsCount(this@BrowserTab)
                return false
            }
            host.openInNewTab(null, isPrivate, resultMsg)
            return true
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) = host.showCustomView(view, callback)
        override fun onHideCustomView() = host.hideCustomView()

        override fun onShowFileChooser(webView: WebView, filePathCallback: ValueCallback<Array<Uri>>, fileChooserParams: FileChooserParams) =
            host.showFileChooser(filePathCallback, fileChooserParams)

        override fun onPermissionRequest(request: PermissionRequest) = host.onSitePermission(this@BrowserTab, request)

        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) =
            host.onGeolocation(origin, callback)
    }

    companion object {
        const val NEWTAB_URL = "quantum://newtab/"
        const val DESKTOP_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"
        private val nextId = AtomicInteger(0)

        /** WebView profile used by private tabs: separate cookies and site storage from normal tabs. */
        const val PRIVATE_PROFILE = "quantum_private"

        /** True when this phone's WebView can keep private tabs' cookies apart (Android System WebView 123 or newer). */
        val privateProfileSupported: Boolean by lazy {
            runCatching { WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) }.getOrDefault(false)
        }

        /** Wipes the private tabs' cookies and storage, and removes the profile when no tab uses it. */
        fun clearPrivateProfile() {
            if (!privateProfileSupported) return
            runCatching {
                val store = ProfileStore.getInstance()
                store.getProfile(PRIVATE_PROFILE)?.let { it.cookieManager.removeAllCookies(null); it.webStorage.deleteAllData() }
                store.deleteProfile(PRIVATE_PROFILE)
            }
        }

        /** Hosts whose HTTPS upgrade failed this session. */
        val httpFallbackHosts: MutableSet<String> = Collections.synchronizedSet(HashSet())

        fun isYouTube(h: String) = h == "youtube.com" || h.endsWith(".youtube.com")

        fun isLocal(h: String) = h == "localhost" || h.endsWith(".local") || h.matches(Regex("^[0-9.:]+$"))
    }
}
