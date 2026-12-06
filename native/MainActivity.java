package com.liteview.app;

import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * 轻看 LiteView 的 Activity（CI 构建时会覆盖 cap add android 生成的默认文件）
 * 目标：不让 WebView 在手机上堆积缓存（"不占存储"），并提供高速电脑网页版 TikTok 桥接：
 *  - 禁用 HTTP 磁盘缓存（LOAD_NO_CACHE），退后台 / 退出时清空缓存
 *  - 允许主界面视频自动播放（无需额外点击）
 *  - 预热离屏桌面版 WebView（常驻内存会话，屏蔽图片/字体/媒体/埋点），支持毫秒级同源 fetchJson 与快速 DOM 兜底
 */
public class MainActivity extends BridgeActivity {

    private static final String DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static final String WARM_URL = "https://www.tiktok.com/explore";

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private boolean bridgeRegistered = false;
    private WebView ttWebView = null;
    private volatile boolean ttWarming = false;
    private volatile boolean ttPageReady = false;
    private final List<Runnable> pendingWarmTasks = new ArrayList<>();

    private volatile String activeReqId = null;
    private volatile String activeApiHint = "/api/search/";
    private volatile boolean activeDone = true;
    private Runnable timeoutTask = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        tune();
    }

    @Override
    public void onStart() {
        super.onStart();
        tune();
    }

    private void tune() {
        try {
            WebView w = getBridge().getWebView();
            WebSettings s = w.getSettings();
            s.setCacheMode(WebSettings.LOAD_NO_CACHE);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setDomStorageEnabled(true);
            s.setAllowFileAccess(false);
            if (!bridgeRegistered) {
                w.addJavascriptInterface(new LiteTTBridge(), "LiteTTBridge");
                bridgeRegistered = true;
            }
        } catch (Exception ignored) {
        }
    }

    private static boolean shouldBlockSubresource(String u) {
        if (u == null) return false;
        if (u.contains(".mp4") || u.contains(".m3u8") || u.contains(".mp3")
                || u.contains(".webm") || u.contains(".woff2") || u.contains(".woff")
                || u.contains(".ttf") || u.contains(".otf") || u.contains("/video/tos/")
                || u.contains("mon.tiktokv.com") || u.contains("mcs-va.tiktokv.com")
                || u.contains("mcs-sg.tiktokv.com") || u.contains("/maliva/collect")
                || u.contains("/batch_event")) {
            return true;
        }
        int q = u.indexOf('?');
        String path = q >= 0 ? u.substring(0, q) : u;
        return path.endsWith(".jpg") || path.endsWith(".jpeg") || path.endsWith(".png")
                || path.endsWith(".webp") || path.endsWith(".gif") || path.endsWith(".avif");
    }

    private WebView ensureTTWebView() {
        if (ttWebView != null) return ttWebView;
        WebView w = new WebView(this);
        w.setVisibility(View.INVISIBLE);
        w.setAlpha(0f);
        w.setTranslationX(-6000f);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(1280, 800);
        ViewGroup root = findViewById(android.R.id.content);
        if (root != null) {
            root.addView(w, lp);
        }

        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setBlockNetworkImage(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setAllowFileAccess(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setUserAgentString(DESKTOP_UA);

        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            cm.setAcceptThirdPartyCookies(w, true);
        } catch (Exception ignored) {
        }

        w.addJavascriptInterface(new LiteTTSink(), "__LiteSink");
        w.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                try {
                    String u = request.getUrl().toString().toLowerCase();
                    if (shouldBlockSubresource(u)) {
                        return new WebResourceResponse(
                                "text/plain",
                                "utf-8",
                                new ByteArrayInputStream(new byte[0])
                        );
                    }
                } catch (Exception ignored) {
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                if (url == null || url.startsWith("about:")) return;
                injectHook(view);
            }

            @Override
            public void onLoadResource(WebView view, String url) {
                super.onLoadResource(view, url);
                if (url != null && url.contains("tiktok") && url.endsWith(".js")) {
                    injectHook(view);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url == null || url.startsWith("about:")) return;
                if (url.startsWith("https://www.tiktok.com/")) {
                    ttPageReady = true;
                    ttWarming = false;
                    if (!pendingWarmTasks.isEmpty()) {
                        List<Runnable> copy = new ArrayList<>(pendingWarmTasks);
                        pendingWarmTasks.clear();
                        // 给 webmssdk 180ms 初始化时间后立即派发同源请求
                        mainHandler.postDelayed(() -> {
                            for (Runnable r : copy) {
                                try {
                                    r.run();
                                } catch (Exception ignored) {
                                }
                            }
                        }, 180);
                    }
                }
                injectHook(view);
                injectDomFallback(view);
            }
        });

        ttWebView = w;
        return w;
    }

    private void ensureWarmInternal() {
        WebView w = ensureTTWebView();
        String cur = w.getUrl();
        if (ttPageReady && cur != null && cur.startsWith("https://www.tiktok.com/")) {
            return;
        }
        if (ttWarming) return;
        ttWarming = true;
        w.loadUrl(WARM_URL);
    }

    private void execDirectFetch(final WebView view, final String reqId, final String apiUrl) {
        String rid = JSONObject.quote(reqId);
        String target = JSONObject.quote(apiUrl);
        String js = "(function(){var rid=" + rid + ",u=" + target + ",done=false;" +
                "var tm=setTimeout(function(){if(!done){done=true;window.__LiteSink.onDirect(rid,'');}},4200);" +
                "try{window.fetch(u,{method:'GET',credentials:'include',headers:{'Accept':'application/json, text/plain, */*'}})" +
                ".then(function(r){return r.text();})" +
                ".then(function(t){if(done)return;done=true;clearTimeout(tm);" +
                "if(t&&t.length>25&&t.charAt(0)==='{'&&(t.indexOf('\"item\"')!==-1||t.indexOf('\"item_list\"')!==-1||t.indexOf('\"user_list\"')!==-1||t.indexOf('\"itemList\"')!==-1||t.indexOf('\"sug_list\"')!==-1||t.indexOf('\"challengeInfo\"')!==-1)){" +
                "window.__LiteSink.onDirect(rid,JSON.stringify({kind:'api',url:u,body:t}));}else{window.__LiteSink.onDirect(rid,'');}})" +
                ".catch(function(){if(done)return;done=true;clearTimeout(tm);window.__LiteSink.onDirect(rid,'');});" +
                "}catch(e){if(!done){done=true;clearTimeout(tm);window.__LiteSink.onDirect(rid,'');}}})();";
        view.evaluateJavascript(js, null);
    }

    private void injectHook(WebView view) {
        if (activeDone || activeReqId == null) return;
        String rid = JSONObject.quote(activeReqId);
        String hint = JSONObject.quote(activeApiHint != null ? activeApiHint : "/api/search/");
        String js = "(function(){try{" +
                "window.__liteReqId=" + rid + ";window.__liteHint=" + hint + ";" +
                "if(window.__liteHooked)return;window.__liteHooked=true;" +
                "function matchUrl(u){if(!u)return false;var h=window.__liteHint||'/api/search/';" +
                "return u.indexOf(h)!==-1||u.indexOf('/api/search/')!==-1||u.indexOf('/api/challenge/item_list')!==-1;}" +
                "function send(u,t){try{if(!t||t.length<25||t.charAt(0)!=='{')return;" +
                "if(t.indexOf('\"item\"')===-1&&t.indexOf('\"item_list\"')===-1&&t.indexOf('\"user_list\"')===-1&&t.indexOf('\"itemList\"')===-1&&t.indexOf('\"sug_list\"')===-1)return;" +
                "window.__LiteSink.onCapture(window.__liteReqId,JSON.stringify({kind:'api',url:u,body:t}));}catch(e){}}" +
                "var ofetch=window.fetch;" +
                "if(ofetch){window.fetch=function(){var a=arguments;var u=typeof a[0]==='string'?a[0]:(a[0]&&a[0].url)||'';" +
                "return ofetch.apply(this,a).then(function(r){try{if(matchUrl(u)){r.clone().text().then(function(t){send(u,t);});}}catch(e){}return r;});};}" +
                "var oopen=XMLHttpRequest.prototype.open;" +
                "XMLHttpRequest.prototype.open=function(m,u){this.__lu=String(u||'');return oopen.apply(this,arguments);};" +
                "var osend=XMLHttpRequest.prototype.send;" +
                "XMLHttpRequest.prototype.send=function(){var self=this;if(matchUrl(self.__lu)){" +
                "self.addEventListener('load',function(){try{send(self.__lu,self.responseText);}catch(e){}});}return osend.apply(this,arguments);};" +
                "}catch(e){}})();";
        view.evaluateJavascript(js, null);
    }

    private void injectDomFallback(WebView view) {
        if (activeDone || activeReqId == null) return;
        String rid = JSONObject.quote(activeReqId);
        String js = "(function(){var rid=" + rid + ",tries=0;" +
                "function scrape(){try{if(window.__liteReqId!==rid)return true;" +
                "var s=document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');" +
                "var scopeTxt=s?s.textContent:'';" +
                "var vids=[],seenV={},users=[],seenU={};" +
                "var as=document.querySelectorAll('a[href]');" +
                "for(var i=0;i<as.length;i++){var a=as[i],h=a.getAttribute('href')||'';" +
                "var mv=h.match(/@([^/?#]+)\\/(?:video|photo)\\/(\\d{8,25})/);" +
                "if(mv&&!seenV[mv[2]]){seenV[mv[2]]=1;var card=a.closest('[data-e2e]')||a.parentElement;" +
                "var img=a.querySelector('img')||(card&&card.querySelector('img'));" +
                "var txt=(card?card.innerText:a.innerText)||'';" +
                "vids.push({id:mv[2],author:mv[1],desc:txt.slice(0,180),cover:img?(img.src||''):''});continue;}" +
                "var mu=h.match(/^\\/@([^/?#]+)$/);" +
                "if(mu&&!seenU[mu[1]]){seenU[mu[1]]=1;var uc=a.closest('[data-e2e]')||a.parentElement;" +
                "var uimg=a.querySelector('img')||(uc&&uc.querySelector('img'));" +
                "var utxt=(uc?uc.innerText:a.innerText)||'';" +
                "users.push({id:mu[1],nick:utxt.split('\\n')[0]||mu[1],avatar:uimg?(uimg.src||''):''});}}" +
                "if(vids.length>0||users.length>1){" +
                "window.__LiteSink.onCapture(rid,JSON.stringify({kind:'dom',videos:vids.slice(0,24),users:users.slice(0,16),rehydration:scopeTxt.length<300000?scopeTxt:''}));return true;}" +
                "return false;}catch(e){return false;}}" +
                "function tick(){if(scrape())return;tries++;if(tries<7)setTimeout(tick,tries<3?400:750);}" +
                "setTimeout(tick,320);" +
                "})();";
        view.evaluateJavascript(js, null);
    }

    private void finishRequest(final String reqId, final String payload) {
        mainHandler.post(() -> {
            if (reqId == null || !reqId.equals(activeReqId) || activeDone) return;
            activeDone = true;
            if (timeoutTask != null) {
                mainHandler.removeCallbacks(timeoutTask);
                timeoutTask = null;
            }
            try {
                if (ttWebView != null) {
                    ttWebView.stopLoading();
                }
            } catch (Exception ignored) {
            }
            deliverToMain(reqId, payload != null ? payload : "");
        });
    }

    private void deliverToMain(final String reqId, final String payload) {
        try {
            WebView main = getBridge().getWebView();
            if (main == null) return;
            String call = "window.__onLiteTTBridge && window.__onLiteTTBridge(" +
                    JSONObject.quote(reqId) + "," +
                    JSONObject.quote(payload != null ? payload : "") + ");";
            main.evaluateJavascript(call, null);
        } catch (Exception ignored) {
        }
    }

    public class LiteTTBridge {
        @JavascriptInterface
        public void warm() {
            mainHandler.post(() -> {
                try {
                    ensureWarmInternal();
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void fetchJson(final String reqId, final String apiUrl) {
            if (reqId == null || apiUrl == null || (!apiUrl.startsWith("https://www.tiktok.com/") && !apiUrl.startsWith("/api/"))) {
                mainHandler.post(() -> deliverToMain(reqId, ""));
                return;
            }
            mainHandler.post(() -> {
                try {
                    final WebView w = ensureTTWebView();
                    String cur = w.getUrl();
                    if (ttPageReady && cur != null && cur.startsWith("https://www.tiktok.com/")) {
                        execDirectFetch(w, reqId, apiUrl);
                    } else {
                        Runnable task = () -> execDirectFetch(w, reqId, apiUrl);
                        pendingWarmTasks.add(task);
                        ensureWarmInternal();
                        mainHandler.postDelayed(() -> {
                            if (pendingWarmTasks.remove(task)) {
                                deliverToMain(reqId, "");
                            }
                        }, 4800);
                    }
                } catch (Exception e) {
                    deliverToMain(reqId, "");
                }
            });
        }

        @JavascriptInterface
        public void search(final String reqId, final String pageUrl, final String apiHint) {
            if (reqId == null || pageUrl == null || !pageUrl.startsWith("https://www.tiktok.com/")) {
                mainHandler.post(() -> deliverToMain(reqId, ""));
                return;
            }
            mainHandler.post(() -> {
                try {
                    if (timeoutTask != null) {
                        mainHandler.removeCallbacks(timeoutTask);
                    }
                    if (!activeDone && activeReqId != null && !activeReqId.equals(reqId)) {
                        deliverToMain(activeReqId, "");
                    }
                    activeReqId = reqId;
                    activeApiHint = (apiHint != null && !apiHint.isEmpty()) ? apiHint : "/api/search/";
                    activeDone = false;

                    WebView w = ensureTTWebView();
                    w.stopLoading();
                    timeoutTask = () -> finishRequest(reqId, "");
                    mainHandler.postDelayed(timeoutTask, 5500);
                    w.loadUrl(pageUrl);
                } catch (Exception e) {
                    finishRequest(reqId, "");
                }
            });
        }

        @JavascriptInterface
        public void clear() {
            mainHandler.post(() -> {
                try {
                    ttPageReady = false;
                    ttWarming = false;
                    pendingWarmTasks.clear();
                    if (ttWebView != null) {
                        ttWebView.stopLoading();
                        ttWebView.loadUrl("about:blank");
                        ttWebView.clearCache(true);
                        ttWebView.clearHistory();
                    }
                } catch (Exception ignored) {
                }
            });
        }
    }

    public class LiteTTSink {
        @JavascriptInterface
        public void onCapture(final String reqId, final String payload) {
            finishRequest(reqId, payload);
        }

        @JavascriptInterface
        public void onDirect(final String reqId, final String payload) {
            mainHandler.post(() -> deliverToMain(reqId, payload != null ? payload : ""));
        }
    }

    @Override
    public void onStop() {
        try {
            getBridge().getWebView().clearCache(true);
            if (ttWebView != null) {
                ttWebView.stopLoading();
                ttWebView.clearCache(true);
            }
        } catch (Exception ignored) {
        }
        super.onStop();
    }

    @Override
    public void onDestroy() {
        try {
            if (timeoutTask != null) mainHandler.removeCallbacks(timeoutTask);
            pendingWarmTasks.clear();
            if (ttWebView != null) {
                ViewGroup p = (ViewGroup) ttWebView.getParent();
                if (p != null) p.removeView(ttWebView);
                ttWebView.stopLoading();
                ttWebView.clearCache(true);
                ttWebView.clearHistory();
                ttWebView.destroy();
                ttWebView = null;
            }
            WebView w = getBridge().getWebView();
            w.clearCache(true);
            w.clearHistory();
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }
}
