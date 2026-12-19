package com.liteview.app;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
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
import android.widget.TextView;
import android.widget.VideoView;

import com.getcapacitor.BridgeActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 轻看 LiteView 的 Activity（CI 构建时会覆盖 cap add android 生成的默认文件）
 * 目标：不让 WebView 在手机上堆积缓存（"不占存储"），并提供免登录电脑网页版 TikTok 取流与搜索桥接：
 *  - 禁用 HTTP 磁盘缓存（LOAD_NO_CACHE），退后台 / 退出时清空缓存
 *  - 本地回环流媒体代理（127.0.0.1，纯内存管道，0 磁盘写入）：自动携带 TikTok 电脑网页版访客 Cookie
 *    （tt_chain_token / ttwid）与 Referer 转发 HTTP Range(206)，支持秒开与进度条拖拽；遇到 403/失效链接时
 *    自动抓取 TikTok 电脑网页 /@author/video/id 提取 H.264 视频流无感续播，彻底解决 "Unable to load player"
 *  - 预热离屏桌面版 WebView（常驻内存会话，屏蔽图片/字体/音视频/埋点），支持毫秒级同源 fetchJson 与 DOM 兜底
 */
public class MainActivity extends BridgeActivity {

    static final String DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static final String WARM_URL = "https://www.tiktok.com/explore";
    private static final long STREAM_CACHE_TTL_MS = 8 * 60 * 1000L;
    private static final int MAX_HTML_BYTES = 2_500_000;

    private static final String[] ALLOWED_MEDIA_SUFFIXES = new String[]{
            "tiktokcdn.com",
            "tiktokcdn-us.com",
            "tiktokcdn-eu.com",
            "tiktokv.com",
            "tiktokv.us",
            "byteoversea.com",
            "ibytedtos.com",
            "muscdn.com",
            "musical.ly"
    };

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

    // 共享内存态 TikTok 访客 Cookie 罐（仅驻留内存，绝不存账号凭据）
    private final ConcurrentHashMap<String, String> ttCookies = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, ResolvedStream> resolvedStreams = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Object> resolveLocks = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, CountDownLatch> wvResolveLatches = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, AtomicReference<String>> wvResolveResults = new ConcurrentHashMap<>();

    private volatile ServerSocket streamServer = null;
    private volatile int streamPort = 0;
    private final ExecutorService streamPool = Executors.newCachedThreadPool();
    private final VlessProxy vlessProxy = new VlessProxy();
    private FrameLayout nativeVideoOverlay = null;
    private VideoView nativeVideoView = null;
    private TextView nativeVideoHud = null;
    private Runnable nativeOsdHideTask = null;

    private static final class ResolvedStream {
        final List<String> urls;
        final String itemJson;
        final long createdAt;

        ResolvedStream(List<String> urls, String itemJson) {
            this.urls = urls;
            this.itemJson = itemJson != null ? itemJson : "";
            this.createdAt = System.currentTimeMillis();
        }
    }

    private static final class BitrateEntry {
        final int bitrate;
        final boolean h264;
        final List<String> urls;

        BitrateEntry(int bitrate, boolean h264, List<String> urls) {
            this.bitrate = bitrate;
            this.h264 = h264;
            this.urls = urls;
        }
    }

    private static final class UpstreamMedia {
        final HttpURLConnection conn;
        final InputStream stream;
        final int status;
        final String contentType;
        final String contentLength;
        final String contentRange;
        final String finalUrl;

        UpstreamMedia(HttpURLConnection conn, InputStream stream, int status,
                      String contentType, String contentLength, String contentRange, String finalUrl) {
            this.conn = conn;
            this.stream = stream;
            this.status = status;
            this.contentType = contentType;
            this.contentLength = contentLength;
            this.contentRange = contentRange;
            this.finalUrl = finalUrl;
        }

