package com.liteview.app;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.ArrayMap;
import android.util.Base64;

import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PushbackInputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Proxy;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.GZIPInputStream;

import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * 轻量应用内 VLESS 代理 + TV 扫码推送订阅服务（纯 Java 零外部依赖）
 * - 支持 VLESS v0 (TCP / WebSocket + TLS / None)
 * - 本地 127.0.0.1 双协议代理（HTTP CONNECT + SOCKS5），通过 WebView ProxyController 与 HttpURLConnection 生效
 * - 局域网扫码推送 HTTP 接收端：手机扫码打开自带极简网页，一键推送订阅链接或 vless:// 节点到电视
 */
public final class VlessProxy {

    public interface PushListener {
        void onPush(String payload);
    }

    public static final class NodeConfig {
        public final String id;
        public final String uuid;
        public final byte[] uuidBytes;
        public final String host;
        public final int port;
        public final String network;   // tcp | ws
        public final String security;  // none | tls
        public final String sni;
        public final String wsHost;
        public final String wsPath;
        public final String alpn;
        public final boolean allowInsecure;
        public final String name;

        NodeConfig(String id, String uuid, byte[] uuidBytes, String host, int port,
                   String network, String security, String sni, String wsHost,
                   String wsPath, String alpn, boolean allowInsecure, String name) {
            this.id = id;
            this.uuid = uuid;
            this.uuidBytes = uuidBytes;
            this.host = host;
            this.port = port;
            this.network = network;
            this.security = security;
            this.sni = sni;
            this.wsHost = wsHost;
            this.wsPath = wsPath;
            this.alpn = alpn;
            this.allowInsecure = allowInsecure;
            this.name = name;
        }
    }

    private static final SecureRandom RNG = new SecureRandom();
    private final ExecutorService pool = Executors.newCachedThreadPool();

    private volatile boolean enabled = false;
    private volatile NodeConfig activeNode = null;
    private volatile ServerSocket proxyServer = null;
    private volatile int proxyPort = 0;
    private volatile Context appContext = null;

    private volatile ServerSocket pushServer = null;
    private volatile int pushPort = 0;
    private volatile String pushToken = "";

    public synchronized void configure(Context ctx, boolean enable, String configJson) {
        if (ctx != null) {
            this.appContext = ctx.getApplicationContext();
        }
        if (!enable || configJson == null || configJson.trim().isEmpty()) {
            this.enabled = false;
            this.activeNode = null;
            applyWebViewProxy(this.appContext, 0);
            return;
        }
        NodeConfig parsed = parseConfig(configJson);
        if (parsed == null) {
            this.enabled = false;
            this.activeNode = null;
            applyWebViewProxy(this.appContext, 0);
            return;
        }
        this.activeNode = parsed;
        this.enabled = true;
        startProxyServerIfNeeded();
        applyWebViewProxy(this.appContext, this.proxyPort);
    }

    public boolean isEnabled() {
        return enabled && activeNode != null && proxyPort > 0;
    }

    public int getProxyPort() {
        return isEnabled() ? proxyPort : 0;
    }

    public Proxy getJavaProxy() {
        int p = getProxyPort();
        if (p > 0) {
            return new Proxy(Proxy.Type.HTTP, new InetSocketAddress("127.0.0.1", p));
        }
        return Proxy.NO_PROXY;
    }

    public String getStatusJson() {
        try {
            JSONObject obj = new JSONObject();
            obj.put("enabled", isEnabled());
            obj.put("port", getProxyPort());
            obj.put("nodeName", activeNode != null ? activeNode.name : "");
            obj.put("nodeId", activeNode != null ? activeNode.id : "");
            return obj.toString();
        } catch (Exception e) {
            return "{\"enabled\":false,\"port\":0}";
        }
    }

    private synchronized void startProxyServerIfNeeded() {
        if (proxyServer != null && !proxyServer.isClosed() && proxyPort > 0) {
            return;
        }
        try {
            ServerSocket ss = new ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
            proxyServer = ss;
            proxyPort = ss.getLocalPort();
            Thread t = new Thread(() -> {
                while (!ss.isClosed()) {
                    try {
                        Socket client = ss.accept();
                        pool.execute(() -> handleProxyClient(client));
                    } catch (IOException e) {
                        if (ss.isClosed()) break;
                    } catch (Exception ignored) {
                    }
                }
            }, "liteview-vless-proxy");
            t.setDaemon(true);
            t.start();
        } catch (Exception ignored) {
        }
    }

    private static final String[] DOMESTIC_DIRECT_SUFFIXES = new String[]{
            "bilibili.com", "bilivideo.com", "bilivideo.cn", "bilivideo.net", "hdslb.com", "biliapi.net", "biliapi.com", "acgvideo.com", "szbdyd.com", "akamaized.net",
            "douyin.com", "douyinvod.com", "douyincdn.com", "douyinpic.com", "iesdouyin.com", "byteimg.com", "bytedance.com", "snssdk.com", "amemv.com", "zijieapi.com", "pstatp.com", "bytegecko.com", "bytecdn.cn", "bytev.com", "bytev.biz",
            "kuaishou.com", "kwai.com", "kwaicdn.com", "kwaivideo.com", "kwimgs.com", "yximgs.com", "gifshow.com", "eckwai.com", "ks-cdn.com", "kuaishouzt.com", "ksapisrv.com"
    };

    public static boolean isDomesticDirectHost(String host) {
        if (host == null || host.isEmpty()) return false;
        String h = host.toLowerCase(Locale.ROOT);
        for (String suf : DOMESTIC_DIRECT_SUFFIXES) {
            if (h.equals(suf) || h.endsWith("." + suf)) return true;
        }
        return false;
    }

