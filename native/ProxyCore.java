package com.liteview.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewFeature;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;
import okhttp3.Headers;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONObject;

/**
 * 代理内核驱动（单例）：
 *   - 从 nativeLibraryDir 启动 Xray 进程
 *   - 用 ProxyController 把 WebView 流量导向本地代理
 *   - 用 OkHttp(走本地代理) 提供原生 HTTP 抓取，供网页端解析 YouTube/TikTok
 */
public class ProxyCore {
    private static final String TAG = "LiteProxy";
    public static final int HTTP_PORT = XrayConfig.HTTP_PORT;
    public static final int SOCKS_PORT = XrayConfig.SOCKS_PORT;

    private static ProxyCore INSTANCE;

    private final Context ctx;
    private final ProxyPrefs prefs;
    private volatile Process process;
    private OkHttpClient client;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private String subscription = "";
    private boolean autoConnect = true;
    private int serverCount = 0;
    private String lastError = "";

    private ProxyCore(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        this.prefs = new ProxyPrefs(this.ctx);
    }

    public static synchronized ProxyCore get(Context ctx) {
        if (INSTANCE == null) INSTANCE = new ProxyCore(ctx);
        return INSTANCE;
    }

    public static ProxyCore get() {
        return INSTANCE;
    }

    public void loadPrefs() {
        subscription = prefs.getSubscription();
        autoConnect = prefs.getAutoConnect();
    }

    public synchronized void setSubscription(String sub, boolean autoConnect) {
        if (!this.subscription.equals(sub == null ? "" : sub.trim()) && isRunning()) stop();
        this.subscription = sub == null ? "" : sub.trim();
        this.autoConnect = autoConnect;
        prefs.setSubscription(this.subscription);
        prefs.setAutoConnect(this.autoConnect);
    }

    public String getSubscription() { return subscription; }
    public boolean getAutoConnect() { return autoConnect; }
    public boolean isRunning() { Process p = process; return running.get() && p != null && p.isAlive(); }
    public int getServerCount() { return serverCount; }
    public String getLastError() { return lastError; }

    // ---------- 二进制准备 ----------
    private String ensureBinary() throws Exception {
        // Android 10+ 禁止执行 filesDir 中的程序；必须执行安装器解压的 nativeLibraryDir 文件。
        File binary = new File(ctx.getApplicationInfo().nativeLibraryDir, "libxray.so");
        if (!binary.isFile() || !binary.canExecute()) {
            throw new Exception("未找到可执行的 Xray 内核，请安装与设备架构匹配的 APK");
        }
        return binary.getAbsolutePath();
    }

