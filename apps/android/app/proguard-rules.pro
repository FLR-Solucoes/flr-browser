# Keep standard Android / WebView classes
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