        void closeQuietly() {
            try {
                if (stream != null) stream.close();
            } catch (Exception ignored) {
            }
            try {
                if (conn != null) conn.disconnect();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        TlsCompat.init(this);
        registerPlugin(DesktopPages.class);
        super.onCreate(savedInstanceState);
        startStreamServerIfNeeded();
        tune();
    }

    @Override
    public void onStart() {
        super.onStart();
        startStreamServerIfNeeded();
        tune();
    }

    private void tune() {
        try {
            WebView w = getBridge().getWebView();
            WebSettings s = w.getSettings();
            s.setCacheMode(WebSettings.LOAD_NO_CACHE);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            s.setDomStorageEnabled(true);
            s.setDatabaseEnabled(true);
            s.setAllowFileAccess(false);
            w.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            w.setFocusable(true);
            w.setFocusableInTouchMode(true);
            w.requestFocus();
            if (!bridgeRegistered) {
                w.addJavascriptInterface(new LiteTTBridge(), "LiteTTBridge");
                bridgeRegistered = true;
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (nativeVideoOverlay != null && event != null) {
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
                int kc = event.getKeyCode();
                if (kc == KeyEvent.KEYCODE_BACK || kc == KeyEvent.KEYCODE_ESCAPE) {
                    closeNativeVideoPlayer();
                    return true;
                }
                if (kc == KeyEvent.KEYCODE_DPAD_CENTER || kc == KeyEvent.KEYCODE_ENTER
                        || kc == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || kc == KeyEvent.KEYCODE_SPACE) {
                    toggleNativeVideoPause();
                    return true;
                }
                if (kc == KeyEvent.KEYCODE_DPAD_LEFT || kc == KeyEvent.KEYCODE_MEDIA_REWIND) {
                    seekNativeVideoBy(-10000);
                    return true;
                }
                if (kc == KeyEvent.KEYCODE_DPAD_RIGHT || kc == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
                    seekNativeVideoBy(10000);
                    return true;
                }
            }
            return true;
        }
        if (event != null) {
            if (event.getKeyCode() == KeyEvent.KEYCODE_DPAD_CENTER) {
                KeyEvent enter = new KeyEvent(
                        event.getDownTime(), event.getEventTime(), event.getAction(),
                        KeyEvent.KEYCODE_ENTER, event.getRepeatCount(), event.getMetaState(),
                        event.getDeviceId(), event.getScanCode(), event.getFlags(), event.getSource()
                );
                return super.dispatchKeyEvent(enter);
            }
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
            String tvAction = null;
            switch (event.getKeyCode()) {
                case KeyEvent.KEYCODE_MENU:
                    tvAction = "menu";
                    break;
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                    tvAction = "playPause";
                    break;
                case KeyEvent.KEYCODE_MEDIA_PLAY:
                    tvAction = "play";
                    break;
                case KeyEvent.KEYCODE_MEDIA_PAUSE:
                    tvAction = "pause";
                    break;
                case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                    tvAction = "ff";
                    break;
                case KeyEvent.KEYCODE_MEDIA_REWIND:
                    tvAction = "rw";
                    break;
                case KeyEvent.KEYCODE_MEDIA_NEXT:
                case KeyEvent.KEYCODE_CHANNEL_UP:
                    tvAction = "next";
                    break;
                case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                case KeyEvent.KEYCODE_CHANNEL_DOWN:
                    tvAction = "prev";
                    break;
                default:
                    break;
            }
            if (tvAction != null) {
                try {
                    WebView w = getBridge().getWebView();
                    if (w != null) {
                        w.evaluateJavascript("window.__onLiteTVKey && window.__onLiteTVKey(" + JSONObject.quote(tvAction) + ");", null);
                        return true;
                    }
                } catch (Exception ignored) {
                }
            }
            }
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (nativeVideoOverlay != null) {
            closeNativeVideoPlayer();
            return;
        }
        try {
            final WebView w = getBridge() != null ? getBridge().getWebView() : null;
            if (w != null) {
                w.evaluateJavascript(
                        "(function(){try{return window.__onLiteBack?window.__onLiteBack():'fallback';}catch(e){return 'fallback';}})()",
                        result -> {
                            if ("\"handled\"".equals(result)) {
                                return;
                            }
                            if ("\"exit\"".equals(result)) {
                                runOnUiThread(() -> finish());
                                return;
                            }
                            runOnUiThread(() -> {
                                try {
                                    if (w.canGoBack()) {
                                        w.goBack();
                                        return;
                                    }
                                } catch (Exception ignored) {
                                }
                                MainActivity.super.onBackPressed();
                            });
                        }
                );
                return;
            }
        } catch (Exception ignored) {
        }
        super.onBackPressed();
    }

    // ── Cookie 同步与管理 ────────────────────────────────────────────────────────
    private static boolean isCookieAttrName(String lowerName) {
        return "path".equals(lowerName) || "domain".equals(lowerName) || "expires".equals(lowerName)
                || "max-age".equals(lowerName) || "samesite".equals(lowerName) || "secure".equals(lowerName)
                || "httponly".equals(lowerName) || "priority".equals(lowerName);
    }

    private void putTikTokCookie(String rawName, String rawVal, boolean syncWebKit) {
        if (rawName == null || rawVal == null) return;
        String name = rawName.trim();
        String val = rawVal.trim();
        if (name.isEmpty() || val.isEmpty() || val.indexOf('\r') >= 0 || val.indexOf('\n') >= 0) return;
        if (isCookieAttrName(name.toLowerCase(Locale.ROOT))) return;
        String prev = ttCookies.put(name, val);
        if (syncWebKit && !val.equals(prev)) {
            try {
                CookieManager cm = CookieManager.getInstance();
                cm.setCookie("https://www.tiktok.com", name + "=" + val + "; Domain=.tiktok.com; Path=/");
            } catch (Exception ignored) {
            }
        }
    }

    private void absorbCookieHeader(String header, boolean syncWebKit) {
        if (header == null || header.isEmpty()) return;
        String[] parts = header.split(";");
        for (String part : parts) {
            int eq = part.indexOf('=');
            if (eq <= 0) continue;
            putTikTokCookie(part.substring(0, eq), part.substring(eq + 1), syncWebKit);
        }
    }

    private void absorbSetCookieHeaders(Map<String, List<String>> headers) {
        if (headers == null) return;
        for (Map.Entry<String, List<String>> entry : headers.entrySet()) {
            String key = entry.getKey();
            if (key == null || (!key.equalsIgnoreCase("Set-Cookie") && !key.equalsIgnoreCase("Set-Cookie2"))) {
                continue;
            }
            List<String> values = entry.getValue();
            if (values == null) continue;
            for (String sc : values) {
                if (sc == null || sc.isEmpty()) continue;
                int semi = sc.indexOf(';');
                String first = semi >= 0 ? sc.substring(0, semi) : sc;
                int eq = first.indexOf('=');
                if (eq <= 0) continue;
                putTikTokCookie(first.substring(0, eq), first.substring(eq + 1), true);
            }
        }
    }

    private void syncFromCookieManager() {
        try {
            String wk = CookieManager.getInstance().getCookie("https://www.tiktok.com");
            if (wk != null && !wk.isEmpty()) {
                absorbCookieHeader(wk, false);
            }
        } catch (Exception ignored) {
        }
    }

    private String buildTikTokCookieHeader() {
        syncFromCookieManager();
        if (ttCookies.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : ttCookies.entrySet()) {
            if (e.getKey() == null || e.getValue() == null || e.getValue().isEmpty()) continue;
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey()).append('=').append(e.getValue());
            if (sb.length() > 4096) break;
        }
        return sb.toString();
    }

    // ── 本地回环流媒体代理（127.0.0.1，支持 HTTP Range 206 与自动网页取流修复） ──────
    private synchronized void startStreamServerIfNeeded() {
        if (streamServer != null && !streamServer.isClosed() && streamPort > 0) {
            return;
        }
        try {
            final ServerSocket ss = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
            streamServer = ss;
            streamPort = ss.getLocalPort();
            Thread acceptThread = new Thread(() -> {
                while (!ss.isClosed()) {
                    try {
                        final Socket client = ss.accept();
                        streamPool.execute(() -> handleStreamClient(client));
                    } catch (IOException e) {
                        if (ss.isClosed()) break;
                    } catch (Exception ignored) {
                    }
                }
            }, "liteview-ttstream");
            acceptThread.setDaemon(true);
            acceptThread.start();
        } catch (Exception ignored) {
        }
    }

    private static boolean isValidVideoId(String vid) {
        if (vid == null || vid.length() < 8 || vid.length() > 25) return false;
        for (int i = 0; i < vid.length(); i++) {
            char c = vid.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }

    private static boolean isAllowedMediaUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        try {
            URL u = new URL(rawUrl);
            String proto = u.getProtocol();
            if (!"https".equalsIgnoreCase(proto) && !"http".equalsIgnoreCase(proto)) return false;
            if (u.getUserInfo() != null) return false;
            String host = u.getHost();
            if (host == null) return false;
            host = host.toLowerCase(Locale.ROOT);
            for (String suffix : ALLOWED_MEDIA_SUFFIXES) {
                if (host.equals(suffix) || host.endsWith("." + suffix)) return true;
            }
            if (host.equals("tiktok.com") || host.equals("www.tiktok.com") || host.equals("m.tiktok.com")) {
                String path = u.getPath();
                return path != null && (path.startsWith("/aweme/v1/play/") || path.startsWith("/video/tos/"));
            }
            if (host.endsWith(".tiktok.com")) {
                return host.startsWith("v") || host.contains("webapp") || host.contains("cdn") || host.contains("tos");
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    /** Desktop sites are isolated from the TikTok stream cache and cookie jar. */
    private enum MediaSite {
        DOUYIN("https://www.douyin.com", "douyinvod.com", "douyincdn.com", "douyinpic.com", "douyin.com",
                "iesdouyin.com", "snssdk.com", "zijieapi.com", "pstatp.com", "bytegecko.com", "byteoversea.com",
                "amemv.com", "bytecdn.cn", "bytev.com", "bytev.biz", "byteimg.com", "bytedance.com"),
        KUAISHOU("https://www.kuaishou.com", "kwaivideo.com", "kwaicdn.com", "kwimgs.com", "eckwai.com", "kwai.com",
                "kwai.net", "gifshow.com", "yximgs.com", "ks-cdn.com", "kuaishou.com", "kuaishouzt.com", "ksapisrv.com"),
        BILI("https://www.bilibili.com", "bilivideo.com", "bilivideo.cn", "bilivideo.net", "biliapi.net",
                "biliapi.com", "hdslb.com", "szbdyd.com", "acgvideo.com", "akamaized.net", "upos-hz-mirrorakam.akamaized.net");

        final String origin;
        final String[] domains;
        MediaSite(String origin, String... domains) {
            this.origin = origin;
            this.domains = domains;
        }

        boolean allows(String raw) {
            if (raw == null || raw.length() > 6000 || raw.contains("\\")) return false;
            try {
                URL url = new URL(raw);
                if (!"https".equalsIgnoreCase(url.getProtocol()) || url.getUserInfo() != null
                        || (url.getPort() != -1 && url.getPort() != 443)) return false;
                String host = url.getHost().toLowerCase(Locale.ROOT);
                for (String suffix : domains) {
                    if (host.equals(suffix) || host.endsWith("." + suffix)) return true;
                }
            } catch (Exception ignored) { }
            return false;
        }
    }

    private static String readHttpRequestHeaders(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(512);
        int state = 0;
        int b;
        while (buf.size() < 16384 && (b = in.read()) != -1) {
            buf.write(b);
            if ((state == 0 || state == 2) && b == '\r') state++;
            else if ((state == 1 || state == 3) && b == '\n') state++;
            else if (b == '\r') state = 1;
            else state = 0;
            if (state == 4) break;
        }
        return new String(buf.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private void handleStreamClient(Socket client) {
        UpstreamMedia upstream = null;
        try {
            client.setSoTimeout(25000);
            client.setTcpNoDelay(true);
            InputStream clientIn = client.getInputStream();
            OutputStream clientOut = client.getOutputStream();

            String rawReq = readHttpRequestHeaders(clientIn);
            if (rawReq.isEmpty()) return;

            String[] lines = rawReq.split("\r\n");
            if (lines.length == 0) return;
            String[] reqParts = lines[0].split(" ");
            if (reqParts.length < 2) return;

            String method = reqParts[0].trim().toUpperCase(Locale.ROOT);
            String targetPath = reqParts[1].trim();

            if ("OPTIONS".equals(method)) {
                String resp = "HTTP/1.1 204 No Content\r\n" +
                        "Access-Control-Allow-Origin: *\r\n" +
                        "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n" +
                        "Access-Control-Allow-Headers: Range, Accept, Content-Type\r\n" +
                        "Connection: close\r\n\r\n";
                clientOut.write(resp.getBytes(StandardCharsets.ISO_8859_1));
                clientOut.flush();
                return;
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                clientOut.write("HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1));
                clientOut.flush();
                return;
            }

            boolean desktop = targetPath.startsWith("/webstream?");
            if (!desktop && !targetPath.startsWith("/ttstream?")) {
                clientOut.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1));
                clientOut.flush();
                return;
            }

            String clientRange = null;
            for (int i = 1; i < lines.length; i++) {
                String line = lines[i];
                int colon = line.indexOf(':');
                if (colon <= 0) continue;
                String hk = line.substring(0, colon).trim();
                if ("range".equalsIgnoreCase(hk)) {
                    clientRange = line.substring(colon + 1).trim();
                    break;
                }
            }

            Uri uri = Uri.parse("http://127.0.0.1" + targetPath);
            if (desktop) {
                String siteName = uri.getQueryParameter("site");
                String url = uri.getQueryParameter("u");
                for (MediaSite site : MediaSite.values()) {
                    if (!site.name().equalsIgnoreCase(siteName) || !site.allows(url)) continue;
                    upstream = openMediaStream(url, clientRange, false, site);
                    if (upstream == null) upstream = openMediaStream(url, clientRange, true, site);
                    break;
                }
            } else {
                upstream = openTikTokStream(uri, clientRange);
            }

            if (upstream == null) {
                String err = "HTTP/1.1 502 Bad Gateway\r\n" +
                        "Access-Control-Allow-Origin: *\r\n" +
                        "Cache-Control: no-store\r\n" +
                        "Content-Length: 0\r\n" +
                        "Connection: close\r\n\r\n";
                clientOut.write(err.getBytes(StandardCharsets.ISO_8859_1));
                clientOut.flush();
                return;
            }

            boolean sendPartial = upstream.status == 206 && clientRange != null && !clientRange.isEmpty();
            String statusLine = sendPartial
                    ? "HTTP/1.1 206 Partial Content\r\n"
                    : "HTTP/1.1 200 OK\r\n";
            StringBuilder respHeaders = new StringBuilder(256);
            respHeaders.append(statusLine);
            boolean audio = desktop && "1".equals(uri.getQueryParameter("audio"));
            respHeaders.append("Content-Type: ").append(audio ? "audio/mp4" : upstream.contentType).append("\r\n");
            respHeaders.append("Accept-Ranges: bytes\r\n");
            String effectiveLen = upstream.contentLength;
            if (!sendPartial && upstream.status == 206 && upstream.contentRange != null) {
                int slash = upstream.contentRange.lastIndexOf('/');
                if (slash > 0) {
                    String totalStr = upstream.contentRange.substring(slash + 1).trim();
                    if (!totalStr.isEmpty() && !"*".equals(totalStr)) effectiveLen = totalStr;
                }
            }
            if (effectiveLen != null && !effectiveLen.isEmpty()) {
                respHeaders.append("Content-Length: ").append(effectiveLen).append("\r\n");
            }
            if (sendPartial && upstream.contentRange != null && !upstream.contentRange.isEmpty()) {
                respHeaders.append("Content-Range: ").append(upstream.contentRange).append("\r\n");
            }
            respHeaders.append("Access-Control-Allow-Origin: ").append(desktop ? getBridge().getLocalUrl() : "*").append("\r\n");
            respHeaders.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n");
            respHeaders.append("Cache-Control: no-store, no-cache, must-revalidate\r\n");
            respHeaders.append("Connection: close\r\n\r\n");

            clientOut.write(respHeaders.toString().getBytes(StandardCharsets.ISO_8859_1));
            if ("HEAD".equals(method)) {
                clientOut.flush();
                return;
            }

            byte[] buffer = new byte[65536];
            boolean flushedFirst = false;
            int n;
            while ((n = upstream.stream.read(buffer)) != -1) {
                clientOut.write(buffer, 0, n);
                if (!flushedFirst) {
                    clientOut.flush();
                    flushedFirst = true;
                }
            }
            clientOut.flush();
        } catch (Exception ignored) {
            // 用户滑走视频关闭连接时自然中断，不抛异常、不留缓存
        } finally {
            if (upstream != null) upstream.closeQuietly();
            try {
                client.close();
            } catch (Exception ignored) {
            }
        }
    }

    private UpstreamMedia openTikTokStream(Uri uri, String clientRange) {
        UpstreamMedia upstream = null;
        String vid = uri.getQueryParameter("vid");
        String author = uri.getQueryParameter("author");
        boolean isMidSeek = clientRange != null && !clientRange.isEmpty() && !clientRange.startsWith("bytes=0-");
        boolean forceRefresh = !isMidSeek && "1".equals(uri.getQueryParameter("r"));
        List<String> queryUrls = uri.getQueryParameters("u");

        if (forceRefresh && vid != null) {
            resolvedStreams.remove(vid);
        }

        Set<String> candidateSet = new LinkedHashSet<>();
        if (!forceRefresh && vid != null) {
            ResolvedStream cached = resolvedStreams.get(vid);
            if (cached != null && System.currentTimeMillis() - cached.createdAt < STREAM_CACHE_TTL_MS) {
                candidateSet.addAll(cached.urls);
            }
        }
        if (queryUrls != null) {
            for (String qu : queryUrls) {
                if (isAllowedMediaUrl(qu)) candidateSet.add(qu);
            }
        }

        // Try supplied CDN links immediately. Missing visitor cookies alone must not block a valid stream.
        if (candidateSet.isEmpty() && isValidVideoId(vid)) {
            ResolvedStream resolved = resolveDesktopWebStream(vid, author, forceRefresh);
            if (resolved != null && !resolved.urls.isEmpty()) {
                Set<String> merged = new LinkedHashSet<>(resolved.urls);
                merged.addAll(candidateSet);
                candidateSet = merged;
            }
        }

        Set<String> tried = new LinkedHashSet<>();
        for (String cand : candidateSet) {
            tried.add(cand);
            upstream = openMediaStream(cand, clientRange, false);
            if (upstream == null) {
                upstream = openMediaStream(cand, clientRange, true);
            }
            if (upstream != null) break;
        }

        // 自愈：若已有直链因 403 / 过期全部被拒，立即抓取最新电脑视频网页重取 H.264 流 + 新 Cookie
        if (upstream == null && isValidVideoId(vid)) {
            ResolvedStream fresh = resolveDesktopWebStream(vid, author, true);
            if (fresh != null) {
                for (String cand : fresh.urls) {
                    if (tried.contains(cand) && fresh.urls.size() > 1) continue;
                    upstream = openMediaStream(cand, clientRange, false);
                    if (upstream == null) {
                        upstream = openMediaStream(cand, clientRange, true);
                    }
                    if (upstream != null) break;
                }
            }
        }

        // 将最终命中可用的 CDN 边缘直链置顶缓存，使后续进度条拖拽跳转(Range) 0 重定向毫秒级响应
        if (upstream != null && isValidVideoId(vid) && upstream.finalUrl != null && !upstream.finalUrl.isEmpty()) {
            ResolvedStream prev = resolvedStreams.get(vid);
            Set<String> pinned = new LinkedHashSet<>();
            pinned.add(upstream.finalUrl);
            if (prev != null) pinned.addAll(prev.urls);
            pinned.addAll(candidateSet);
            if (resolvedStreams.size() >= 60 && prev == null) {
                resolvedStreams.clear();
            }
            resolvedStreams.put(vid, new ResolvedStream(new ArrayList<>(pinned), prev != null ? prev.itemJson : ""));
        }
        return upstream;
    }

    private UpstreamMedia openMediaStream(String url, String clientRange, boolean withOrigin) {
        return openMediaStream(url, clientRange, withOrigin, null);
    }

    private UpstreamMedia openMediaStream(String startUrl, String clientRange, boolean withOrigin, MediaSite site) {
        if (site == null ? !isAllowedMediaUrl(startUrl) : !site.allows(startUrl)) return null;
        String current = startUrl;
        String origin = site == null ? "https://www.tiktok.com" : site.origin;
        String cookieHeader = site == null ? buildTikTokCookieHeader() : "";

        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(current);
                Proxy mediaProxy = (site != null || VlessProxy.isDomesticDirectHost(url.getHost()))
                        ? Proxy.NO_PROXY
                        : vlessProxy.getJavaProxy();
                conn = (HttpURLConnection) url.openConnection(mediaProxy);
                TlsCompat.apply(conn);
                conn.setInstanceFollowRedirects(false);
                conn.setUseCaches(false);
                conn.setConnectTimeout(8000);
                // Bound header wait, but retain tolerance for buffering over VLESS proxy.
                conn.setReadTimeout(9500);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("User-Agent", DESKTOP_UA);
                conn.setRequestProperty("Accept", "*/*");
                conn.setRequestProperty("Accept-Language", site != null ? "zh-CN,zh;q=0.9,en;q=0.8" : "en-US,en;q=0.9");
                conn.setRequestProperty("Accept-Encoding", "identity");
                conn.setRequestProperty("Referer", origin + "/");
                if (withOrigin) {
                    conn.setRequestProperty("Origin", origin);
                } else {
                    conn.setRequestProperty("Sec-Fetch-Dest", "video");
                    conn.setRequestProperty("Sec-Fetch-Mode", "no-cors");
                    conn.setRequestProperty("Sec-Fetch-Site", "same-site");
                }
                // Use only cookies scoped to this exact destination, never TikTok's jar
                // or the desktop origin's cookies on a third-party CDN.
                String scopedCookies = cookieHeader;
                if (site != null) {
                    try { scopedCookies = CookieManager.getInstance().getCookie(current); }
                    catch (Exception ignored) { scopedCookies = ""; }
                }
                if (scopedCookies != null && !scopedCookies.isEmpty()) {
                    conn.setRequestProperty("Cookie", scopedCookies);
                }
                if (clientRange != null && !clientRange.isEmpty()) {
                    conn.setRequestProperty("Range", clientRange);
                } else if (withOrigin) {
                    conn.setRequestProperty("Range", "bytes=0-");
                }

                int code = conn.getResponseCode();
                if (site == null) absorbSetCookieHeaders(conn.getHeaderFields());
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) return null;
                    String next = new URL(url, loc).toString();
                    if (site == null ? !isAllowedMediaUrl(next) : !site.allows(next)) return null;
                    current = next;
                    if (site == null) cookieHeader = buildTikTokCookieHeader();
                    continue;
                }

                if (code != 200 && code != 206) {
                    conn.disconnect();
                    return null;
                }

                String rawType = conn.getHeaderField("Content-Type");
                String lowerType = rawType != null ? rawType.toLowerCase(Locale.ROOT) : "";
                if (lowerType.contains("text/html") || lowerType.contains("application/json") || lowerType.contains("application/xhtml")) {
                    conn.disconnect();
                    return null;
                }
                String finalType = (rawType != null && rawType.trim().toLowerCase(Locale.ROOT).startsWith("video/"))
                        ? rawType.split(";")[0].trim()
                        : "video/mp4";
                String contentLen = conn.getHeaderField("Content-Length");
                String contentRange = conn.getHeaderField("Content-Range");
                conn.setReadTimeout(20000);
                InputStream in = conn.getInputStream();
                return new UpstreamMedia(conn, in, code, finalType, contentLen, contentRange, current);
            } catch (Exception e) {
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                    }
                }
                return null;
            }
        }
        return null;
    }

