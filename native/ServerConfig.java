package com.liteview.app;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 解析后的单个代理节点（VLESS / VMess / Trojan / SS）。
 * 由 SubscriptionParser 填充，由 XrayConfig 转成 Xray outbound。
 */
public class ServerConfig {
    public String protocol = "vless"; // vless | vmess | trojan | ss
    public String address = "";
    public int port = 443;
    public String id = ""; // uuid / 密码 / vmess 用户 id
    public String name = "";

    // 传输与 TLS
    public String security = "none"; // none | tls | reality
    public String flow = ""; // vless flow（reality+tcp 时生效）
    public String network = "tcp"; // tcp | ws | grpc
    public String path = "";
    public String host = ""; // ws/gRPC 头里的 host
    public String serviceName = ""; // grpc serviceName
    public String sni = "";
    public String fp = "chrome"; // uTLS 指纹
    public String pbk = ""; // reality publicKey
    public String sid = ""; // reality shortId
    public String alpn = "";

    // 协议特有
    public String vmessScy = "auto"; // vmess 用户加密方式
    public String ssMethod = "aes-256-gcm"; // ss 加密方式

    /** 生成 Xray outbound（tag 固定为 proxy，供 routing 引用） */
    public JSONObject toOutbound() throws Exception {
        JSONObject out = new JSONObject();
        out.put("tag", "proxy");
        out.put("protocol", "ss".equals(protocol) ? "shadowsocks" : protocol);

        if ("vless".equals(protocol)) {
            JSONObject settings = new JSONObject();
            JSONObject node = new JSONObject();
            node.put("address", address);
            node.put("port", port);
            JSONObject user = new JSONObject();
            user.put("id", id);
            user.put("encryption", "none");
            if (("reality".equals(security) || "tls".equals(security)) && ("tcp".equals(network) || "raw".equals(network)) && !flow.isEmpty()) {
                user.put("flow", flow);
            }
            JSONArray users = new JSONArray();
            users.put(user);
            node.put("users", users);
            JSONArray vnext = new JSONArray();
            vnext.put(node);
            settings.put("vnext", vnext);
            out.put("settings", settings);
        } else if ("vmess".equals(protocol)) {
            JSONObject settings = new JSONObject();
            JSONObject node = new JSONObject();
            node.put("address", address);
            node.put("port", port);
            JSONObject user = new JSONObject();
            user.put("id", id);
            user.put("alterId", 0);
            user.put("security", vmessScy);
            JSONArray users = new JSONArray();
            users.put(user);
            node.put("users", users);
            JSONArray vnext = new JSONArray();
            vnext.put(node);
            settings.put("vnext", vnext);
            out.put("settings", settings);
        } else if ("trojan".equals(protocol)) {
            JSONObject settings = new JSONObject();
            JSONObject s = new JSONObject();
            s.put("address", address);
            s.put("port", port);
            s.put("password", id);
            JSONArray servers = new JSONArray();
            servers.put(s);
            settings.put("servers", servers);
            out.put("settings", settings);
        } else if ("ss".equals(protocol)) {
            JSONObject settings = new JSONObject();
            JSONObject s = new JSONObject();
            s.put("address", address);
            s.put("port", port);
            s.put("method", ssMethod);
            s.put("password", id);
            JSONArray servers = new JSONArray();
            servers.put(s);
            settings.put("servers", servers);
            out.put("settings", settings);
        }

        // streamSettings
        JSONObject ss = new JSONObject();
        ss.put("network", network);
        if ("reality".equals(security) || "tls".equals(security)) {
            ss.put("security", security);
            JSONObject tls = new JSONObject();
            String serverName = sni.isEmpty() ? (host.isEmpty() ? address : host) : sni;
            tls.put("serverName", serverName);
            tls.put("fingerprint", fp.isEmpty() ? "chrome" : fp);
            if ("reality".equals(security)) {
                if (!pbk.isEmpty()) tls.put("publicKey", pbk);
                if (!sid.isEmpty()) tls.put("shortId", sid);
                tls.put("spiderX", "/");
            }
            if (!alpn.isEmpty()) {
                JSONArray a = new JSONArray();
                for (String x : alpn.split(",")) {
                    if (!x.trim().isEmpty()) a.put(x.trim());
                }
                tls.put("alpn", a);
            }
            ss.put("reality".equals(security) ? "realitySettings" : "tlsSettings", tls);
        } else {
            ss.put("security", "none");
        }
        if ("ws".equals(network)) {
            JSONObject ws = new JSONObject();
            ws.put("path", path.isEmpty() ? "/" : path);
            JSONObject hdr = new JSONObject();
            hdr.put("Host", host.isEmpty() ? address : host);
            ws.put("headers", hdr);
            ss.put("wsSettings", ws);
        } else if ("grpc".equals(network)) {
            JSONObject g = new JSONObject();
            g.put("serviceName", serviceName);
            g.put("multiMode", false);
            ss.put("grpcSettings", g);
        }
        out.put("streamSettings", ss);
        return out;
    }
}
