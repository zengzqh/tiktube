package com.liteview.app;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 由 ServerConfig 生成 Xray-core 配置：
 *   - 本地监听 HTTP 代理(10809) 与 SOCKS 代理(10808)，供 WebView(ProxyController) 与 OkHttp 使用
 *   - 出站指向解析出的节点
 *   - 路由：私有网段直连，其余走代理（不依赖 geo 数据文件）
 */
public class XrayConfig {

    public static final int HTTP_PORT = 10809;
    public static final int SOCKS_PORT = 10808;

    public static JSONObject build(ServerConfig s) throws Exception {
        JSONObject root = new JSONObject();
        root.put("log", new JSONObject().put("loglevel", "warning"));

        // inbounds
        JSONArray inbounds = new JSONArray();

        JSONObject http = new JSONObject();
        http.put("tag", "http");
        http.put("port", HTTP_PORT);
        http.put("listen", "127.0.0.1");
        http.put("protocol", "http");
        http.put("settings", new JSONObject());
        http.put("sniffing", new JSONObject()
                .put("enabled", true)
                .put("destOverride", new JSONArray().put("http").put("tls")));
        inbounds.put(http);

        JSONObject socks = new JSONObject();
        socks.put("tag", "socks");
        socks.put("port", SOCKS_PORT);
        socks.put("listen", "127.0.0.1");
        socks.put("protocol", "socks");
        socks.put("settings", new JSONObject().put("auth", "noauth").put("udp", true));
        inbounds.put(socks);

        root.put("inbounds", inbounds);

        // outbounds
        JSONArray outbounds = new JSONArray();
        outbounds.put(s.toOutbound());
        JSONObject direct = new JSONObject();
        direct.put("tag", "direct");
        direct.put("protocol", "freedom");
        direct.put("settings", new JSONObject());
        outbounds.put(direct);
        root.put("outbounds", outbounds);

        // routing（用显式 CIDR 代替 geo 库，免下载 geoip.dat/geosite.dat）
        JSONObject routing = new JSONObject();
        routing.put("domainStrategy", "AsIs");
        JSONArray rules = new JSONArray();

        JSONObject d1 = new JSONObject();
        d1.put("type", "field");
        d1.put("ip", new JSONArray()
                .put("127.0.0.0/8").put("10.0.0.0/8").put("172.16.0.0/12")
                .put("192.168.0.0/16").put("169.254.0.0/16")
                .put("::1/128").put("fc00::/7").put("fe80::/10"));
        d1.put("outboundTag", "direct");
        rules.put(d1);

        JSONObject d2 = new JSONObject();
        d2.put("type", "field");
        d2.put("inboundTag", new JSONArray().put("http").put("socks"));
        d2.put("outboundTag", "proxy");
        rules.put(d2);

        routing.put("rules", rules);
        root.put("routing", routing);

        return root;
    }
}
