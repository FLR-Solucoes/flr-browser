package br.eng.flr.browser

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.text.InputType
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.URLUtil
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ArrayAdapter
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.ProgressBar
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var store: BrowserStore
    private lateinit var topToolbar: LinearLayout
    private lateinit var kioskBar: LinearLayout
    private lateinit var btnKioskUnlock: TextView
    private lateinit var btnHome: ImageButton
    private lateinit var urlInput: EditText
    private lateinit var btnBookmark: ImageButton
    private lateinit var btnTabs: TextView
    private lateinit var btnMenu: ImageButton
    private lateinit var progressBar: ProgressBar
    private lateinit var webViewContainer: FrameLayout

    private val tabs = mutableListOf<BrowserTab>()
    private var activeTabIndex = -1

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        store = BrowserStore(this)
        topToolbar = findViewById(R.id.topToolbar)
        kioskBar = findViewById(R.id.kioskBar)
        btnKioskUnlock = findViewById(R.id.btnKioskUnlock)
        btnHome = findViewById(R.id.btnHome)
        urlInput = findViewById(R.id.urlInput)
        btnBookmark = findViewById(R.id.btnBookmark)
        btnTabs = findViewById(R.id.btnTabs)
        btnMenu = findViewById(R.id.btnMenu)
        progressBar = findViewById(R.id.progressBar)
        webViewContainer = findViewById(R.id.webViewContainer)

        setupControls()
        setupBackNavigation()
        applyKioskMode(store.kioskMode)

        val incomingUrl = intent?.dataString
        createTab(incomingUrl ?: store.homeUrl)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val incomingUrl = intent.dataString
        if (!incomingUrl.isNullOrBlank()) {
            createTab(incomingUrl)
        }
    }

    private fun setupControls() {
        btnHome.setOnClickListener {
            loadInActiveTab(store.homeUrl)
        }

        urlInput.setOnEditorActionListener { _, actionId, event ->
            val isGo = actionId == EditorInfo.IME_ACTION_GO ||
                actionId == EditorInfo.IME_ACTION_DONE ||
                (event?.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN)
            if (isGo) {
                val resolved = SiteFilter.resolveInput(urlInput.text.toString(), store.searchEngineUrl)
                if (resolved.isNotEmpty()) {
                    loadInActiveTab(resolved)
                }
                hideKeyboard()
                urlInput.clearFocus()
                true
            } else {
                false
            }
        }

        btnBookmark.setOnClickListener {
            val tab = getActiveTab() ?: return@setOnClickListener
            if (tab.url.startsWith("http://") || tab.url.startsWith("https://")) {
                val added = store.toggleBookmark(tab.title, tab.url)
                updateBookmarkIcon(tab.url)
                Toast.makeText(
                    this,
                    if (added) "Adicionado aos favoritos" else "Removido dos favoritos",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }

        btnTabs.setOnClickListener { showTabsDialog() }
        btnMenu.setOnClickListener { showMainMenu() }
        btnKioskUnlock.setOnClickListener {
            promptAdminPin("Sair do Modo Quiosque") {
                store.kioskMode = false
                applyKioskMode(false)
            }
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val tab = getActiveTab()
                if (tab != null && tab.webView.canGoBack()) {
                    tab.webView.goBack()
                } else if (!store.kioskMode) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                }
            }
        })
    }

    private fun hideKeyboard() {
        val imm = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
        imm.hideSoftInputFromWindow(urlInput.windowToken, 0)
    }

    private fun getActiveTab(): BrowserTab? =
        if (activeTabIndex in tabs.indices) tabs[activeTabIndex] else null

    @SuppressLint("SetJavaScriptEnabled")
    private fun createTab(initialUrl: String) {
        val webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.builtInZoomControls = true
            settings.displayZoomControls = false
            settings.setSupportMultipleWindows(true)
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
        }

        val tab = BrowserTab(
            id = "tab-${System.currentTimeMillis()}-${tabs.size}",
            webView = webView,
            url = initialUrl
        )

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val target = request.url.toString()
                if (!SiteFilter.isUrlAllowed(target, store)) {
                    showBlockedPage(view, target)
                    return true
                }
                return false
            }

            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                tab.url = url
                if (getActiveTab()?.id == tab.id) {
                    if (!url.startsWith("data:") && !url.startsWith("about:")) {
                        urlInput.setText(url)
                    }
                    updateBookmarkIcon(url)
                }
            }

            override fun onPageFinished(view: WebView, url: String) {
                tab.url = url
                tab.title = view.title?.takeIf { it.isNotBlank() } ?: url
                store.addHistory(tab.title, url)
                if (getActiveTab()?.id == tab.id) {
                    if (!url.startsWith("data:") && !url.startsWith("about:")) {
                        urlInput.setText(url)
                    }
                    updateBookmarkIcon(url)
                    progressBar.visibility = View.GONE
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                if (getActiveTab()?.id == tab.id) {
                    if (newProgress in 1..99) {
                        progressBar.visibility = View.VISIBLE
                        progressBar.progress = newProgress
                    } else {
                        progressBar.visibility = View.GONE
                    }
                }
            }

            override fun onReceivedTitle(view: WebView, title: String?) {
                if (!title.isNullOrBlank()) {
                    tab.title = title
                }
            }

            override fun onCreateWindow(
                view: WebView,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val href = view.hitTestResult.extra
                if (!href.isNullOrBlank()) {
                    createTab(href)
                    return false
                }
                return false
            }
        }

        webView.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            startAndroidDownload(url, userAgent, contentDisposition, mimeType)
        })

        tabs.add(tab)
        webViewContainer.addView(webView)
        switchToTab(tabs.lastIndex)
        loadInTab(tab, initialUrl)
    }

    private fun switchToTab(index: Int) {
        if (index !in tabs.indices) return
        activeTabIndex = index
        tabs.forEachIndexed { idx, tab ->
            tab.webView.visibility = if (idx == index) View.VISIBLE else View.GONE
        }
        val active = tabs[index]
        urlInput.setText(if (active.url.startsWith("data:")) "" else active.url)
        updateBookmarkIcon(active.url)
        btnTabs.text = tabs.size.toString()
    }

    private fun closeTab(index: Int) {
        if (index !in tabs.indices) return
        val removed = tabs.removeAt(index)
        webViewContainer.removeView(removed.webView)
        removed.webView.destroy()

        if (tabs.isEmpty()) {
            createTab(store.homeUrl)
            return
        }
        val nextIndex = index.coerceAtMost(tabs.lastIndex)
        switchToTab(nextIndex)
    }

    private fun loadInActiveTab(url: String) {
        val tab = getActiveTab() ?: return
        loadInTab(tab, url)
    }

    private fun loadInTab(tab: BrowserTab, url: String) {
        if (!SiteFilter.isUrlAllowed(url, store)) {
            showBlockedPage(tab.webView, url)
            return
        }
        tab.webView.loadUrl(url)
    }

    private fun showBlockedPage(webView: WebView, blockedUrl: String) {
        val html = SiteFilter.buildBlockedHtml(blockedUrl, store.filterMode)
        webView.loadDataWithBaseURL("about:blocked", html, "text/html", "UTF-8", null)
    }

    private fun updateBookmarkIcon(url: String) {
        val bookmarked = store.isBookmarked(url)
        btnBookmark.setImageResource(
            if (bookmarked) android.R.drawable.btn_star_big_on else android.R.drawable.btn_star_big_off
        )
    }

    private fun startAndroidDownload(
        url: String,
        userAgent: String,
        contentDisposition: String,
        mimeType: String
    ) {
        try {
            val filename = URLUtil.guessFileName(url, contentDisposition, mimeType)
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                setMimeType(mimeType)
                addRequestHeader("User-Agent", userAgent)
                addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url))
                setTitle(filename)
                setDescription("Baixando pelo FLR Browser")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename)
            }
            val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
            dm.enqueue(request)
            store.addDownload(filename, url)
            Toast.makeText(this, "Download iniciado: $filename", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Toast.makeText(this, "Não foi possível iniciar o download", Toast.LENGTH_SHORT).show()
        }
    }

    private fun showMainMenu() {
        val popup = PopupMenu(this, btnMenu)
        popup.menu.add(0, 1, 0, "Voltar")
        popup.menu.add(0, 2, 1, "Avançar")
        popup.menu.add(0, 3, 2, "Recarregar")
        popup.menu.add(0, 4, 3, "Nova Aba")
        popup.menu.add(0, 5, 4, "Favoritos")
        popup.menu.add(0, 6, 5, "Histórico")
        popup.menu.add(0, 7, 6, "Downloads")
        popup.menu.add(0, 8, 7, "Configurações Admin")

        popup.setOnMenuItemClickListener { item ->
            val tab = getActiveTab()
            when (item.itemId) {
                1 -> if (tab?.webView?.canGoBack() == true) tab.webView.goBack()
                2 -> if (tab?.webView?.canGoForward() == true) tab.webView.goForward()
                3 -> tab?.webView?.reload()
                4 -> createTab(store.homeUrl)
                5 -> showBookmarksDialog()
                6 -> showHistoryDialog()
                7 -> showDownloadsDialog()
                8 -> promptAdminPin("Configurações Admin") { showAdminSettingsDialog() }
            }
            true
        }
        popup.show()
    }

    private fun showTabsDialog() {
        val labels = tabs.mapIndexed { idx, t ->
            val prefix = if (idx == activeTabIndex) "● " else ""
            "$prefix${t.title.ifBlank { t.url }}"
        }.toTypedArray()

        MaterialAlertDialogBuilder(this)
            .setTitle("Abas Abertas (${tabs.size})")
            .setItems(labels) { _, which -> switchToTab(which) }
            .setPositiveButton("+ Nova Aba") { _, _ -> createTab(store.homeUrl) }
            .setNegativeButton("Fechar Aba Atual") { _, _ -> closeTab(activeTabIndex) }
            .setNeutralButton("Voltar", null)
            .show()
    }

    private fun showBookmarksDialog() {
        val bookmarks = store.getBookmarks()
        if (bookmarks.isEmpty()) {
            MaterialAlertDialogBuilder(this)
                .setTitle("Favoritos")
                .setMessage("Nenhum favorito salvo.")
                .setPositiveButton("OK", null)
                .show()
            return
        }
        val labels = bookmarks.map { "${it.title}\n${it.url}" }.toTypedArray()
        MaterialAlertDialogBuilder(this)
            .setTitle("Favoritos")
            .setItems(labels) { _, which -> loadInActiveTab(bookmarks[which].url) }
            .setNeutralButton("Fechar", null)
            .show()
    }

    private fun showHistoryDialog() {
        val history = store.getHistory()
        if (history.isEmpty()) {
            MaterialAlertDialogBuilder(this)
                .setTitle("Histórico")
                .setMessage("Histórico vazio.")
                .setPositiveButton("OK", null)
                .show()
            return
        }
        val fmt = SimpleDateFormat("dd/MM HH:mm", Locale.getDefault())
        val labels = history.take(60).map {
            "${it.title}\n${it.url} · ${fmt.format(Date(it.visitedAt))}"
        }.toTypedArray()

        MaterialAlertDialogBuilder(this)
            .setTitle("Histórico")
            .setItems(labels) { _, which -> loadInActiveTab(history[which].url) }
            .setNegativeButton("Limpar") { _, _ ->
                store.clearHistory()
                Toast.makeText(this, "Histórico limpo", Toast.LENGTH_SHORT).show()
            }
            .setPositiveButton("Fechar", null)
            .show()
    }

    private fun showDownloadsDialog() {
        val list = store.getDownloads()
        val msg = if (list.isEmpty()) {
            arrayOf("Nenhum download registrado ainda.")
        } else {
            val fmt = SimpleDateFormat("dd/MM HH:mm", Locale.getDefault())
            list.map { "${it.filename}\n${fmt.format(Date(it.startedAt))}" }.toTypedArray()
        }

        val builder = MaterialAlertDialogBuilder(this)
            .setTitle("Downloads")
            .setPositiveButton("Abrir Pasta Downloads") { _, _ ->
                startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS))
            }
            .setNegativeButton("Fechar", null)

        if (list.isEmpty()) {
            builder.setMessage(msg[0])
        } else {
            builder.setAdapter(ArrayAdapter(this, android.R.layout.simple_list_item_1, msg), null)
        }
        builder.show()
    }

    private fun promptAdminPin(title: String, onSuccess: () -> Unit) {
        val input = EditText(this).apply {
            hint = "PIN (padrão: 1234)"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        MaterialAlertDialogBuilder(this)
            .setTitle(title)
            .setMessage("Digite o PIN de administrador:")
            .setView(input)
            .setPositiveButton("Confirmar") { _, _ ->
                if (input.text.toString() == store.adminPin) {
                    onSuccess()
                } else {
                    Toast.makeText(this, "PIN incorreto", Toast.LENGTH_SHORT).show()
                }
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private fun showAdminSettingsDialog() {
        val pad = (16 * resources.displayMetrics.density).toInt()
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
        }

        val homeField = EditText(this).apply {
            hint = "URL Inicial (ex: https://flr.eng.br)"
            setText(store.homeUrl)
        }

        val modeGroup = RadioGroup(this)
        val rbBlacklist = RadioButton(this).apply {
            text = "Lista Negra (bloquear sites listados)"
            id = View.generateViewId()
        }
        val rbWhitelist = RadioButton(this).apply {
            text = "Lista Branca (permitir apenas sites listados)"
            id = View.generateViewId()
        }
        modeGroup.addView(rbBlacklist)
        modeGroup.addView(rbWhitelist)
        if (store.filterMode == "whitelist") rbWhitelist.isChecked = true else rbBlacklist.isChecked = true

        val blacklistField = EditText(this).apply {
            hint = "Lista Negra (1 domínio por linha)"
            minLines = 3
            setText(store.getBlacklist().joinToString("\n"))
        }

        val whitelistField = EditText(this).apply {
            hint = "Lista Branca (1 domínio por linha)"
            minLines = 3
            setText(store.getWhitelist().joinToString("\n"))
        }

        val kioskCheck = CheckBox(this).apply {
            text = "Ativar Modo Quiosque (tela cheia travada)"
            isChecked = store.kioskMode
        }

        val pinField = EditText(this).apply {
            hint = "Novo PIN (vazio para manter)"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }

        fun addLabeled(label: String, view: View) {
            container.addView(TextView(this).apply {
                text = label
                textSize = 12f
                setPadding(0, 12, 0, 4)
            })
            container.addView(view)
        }

        addLabeled("Página Inicial da Empresa", homeField)
        addLabeled("Modo de Bloqueio de Sites", modeGroup)
        addLabeled("Domínios na Lista Negra", blacklistField)
        addLabeled("Domínios na Lista Branca", whitelistField)
        container.addView(kioskCheck)
        addLabeled("PIN de Administrador", pinField)

        val scroll = ScrollView(this).apply { addView(container) }

        MaterialAlertDialogBuilder(this)
            .setTitle("Configurações FLR")
            .setView(scroll)
            .setPositiveButton("Salvar") { _, _ ->
                val newHome = homeField.text.toString().trim()
                if (newHome.isNotEmpty()) store.homeUrl = newHome
                store.filterMode = if (rbWhitelist.isChecked) "whitelist" else "blacklist"
                store.setBlacklist(blacklistField.text.toString().lines())
                store.setWhitelist(whitelistField.text.toString().lines())
                val newPin = pinField.text.toString().trim()
                if (newPin.isNotEmpty()) store.adminPin = newPin
                store.kioskMode = kioskCheck.isChecked
                applyKioskMode(store.kioskMode)
                Toast.makeText(this, "Configurações salvas", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private fun applyKioskMode(enabled: Boolean) {
        topToolbar.visibility = if (enabled) View.GONE else View.VISIBLE
        kioskBar.visibility = if (enabled) View.VISIBLE else View.GONE

        val controller = WindowCompat.getInsetsController(window, window.decorView)
        if (enabled) {
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }
}
