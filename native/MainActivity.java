package com.liteview.app;

import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

/**
 * 轻看 LiteView 的 Activity（CI 构建时会覆盖 cap add android 生成的默认文件）
 * 目标：不让 WebView 在手机上堆积缓存（"不占存储"）
 *  - 禁用 HTTP 磁盘缓存
 *  - 允许自动播放（视频无需额外点击）
 *  - 切到后台 / 退出时清空缓存
 */
public class MainActivity extends BridgeActivity {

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
            WebView w = getBridge().getWebView();
            w.clearCache(true);
            w.clearHistory();
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }
}
