package com.liteview.app;

import android.content.Context;
import android.content.SharedPreferences;

/** 代理相关偏好的轻量存储（与网页端 localStorage 互相独立，仅本机保存订阅） */
public class ProxyPrefs {
    private static final String NAME = "liteview.proxy";
    private static final String K_SUB = "subscription";
    private static final String K_AUTO = "autoConnect";

    private final SharedPreferences sp;

    public ProxyPrefs(Context ctx) {
        this.sp = ctx.getApplicationContext().getSharedPreferences(NAME, Context.MODE_PRIVATE);
    }

    public String getSubscription() {
        return sp.getString(K_SUB, "");
    }

    public void setSubscription(String v) {
        sp.edit().putString(K_SUB, v == null ? "" : v).apply();
    }

    public boolean getAutoConnect() {
        return sp.getBoolean(K_AUTO, true);
    }

    public void setAutoConnect(boolean v) {
        sp.edit().putBoolean(K_AUTO, v).apply();
    }
}