    // ---------- 启动 / 停止 ----------
    public synchronized boolean start() {
        try {
            if (isRunning()) return true;
            lastError = "";
            String bin = ensureBinary();
            List<ServerConfig> servers = SubscriptionParser.parse(subscription);
            if (servers.isEmpty()) {
                throw new Exception("订阅里没有可用的 VLESS / VMess / Trojan / SS 节点");
            }
            serverCount = servers.size();
            // 当前使用订阅中的第一个有效节点
            ServerConfig s = servers.get(0);
            JSONObject cfg = XrayConfig.build(s);
            File cfgFile = new File(ctx.getFilesDir(), "xray-config.json");
            try (OutputStream os = new FileOutputStream(cfgFile)) {
                os.write(cfg.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (tcpOpen("127.0.0.1", HTTP_PORT, 300) || tcpOpen("127.0.0.1", SOCKS_PORT, 300)) {
                throw new Exception("本地端口 10808/10809 已被其他程序占用");
            }
            startProcess(bin, cfgFile);
            setWebViewProxy(true);
            running.set(true);
            return true;
        } catch (Exception e) {
            lastError = e.getMessage() != null ? e.getMessage() : e.toString();
            Log.e(TAG, "start failed: " + lastError, e);
            stop();
            return false;
        }
    }

    private void startProcess(String bin, File cfgFile) throws Exception {
        ProcessBuilder pb = new ProcessBuilder(bin, "run", "-c", cfgFile.getAbsolutePath());
        pb.directory(ctx.getFilesDir());
        pb.redirectErrorStream(true);
        process = pb.start();
        final Process p = process;
        // 读日志，便于排错
        new Thread(() -> {
            try {
                byte[] buf = new byte[4096];
                int n;
                while ((n = p.getInputStream().read(buf)) > 0) {
                    String line = new String(buf, 0, n, StandardCharsets.UTF_8);
                    if (line.toLowerCase().contains("error") || line.toLowerCase().contains("failed")) {
                        Log.w(TAG, line.trim());
                    }
                }
            } catch (IOException ignored) {
            }
        }).start();
        Thread.sleep(800);
        if (!p.isAlive()) {
            throw new Exception("Xray 内核启动失败，请检查订阅节点是否可用");
        }
        // 确认本地代理端口已就绪
        for (int i = 0; i < 20; i++) {
            if (!p.isAlive()) throw new Exception("Xray 内核已退出，请检查节点配置");
            if (tcpOpen("127.0.0.1", HTTP_PORT, 300)) return;
            Thread.sleep(150);
        }
        throw new Exception("本地代理端口未就绪");
    }

    public synchronized void stop() {
        running.set(false);
        if (process != null) {
            try {
                process.destroy();
                if (!process.waitFor(1, java.util.concurrent.TimeUnit.SECONDS)) process.destroyForcibly();
            } catch (Exception ignored) {
            }
            process = null;
        }
        try { setWebViewProxy(false); } catch (Exception ignored) {}
    }

    private boolean tcpOpen(String host, int port, int timeout) {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(host, port), timeout);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    // ---------- WebView 代理 ----------
    private void setWebViewProxy(boolean on) throws Exception {
        java.util.concurrent.CountDownLatch ready = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.atomic.AtomicReference<Exception> failure = new java.util.concurrent.atomic.AtomicReference<>();
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
                    throw new Exception("当前 Android System WebView 不支持代理，请更新 WebView");
                }
                Executor executor = runnable -> new Handler(Looper.getMainLooper()).post(runnable);
                if (on) {
                    ProxyConfig config = new ProxyConfig.Builder()
                            .addProxyRule("http://127.0.0.1:" + HTTP_PORT)
                            .addBypassRule("localhost").addBypassRule("127.0.0.1").build();
                    ProxyController.getInstance().setProxyOverride(config, executor, ready::countDown);
                } else {
                    ProxyController.getInstance().clearProxyOverride(executor, ready::countDown);
                }
            } catch (Exception e) {
                failure.set(e);
                ready.countDown();
            }
        });
        // 停止也可能由 UI 线程触发，不阻塞主线程。
        if (on) {
            if (!ready.await(5, java.util.concurrent.TimeUnit.SECONDS)) throw new Exception("WebView 代理设置超时");
            if (failure.get() != null) throw failure.get();
        }
    }

    // ---------- 原生 HTTP（走本地代理） ----------
    private OkHttpClient client() {
        if (client == null) {
            Proxy proxy = new Proxy(Proxy.Type.HTTP, new InetSocketAddress("127.0.0.1", HTTP_PORT));
            client = new OkHttpClient.Builder()
                    .proxy(proxy)
                    .connectTimeout(20, java.util.concurrent.TimeUnit.SECONDS)
                    .readTimeout(30, java.util.concurrent.TimeUnit.SECONDS)
                    .build();
        }
        return client;
    }

    private void ensureRunningForHttp() throws Exception {
        if (!isRunning()) throw new Exception("代理未运行，请在设置中重新连接");
    }

    public String httpGet(String url, java.util.Map<String, String> headers) throws Exception {
        ensureRunningForHttp();
        Request.Builder rb = new Request.Builder().url(url);
        if (headers != null) {
            for (java.util.Map.Entry<String, String> e : headers.entrySet()) {
                rb.addHeader(e.getKey(), e.getValue());
            }
        }
        try (Response r = client().newCall(rb.build()).execute()) {
            if (!r.isSuccessful()) throw new IOException("HTTP " + r.code());
            ResponseBody body = r.body();
            return body != null ? body.string() : "";
        }
    }

    public String httpPost(String url, java.util.Map<String, String> headers, String bodyJson) throws Exception {
        ensureRunningForHttp();
        Headers.Builder hb = new Headers.Builder();
        if (headers != null) {
            for (java.util.Map.Entry<String, String> e : headers.entrySet()) {
                hb.add(e.getKey(), e.getValue());
            }
        }
        RequestBody rb = RequestBody.create(bodyJson, MediaType.parse("application/json"));
        Request.Builder req = new Request.Builder().url(url).post(rb).headers(hb.build());
        try (Response r = client().newCall(req.build()).execute()) {
            if (!r.isSuccessful()) throw new IOException("HTTP " + r.code());
            ResponseBody body = r.body();
            return body != null ? body.string() : "";
        }
    }
}
