package br.eng.flr.browser

import android.webkit.WebView

data class BrowserTab(
    val id: String,
    val webView: WebView,
    var title: String = "Nova Aba",
    var url: String = ""
)