    // ── TikTok 电脑网页取流器（/@author/video/id -> H.264 候选流 + 访客 Cookie） ────
    private ResolvedStream resolveDesktopWebStream(String vid, String author, boolean forceRefresh) {
        if (!isValidVideoId(vid)) return null;
        if (!forceRefresh) {
            ResolvedStream hit = resolvedStreams.get(vid);
            if (hit != null && System.currentTimeMillis() - hit.createdAt < STREAM_CACHE_TTL_MS) {
                return hit;
            }
        }

        Object lock = resolveLocks.get(vid);
        if (lock == null) {
            Object created = new Object();
            Object existing = resolveLocks.putIfAbsent(vid, created);
            lock = existing != null ? existing : created;
        }

        synchronized (lock) {
            try {
                if (!forceRefresh) {
                    ResolvedStream hit = resolvedStreams.get(vid);
                    if (hit != null && System.currentTimeMillis() - hit.createdAt < STREAM_CACHE_TTL_MS) {
                        return hit;
                    }
                }

                String safeAuthor = sanitizeAuthor(author);
                ResolvedStream parsed = fetchDesktopVideoPageHttp(vid, safeAuthor);
                if (parsed == null || parsed.urls.isEmpty()) {
                    if (!"i".equals(safeAuthor)) {
                        parsed = fetchDesktopVideoPageHttp(vid, "i");
                    }
                }
                if (parsed == null || parsed.urls.isEmpty()) {
                    parsed = fetchDesktopVideoViaWebView(vid, safeAuthor);
                }

                if (parsed != null && !parsed.urls.isEmpty()) {
                    if (resolvedStreams.size() >= 60) {
                        resolvedStreams.clear();
                    }
                    resolvedStreams.put(vid, parsed);
                    return parsed;
                }
            } finally {
                resolveLocks.remove(vid, lock);
            }
        }
        return null;
    }

