package br.eng.flr.browser

import android.net.Uri
import android.text.TextUtils
import java.net.IDN

object SiteFilter {

    private val EXTERNAL_PROTOCOLS = setOf("mailto", "tel", "sms", "callto", "whatsapp", "telegram", "magnet", "webcal")

    fun normalizeHost(hostname: String): String {
        var host = hostname.trim().lowercase().trimEnd('.')
        if (host.isEmpty()) return ""
        if (host.startsWith("[")) return host
        return try {
            IDN.toASCII(host).lowercase().trimEnd('.')
        } catch (_: Exception) {
            host
        }
    }

    fun normalizeDomain(input: String): String {
        var clean = input.trim().lowercase()
        if (clean.isEmpty()) return ""
        clean = clean.replace(Regex("^[a-z][a-z0-9+.-]*://"), "")
        clean = clean.substringBefore('/').substringBefore('?').substringBefore('#')
        if (clean.startsWith("[")) {
            val end = clean.indexOf(']')
            if (end > 0) clean = clean.substring(0, end + 1)
        } else {
            clean = clean.replace(Regex(":\\d+$"), "")
        }
        clean = clean.trimEnd('.').removePrefix("www.")
        return if (clean.startsWith("[")) {
            clean
        } else {
            try {
                IDN.toASCII(clean).lowercase().trimEnd('.')
            } catch (_: Exception) {
                clean.trimEnd('.')
            }
        }
    }

    private fun matchesDomainList(hostname: String, list: List<String>): Boolean {
        val host = normalizeHost(hostname)
        if (host.isEmpty()) return false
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
        if (rawUrl.isBlank()) return false
        val uri = Uri.parse(rawUrl)
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "http" && scheme != "https") return false

        val host = normalizeHost(uri.host ?: return false)
        if (host.isEmpty()) return false
        return if (store.filterMode == "blacklist") {
            !matchesDomainList(host, store.getBlacklist())
        } else {
            val homeHost = try {
                normalizeHost(Uri.parse(store.homeUrl).host.orEmpty())
            } catch (_: Exception) {
                ""
            }
            val whitelist = if (homeHost.isNotEmpty()) store.getWhitelist() + homeHost else store.getWhitelist()
            matchesDomainList(host, whitelist)
        }
    }

    fun resolveInput(input: String, searchEngineUrl: String): String {
        val trimmed = input.trim()
        if (trimmed.isEmpty()) return ""
        val schemeMatch = Regex("^([a-z][a-z0-9+.-]*):", RegexOption.IGNORE_CASE).find(trimmed)
        if (schemeMatch != null && !trimmed.contains(' ')) {
            val scheme = schemeMatch.groupValues[1].lowercase()
            if (scheme == "http" || scheme == "https" || scheme == "about" || scheme in EXTERNAL_PROTOCOLS) {
                return trimmed
            }
        }
        val candidate = if (trimmed.startsWith("//")) trimmed.substring(2) else trimmed
        val authority = candidate.substringBefore('/').substringBefore('?').substringBefore('#')
        val host = if (authority.startsWith("[")) {
            authority.substringBefore(']') + "]"
        } else {
            authority.substringBefore(':').lowercase().trimEnd('.')
        }
        val isLocal = host == "localhost" || host.startsWith("127.") || host.startsWith("10.") ||
            host.startsWith("192.168.") || host.startsWith("[") || !host.contains('.')
        val looksLikeHost = !candidate.contains(' ') && host.isNotEmpty() && (
            isLocal ||
                Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(host) ||
                Regex("^[a-z0-9-]+(\\.[a-z0-9-]+)+$", RegexOption.IGNORE_CASE).matches(host) ||
                Regex("^xn--[a-z0-9.-]+$", RegexOption.IGNORE_CASE).matches(host)
            )
        if (looksLikeHost) {
            return if (candidate.startsWith("http://", true) || candidate.startsWith("https://", true)) {
                candidate
            } else if (isLocal) {
                "http://$candidate"
            } else {
                "https://$candidate"
            }
        }
        return searchEngineUrl + Uri.encode(trimmed)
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
                body{margin:0;min-height:100vh;background:#080D1A;color:#F8F9FB;font-family:sans-serif;display:flex;align-items:center;justify-content:center;padding:24px;}
                .card{background:#0E182C;border:1px solid rgba(239,68,68,.45);border-radius:16px;padding:24px;max-width:420px;width:100%;text-align:center;}
                h2{color:#FCA5A5;margin:0 0 10px;font-size:20px;}
                p{color:#93A4BF;font-size:14px;line-height:1.5;}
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
