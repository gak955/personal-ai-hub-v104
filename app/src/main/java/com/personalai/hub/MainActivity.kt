package com.personalai.hub

import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ServiceWorkerClientCompat
import androidx.webkit.ServiceWorkerControllerCompat
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.util.UUID

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader

    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private lateinit var fileChooserLauncher: ActivityResultLauncher<Intent>

    // Ephemeral session-bound token generated in native code per activity lifecycle
    // Used to cryptographically authenticate top-level bridge calls in fallback mode
    private val sessionDownloadToken: String = UUID.randomUUID().toString()

    // v1.0.4: Keystore-backed credential store (EncryptedSharedPreferences).
    // The key never leaves the Android Keystore. Lazily created so a
    // device without a usable Keystore does not break app startup;
    // failures surface through the secure bridge as "unavailable".
    private val secureStore: SecureCredentialStore by lazy {
        SecureCredentialStore(applicationContext)
    }
    private val sessionSecureToken: String = UUID.randomUUID().toString()

    companion object {
        const val TRUSTED_SCHEME = "https"
        const val TRUSTED_HOST = "appassets.androidplatform.net"
        const val TRUSTED_ORIGIN = "https://appassets.androidplatform.net"
        const val APP_START_URL = "https://appassets.androidplatform.net/assets/www/index.html"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = resources.getColor(R.color.brand_dark, theme)
        window.navigationBarColor = resources.getColor(R.color.brand_dark, theme)

        // Native file chooser for restoring JSON backups and vision image attachments
        fileChooserLauncher = registerForActivityResult(
            ActivityResultContracts.StartActivityForResult()
        ) { result ->
            val data: Intent? = result.data
            var results: Array<Uri>? = null
            if (result.resultCode == RESULT_OK && data != null) {
                val clipData = data.clipData
                if (clipData != null) {
                    results = Array(clipData.itemCount) { i -> clipData.getItemAt(i).uri }
                } else {
                    data.data?.let { uri -> results = arrayOf(uri) }
                }
                // v1.0.3: keep SAF read access alive across restarts so a
                // file picked with ACTION_OPEN_DOCUMENT can still be read
                // by the WebView later. The file bytes themselves are
                // stored by the WebView layer (IndexedDB File Manager);
                // the native side does not copy files to internal storage.
                // Credentials use Android Keystore via SecureCredentialStore
                // (v1.0.4); see VERIFICATION.md for the device checklist.
                results?.forEach { uri ->
                    try {
                        contentResolver.takePersistableUriPermission(
                            uri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                        )
                    } catch (e: Exception) {
                        // Not all providers grant persistable permissions
                        // (e.g. ACTION_GET_CONTENT fallbacks); the Uri is
                        // still valid for this session.
                    }
                }
            }
            fileUploadCallback?.onReceiveValue(results)
            fileUploadCallback = null
        }

        webView = WebView(this)
        setContentView(webView)

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        setupServiceWorkerRouting()
        configureWebSettings()
        setupClients()
        setupSecureDownloadChannel()
        setupSecureStorageChannel()
        setupSpaBackNavigation()

        webView.loadUrl(APP_START_URL)
    }

    private fun setupServiceWorkerRouting() {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE)) {
            try {
                ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(object : ServiceWorkerClientCompat() {
                    override fun shouldInterceptRequest(request: WebResourceRequest): WebResourceResponse? {
                        return assetLoader.shouldInterceptRequest(request.url)
                    }
                })
            } catch (e: Exception) {
                // Ignore if device platform does not support ServiceWorker in WebView
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebSettings() {
        val s = webView.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true

        s.allowFileAccess = false
        s.allowContentAccess = true

        s.mediaPlaybackRequiresUserGesture = false
        s.setSupportZoom(false)
        s.builtInZoomControls = false
        s.displayZoomControls = false
        s.useWideViewPort = true
        s.loadWithOverviewMode = true
    }

    /**
     * Configures the native download channel with strict origin and frame verification:
     * 1. Primary: AndroidX WebMessageListener (Google/OWASP standard).
     *    Origin-scoped strictly to "https://appassets.androidplatform.net".
     *    WebKit engine enforces origin and delivers isMainFrame flag.
     *    Sandboxed iframes (opaque origin "null") are completely blocked by the WebKit engine.
     * 2. Fallback: Token-authenticated JavascriptInterface bound exclusively to sessionDownloadToken.
     */
    private fun setupSecureDownloadChannel() {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(
                webView,
                "androidDownloadChannel",
                setOf(TRUSTED_ORIGIN),
                object : WebViewCompat.WebMessageListener {
                    override fun onPostMessage(
                        view: WebView,
                        message: WebMessageCompat,
                        sourceOrigin: Uri,
                        isMainFrame: Boolean,
                        replyProxy: JavaScriptReplyProxy
                    ) {
                        // Strict Frame Validation: Reject any invocation from child frames or iframes
                        if (!isMainFrame) return

                        // Strict Origin Validation: Must match the trusted app origin exactly
                        val originStr = sourceOrigin.toString().trimEnd('/')
                        if (originStr != TRUSTED_ORIGIN) return

                        val payload = message.data ?: return
                        try {
                            val json = JSONObject(payload)
                            val fileName = json.optString("fileName")
                            val base64Data = json.optString("base64Data")
                            val mimeType = json.optString("mimeType", "application/octet-stream")
                            executeSaveFile(fileName, base64Data, mimeType)
                        } catch (e: Exception) {
                            // Ignore invalid JSON payloads
                        }
                    }
                }
            )
        } else {
            // Fallback for legacy WebView: Token-gated bridge
            webView.addJavascriptInterface(LegacyTokenDownloadBridge(), "AndroidTokenNativeBridge")
        }
    }

    /**
     * v1.0.4 secure credential channel ("androidSecureStorage").
     * Same strict checks as the download channel: WebMessageListener
     * scoped to the trusted origin, main frame only, JSON
     * request/response with a correlation id. Actions are limited to
     * putCredential / getCredential / deleteCredential /
     * listProviderIds / status — there is deliberately no bulk export
     * of all keys in one call, and values are never logged.
     *
     * Replies are delivered with evaluateJavascript calling
     * window.__pahSecureStorageReply(id, replyJson) in the top frame,
     * instead of relying on JavaScriptReplyProxy delivery semantics,
     * so the JS promise routing in app.js is deterministic.
     * Fallback (no WebMessageListener): the same dispatch behind the
     * existing token-gated JavascriptInterface pattern, with its own
     * session token injected into the top frame only.
     */
    private fun setupSecureStorageChannel() {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(
                webView,
                "androidSecureStorage",
                setOf(TRUSTED_ORIGIN),
                object : WebViewCompat.WebMessageListener {
                    override fun onPostMessage(
                        view: WebView,
                        message: WebMessageCompat,
                        sourceOrigin: Uri,
                        isMainFrame: Boolean,
                        replyProxy: JavaScriptReplyProxy
                    ) {
                        if (!isMainFrame) return
                        val originStr = sourceOrigin.toString().trimEnd('/')
                        if (originStr != TRUSTED_ORIGIN) return
                        val payload = message.data ?: return
                        val replyJson = handleSecureStorageRequest(payload)
                        runOnUiThread {
                            try {
                                val id = try {
                                    JSONObject(payload).optString("id")
                                } catch (e: Exception) {
                                    ""
                                }
                                val escapedId = JSONObject.quote(id)
                                val escapedReply = JSONObject.quote(replyJson)
                                webView.evaluateJavascript(
                                    "window.__pahSecureStorageReply($escapedId, JSON.parse($escapedReply))",
                                    null
                                )
                            } catch (e: Exception) {
                                // Reply delivery failure: the JS call times out
                                // and falls back visibly to IndexedDB storage.
                            }
                        }
                    }
                }
            )
        } else {
            webView.addJavascriptInterface(
                SecureStorageFallbackBridge(),
                "AndroidSecureStorageBridge"
            )
        }
    }

    /**
     * Dispatches one secure-storage request and returns a JSON reply
     * string. The reply echoes only the correlation id, ok/status and
     * (for getCredential) the single requested value; errors are
     * generic and never include a value.
     */
    private fun handleSecureStorageRequest(payload: String): String {
        val reply = JSONObject()
        var requestId = ""
        try {
            val json = JSONObject(payload)
            requestId = json.optString("id")
            if (requestId.isBlank()) {
                reply.put("id", requestId)
                reply.put("ok", false)
                reply.put("error", "missing-request-id")
                return reply.toString()
            }
            reply.put("id", requestId)
            val action = json.optString("action")
            when (action) {
                "status" -> {
                    reply.put("ok", true)
                    reply.put("status", secureStore.status())
                }
                "putCredential" -> {
                    val providerId = json.optString("providerId")
                    val value = json.optString("value")
                    val ok = secureStore.putCredential(providerId, value)
                    reply.put("ok", ok)
                    if (!ok) reply.put("error", "secure-storage-put-failed")
                }
                "getCredential" -> {
                    val providerId = json.optString("providerId")
                    val value = secureStore.getCredential(providerId)
                    reply.put("ok", true)
                    if (value != null) reply.put("value", value) else reply.put("value", JSONObject.NULL)
                }
                "deleteCredential" -> {
                    val providerId = json.optString("providerId")
                    val ok = secureStore.deleteCredential(providerId)
                    reply.put("ok", ok)
                    if (!ok) reply.put("error", "secure-storage-delete-failed")
                }
                "listProviderIds" -> {
                    reply.put("ok", true)
                    val ids = org.json.JSONArray()
                    secureStore.listProviderIds().sorted().forEach { ids.put(it) }
                    reply.put("providerIds", ids)
                }
                else -> {
                    reply.put("ok", false)
                    reply.put("error", "unknown-action")
                }
            }
        } catch (e: Exception) {
            reply.put("id", requestId)
            reply.put("ok", false)
            reply.put("error", "secure-storage-failed")
        }
        return reply.toString()
    }

    /** Injects the secure-storage session token into the top frame only. */
    private fun injectSecureStorageToken() {
        val js = """
            (function() {
                if (window !== window.top) return;
                window.__pahSecureToken = "${sessionSecureToken}";
            })();
        """.trimIndent()
        webView.evaluateJavascript(js, null)
    }

    private fun setupClients() {
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                return request?.url?.let { assetLoader.shouldInterceptRequest(it) }
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: ""
                val host = uri.host?.lowercase() ?: ""

                // Exact scheme and host comparison
                val isInternalAppUrl = (scheme == TRUSTED_SCHEME && host == TRUSTED_HOST)
                val isInternalBlob = (scheme == "blob" && (host.isEmpty() || host == TRUSTED_HOST))
                val isInternalData = (scheme == "data")
                val isBlank = (uri.toString() == "about:blank")

                if (isInternalAppUrl || isInternalBlob || isInternalData || isBlank) {
                    return false
                }

                // External navigation: Launch in system browser; NEVER fallback to loading inside trusted WebView
                try {
                    val browserIntent = Intent(Intent.ACTION_VIEW, uri).apply {
                        addCategory(Intent.CATEGORY_BROWSABLE)
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK
                    }
                    startActivity(browserIntent)
                } catch (e: Exception) {
                    runOnUiThread {
                        Toast.makeText(
                            this@MainActivity,
                            "Cannot open external link (${uri.scheme}): no suitable app installed",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }

                // ALWAYS return true for external URLs to guarantee they never load in the internal WebView
                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                injectDownloadInterceptor()
                injectSecureStorageToken()
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                injectDownloadInterceptor()
                injectSecureStorageToken()
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                mWebView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback

                // For the chat attachment input (accept="*/*"), explicitly open
                // Android's Storage Access Framework with no extension/MIME filter.
                // This keeps future file formats selectable without app code updates.
                // Other inputs (for example JSON backup restore) retain their own filters.
                val acceptsAllFiles = fileChooserParams?.acceptTypes?.any {
                    it.isBlank() || it == "*/*"
                } == true
                val intent = if (acceptsAllFiles) {
                    Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        type = "*/*"
                        addCategory(Intent.CATEGORY_OPENABLE)
                        putExtra(
                            Intent.EXTRA_ALLOW_MULTIPLE,
                            fileChooserParams?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
                        )
                    }
                } else {
                    fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        type = "*/*"
                        addCategory(Intent.CATEGORY_OPENABLE)
                    }
                }

                return try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (e: Exception) {
                    fileUploadCallback = null
                    false
                }
            }
        }
    }

    /**
     * Injects a download interceptor ONLY into the top-level window.
     * Hooks HTMLAnchorElement.prototype.click for blob URLs and routes to either:
     * - androidDownloadChannel.postMessage (Primary, origin-verified WebMessage)
     * - AndroidTokenNativeBridge.saveBase64WithToken (Fallback, session-token protected)
     */
    private fun injectDownloadInterceptor() {
        val js = """
            (function() {
                if (window !== window.top) return;
                if (window.__pahDownloadHooked) return;
                window.__pahDownloadHooked = true;

                const token = "${sessionDownloadToken}";
                const origClick = HTMLAnchorElement.prototype.click;

                HTMLAnchorElement.prototype.click = function() {
                    try {
                        const href = this.href;
                        const dl = this.download;
                        if (dl && href && href.indexOf('blob:') === 0) {
                            fetch(href)
                                .then(function(res) { return res.blob(); })
                                .then(function(blob) {
                                    const reader = new FileReader();
                                    reader.onloadend = function() {
                                        const resStr = reader.result;
                                        if (resStr && resStr.indexOf(',') !== -1) {
                                            const base64 = resStr.split(',')[1];
                                            const mime = blob.type || 'application/octet-stream';

                                            if (window.androidDownloadChannel && typeof window.androidDownloadChannel.postMessage === 'function') {
                                                window.androidDownloadChannel.postMessage(JSON.stringify({
                                                    fileName: dl,
                                                    base64Data: base64,
                                                    mimeType: mime
                                                }));
                                            } else if (window.AndroidTokenNativeBridge && typeof window.AndroidTokenNativeBridge.saveBase64WithToken === 'function') {
                                                window.AndroidTokenNativeBridge.saveBase64WithToken(token, dl, base64, mime);
                                            }
                                        }
                                    };
                                    reader.readAsDataURL(blob);
                                })
                                .catch(function(err) {
                                    console.error('Download intercept error:', err);
                                });
                        }
                    } catch(e) {}
                    return origClick.apply(this, arguments);
                };
            })();
        """.trimIndent()
        webView.evaluateJavascript(js, null)
    }

    /**
     * Sensible SPA-aware back navigation without changing original PWA code:
     * - In 'chat' view -> returns to 'chats' list (via go('chats'))
     * - In 'project' view -> returns to 'projects' list (via go('projects'))
     * - In 'providerEdit' view -> returns to 'providers' list (via go('providers'))
     * - In other sub-views (codeLab, settings, security) -> returns to 'chats'
     * - When at the root 'chats' view -> double-tap back within 2 seconds to exit
     */
    private fun setupSpaBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            private var lastBackPressTime: Long = 0

            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    """
                    (function() {
                        try {
                            if (typeof state !== 'undefined' && state && state.view) {
                                if (state.view === 'chat') { go('chats'); return 'HANDLED'; }
                                if (state.view === 'project') { go('projects'); return 'HANDLED'; }
                                if (state.view === 'providerEdit') { go('providers'); return 'HANDLED'; }
                                if (state.view !== 'chats') { go('chats'); return 'HANDLED'; }
                            }
                        } catch(e) {}
                        return 'ROOT';
                    })();
                    """.trimIndent()
                ) { result ->
                    val cleanResult = result?.filter { it != '"' }?.trim() ?: "ROOT"
                    if (cleanResult != "HANDLED") {
                        val currentTime = System.currentTimeMillis()
                        if (currentTime - lastBackPressTime < 2000) {
                            isEnabled = false
                            finish()
                        } else {
                            lastBackPressTime = currentTime
                            Toast.makeText(this@MainActivity, "Press back again to exit", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }
        })
    }

    /**
     * Validates and executes saving the file to Android storage.
     * Enforces path traversal prevention, safe extension whitelist, and size bounds.
     */
    private fun executeSaveFile(fileName: String?, base64Data: String?, mimeType: String?) {
        if (fileName.isNullOrBlank() || base64Data.isNullOrBlank()) {
            return
        }

        // 1. Strict filename sanitization and path traversal prevention
        val rawName = File(fileName).name
        val sanitized = rawName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val lower = sanitized.lowercase()

        // 2. Whitelist safe exported extensions (.json, .zip, .html, .txt, .log)
        val isSafeExtension = lower.endsWith(".json") ||
                lower.endsWith(".zip") ||
                lower.endsWith(".html") ||
                lower.endsWith(".txt") ||
                lower.endsWith(".log")

        if (!isSafeExtension) {
            runOnUiThread {
                Toast.makeText(this@MainActivity, "Export blocked: unsupported extension", Toast.LENGTH_SHORT).show()
            }
            return
        }

        // 3. DoS protection - limit max payload size to 50 MB
        if (base64Data.length > 50 * 1024 * 1024 * 4 / 3) {
            runOnUiThread {
                Toast.makeText(this@MainActivity, "File exceeds maximum download size", Toast.LENGTH_SHORT).show()
            }
            return
        }

        try {
            val bytes = Base64.decode(base64Data, Base64.DEFAULT)
            val safeMime = when {
                lower.endsWith(".zip") -> "application/zip"
                lower.endsWith(".json") -> "application/json"
                lower.endsWith(".html") -> "text/html"
                else -> mimeType ?: "application/octet-stream"
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, sanitized)
                    put(MediaStore.MediaColumns.MIME_TYPE, safeMime)
                    put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val resolver = contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    resolver.openOutputStream(uri)?.use { os: OutputStream ->
                        os.write(bytes)
                    }
                }
            } else {
                val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                if (!dir.exists()) dir.mkdirs()
                val file = File(dir, sanitized)
                FileOutputStream(file).use { os ->
                    os.write(bytes)
                }
            }

            runOnUiThread {
                Toast.makeText(this@MainActivity, "Saved to Downloads: $sanitized", Toast.LENGTH_LONG).show()
            }
        } catch (e: Exception) {
            runOnUiThread {
                Toast.makeText(this@MainActivity, "Save failed: " + (e.message ?: "unknown error"), Toast.LENGTH_SHORT).show()
            }
        }
    }

    /**
     * v1.0.4 secure-storage fallback bridge (active only if
     * WebMessageListener is not supported). Same token + URL checks
     * as the legacy download bridge; the return value is the JSON
     * reply string, so the JS side gets a synchronous answer.
     * Never an ungated JavascriptInterface: a wrong token or a
     * non-trusted URL returns a failure reply and touches nothing.
     */
    inner class SecureStorageFallbackBridge {
        @JavascriptInterface
        fun handleSecureStorage(token: String?, requestJson: String?): String {
            if (token.isNullOrEmpty() || token != sessionSecureToken) {
                return JSONObject().put("id", "").put("ok", false).put("error", "invalid-token").toString()
            }
            val currentUri = Uri.parse(webView.url ?: "")
            val scheme = currentUri.scheme?.lowercase() ?: ""
            val host = currentUri.host?.lowercase() ?: ""
            if (scheme != TRUSTED_SCHEME || host != TRUSTED_HOST) {
                return JSONObject().put("id", "").put("ok", false).put("error", "untrusted-url").toString()
            }
            return handleSecureStorageRequest(requestJson ?: "")
        }
    }

    /**
     * Legacy token-authenticated bridge (active only if WebMessageListener is not supported).
     * Rejects any call that does not supply the matching session token.
     */
    inner class LegacyTokenDownloadBridge {
        @JavascriptInterface
        fun saveBase64WithToken(token: String?, fileName: String?, base64Data: String?, mimeType: String?) {
            // Cryptographic session token validation:
            // Child frames or external injected scripts cannot know the session token.
            if (token.isNullOrEmpty() || token != sessionDownloadToken) {
                return
            }

            // Exact scheme and host validation
            val currentUri = Uri.parse(webView.url ?: "")
            val scheme = currentUri.scheme?.lowercase() ?: ""
            val host = currentUri.host?.lowercase() ?: ""
            if (scheme != TRUSTED_SCHEME || host != TRUSTED_HOST) {
                return
            }

            executeSaveFile(fileName, base64Data, mimeType)
        }
    }
}