    private static String sanitizeAuthor(String author) {
        if (author == null) return "i";
        String a = author.trim();
        if (a.startsWith("@")) a = a.substring(1).trim();
        if (a.isEmpty() || "tiktok".equalsIgnoreCase(a) || "_".equals(a)) return "i";
        return a;
    }

    private ResolvedStream fetchDesktopVideoPageHttp(String vid, String author) {
        String encodedAuthor;
        try {
            encodedAuthor = URLEncoder.encode(author, "UTF-8");
        } catch (Exception e) {
            encodedAuthor = "i";
        }
        String current = "https://www.tiktok.com/@" + encodedAuthor + "/video/" + vid;

        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(current);
                String host = url.getHost() != null ? url.getHost().toLowerCase(Locale.ROOT) : "";
                if (!host.equals("tiktok.com") && !host.endsWith(".tiktok.com")) return null;

                conn = (HttpURLConnection) url.openConnection(vlessProxy.getJavaProxy());
                TlsCompat.apply(conn);
                conn.setInstanceFollowRedirects(false);
                conn.setUseCaches(false);
                conn.setConnectTimeout(7500);
                conn.setReadTimeout(10000);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("User-Agent", DESKTOP_UA);
                conn.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
                conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
                conn.setRequestProperty("Sec-Fetch-Dest", "document");
                conn.setRequestProperty("Sec-Fetch-Mode", "navigate");
                conn.setRequestProperty("Sec-Fetch-Site", "none");
                String ck = buildTikTokCookieHeader();
                if (!ck.isEmpty()) {
                    conn.setRequestProperty("Cookie", ck);
                }

                int code = conn.getResponseCode();
                absorbSetCookieHeaders(conn.getHeaderFields());
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) return null;
                    current = new URL(url, loc).toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    conn.disconnect();
                    return null;
                }

                String html = readBoundedUtf8(conn.getInputStream(), MAX_HTML_BYTES);
                conn.disconnect();
                return parseVideoFromDesktopHtml(html, vid);
            } catch (Exception e) {
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                    }
                }
                return null;
            }
        }
        return null;
    }

    private ResolvedStream fetchDesktopVideoViaWebView(final String vid, final String author) {
        if (Looper.myLooper() == Looper.getMainLooper()) return null;
        final String rid = "wvv_" + System.nanoTime();
        final CountDownLatch latch = new CountDownLatch(1);
        final AtomicReference<String> holder = new AtomicReference<>("");
        wvResolveLatches.put(rid, latch);
        wvResolveResults.put(rid, holder);

        mainHandler.post(() -> {
            try {
                final WebView w = ensureTTWebView();
                String cur = w.getUrl();
                final Runnable job = () -> execWebViewVideoScrape(w, rid, vid, author);
                if (ttPageReady && cur != null && cur.startsWith("https://www.tiktok.com/")) {
                    job.run();
                } else {
                    pendingWarmTasks.add(job);
                    ensureWarmInternal();
                    mainHandler.postDelayed(() -> {
                        if (pendingWarmTasks.remove(job)) {
                            completeWvResolve(rid, "");
                        }
                    }, 5500);
                }
            } catch (Exception e) {
                completeWvResolve(rid, "");
            }
        });

        try {
            latch.await(6200, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
        } finally {
            wvResolveLatches.remove(rid);
            wvResolveResults.remove(rid);
        }

        syncFromCookieManager();
        String raw = holder.get();
        if (raw == null || raw.isEmpty()) return null;
        if (raw.startsWith("{")) {
            try {
                JSONObject obj = new JSONObject(raw);
                JSONObject item = obj.optJSONObject("itemInfo") != null
                        ? obj.optJSONObject("itemInfo").optJSONObject("itemStruct")
                        : obj;
                if (item != null) {
                    List<String> urls = extractPlayUrlsFromItem(item);
                    if (!urls.isEmpty()) return new ResolvedStream(urls, item.toString());
                }
            } catch (Exception ignored) {
            }
        }
        return parseVideoFromDesktopHtml(raw, vid);
    }

    private void execWebViewVideoScrape(final WebView view, final String rid, final String vid, final String author) {
        String qRid = JSONObject.quote(rid);
        String pagePath = "/@" + author + "/video/" + vid;
        String qPage = JSONObject.quote("https://www.tiktok.com" + pagePath);
        String qApi = JSONObject.quote("https://www.tiktok.com/api/item/detail/?aid=1988&app_name=tiktok_web&device_platform=web_pc&itemId=" + vid);
        String js = "(function(){var rid=" + qRid + ",done=false;" +
                "function fin(s){if(done)return;done=true;try{window.__LiteSink.onVideo(rid,s||'');}catch(e){}}" +
                "setTimeout(function(){fin('');},5200);" +
                "window.fetch(" + qPage + ",{method:'GET',credentials:'include',headers:{'Accept':'text/html,application/xhtml+xml'}})" +
                ".then(function(r){return r.text();})" +
                ".then(function(h){if(h&&h.indexOf('__UNIVERSAL_DATA_FOR_REHYDRATION__')!==-1){fin(h);return;}" +
                "return window.fetch(" + qApi + ",{method:'GET',credentials:'include'}).then(function(r2){return r2.text();}).then(function(j){fin(j||'');});})" +
                ".catch(function(){window.fetch(" + qApi + ",{method:'GET',credentials:'include'}).then(function(r2){return r2.text();}).then(function(j){fin(j||'');}).catch(function(){fin('');});});" +
                "})();";
        view.evaluateJavascript(js, null);
    }

    private void completeWvResolve(String rid, String payload) {
        AtomicReference<String> ref = wvResolveResults.get(rid);
        if (ref != null) ref.set(payload != null ? payload : "");
        CountDownLatch latch = wvResolveLatches.get(rid);
        if (latch != null) latch.countDown();
    }

    private static String readBoundedUtf8(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(32768);
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) != -1) {
            if (out.size() + n > maxBytes) {
                out.write(buf, 0, Math.max(0, maxBytes - out.size()));
                break;
            }
            out.write(buf, 0, n);
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String extractScriptTagBody(String html, String scriptId) {
        if (html == null || html.isEmpty()) return null;
        int idIdx = html.indexOf(scriptId);
        if (idIdx < 0) return null;
        int tagEnd = html.indexOf('>', idIdx);
        if (tagEnd < 0) return null;
        int closeIdx = html.indexOf("</script>", tagEnd + 1);
        if (closeIdx < 0) return null;
        return html.substring(tagEnd + 1, closeIdx).trim();
    }

    private static ResolvedStream parseVideoFromDesktopHtml(String html, String expectedVid) {
        if (html == null || html.isEmpty()) return null;
        String[] scriptIds = new String[]{"__UNIVERSAL_DATA_FOR_REHYDRATION__", "SIGI_STATE"};
        for (String sid : scriptIds) {
            String jsonTxt = extractScriptTagBody(html, sid);
            if (jsonTxt == null || !jsonTxt.startsWith("{")) continue;
            try {
                JSONObject root = new JSONObject(jsonTxt);
                JSONObject item = null;
                JSONObject scope = root.optJSONObject("__DEFAULT_SCOPE__");
                if (scope != null) {
                    JSONObject detail = scope.optJSONObject("webapp.video-detail");
                    if (detail != null && detail.optJSONObject("itemInfo") != null) {
                        item = detail.optJSONObject("itemInfo").optJSONObject("itemStruct");
                    }
                }
                if (item == null && root.optJSONObject("ItemModule") != null) {
                    JSONObject mod = root.optJSONObject("ItemModule");
                    item = mod.optJSONObject(expectedVid);
                    if (item == null && mod.names() != null && mod.names().length() > 0) {
                        item = mod.optJSONObject(mod.names().optString(0));
                    }
                }
                if (item != null) {
                    List<String> urls = extractPlayUrlsFromItem(item);
                    if (!urls.isEmpty()) {
                        return new ResolvedStream(urls, item.toString());
                    }
                }
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    private static void collectUrlsFromField(Object field, List<String> dest) {
        if (field == null) return;
        if (field instanceof String) {
            String s = (String) field;
            if (isAllowedMediaUrl(s)) dest.add(s);
            return;
        }
        if (field instanceof JSONArray) {
            JSONArray arr = (JSONArray) field;
            for (int i = 0; i < arr.length(); i++) {
                String u = arr.optString(i, "");
                if (isAllowedMediaUrl(u)) dest.add(u);
            }
            return;
        }
        if (field instanceof JSONObject) {
            JSONObject obj = (JSONObject) field;
            String[] keys = new String[]{"UrlList", "urlList", "url_list", "urls"};
            for (String k : keys) {
                JSONArray arr = obj.optJSONArray(k);
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        String u = arr.optString(i, "");
                        if (isAllowedMediaUrl(u)) dest.add(u);
                    }
                }
            }
        }
    }

    private static boolean isPlayRedirectEndpoint(String url) {
        return url != null && url.contains("tiktok.com/aweme/v1/play/");
    }

    private static List<String> extractPlayUrlsFromItem(JSONObject item) {
        if (item == null) return Collections.emptyList();
        JSONObject video = item.optJSONObject("video");
        List<BitrateEntry> h264Gears = new ArrayList<>();
        List<BitrateEntry> otherGears = new ArrayList<>();

        if (video != null) {
            JSONArray bitrates = video.optJSONArray("bitrateInfo");
            if (bitrates != null) {
                for (int i = 0; i < bitrates.length(); i++) {
                    JSONObject gear = bitrates.optJSONObject(i);
                    if (gear == null) continue;
                    String codec = gear.optString("CodecType", "").toLowerCase(Locale.ROOT);
                    boolean isH264 = codec.contains("h264") || codec.contains("avc");
                    int br = gear.optInt("Bitrate", 0);
                    List<String> gUrls = new ArrayList<>();
                    collectUrlsFromField(gear.opt("PlayAddr"), gUrls);
                    if (!gUrls.isEmpty()) {
                        BitrateEntry entry = new BitrateEntry(br, isH264, gUrls);
                        if (isH264) h264Gears.add(entry);
                        else otherGears.add(entry);
                    }
                }
            }
        }

        Comparator<BitrateEntry> byBitrateDesc = (a, b) -> Integer.compare(b.bitrate, a.bitrate);
        Collections.sort(h264Gears, byBitrateDesc);
        Collections.sort(otherGears, byBitrateDesc);

        List<String> rawOrdered = new ArrayList<>();
        for (BitrateEntry e : h264Gears) rawOrdered.addAll(e.urls);
        if (video != null) {
            collectUrlsFromField(video.opt("playAddr"), rawOrdered);
            collectUrlsFromField(video.opt("PlayAddrStruct"), rawOrdered);
            collectUrlsFromField(video.opt("play_addr"), rawOrdered);
            collectUrlsFromField(video.opt("downloadAddr"), rawOrdered);
            collectUrlsFromField(video.opt("download_addr"), rawOrdered);
        }
        collectUrlsFromField(item.opt("playAddr"), rawOrdered);
        for (BitrateEntry e : otherGears) rawOrdered.addAll(e.urls);

        // 优先排 /aweme/v1/play/ 官方流端点（自动 302 到当前 IP 可用 CDN 边缘），同时保留 H.264 高码率顺序
        Set<String> dedup = new LinkedHashSet<>();
        for (String u : rawOrdered) {
            if (isPlayRedirectEndpoint(u)) dedup.add(u);
        }
        for (String u : rawOrdered) {
            if (!isPlayRedirectEndpoint(u)) dedup.add(u);
        }
        return new ArrayList<>(dedup);
    }

    // ── 离屏桌面版 WebView（搜索与反爬兜底） ────────────────────────────────────
    private static boolean shouldBlockSubresource(String u) {
        if (u == null) return false;
        if (u.contains(".mp4") || u.contains(".m3u8") || u.contains(".mp3")
                || u.contains(".webm") || u.contains(".woff2") || u.contains(".woff")
                || u.contains(".ttf") || u.contains(".otf") || u.contains("/video/tos/")
                || u.contains("/aweme/v1/play/")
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
                    String u = request.getUrl().toString().toLowerCase(Locale.ROOT);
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
                    syncFromCookieManager();
                    ttPageReady = true;
                    ttWarming = false;
                    if (!pendingWarmTasks.isEmpty()) {
                        List<Runnable> copy = new ArrayList<>(pendingWarmTasks);
                        pendingWarmTasks.clear();
                        mainHandler.postDelayed(() -> {
                            syncFromCookieManager();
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
                "if(t&&t.length>25&&t.charAt(0)==='{'&&(t.indexOf('\"item\"')!==-1||t.indexOf('\"item_list\"')!==-1||t.indexOf('\"user_list\"')!==-1||t.indexOf('\"itemList\"')!==-1||t.indexOf('\"sug_list\"')!==-1||t.indexOf('\"challengeInfo\"')!==-1||t.indexOf('\"itemInfo\"')!==-1)){" +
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
            syncFromCookieManager();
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
        public int getStreamPort() {
            startStreamServerIfNeeded();
            return streamPort;
        }

        @JavascriptInterface
        public void syncCookies(final String cookieHeader) {
            absorbCookieHeader(cookieHeader, true);
        }

        @JavascriptInterface
        public void resolveVideo(final String reqId, final String author, final String vid, final boolean force) {
            if (reqId == null || !isValidVideoId(vid)) {
                mainHandler.post(() -> deliverToMain(reqId, ""));
                return;
            }
            streamPool.execute(() -> {
                try {
                    ResolvedStream rs = resolveDesktopWebStream(vid, author, force);
                    if (rs != null && !rs.urls.isEmpty()) {
                        JSONObject out = new JSONObject();
                        out.put("kind", "video");
                        JSONArray arr = new JSONArray();
                        for (String u : rs.urls) arr.put(u);
                        out.put("urls", arr);
                        if (!rs.itemJson.isEmpty()) {
                            out.put("item", rs.itemJson);
                        }
                        mainHandler.post(() -> deliverToMain(reqId, out.toString()));
                    } else {
                        mainHandler.post(() -> deliverToMain(reqId, ""));
                    }
                } catch (Exception e) {
                    mainHandler.post(() -> deliverToMain(reqId, ""));
                }
            });
        }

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
            ttCookies.clear();
            resolvedStreams.clear();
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

        @JavascriptInterface
        public String setVlessProxy(final boolean enable, final String configJson) {
            vlessProxy.configure(MainActivity.this, enable, configJson);
            return vlessProxy.getStatusJson();
        }

        @JavascriptInterface
        public String getVlessStatus() {
            return vlessProxy.getStatusJson();
        }

        @JavascriptInterface
        public void testVlessNode(final String reqId, final String configJson) {
            streamPool.execute(() -> {
                String res = vlessProxy.testNodeJson(configJson);
                mainHandler.post(() -> deliverToMain(reqId, res));
            });
        }

        @JavascriptInterface
        public String startQrPush() {
            return vlessProxy.startPushServer(MainActivity.this, payload -> mainHandler.post(() -> {
                try {
                    WebView main = getBridge().getWebView();
                    if (main != null) {
                        main.evaluateJavascript("window.__onLiteVlessPush && window.__onLiteVlessPush(" + JSONObject.quote(payload) + ");", null);
                    }
                } catch (Exception ignored) {
                }
            }));
        }

        @JavascriptInterface
        public void stopQrPush() {
            vlessProxy.stopPushServer();
        }

        @JavascriptInterface
        public void nativeHttpRequest(final String reqId, final String url, final String method,
                                      final String headersJson, final String body, final int timeoutMs,
                                      final boolean useProxy) {
            streamPool.execute(() -> {
                String res = vlessProxy.fetchHttpJson(url, method, headersJson, body, timeoutMs, useProxy);
                mainHandler.post(() -> deliverToMain(reqId, res));
            });
        }

        @JavascriptInterface
        public void exitApp() {
            mainHandler.post(() -> finish());
        }

        @JavascriptInterface
        public void playNativeVideo(final String streamUrl, final String title) {
            if (streamUrl == null || !streamUrl.startsWith("http://127.0.0.1:")) return;
            mainHandler.post(() -> openNativeVideoPlayer(streamUrl, title != null ? title : ""));
        }

        @JavascriptInterface
        public void closeNativeVideo() {
            mainHandler.post(() -> closeNativeVideoPlayer());
        }
    }

    private void openNativeVideoPlayer(final String streamUrl, final String title) {
        closeNativeVideoPlayer();
        try {
            ViewGroup root = findViewById(android.R.id.content);
            if (root == null) return;

            final FrameLayout overlay = new FrameLayout(this);
            overlay.setBackgroundColor(Color.BLACK);
            overlay.setClickable(true);
            overlay.setFocusable(true);
            overlay.setFocusableInTouchMode(true);

            final VideoView vv = new VideoView(this);
            FrameLayout.LayoutParams vlp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    Gravity.CENTER
            );
            overlay.addView(vv, vlp);

            final TextView hud = new TextView(this);
            hud.setTextColor(Color.WHITE);
            hud.setTextSize(16f);
            hud.setBackgroundColor(0x99000000);
            hud.setPadding(28, 16, 28, 16);
            hud.setText((title.isEmpty() ? "原生硬件播放" : title) + "\nOK 暂停/播放 · 左右 ±10s · 返回键退出");
            FrameLayout.LayoutParams hlp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
            );
            hlp.bottomMargin = 36;
            overlay.addView(hud, hlp);

            root.addView(overlay, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
            ));
            overlay.requestFocus();

            nativeVideoOverlay = overlay;
            nativeVideoView = vv;
            nativeVideoHud = hud;

            vv.setOnPreparedListener(mp -> {
                try {
                    mp.setLooping(true);
                } catch (Exception ignored) {
                }
                vv.start();
                showNativeHudTemp(null);
            });
            vv.setOnErrorListener((mp, what, extra) -> {
                closeNativeVideoPlayer();
                try {
                    WebView main = getBridge().getWebView();
                    if (main != null) {
                        main.evaluateJavascript("window.__onLiteNativePlayerError && window.__onLiteNativePlayerError();", null);
                    }
                } catch (Exception ignored) {
                }
                return true;
            });
            vv.setVideoURI(Uri.parse(streamUrl));
            vv.start();
        } catch (Exception ignored) {
            closeNativeVideoPlayer();
        }
    }

    private void showNativeHudTemp(String msg) {
        if (nativeVideoHud == null) return;
        if (msg != null) nativeVideoHud.setText(msg);
        nativeVideoHud.setVisibility(View.VISIBLE);
        if (nativeOsdHideTask != null) mainHandler.removeCallbacks(nativeOsdHideTask);
        nativeOsdHideTask = () -> {
            if (nativeVideoHud != null) nativeVideoHud.setVisibility(View.GONE);
        };
        mainHandler.postDelayed(nativeOsdHideTask, 3200);
    }

    private void toggleNativeVideoPause() {
        if (nativeVideoView == null) return;
        try {
            if (nativeVideoView.isPlaying()) {
                nativeVideoView.pause();
                showNativeHudTemp("已暂停 · 按 OK 继续");
            } else {
                nativeVideoView.start();
                showNativeHudTemp("继续播放");
            }
        } catch (Exception ignored) {
        }
    }

    private void seekNativeVideoBy(int deltaMs) {
        if (nativeVideoView == null) return;
        try {
            int dur = nativeVideoView.getDuration();
            int cur = nativeVideoView.getCurrentPosition();
            int next = Math.max(0, dur > 0 ? Math.min(dur, cur + deltaMs) : cur + deltaMs);
            nativeVideoView.seekTo(next);
            int sec = next / 1000;
            showNativeHudTemp("跳转至 " + (sec / 60) + ":" + String.format(Locale.US, "%02d", sec % 60));
        } catch (Exception ignored) {
        }
    }

    private void closeNativeVideoPlayer() {
        if (nativeOsdHideTask != null) {
            mainHandler.removeCallbacks(nativeOsdHideTask);
            nativeOsdHideTask = null;
        }
        if (nativeVideoView != null) {
            try {
                nativeVideoView.stopPlayback();
            } catch (Exception ignored) {
            }
            nativeVideoView = null;
        }
        nativeVideoHud = null;
        if (nativeVideoOverlay != null) {
            try {
                ViewGroup parent = (ViewGroup) nativeVideoOverlay.getParent();
                if (parent != null) parent.removeView(nativeVideoOverlay);
            } catch (Exception ignored) {
            }
            nativeVideoOverlay = null;
            try {
                WebView main = getBridge() != null ? getBridge().getWebView() : null;
                if (main != null) {
                    main.requestFocus();
                    main.evaluateJavascript("window.__onLiteNativePlayerClose && window.__onLiteNativePlayerClose();", null);
                }
            } catch (Exception ignored) {
            }
        }
    }

    public class LiteTTSink {
        @JavascriptInterface
        public void onCapture(final String reqId, final String payload) {
            syncFromCookieManager();
            finishRequest(reqId, payload);
        }

        @JavascriptInterface
        public void onDirect(final String reqId, final String payload) {
            syncFromCookieManager();
            mainHandler.post(() -> deliverToMain(reqId, payload != null ? payload : ""));
        }

        @JavascriptInterface
        public void onVideo(final String reqId, final String payload) {
            syncFromCookieManager();
            completeWvResolve(reqId, payload);
        }
    }

    @Override
    public void onStop() {
        closeNativeVideoPlayer();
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
        closeNativeVideoPlayer();
        try {
            vlessProxy.shutdown();
            if (timeoutTask != null) mainHandler.removeCallbacks(timeoutTask);
            pendingWarmTasks.clear();
            ttCookies.clear();
            resolvedStreams.clear();
            if (streamServer != null) {
                try {
                    streamServer.close();
                } catch (Exception ignored) {
                }
                streamServer = null;
                streamPort = 0;
            }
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
