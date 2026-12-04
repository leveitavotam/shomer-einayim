package org.leveitavotam.shomerbrowser

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

class BrowserActivity : Activity() {
    internal lateinit var browser: WebView
        private set
    private lateinit var root: LinearLayout
    private lateinit var address: EditText
    private val reader = Reader()
    @Volatile internal var fixture: ((String) -> ByteArray?)? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        setContentView(root)
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener { view, insets ->
                val padding = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                view.setPadding(padding.left, padding.top, padding.right, padding.bottom)
                insets
            }
        }
        address = EditText(this).apply {
            setSingleLine(true)
            hint = "כתובת HTTPS או חיפוש"
            textDirection = View.TEXT_DIRECTION_LTR
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO
            setOnEditorActionListener { _, action, _ ->
                if (action == EditorInfo.IME_ACTION_GO) { openAddress(); true } else false
            }
        }
        root.addView(address)
        val toolbar = LinearLayout(this).apply { layoutDirection = View.LAYOUT_DIRECTION_RTL }
        fun button(label: String, action: () -> Unit) {
            toolbar.addView(Button(this).apply {
                text = label
                minWidth = 0
                minimumWidth = 0
                setPadding(0, 0, 0, 0)
                setOnClickListener { action() }
            }, LinearLayout.LayoutParams(0, -2, 1f))
        }
        button("פתח") { openAddress() }
        button("בית") { if (::browser.isInitialized) browser.loadUrl("$ORIGIN/home") }
        button("אחורה") { if (::browser.isInitialized && browser.canGoBack()) browser.goBack() }
        button("קדימה") { if (::browser.isInitialized && browser.canGoForward()) browser.goForward() }
        button("רענן") { if (::browser.isInitialized) browser.reload() }
        button("עצור") { if (::browser.isInitialized) browser.loadUrl("$ORIGIN/home") }
        button("מידע") {
            val provider = WebViewCompat.getCurrentWebViewPackage(this)?.versionName ?: "לא זמין"
            AlertDialog.Builder(this).setTitle("הגדרות סינון")
                .setMessage("סינון מקומי מחמיר. גרסת WebView: $provider")
                .setPositiveButton("סגור", null).show()
        }
        root.addView(toolbar)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            root.addView(TextView(this).apply { text = "גלישה חסומה. יש לעדכן את Android System WebView." })
            return
        }
        createBrowser()
    }

    private fun openAddress() {
        if (!::browser.isInitialized) return
        val input = address.text.toString().trim()
        if (input.isEmpty()) return
        val candidate = if (input.contains("://")) input else "https://$input"
        val url = remoteUrl(candidate)?.takeIf { Uri.parse(it).host.orEmpty().contains('.') }
            ?: "https://www.google.com/search?q=" + Uri.encode(input)
        browser.loadUrl(localUrl("page", url))
        (getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager)
            .hideSoftInputFromWindow(address.windowToken, 0)
    }

    private fun createBrowser() {
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        WebView.setWebContentsDebuggingEnabled(false)
        browser = WebView(this).apply {
            setBackgroundColor(Color.WHITE)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(false)
                setGeolocationEnabled(false)
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    !request.isForMainFrame || !trusted(request.url) || !request.url.encodedPath.orEmpty().startsWith("/page/")

                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                    val path = url?.let { Uri.parse(it).encodedPath }.orEmpty()
                    address.setText(if (path.startsWith("/page/")) Uri.decode(path.removePrefix("/page/")) else "")
                }

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                    val url = request.url
                    if (request.method != "GET" || !trusted(url)) return rejected()
                    val path = url.encodedPath.orEmpty()
                    return try {
                        when {
                            request.isForMainFrame && path == "/home" ->
                                html(Reader.shell("<p>הזן כתובת כדי לפתוח עמוד מסונן.</p>"))
                            request.isForMainFrame && path.startsWith("/page/") -> {
                                val remote = requireNotNull(remoteUrl(Uri.decode(path.removePrefix("/page/"))))
                                val testPage = if (BuildConfig.DEBUG) fixture?.invoke(remote) else null
                                html(if (testPage == null) reader.page(remote)
                                    else Reader.render(org.jsoup.Jsoup.parse(testPage.decodeToString(), remote), remote))
                            }
                            !request.isForMainFrame && path.startsWith("/photo/") -> {
                                val remote = requireNotNull(remoteUrl(Uri.decode(path.removePrefix("/photo/"))))
                                val image = (if (BuildConfig.DEBUG) fixture?.invoke(remote) else null) ?: reader.image(remote)
                                WebResourceResponse("application/octet-stream", null, image.inputStream())
                            }
                            !request.isForMainFrame && (path in setOf("/assets/reader.js", "/assets/reader.css") ||
                                path.startsWith("/assets/engine/")) -> loader.shouldInterceptRequest(url)?.apply {
                                mimeType = when {
                                    path.endsWith(".js") || path.endsWith(".mjs") -> "text/javascript"
                                    path.endsWith(".wasm") -> "application/wasm"
                                    else -> mimeType
                                }
                            } ?: rejected()
                            else -> rejected()
                        }
                    } catch (_: Exception) {
                        if (request.isForMainFrame) html(Reader.shell("", "טעינת העמוד נכשלה", false)) else rejected()
                    }
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    root.removeView(view)
                    view.destroy()
                    createBrowser()
                    return true
                }
            }
        }
        root.addView(browser, LinearLayout.LayoutParams(-1, 0, 1f))
        browser.loadUrl("$ORIGIN/home")
    }

    private fun trusted(url: Uri): Boolean = url.scheme == "https" && url.encodedAuthority == "appassets.androidplatform.net"

    private fun html(content: String): WebResourceResponse = WebResourceResponse(
        "text/html", "UTF-8", 200, "OK",
        mapOf(
            "Content-Security-Policy" to ("default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; " +
                "style-src 'self'; connect-src 'self'; img-src data: blob:; worker-src 'none'; " +
                "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"),
            "Cache-Control" to "no-store"
        ),
        content.byteInputStream()
    )

    private fun rejected() = WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null, null)

    override fun onDestroy() {
        if (::browser.isInitialized) {
            root.removeView(browser)
            browser.destroy()
        }
        super.onDestroy()
    }
}
