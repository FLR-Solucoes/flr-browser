package br.eng.flr.browser

import android.net.Uri
import android.text.TextUtils

object SiteFilter {

    fun normalizeDomain(input: String): String {
        var clean = input.trim().lowercase()
        if (clean.isEmpty()) return ""
        clean = clean.replace(Regex("^https?://"), "")
        clean = clean.substringBefore('/').substringBefore('?').substringBefore('#')
        clean = clean.substringBefore(':')
        if (clean.startsWith("www.")) {
            clean = clean.removePrefix("www.")
        }
        return clean
    }

    private fun matchesDomainList(hostname: String, list: List<String>): Boolean {
        val host = hostname.lowercase().removePrefix("www.")
        for (entry in list) {
            val domain = normalizeDomain(entry)
            if (domain.isEmpty()) continue
            if (host == domain || host.endsWith(".$domain")) {
                return true
            }
        }
        return false
    }

    fun isUrlAllowed(rawUrl: String, store: BrowserStore): Boolean {
        if (rawUrl.isBlank()) return true
        val uri = Uri.parse(rawUrl)
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme in setOf("about", "data", "file", "blob")) return true
        if (scheme != "http" && scheme != "https") return false

        val host = uri.host?.lowercase() ?: return false
        return if (store.filterMode == "blacklist") {
            !matchesDomainList(host, store.getBlacklist())
        } else {
            val homeHost = Uri.parse(store.homeUrl).host?.lowercase().orEmpty()
            val whitelist = if (homeHost.isNotEmpty()) {
                store.getWhitelist() + homeHost
            } else {
                store.getWhitelist()
            }
            matchesDomainList(host, whitelist)
        }
    }

    fun resolveInput(input: String, searchEngineUrl: String): String {
        val trimmed = input.trim()
        if (trimmed.isEmpty()) return ""
        if (trimmed.startsWith("http://", true) ||
            trimmed.startsWith("https://", true) ||
            trimmed.startsWith("about:", true)
        ) {
            return trimmed
        }
        val looksLikeHost = !trimmed.contains(' ') && (
            trimmed.matches(Regex("^localhost(:\\d+)?(/.*)?$", RegexOption.IGNORE_CASE)) ||
                trimmed.matches(Regex("^\\d{1,3}(\\.\\d{1,3}){3}(:\\d+)?(/.*)?$")) ||
                trimmed.matches(Regex("^[a-z0-9-]+(\\.[a-z0-9-]+)+(:\\d+)?(/.*)?$", RegexOption.IGNORE_CASE))
            )
        return if (looksLikeHost) {
            "https://$trimmed"
        } else {
            searchEngineUrl + Uri.encode(trimmed)
        }
    }

    fun buildBlockedHtml(blockedUrl: String, mode: String): String {
        val safeUrl = TextUtils.htmlEncode(blockedUrl)
        val msg = if (mode == "whitelist") {
            "O navegador está no modo Lista Branca. Apenas domínios autorizados podem ser acessados."
        } else {
            "Este domínio está na Lista Negra configurada pelo administrador."
        }
        return """
            <!DOCTYPE html>
            <html lang="pt-BR">
            <head>
              <meta charset="UTF-8"/>
              <meta name="viewport" content="width=device-width,initial-scale=1"/>
              <style>
                body{margin:0;min-height:100vh;background:#070C18;color:#F8FAFC;font-family:sans-serif;display:flex;align-items:center;justify-content:center;padding:24px;}
                .card{background:#0E182C;border:1px solid #EF4444;border-radius:16px;padding:24px;max-width:420px;width:100%;text-align:center;}
                h2{color:#FCA5A5;margin:0 0 10px;font-size:20px;}
                p{color:#94A3B8;font-size:14px;line-height:1.5;}
                .u{background:#070C18;padding:10px;border-radius:8px;font-size:12px;word-break:break-all;color:#CBD5E1;margin-top:14px;}
              </style>
            </head>
            <body>
              <div class="card">
                <h2>Acesso Bloqueado (FLR)</h2>
                <p>$msg</p>
                <div class="u">$safeUrl</div>
              </div>
            </body>
            </html>
        """.trimIndent()
    }
}
