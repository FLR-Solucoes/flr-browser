package br.eng.flr.browser

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class Bookmark(val title: String, val url: String)
data class HistoryItem(val title: String, val url: String, val visitedAt: Long)
data class DownloadRecord(val filename: String, val url: String, val startedAt: Long)

class BrowserStore(context: Context) {
    private val prefs = context.getSharedPreferences("flr_browser_prefs", Context.MODE_PRIVATE)

    var homeUrl: String
        get() {
            val saved = prefs.getString("home_url", DEFAULT_HOME) ?: DEFAULT_HOME
            return if (saved.trimEnd('/') == "https://flr.eng.br") DEFAULT_HOME else saved
        }
        set(value) {
            val clean = value.trim().let {
                if (it.startsWith("http://") || it.startsWith("https://")) it else "https://$it"
            }
            prefs.edit().putString("home_url", clean).apply()
        }

    var searchEngineUrl: String
        get() = prefs.getString("search_url", "https://www.google.com/search?q=")
            ?: "https://www.google.com/search?q="
        set(value) = prefs.edit().putString("search_url", value).apply()

    var filterMode: String
        get() = prefs.getString("filter_mode", "blacklist") ?: "blacklist"
        set(value) = prefs.edit().putString("filter_mode", value).apply()

    var kioskMode: Boolean
        get() = prefs.getBoolean("kiosk_mode", false)
        set(value) = prefs.edit().putBoolean("kiosk_mode", value).apply()

    var adminPin: String
        get() = prefs.getString("admin_pin", "1234") ?: "1234"
        set(value) = prefs.edit().putString("admin_pin", value).apply()

    fun getBlacklist(): List<String> = readStringList("blacklist", emptyList())
    fun setBlacklist(list: List<String>) = writeStringList("blacklist", list)

    fun getWhitelist(): List<String> =
        readStringList("whitelist", listOf("flrsolucoes.com.br")).map {
            if (it.equals("flr.eng.br", ignoreCase = true)) "flrsolucoes.com.br" else it
        }
    fun setWhitelist(list: List<String>) = writeStringList("whitelist", list)

    fun getBookmarks(): MutableList<Bookmark> {
        val raw = prefs.getString("bookmarks_json", null)
        if (raw == null) {
            val defaults = mutableListOf(Bookmark("FLR Soluções", DEFAULT_HOME))
            saveBookmarks(defaults)
            return defaults
        }
        val arr = JSONArray(raw)
        val out = mutableListOf<Bookmark>()
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            val url = obj.optString("url").let { if (it.trimEnd('/') == "https://flr.eng.br") DEFAULT_HOME else it }
            val title = obj.optString("title").let { if (it == "Portal FLR") "FLR Soluções" else it }
            out.add(Bookmark(title, url))
        }
        return out
    }

    companion object {
        const val DEFAULT_HOME = "https://flrsolucoes.com.br/"
    }

    fun saveBookmarks(list: List<Bookmark>) {
        val arr = JSONArray()
        list.forEach {
            arr.put(JSONObject().put("title", it.title).put("url", it.url))
        }
        prefs.edit().putString("bookmarks_json", arr.toString()).apply()
    }

    fun isBookmarked(url: String): Boolean = getBookmarks().any { it.url == url }

    fun toggleBookmark(title: String, url: String): Boolean {
        val list = getBookmarks()
        val idx = list.indexOfFirst { it.url == url }
        return if (idx >= 0) {
            list.removeAt(idx)
            saveBookmarks(list)
            false
        } else {
            list.add(0, Bookmark(title.ifBlank { url }, url))
            saveBookmarks(list)
            true
        }
    }

    fun getHistory(): MutableList<HistoryItem> {
        val raw = prefs.getString("history_json", "[]") ?: "[]"
        val arr = JSONArray(raw)
        val out = mutableListOf<HistoryItem>()
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            out.add(
                HistoryItem(
                    obj.optString("title"),
                    obj.optString("url"),
                    obj.optLong("visitedAt")
                )
            )
        }
        return out
    }

    fun addHistory(title: String, url: String) {
        if (url.startsWith("about:") || url.startsWith("data:") || url.startsWith("file:")) return
        val list = getHistory()
        val now = System.currentTimeMillis()
        if (list.isNotEmpty() && list[0].url == url && now - list[0].visitedAt < 5000) return
        list.add(0, HistoryItem(title.ifBlank { url }, url, now))
        val trimmed = if (list.size > 300) list.subList(0, 300) else list
        val arr = JSONArray()
        trimmed.forEach {
            arr.put(
                JSONObject()
                    .put("title", it.title)
                    .put("url", it.url)
                    .put("visitedAt", it.visitedAt)
            )
        }
        prefs.edit().putString("history_json", arr.toString()).apply()
    }

    fun clearHistory() {
        prefs.edit().putString("history_json", "[]").apply()
    }

    fun getDownloads(): MutableList<DownloadRecord> {
        val raw = prefs.getString("downloads_json", "[]") ?: "[]"
        val arr = JSONArray(raw)
        val out = mutableListOf<DownloadRecord>()
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            out.add(
                DownloadRecord(
                    obj.optString("filename"),
                    obj.optString("url"),
                    obj.optLong("startedAt")
                )
            )
        }
        return out
    }

    fun addDownload(filename: String, url: String) {
        val list = getDownloads()
        list.add(0, DownloadRecord(filename, url, System.currentTimeMillis()))
        val trimmed = if (list.size > 100) list.subList(0, 100) else list
        val arr = JSONArray()
        trimmed.forEach {
            arr.put(
                JSONObject()
                    .put("filename", it.filename)
                    .put("url", it.url)
                    .put("startedAt", it.startedAt)
            )
        }
        prefs.edit().putString("downloads_json", arr.toString()).apply()
    }

    private fun readStringList(key: String, fallback: List<String>): List<String> {
        val raw = prefs.getString(key, null) ?: return fallback
        val arr = JSONArray(raw)
        val out = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val item = arr.optString(i).trim()
            if (item.isNotEmpty()) out.add(item)
        }
        return out
    }

    private fun writeStringList(key: String, list: List<String>) {
        val arr = JSONArray()
        list.map { SiteFilter.normalizeDomain(it) }
            .filter { it.isNotEmpty() }
            .distinct()
            .forEach { arr.put(it) }
        prefs.edit().putString(key, arr.toString()).apply()
    }
}
