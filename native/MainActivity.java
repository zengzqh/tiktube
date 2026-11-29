package com.liteview.app;

import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

/**
 * 轻看 LiteView 的 Activity（CI 构建时会覆盖 cap add android 生成的默认文件）
 * 目标：
 *  - 不让 WebView 在手机上堆积缓存（"不占存储"）
 *  - 注册内置代理插件 LiteProxy（驱动 Xray-core，使 YouTube / TikTok 可在境内访问）
 *  - 若开启了"自动连接"且已填订阅，启动即连上代理
 */
public class MainActivity extends BridgeActivity {

    {
        // 实例初始化阶段把自定义插件加入 initialPlugins（早于 super.onCreate 构建 Bridge）
        initialPlugins.add(LiteProxyPlugin.class);
    }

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
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onStop() {
        try {
            getBridge().getWebView().clearCache(true);
        } catch (Exception ignored) {
        }
        super.onStop();
    }

    @Override
    public void onDestroy() {
        try {
            ProxyCore core = ProxyCore.get(this);
            new Thread(core::stop).start();
        } catch (Exception ignored) {
        }
        try {
            WebView w = getBridge().getWebView();
            w.clearCache(true);
            w.clearHistory();
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }
}
