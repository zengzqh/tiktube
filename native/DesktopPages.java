package com.liteview.app;

import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/** Renders public desktop pages when HTTP alone only returns a JS shell. No app bridge on these views. */
@CapacitorPlugin(name = "DesktopPages")
public class DesktopPages extends Plugin {
    private static final Set<String> HOSTS = new HashSet<>(Arrays.asList(
            "www.douyin.com", "www.kuaishou.com", "www.bilibili.com", "search.bilibili.com"));
    private final Handler handler = new Handler(Looper.getMainLooper());
    // One catalog and one detail lookup at most. Swiping cancels stale detail work.
    private final Job[] jobs = new Job[2];
    private String script;

    private String asset(String name) throws IOException {
        try (InputStream in = getContext().getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    @Override
    public void load() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        try {
            String rate = asset("youtube-rate.js") + "(" + JSONObject.quote(bridge.getLocalUrl()) + ");";
            WebViewCompat.addDocumentStartJavaScript(bridge.getWebView(), rate,
                    Collections.singleton("https://www.youtube-nocookie.com"));
        } catch (Exception ignored) { /* IFrame API remains available */ }
    }

    private static boolean allowed(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && HOSTS.contains(uri.getEncodedAuthority())
                && !uri.toString().contains("\\");
    }

    @PluginMethod
    public void read(PluginCall call) {
        String url = call.getString("url", "");
        String id = call.getString("target", "");
        if (url.length() > 2048 || !allowed(Uri.parse(url)) || !id.matches("[A-Za-z0-9_-]{0,48}")) {
            call.reject("Invalid desktop page");
            return;
        }
        handler.post(() -> {
            int slot = id.isEmpty() ? 0 : 1;
            if (jobs[slot] != null) jobs[slot].finish(null);
            Job job = new Job(slot, call, id);
            jobs[slot] = job;
            try { job.start(url); } catch (Exception e) { job.finish(null); }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        handler.post(() -> {
            for (Job job : jobs) {
                if (job != null && call.getString("key", "").equals(job.call.getString("key"))) job.finish(null);
            }
            call.resolve();
        });
    }

    private final class Job {
        final int slot;
        final String id;
        final PluginCall call;
        final int page;
        final Runnable tick = () -> poll(false);
        final Runnable last = () -> poll(true);
        final Runnable timeout = () -> finish(null);
        WebView view;

        Job(int slot, PluginCall call, String id) {
            this.slot = slot;
            this.call = call;
            this.id = id;
            page = Math.max(1, Math.min(6, call.getInt("page", 1)));
        }

        void start(String url) throws IOException {
            if (script == null) script = asset("desktop.js");
            view = new WebView(getActivity());
            view.setAlpha(0f);
            view.setTranslationX(-6000f);
            view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            view.setFocusable(false);
            ViewGroup root = getActivity().findViewById(android.R.id.content);
            root.addView(view, new FrameLayout.LayoutParams(1366, 900));
            WebSettings s = view.getSettings();
            s.setUserAgentString(MainActivity.DESKTOP_UA);
            s.setCacheMode(WebSettings.LOAD_NO_CACHE);
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(false);
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setBlockNetworkImage(true);
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
            s.setMediaPlaybackRequiresUserGesture(true);
            String host = Uri.parse(url).getEncodedAuthority();
            boolean early = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
            if (early) WebViewCompat.addDocumentStartJavaScript(view, script, Collections.singleton("https://" + host));
            view.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                    return !allowed(req.getUrl()) || !host.equals(req.getUrl().getEncodedAuthority());
                }
                @SuppressWarnings("deprecation")
                @Override
                public boolean shouldOverrideUrlLoading(WebView w, String dest) {
                    Uri uri = Uri.parse(dest);
                    return !allowed(uri) || !host.equals(uri.getEncodedAuthority());
                }
                @Override
                public void onPageStarted(WebView w, String dest, Bitmap icon) {
                    Uri uri = Uri.parse(dest);
                    if (!allowed(uri) || !host.equals(uri.getEncodedAuthority())) {
                        w.stopLoading();
                        return;
                    }
                    if (!early) w.evaluateJavascript(script, null);
                }
                @Override
                public void onPageFinished(WebView w, String dest) {
                    if (!early && allowed(Uri.parse(dest))) w.evaluateJavascript("if(!window.__liteRead){" + script + "}", null);
                }
            });
            handler.postDelayed(tick, 700);
            handler.postDelayed(last, 10500);
            handler.postDelayed(timeout, 12000);
            view.loadUrl(url);
        }

        void poll(boolean finalTry) {
            if (jobs[slot] != this) return;
            String query = "window.__liteRead && window.__liteRead(" + JSONObject.quote(id) + "," + page + "," + finalTry + ")";
            view.evaluateJavascript(query, data -> {
                if (jobs[slot] != this) return;
                if (data != null && data.startsWith("{") && data.length() < 1_500_000) {
                    try { finish(new JSObject(data)); return; } catch (Exception ignored) { }
                }
                if (finalTry) finish(null);
                else handler.postDelayed(tick, 750);
            });
        }

        void finish(JSObject result) {
            if (jobs[slot] != this) return;
            jobs[slot] = null;
            handler.removeCallbacks(tick);
            handler.removeCallbacks(last);
            handler.removeCallbacks(timeout);
            if (view != null) {
                view.stopLoading();
                ViewGroup root = (ViewGroup) view.getParent();
                if (root != null) root.removeView(view);
                view.destroy();
                view = null;
            }
            if (result != null) call.resolve(result);
            else call.reject("Desktop page unavailable");
        }
    }

    @Override
    protected void handleOnStop() {
        for (Job job : jobs) if (job != null) job.finish(null);
        // Never clear the app origin: the user's lists and positions live there.
        for (String host : HOSTS) WebStorage.getInstance().deleteOrigin("https://" + host);
    }

    @Override
    protected void handleOnDestroy() {
        for (Job job : jobs) if (job != null) job.finish(null);
    }
}
