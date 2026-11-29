package com.liteview.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/** 把代理能力暴露给网页端（设置页 / http 层） */
@CapacitorPlugin(name = "LiteProxy")
public class LiteProxyPlugin extends Plugin {

    private ProxyCore core;

    @Override
    public void load() {
        core = ProxyCore.get(getContext());
        core.loadPrefs();
    }

    @PluginMethod
    public void setSubscription(PluginCall call) {
        String sub = call.getString("subscription", "");
        boolean auto = call.getBoolean("autoConnect", true);
        core.setSubscription(sub, auto);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void start(PluginCall call) {
        boolean ok = core.start();
        call.resolve(status(ok));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        core.stop();
        call.resolve(status(false));
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status(core.isRunning()));
    }

    @PluginMethod
    public void httpGet(PluginCall call) {
        try {
            String url = call.getString("url");
            Map<String, String> headers = toMap(call.getObject("headers", new JSObject()));
            String data = core.httpGet(url, headers);
            JSObject res = new JSObject();
            res.put("data", data);
            call.resolve(res);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : e.toString());
        }
    }

    @PluginMethod
    public void httpPost(PluginCall call) {
        try {
            String url = call.getString("url");
            Map<String, String> headers = toMap(call.getObject("headers", new JSObject()));
            String data;
            if (call.hasOption("data")) {
                Object d = call.getObject("data", new JSObject()).toString();
                data = d == null ? "{}" : d.toString();
            } else {
                data = "{}";
            }
            String resp = core.httpPost(url, headers, data);
            JSObject res = new JSObject();
            res.put("data", resp);
            call.resolve(res);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : e.toString());
        }
    }

    private JSObject status(boolean running) {
        JSObject o = new JSObject();
        o.put("running", running);
        o.put("subscription", core.getSubscription());
        o.put("servers", core.getServerCount());
        o.put("error", core.getLastError());
        return o;
    }

    private Map<String, String> toMap(JSObject o) {
        Map<String, String> m = new HashMap<>();
        if (o == null) return m;
        Iterator<String> it = o.keys();
        while (it.hasNext()) {
            String k = it.next();
            try {
                Object v = o.get(k);
                m.put(k, v == null ? "" : v.toString());
            } catch (Exception ignored) {
            }
        }
        return m;
    }
}