    private static void applyWebViewProxy(Context ctx, int port) {
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
                if (port > 0) {
                    ProxyConfig.Builder builder = new ProxyConfig.Builder()
                            .addProxyRule("127.0.0.1:" + port)
                            .addBypassRule("127.0.0.1")
                            .addBypassRule("localhost")
                            .addBypassRule("192.168.*")
                            .addBypassRule("10.*");
                    for (String suf : DOMESTIC_DIRECT_SUFFIXES) {
                        builder.addBypassRule(suf);
                        builder.addBypassRule("*." + suf);
                    }
                    ProxyController.getInstance().setProxyOverride(builder.build(), Runnable::run, () -> {});
                } else {
                    ProxyController.getInstance().clearProxyOverride(Runnable::run, () -> {});
                }
                return;
            }
        } catch (Exception ignored) {
        }
        applyLegacyAndroid6WebViewProxy(ctx, port);
    }

    /** Android 6.0 (API 23 / 旧版系统 WebView) 兼容代理设置：更新 JVM 代理属性并反射通知 WebView ProxyChangeListener */
    @SuppressWarnings("unchecked")
    private static void applyLegacyAndroid6WebViewProxy(Context ctx, int port) {
        try {
            if (port > 0) {
                String ps = String.valueOf(port);
                StringBuilder nonProxy = new StringBuilder("localhost|127.0.0.1|192.168.*|10.*");
                for (String suf : DOMESTIC_DIRECT_SUFFIXES) {
                    nonProxy.append('|').append(suf).append("|*.").append(suf);
                }
                System.setProperty("http.proxyHost", "127.0.0.1");
                System.setProperty("http.proxyPort", ps);
                System.setProperty("https.proxyHost", "127.0.0.1");
                System.setProperty("https.proxyPort", ps);
                System.setProperty("http.nonProxyHosts", nonProxy.toString());
            } else {
                System.clearProperty("http.proxyHost");
                System.clearProperty("http.proxyPort");
                System.clearProperty("https.proxyHost");
                System.clearProperty("https.proxyPort");
                System.clearProperty("http.nonProxyHosts");
            }
            if (ctx == null) return;
            Context appCtx = ctx.getApplicationContext();
            Class<?> appClass = Class.forName("android.app.Application");
            Field loadedApkField = appClass.getDeclaredField("mLoadedApk");
            loadedApkField.setAccessible(true);
            Object loadedApk = loadedApkField.get(appCtx);
            if (loadedApk == null) return;
            Class<?> loadedApkClass = Class.forName("android.app.LoadedApk");
            Field receiversField = loadedApkClass.getDeclaredField("mReceivers");
            receiversField.setAccessible(true);
            ArrayMap<?, ?> receivers = (ArrayMap<?, ?>) receiversField.get(loadedApk);
            if (receivers == null) return;
            for (Object receiverMapObj : receivers.values()) {
                if (!(receiverMapObj instanceof ArrayMap)) continue;
                ArrayMap<?, ?> receiverMap = (ArrayMap<?, ?>) receiverMapObj;
                for (Object rec : receiverMap.keySet()) {
                    if (rec == null) continue;
                    String clsName = rec.getClass().getName();
                    if (clsName.contains("ProxyChangeListener")) {
                        Method onReceive = rec.getClass().getDeclaredMethod("onReceive", Context.class, Intent.class);
                        onReceive.invoke(rec, appCtx, new Intent(android.net.Proxy.PROXY_CHANGE_ACTION));
                    }
                }
            }
        } catch (Exception ignored) {
        }
    }

    // ── 节点测速 ─────────────────────────────────────────────────────────────────
    public String testNodeJson(String configJson) {
        long start = System.currentTimeMillis();
        try {
            NodeConfig cfg = parseConfig(configJson);
            if (cfg == null) {
                return new JSONObject().put("ok", false).put("error", "不支持的节点参数或协议（轻量内核仅支持 TCP/WS + TLS/None）").toString();
            }
            try (Tunnel tunnel = openVlessTunnel(cfg, "www.gstatic.com", 80, 5500)) {
                byte[] req = ("GET /generate_204 HTTP/1.1\r\nHost: www.gstatic.com\r\nConnection: close\r\n\r\n")
                        .getBytes(StandardCharsets.US_ASCII);
                tunnel.write(req, 0, req.length);
                tunnel.flush();
                byte[] buf = new byte[512];
                int n = tunnel.read(buf, 0, buf.length);
                if (n <= 0) throw new IOException("无响应");
                String head = new String(buf, 0, n, StandardCharsets.US_ASCII);
                if (!head.contains("204") && !head.contains("200") && !head.contains("HTTP/1.")) {
                    throw new IOException("非预期响应");
                }
                long ms = Math.max(1L, System.currentTimeMillis() - start);
                return new JSONObject().put("ok", true).put("latencyMs", ms).toString();
            }
        } catch (Exception e) {
            try {
                return new JSONObject().put("ok", false).put("error", e.getMessage() != null ? e.getMessage() : "连接失败").toString();
            } catch (Exception ignored) {
                return "{\"ok\":false,\"error\":\"failed\"}";
            }
        }
    }

    // ── 原生 HTTP 请求（订阅拉取 + 代理 API 请求） ─────────────────────────────
    public String fetchHttpJson(String urlStr, String method, String headersJson, String body, int timeoutMs, boolean useProxy) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            String proto = url.getProtocol().toLowerCase(Locale.ROOT);
            if (!"http".equals(proto) && !"https".equals(proto)) {
                throw new IOException("unsupported scheme");
            }
            Proxy proxy = (useProxy && !isDomesticDirectHost(url.getHost())) ? getJavaProxy() : Proxy.NO_PROXY;
            if (appContext != null) TlsCompat.init(appContext);
            conn = (HttpURLConnection) url.openConnection(proxy);
            TlsCompat.apply(conn);
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(Math.min(Math.max(timeoutMs, 4000), 8000));
            conn.setReadTimeout(timeoutMs);
            conn.setRequestMethod(method != null && !method.isEmpty() ? method : "GET");
            conn.setRequestProperty("Accept-Encoding", "gzip");

            if (headersJson != null && !headersJson.isEmpty()) {
                JSONObject hj = new JSONObject(headersJson);
                java.util.Iterator<String> keys = hj.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String v = hj.optString(k, "");
                    if (!k.isEmpty() && !v.isEmpty()) {
                        conn.setRequestProperty(k, v);
                    }
                }
            }
            if (body != null && !body.isEmpty() && "POST".equalsIgnoreCase(conn.getRequestMethod())) {
                conn.setDoOutput(true);
                byte[] outBytes = body.getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(outBytes.length);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(outBytes);
                }
            }
            int status = conn.getResponseCode();
            InputStream rawIs = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String enc = conn.getContentEncoding();
            InputStream is = rawIs;
            if (rawIs != null && enc != null && enc.toLowerCase(Locale.ROOT).contains("gzip")) {
                try {
                    is = new GZIPInputStream(rawIs);
                } catch (Exception ignored) {
                    is = rawIs;
                }
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            if (is != null) {
                byte[] buf = new byte[8192];
                int total = 0;
                int n;
                while ((n = is.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                    total += n;
                    if (total > 4_000_000) break;
                }
            }
            JSONObject respHeaders = new JSONObject();
            StringBuilder setCookies = new StringBuilder();
            Map<String, List<String>> hdrs = conn.getHeaderFields();
            if (hdrs != null) {
                for (Map.Entry<String, List<String>> e : hdrs.entrySet()) {
                    if (e.getKey() == null || e.getValue() == null || e.getValue().isEmpty()) continue;
                    String lk = e.getKey().toLowerCase(Locale.ROOT);
                    if ("set-cookie".equals(lk)) {
                        for (String sc : e.getValue()) {
                            if (setCookies.length() > 0) setCookies.append(", ");
                            setCookies.append(sc);
                        }
                    } else {
                        respHeaders.put(lk, e.getValue().get(0));
                    }
                }
            }
            if (setCookies.length() > 0) {
                respHeaders.put("set-cookie", setCookies.toString());
            }
            JSONObject out = new JSONObject();
            out.put("status", status);
            out.put("headers", respHeaders);
            out.put("text", baos.toString("UTF-8"));
            return out.toString();
        } catch (Exception e) {
            try {
                return new JSONObject().put("error", e.getMessage() != null ? e.getMessage() : "http failed").toString();
            } catch (Exception ignored) {
                return "{\"error\":\"http failed\"}";
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    // ── 局域网扫码推送接收端 ─────────────────────────────────────────────────
    public synchronized String startPushServer(Context ctx, PushListener listener) {
        stopPushServer();
        try {
            byte[] tok = new byte[6];
            RNG.nextBytes(tok);
            StringBuilder sb = new StringBuilder();
            for (byte b : tok) sb.append(String.format(Locale.US, "%02x", b));
            pushToken = sb.toString();

            ServerSocket ss = new ServerSocket(0, 16, InetAddress.getByName("0.0.0.0"));
            pushServer = ss;
            pushPort = ss.getLocalPort();
            String lanIp = findLanIp();
            String url = "http://" + lanIp + ":" + pushPort + "/?t=" + pushToken;

            Thread t = new Thread(() -> {
                while (!ss.isClosed()) {
                    try {
                        Socket client = ss.accept();
                        pool.execute(() -> handlePushClient(client, listener));
                    } catch (IOException e) {
                        if (ss.isClosed()) break;
                    } catch (Exception ignored) {
                    }
                }
            }, "liteview-qr-push");
            t.setDaemon(true);
            t.start();

            return new JSONObject()
                    .put("ok", true)
                    .put("url", url)
                    .put("lanIp", lanIp)
                    .put("port", pushPort)
                    .put("token", pushToken)
                    .toString();
        } catch (Exception e) {
            try {
                return new JSONObject().put("ok", false).put("error", e.getMessage() != null ? e.getMessage() : "启动推送失败").toString();
            } catch (Exception ignored) {
                return "{\"ok\":false}";
            }
        }
    }

    public synchronized void stopPushServer() {
        try {
            if (pushServer != null) pushServer.close();
        } catch (Exception ignored) {
        }
        pushServer = null;
        pushPort = 0;
        pushToken = "";
    }

    private void handlePushClient(Socket client, PushListener listener) {
        try (Socket s = client) {
            s.setSoTimeout(10000);
            BufferedInputStream in = new BufferedInputStream(s.getInputStream(), 8192);
            OutputStream out = s.getOutputStream();

            String headText = readHttpHeader(in);
            if (headText.isEmpty()) return;
            String[] lines = headText.split("\r\n");
            String[] first = lines[0].split(" ");
            if (first.length < 2) return;
            String method = first[0].toUpperCase(Locale.ROOT);
            String path = first[1];
            int contentLen = 0;
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0 && lines[i].substring(0, colon).trim().equalsIgnoreCase("Content-Length")) {
                    try {
                        contentLen = Math.min(512 * 1024, Integer.parseInt(lines[i].substring(colon + 1).trim()));
                    } catch (Exception ignored) {
                    }
                }
            }

            if ("GET".equals(method)) {
                String tok = extractQueryParam(path, "t");
                if (!pushToken.equals(tok)) {
                    sendHttpText(out, 403, "text/plain; charset=utf-8", "Invalid token");
                    return;
                }
                sendHttpText(out, 200, "text/html; charset=utf-8", buildPushHtml(tok));
                return;
            }

            if ("POST".equals(method) && path.startsWith("/push")) {
                byte[] bodyBytes = readExact(in, contentLen);
                String bodyStr = new String(bodyBytes, StandardCharsets.UTF_8);
                String tok = extractQueryParam(path, "t");
                String payload = "";
                if (bodyStr.trim().startsWith("{")) {
                    JSONObject obj = new JSONObject(bodyStr);
                    if (tok.isEmpty()) tok = obj.optString("token", "");
                    payload = obj.optString("text", "");
                } else {
                    for (String kv : bodyStr.split("&")) {
                        int eq = kv.indexOf('=');
                        if (eq <= 0) continue;
                        String k = URLDecoder.decode(kv.substring(0, eq), "UTF-8");
                        String v = URLDecoder.decode(kv.substring(eq + 1), "UTF-8");
                        if ("token".equals(k) && tok.isEmpty()) tok = v;
                        if ("text".equals(k)) payload = v;
                    }
                }
                if (!pushToken.equals(tok)) {
                    sendHttpText(out, 403, "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"token invalid\"}");
                    return;
                }
                if (payload.trim().isEmpty()) {
                    sendHttpText(out, 400, "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"empty payload\"}");
                    return;
                }
                if (listener != null) {
                    listener.onPush(payload.trim());
                }
                sendHttpText(out, 200, "application/json; charset=utf-8", "{\"ok\":true}");
                return;
            }
            sendHttpText(out, 404, "text/plain; charset=utf-8", "Not found");
        } catch (Exception ignored) {
        }
    }

    private static String buildPushHtml(String token) {
        String safeTok = token.replaceAll("[^a-zA-Z0-9]", "");
        return "<!doctype html><html lang='zh-CN'><head><meta charset='utf-8'>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                + "<title>轻看 TV · 推送订阅 / VLESS 节点</title>"
                + "<style>body{margin:0;padding:20px;background:#0c0d12;color:#fff;font-family:system-ui,-apple-system,sans-serif;}"
                + ".card{max-width:520px;margin:0 auto;background:#161822;border-radius:20px;padding:22px;border:1px solid rgba(255,255,255,.12);}"
                + "h1{margin:0 0 8px;font-size:20px;}p{margin:0 0 14px;color:rgba(255,255,255,.65);font-size:13px;line-height:1.5;}"
                + "textarea{width:100%;box-sizing:border-box;min-height:140px;border-radius:14px;border:1px solid rgba(255,255,255,.18);background:#0c0d12;color:#fff;padding:12px;font-size:14px;outline:none;}"
                + "button{width:100%;margin-top:14px;padding:14px;border:0;border-radius:14px;background:#f43f5e;color:#fff;font-size:16px;font-weight:700;cursor:pointer;}"
                + "#msg{margin-top:12px;font-size:14px;text-align:center;min-height:20px;}</style></head>"
                + "<body><div class='card'><h1>推送到 轻看 TV</h1>"
                + "<p>粘贴您的 VLESS 订阅链接（https://...）或单条/多条 vless:// 节点链接，点击推送即可发送到电视。</p>"
                + "<textarea id='txt' placeholder='https://example.com/sub 或 vless://...'></textarea>"
                + "<button id='btn' onclick='send()'>立即推送到电视</button><div id='msg'></div></div>"
                + "<script>function send(){var v=document.getElementById('txt').value.trim();var m=document.getElementById('msg');"
                + "if(!v){m.textContent='请先粘贴订阅链接或节点';m.style.color='#fbbf24';return;}"
                + "m.textContent='正在发送...';m.style.color='#93c5fd';"
                + "fetch('/push?t=" + safeTok + "',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:'" + safeTok + "',text:v})})"
                + ".then(function(r){return r.json();}).then(function(d){if(d.ok){m.textContent='已推送到电视，请在电视上查看！';m.style.color='#34d399';}"
                + "else{m.textContent='推送失败：'+(d.error||'未知错误');m.style.color='#f87171';}})"
                + ".catch(function(){m.textContent='无法连接电视，请确认手机与电视在同一 Wi-Fi 下';m.style.color='#f87171';});}</script>"
                + "</body></html>";
    }

    private static String findLanIp() {
        String fallback = "127.0.0.1";
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface nif = ifaces.nextElement();
                if (!nif.isUp() || nif.isLoopback() || nif.isVirtual()) continue;
                Enumeration<InetAddress> addrs = nif.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (!(addr instanceof Inet4Address) || addr.isLoopbackAddress()) continue;
                    String ip = addr.getHostAddress();
                    if (ip == null) continue;
                    if (ip.startsWith("192.168.") || ip.startsWith("10.")) return ip;
                    if (addr.isSiteLocalAddress()) fallback = ip;
                }
            }
        } catch (Exception ignored) {
        }
        return fallback;
    }

    // ── 本地 HTTP CONNECT / SOCKS5 代理处理 ───────────────────────────────────
    private void handleProxyClient(Socket client) {
        NodeConfig cfg = this.activeNode;
        if (!this.enabled || cfg == null) {
            try { client.close(); } catch (Exception ignored) {}
            return;
        }
        try (Socket cs = client) {
            cs.setSoTimeout(30000);
            cs.setTcpNoDelay(true);
            PushbackInputStream pin = new PushbackInputStream(cs.getInputStream(), 8);
            OutputStream cout = cs.getOutputStream();

            int first = pin.read();
            if (first < 0) return;
            pin.unread(first);

            if (first == 0x05) {
                handleSocks5(cfg, pin, cout);
            } else {
                handleHttpProxy(cfg, pin, cout);
            }
        } catch (Exception ignored) {
        }
    }

    private void handleSocks5(NodeConfig cfg, PushbackInputStream cin, OutputStream cout) throws IOException {
        int ver = cin.read();
        int nmethods = cin.read();
        if (ver != 0x05 || nmethods < 0) return;
        for (int i = 0; i < nmethods; i++) cin.read();
        cout.write(new byte[]{0x05, 0x00});
        cout.flush();

        int rver = cin.read();
        int cmd = cin.read();
        cin.read(); // rsv
        int atyp = cin.read();
        if (rver != 0x05 || cmd != 0x01) {
            cout.write(new byte[]{0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0});
            cout.flush();
            return;
        }
        String targetHost;
        if (atyp == 0x01) {
            byte[] ip = readExact(cin, 4);
            targetHost = (ip[0] & 0xff) + "." + (ip[1] & 0xff) + "." + (ip[2] & 0xff) + "." + (ip[3] & 0xff);
        } else if (atyp == 0x03) {
            int len = cin.read();
            if (len <= 0) return;
            targetHost = new String(readExact(cin, len), StandardCharsets.UTF_8);
        } else if (atyp == 0x04) {
            byte[] ip6 = readExact(cin, 16);
            targetHost = InetAddress.getByAddress(ip6).getHostAddress();
        } else {
            return;
        }
        int pHi = cin.read();
        int pLo = cin.read();
        if (pHi < 0 || pLo < 0) return;
        int targetPort = ((pHi & 0xff) << 8) | (pLo & 0xff);

        try (Tunnel tunnel = openVlessTunnel(cfg, targetHost, targetPort, 8000)) {
            cout.write(new byte[]{0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0});
            cout.flush();
            relayBidirectional(cin, cout, tunnel);
        } catch (IOException e) {
            cout.write(new byte[]{0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0});
            cout.flush();
        }
    }

    private void handleHttpProxy(NodeConfig cfg, PushbackInputStream cin, OutputStream cout) throws IOException {
        String head = readHttpHeader(cin);
        if (head.isEmpty()) return;
        String[] lines = head.split("\r\n");
        String[] parts = lines[0].split(" ");
        if (parts.length < 3) return;
        String method = parts[0].toUpperCase(Locale.ROOT);
        String target = parts[1];
        String version = parts[2];

        if ("CONNECT".equals(method)) {
            HostPort hp = splitHostPort(target, 443);
            try (Tunnel tunnel = openVlessTunnel(cfg, hp.host, hp.port, 8000)) {
                cout.write("HTTP/1.1 200 Connection Established\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                cout.flush();
                relayBidirectional(cin, cout, tunnel);
            } catch (IOException e) {
                cout.write("HTTP/1.1 502 Bad Gateway\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                cout.flush();
            }
            return;
        }

        // Plain HTTP proxy request: GET http://host[:port]/path HTTP/1.1
        URL u = new URL(target.startsWith("http") ? target : ("http://localhost" + target));
        String host = u.getHost();
        int port = u.getPort() > 0 ? u.getPort() : ("https".equalsIgnoreCase(u.getProtocol()) ? 443 : 80);
        String path = u.getFile();
        if (path == null || path.isEmpty()) path = "/";

        StringBuilder rebuilt = new StringBuilder();
        rebuilt.append(method).append(' ').append(path).append(' ').append(version).append("\r\n");
        for (int i = 1; i < lines.length; i++) {
            if (lines[i].toLowerCase(Locale.ROOT).startsWith("proxy-connection:")) continue;
            rebuilt.append(lines[i]).append("\r\n");
        }
        rebuilt.append("\r\n");

        try (Tunnel tunnel = openVlessTunnel(cfg, host, port, 8000)) {
            byte[] firstReq = rebuilt.toString().getBytes(StandardCharsets.ISO_8859_1);
            tunnel.write(firstReq, 0, firstReq.length);
            tunnel.flush();
            relayBidirectional(cin, cout, tunnel);
        }
    }

    private void relayBidirectional(InputStream cin, OutputStream cout, Tunnel tunnel) {
        AtomicBoolean closed = new AtomicBoolean(false);
        Thread up = new Thread(() -> {
            byte[] buf = new byte[16384];
            try {
                int n;
                while (!closed.get() && (n = cin.read(buf)) != -1) {
                    if (n > 0) {
                        tunnel.write(buf, 0, n);
                        tunnel.flush();
                    }
                }
            } catch (Exception ignored) {
            } finally {
                closed.set(true);
                try { tunnel.close(); } catch (Exception ignored) {}
            }
        }, "liteview-vless-up");
        up.setDaemon(true);
        up.start();

        byte[] buf = new byte[16384];
        try {
            int n;
            while (!closed.get() && (n = tunnel.read(buf, 0, buf.length)) != -1) {
                if (n > 0) {
                    cout.write(buf, 0, n);
                    cout.flush();
                }
            }
        } catch (Exception ignored) {
        } finally {
            closed.set(true);
            try { tunnel.close(); } catch (Exception ignored) {}
        }
    }

    // ── VLESS v0 + Transport Tunnel ──────────────────────────────────────────
    private Tunnel openVlessTunnel(NodeConfig cfg, String destHost, int destPort, int timeoutMs) throws IOException {
        Socket raw = new Socket();
        raw.connect(new InetSocketAddress(cfg.host, cfg.port), timeoutMs);
        raw.setSoTimeout(30000);
        raw.setTcpNoDelay(true);

        Socket activeSocket = raw;
        try {
            if ("tls".equals(cfg.security)) {
                SSLSocketFactory factory = createSslFactory(cfg.allowInsecure);
                String sniHost = !cfg.sni.isEmpty() ? cfg.sni : cfg.host;
                SSLSocket ssl = (SSLSocket) factory.createSocket(raw, sniHost, cfg.port, true);

                // Android 6.0 (API 23) 兼容：确保启用 TLSv1.2+
                try {
                    List<String> enabledProtos = new ArrayList<>();
                    for (String sup : ssl.getSupportedProtocols()) {
                        if ("TLSv1.2".equals(sup) || "TLSv1.3".equals(sup)) enabledProtos.add(sup);
                    }
                    if (!enabledProtos.isEmpty()) {
                        ssl.setEnabledProtocols(enabledProtos.toArray(new String[0]));
                    }
                } catch (Exception ignored) {
                }

                String[] alpnList;
                if (!cfg.alpn.isEmpty()) {
                    String[] protos = cfg.alpn.split(",");
                    for (int i = 0; i < protos.length; i++) protos[i] = protos[i].trim();
                    alpnList = protos;
                } else if ("ws".equals(cfg.network)) {
                    alpnList = new String[]{"http/1.1"};
                } else {
                    alpnList = new String[0];
                }

                if (Build.VERSION.SDK_INT >= 24) {
                    SSLParameters params = ssl.getSSLParameters();
                    if (!isIpAddress(sniHost)) {
                        params.setServerNames(Collections.singletonList(new SNIHostName(sniHost)));
                    }
                    if (Build.VERSION.SDK_INT >= 29 && alpnList.length > 0) {
                        params.setApplicationProtocols(alpnList);
                    }
                    ssl.setSSLParameters(params);
                }

                // Android 6.0 (API 23) 通过 Conscrypt 反射设置 SNI 与 ALPN（避免 API 29 setApplicationProtocols NoSuchMethodError）
                if (Build.VERSION.SDK_INT < 29) {
                    if (Build.VERSION.SDK_INT < 24 && !isIpAddress(sniHost)) {
                        try {
                            ssl.getClass().getMethod("setHostname", String.class).invoke(ssl, sniHost);
                        } catch (Exception ignored) {
                        }
                    }
                    try {
                        ssl.getClass().getMethod("setUseSessionTickets", boolean.class).invoke(ssl, true);
                    } catch (Exception ignored) {
                    }
                    if (alpnList.length > 0) {
                        try {
                            ByteArrayOutputStream alpnBytes = new ByteArrayOutputStream();
                            for (String p : alpnList) {
                                byte[] pb = p.getBytes(StandardCharsets.US_ASCII);
                                if (pb.length > 0 && pb.length < 128) {
                                    alpnBytes.write(pb.length);
                                    alpnBytes.write(pb);
                                }
                            }
                            ssl.getClass().getMethod("setAlpnProtocols", byte[].class).invoke(ssl, alpnBytes.toByteArray());
                        } catch (Exception ignored) {
                        }
                    }
                }
                ssl.startHandshake();
                activeSocket = ssl;
            }

            InputStream in = activeSocket.getInputStream();
            OutputStream out = activeSocket.getOutputStream();
            Tunnel tunnel;
            if ("ws".equals(cfg.network)) {
                performWsHandshake(in, out, cfg);
                tunnel = new WsTunnel(activeSocket, in, out);
            } else {
                tunnel = new RawTunnel(activeSocket, in, out);
            }

            byte[] vlessHeader = buildVlessHeader(cfg.uuidBytes, destHost, destPort);
            tunnel.write(vlessHeader, 0, vlessHeader.length);
            tunnel.flush();
            return tunnel;
        } catch (IOException e) {
            try { activeSocket.close(); } catch (Exception ignored) {}
            throw e;
        }
    }

    private static byte[] buildVlessHeader(byte[] uuidBytes, String host, int port) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream(64);
        bo.write(0x00); // version
        bo.write(uuidBytes, 0, 16);
        bo.write(0x00); // addons len
        bo.write(0x01); // cmd = TCP
        bo.write((port >> 8) & 0xff);
        bo.write(port & 0xff);

        if (isIpv4(host)) {
            bo.write(0x01);
            byte[] ip = InetAddress.getByName(host).getAddress();
            bo.write(ip, 0, 4);
        } else if (host.contains(":")) {
            bo.write(0x03);
            byte[] ip6 = InetAddress.getByName(host).getAddress();
            bo.write(ip6, 0, 16);
        } else {
            byte[] dom = host.getBytes(StandardCharsets.UTF_8);
            if (dom.length > 255) throw new IOException("domain too long");
            bo.write(0x02);
            bo.write(dom.length);
            bo.write(dom, 0, dom.length);
        }
        return bo.toByteArray();
    }

    private static void performWsHandshake(InputStream in, OutputStream out, NodeConfig cfg) throws IOException {
        byte[] nonce = new byte[16];
        RNG.nextBytes(nonce);
        String wsKey = Base64.encodeToString(nonce, Base64.NO_WRAP);
        String path = cfg.wsPath.isEmpty() ? "/" : (cfg.wsPath.startsWith("/") ? cfg.wsPath : "/" + cfg.wsPath);
        String hostHdr = !cfg.wsHost.isEmpty() ? cfg.wsHost : (!cfg.sni.isEmpty() ? cfg.sni : cfg.host);

        String req = "GET " + path + " HTTP/1.1\r\n"
                + "Host: " + hostHdr + "\r\n"
                + "Upgrade: websocket\r\n"
                + "Connection: Upgrade\r\n"
                + "Sec-WebSocket-Key: " + wsKey + "\r\n"
                + "Sec-WebSocket-Version: 13\r\n"
                + "User-Agent: " + MainActivity.DESKTOP_UA + "\r\n\r\n";
        out.write(req.getBytes(StandardCharsets.US_ASCII));
        out.flush();

        String resp = readHttpHeader(in);
        if (!resp.contains(" 101 ")) {
            throw new IOException("WS handshake failed");
        }
    }

    private interface Tunnel extends AutoCloseable {
        void write(byte[] data, int off, int len) throws IOException;
        void flush() throws IOException;
        int read(byte[] buf, int off, int len) throws IOException;
        @Override
        void close() throws IOException;
    }

    private static final class RawTunnel implements Tunnel {
        private final Socket sock;
        private final InputStream in;
        private final OutputStream out;
        private boolean headerStripped = false;

        RawTunnel(Socket sock, InputStream in, OutputStream out) {
            this.sock = sock;
            this.in = in;
            this.out = out;
        }

        @Override
        public synchronized void write(byte[] data, int off, int len) throws IOException {
            out.write(data, off, len);
        }

        @Override
        public synchronized void flush() throws IOException {
            out.flush();
        }

        @Override
        public int read(byte[] buf, int off, int len) throws IOException {
            if (!headerStripped) {
                int ver = in.read();
                if (ver < 0) return -1;
                int addLen = in.read();
                if (addLen < 0) return -1;
                if (addLen > 0) readExact(in, addLen);
                headerStripped = true;
            }
            return in.read(buf, off, len);
        }

        @Override
        public void close() throws IOException {
            sock.close();
        }
    }

    private static final class WsTunnel implements Tunnel {
        private final Socket sock;
        private final InputStream in;
        private final OutputStream out;
        private boolean headerStripped = false;
        private byte[] frameBuf = new byte[0];
        private int framePos = 0;

        WsTunnel(Socket sock, InputStream in, OutputStream out) {
            this.sock = sock;
            this.in = in;
            this.out = out;
        }

        @Override
        public synchronized void write(byte[] data, int off, int len) throws IOException {
            sendWsFrame(0x82, data, off, len);
        }

        @Override
        public synchronized void flush() throws IOException {
            out.flush();
        }

        private synchronized void sendWsFrame(int firstByte, byte[] data, int off, int len) throws IOException {
            ByteArrayOutputStream frame = new ByteArrayOutputStream(len + 14);
            frame.write(firstByte);
            if (len <= 125) {
                frame.write(0x80 | len);
            } else if (len <= 65535) {
                frame.write(0x80 | 126);
                frame.write((len >> 8) & 0xff);
                frame.write(len & 0xff);
            } else {
                frame.write(0x80 | 127);
                for (int i = 7; i >= 0; i--) frame.write((int) (((long) len >> (i * 8)) & 0xff));
            }
            byte[] mask = new byte[4];
            RNG.nextBytes(mask);
            frame.write(mask, 0, 4);
            for (int i = 0; i < len; i++) {
                frame.write(data[off + i] ^ mask[i & 3]);
            }
            out.write(frame.toByteArray());
        }

        @Override
        public int read(byte[] buf, int off, int len) throws IOException {
            while (framePos >= frameBuf.length) {
                byte[] next = readNextDataFrame();
                if (next == null) return -1;
                if (!headerStripped) {
                    if (next.length < 2) continue;
                    int addLen = next[1] & 0xff;
                    if (next.length < 2 + addLen) continue;
                    headerStripped = true;
                    int rem = next.length - (2 + addLen);
                    if (rem == 0) continue;
                    frameBuf = new byte[rem];
                    System.arraycopy(next, 2 + addLen, frameBuf, 0, rem);
                    framePos = 0;
                } else {
                    frameBuf = next;
                    framePos = 0;
                }
            }
            int take = Math.min(len, frameBuf.length - framePos);
            System.arraycopy(frameBuf, framePos, buf, off, take);
            framePos += take;
            return take;
        }

        private byte[] readNextDataFrame() throws IOException {
            while (true) {
                int b0 = in.read();
                if (b0 < 0) return null;
                int b1 = in.read();
                if (b1 < 0) return null;
                int opcode = b0 & 0x0f;
                boolean masked = (b1 & 0x80) != 0;
                long plen = b1 & 0x7f;
                if (plen == 126) {
                    byte[] ext = readExact(in, 2);
                    plen = ((ext[0] & 0xff) << 8) | (ext[1] & 0xff);
                } else if (plen == 127) {
                    byte[] ext = readExact(in, 8);
                    plen = 0;
                    for (int i = 0; i < 8; i++) plen = (plen << 8) | (ext[i] & 0xff);
                }
                if (plen > 8_000_000) throw new IOException("WS frame too large");
                byte[] mask = masked ? readExact(in, 4) : null;
                byte[] payload = readExact(in, (int) plen);
                if (mask != null) {
                    for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
                }
                if (opcode == 0x8) return null; // close
                if (opcode == 0x9) { // ping
                    sendWsFrame(0x8A, payload, 0, payload.length);
                    flush();
                    continue;
                }
                if (opcode == 0xA) continue; // pong
                return payload;
            }
        }

        @Override
        public void close() throws IOException {
            sock.close();
        }
    }

    // ── Config & Helpers ──────────────────────────────────────────────────────
    private static NodeConfig parseConfig(String jsonStr) {
        try {
            JSONObject o = new JSONObject(jsonStr);
            String uuid = o.optString("uuid", "").trim();
            byte[] uuidBytes = parseUuidBytes(uuid);
            String host = o.optString("host", "").trim();
            int port = o.optInt("port", 443);
            String network = o.optString("network", "tcp").trim().toLowerCase(Locale.ROOT);
            String security = o.optString("security", "none").trim().toLowerCase(Locale.ROOT);
            if (uuidBytes == null || host.isEmpty() || port <= 0 || port > 65535) return null;
            if (!"tcp".equals(network) && !"ws".equals(network)) return null;
            if (!"none".equals(security) && !"tls".equals(security)) return null;
            return new NodeConfig(
                    o.optString("id", host + ":" + port),
                    uuid,
                    uuidBytes,
                    host,
                    port,
                    network,
                    security,
                    o.optString("sni", "").trim(),
                    o.optString("wsHost", "").trim(),
                    o.optString("wsPath", "/").trim(),
                    o.optString("alpn", "").trim(),
                    o.optBoolean("allowInsecure", false),
                    o.optString("name", host)
            );
        } catch (Exception e) {
            return null;
        }
    }

    private static byte[] parseUuidBytes(String uuid) {
        String hex = uuid.replace("-", "").trim();
        if (hex.length() != 32) return null;
        byte[] out = new byte[16];
        for (int i = 0; i < 16; i++) {
            int hi = Character.digit(hex.charAt(i * 2), 16);
            int lo = Character.digit(hex.charAt(i * 2 + 1), 16);
            if (hi < 0 || lo < 0) return null;
            out[i] = (byte) ((hi << 4) | lo);
        }
        return out;
    }

    private static SSLSocketFactory createSslFactory(boolean allowInsecure) throws IOException {
        if (!allowInsecure) {
            return TlsCompat.getSocketFactory();
        }
        try {
            TrustManager[] trustAll = new TrustManager[]{
                    new X509TrustManager() {
                        @Override public void checkClientTrusted(X509Certificate[] c, String a) {}
                        @Override public void checkServerTrusted(X509Certificate[] c, String a) {}
                        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
                    }
            };
            SSLContext ctx = SSLContext.getInstance("TLS");
            ctx.init(null, trustAll, RNG);
            return ctx.getSocketFactory();
        } catch (Exception e) {
            throw new IOException("SSL init failed", e);
        }
    }

    private static String readHttpHeader(InputStream in) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream(512);
        int state = 0;
        int b;
        while ((b = in.read()) != -1) {
            bo.write(b);
            if (bo.size() > 16384) throw new IOException("header too large");
            if (state == 0 && b == '\r') state = 1;
            else if (state == 1 && b == '\n') state = 2;
            else if (state == 2 && b == '\r') state = 3;
            else if (state == 3 && b == '\n') break;
            else state = (b == '\r') ? 1 : 0;
        }
        return bo.toString("ISO-8859-1");
    }

    private static void sendHttpText(OutputStream out, int status, String contentType, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        String msg = status == 200 ? "OK" : status == 403 ? "Forbidden" : status == 400 ? "Bad Request" : "Not Found";
        String hdr = "HTTP/1.1 " + status + " " + msg + "\r\n"
                + "Content-Type: " + contentType + "\r\n"
                + "Content-Length: " + bytes.length + "\r\n"
                + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.flush();
    }

    private static byte[] readExact(InputStream in, int len) throws IOException {
        byte[] buf = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(buf, off, len - off);
            if (n < 0) throw new EOFException();
            off += n;
        }
        return buf;
    }

    private static String extractQueryParam(String path, String key) {
        int q = path.indexOf('?');
        if (q < 0) return "";
        String qs = path.substring(q + 1);
        for (String kv : qs.split("&")) {
            int eq = kv.indexOf('=');
            if (eq > 0 && kv.substring(0, eq).equals(key)) {
                try {
                    return URLDecoder.decode(kv.substring(eq + 1), "UTF-8");
                } catch (Exception ignored) {
                    return kv.substring(eq + 1);
                }
            }
        }
        return "";
    }

    private static final class HostPort {
        final String host;
        final int port;
        HostPort(String host, int port) { this.host = host; this.port = port; }
    }

    private static HostPort splitHostPort(String target, int defaultPort) {
        if (target.startsWith("[")) {
            int end = target.indexOf(']');
            if (end > 0) {
                String h = target.substring(1, end);
                int p = defaultPort;
                if (end + 1 < target.length() && target.charAt(end + 1) == ':') {
                    try { p = Integer.parseInt(target.substring(end + 2)); } catch (Exception ignored) {}
                }
                return new HostPort(h, p);
            }
        }
        int colon = target.lastIndexOf(':');
        if (colon > 0) {
            try {
                return new HostPort(target.substring(0, colon), Integer.parseInt(target.substring(colon + 1)));
            } catch (Exception ignored) {
            }
        }
        return new HostPort(target, defaultPort);
    }

    private static boolean isIpv4(String s) {
        if (s == null || s.isEmpty()) return false;
        String[] parts = s.split("\\.");
        if (parts.length != 4) return false;
        for (String p : parts) {
            try {
                int v = Integer.parseInt(p);
                if (v < 0 || v > 255) return false;
            } catch (Exception e) {
                return false;
            }
        }
        return true;
    }

    private static boolean isIpAddress(String s) {
        return isIpv4(s) || (s != null && s.contains(":"));
    }

    public synchronized void shutdown() {
        enabled = false;
        activeNode = null;
        applyWebViewProxy(appContext, 0);
        stopPushServer();
        try {
            if (proxyServer != null) proxyServer.close();
        } catch (Exception ignored) {
        }
        proxyServer = null;
        proxyPort = 0;
    }
}
