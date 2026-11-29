package com.liteview.app;

import android.util.Base64;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * 解析订阅 / 单条节点链接：vless://、vmess://、trojan://、ss://。
 * 订阅可以是：
 *   - 单条 vless://... 节点链接
 *   - 一个订阅地址（内容为 base64 或纯文本，内部是一行行的节点链接）
 */
public class SubscriptionParser {

    public static List<ServerConfig> parse(String input) {
        List<ServerConfig> out = new ArrayList<>();
        if (input == null) return out;
        input = input.trim();
        if (input.isEmpty()) return out;

        String content;
        if (input.startsWith("vless://") || input.startsWith("vmess://")
                || input.startsWith("trojan://") || input.startsWith("ss://")) {
            content = input;
        } else {
            // 当作订阅地址拉取
            String fetched = fetch(input);
            content = fetched != null ? fetched : input;
        }

        // 尝试整体 base64 解码（很多订阅是 base64 后的多行文本）
        String decoded = tryBase64(content);
        if (decoded != null && decoded.contains("://")) {
            content = decoded;
        }

        for (String line : content.split("\\r?\\n")) {
            line = line.trim();
            if (line.isEmpty()) continue;
            ServerConfig s = parseLine(line);
            if (s != null && !s.address.isEmpty() && !s.id.isEmpty() && s.port > 0 && s.port <= 65535) out.add(s);
        }
        return out;
    }

    private static ServerConfig parseLine(String line) {
        if (line.startsWith("vless://")) return parseVless(line);
        if (line.startsWith("vmess://")) return parseVmess(line);
        if (line.startsWith("trojan://")) return parseTrojan(line);
        if (line.startsWith("ss://")) return parseSS(line);
        return null;
    }

    private static String decode(String s) {
        try {
            return java.net.URLDecoder.decode(s, "UTF-8");
        } catch (Exception e) {
            return s;
        }
    }

    private static ServerConfig parseVless(String uri) {
        ServerConfig s = new ServerConfig();
        s.protocol = "vless";
        String body = uri.substring("vless://".length());
        int hash = body.indexOf('#');
        if (hash >= 0) {
            s.name = decode(body.substring(hash + 1));
            body = body.substring(0, hash);
        }
        String query = "";
        int q = body.indexOf('?');
        if (q >= 0) {
            query = body.substring(q + 1);
            body = body.substring(0, q);
        }
        int at = body.indexOf('@');
        if (at < 0) return null;
        s.id = decode(body.substring(0, at));
        String hostport = body.substring(at + 1);
        int colon = hostport.lastIndexOf(':');
        if (colon < 0) return null;
        s.address = hostport.substring(0, colon).replaceAll("^\\[|\\]$", "");
        try {
            s.port = Integer.parseInt(hostport.substring(colon + 1));
        } catch (Exception e) {
            return null;
        }
        for (String kv : query.split("&")) {
            int eq = kv.indexOf('=');
            if (eq < 0) continue;
            String k = kv.substring(0, eq);
            String v = decode(kv.substring(eq + 1));
            switch (k) {
                case "security": s.security = v; break;
                case "type": s.network = v; break;
                case "flow": s.flow = v; break;
                case "path": s.path = v; break;
                case "host": s.host = v; break;
                case "serviceName": s.serviceName = v; break;
                case "sni": case "peer": s.sni = v; break;
                case "fp": s.fp = v; break;
                case "pbk": s.pbk = v; break;
                case "sid": s.sid = v; break;
                case "alpn": s.alpn = v; break;
                default: break;
            }
        }
        return s;
    }

    private static ServerConfig parseVmess(String uri) {
        try {
            String b64 = uri.substring("vmess://".length()).trim();
            // 兼容 URL-safe base64
            String json = tryBase64(b64);
            if (json == null) return null;
            JSONObject o = new JSONObject(json);
            ServerConfig s = new ServerConfig();
            s.protocol = "vmess";
            s.name = o.optString("ps", "");
            s.address = o.optString("add", "");
            s.port = o.optInt("port", 443);
            s.id = o.optString("id", "");
            s.vmessScy = o.optString("scy", "auto");
            String net = o.optString("net", "tcp");
            s.network = net.isEmpty() ? "tcp" : net;
            s.host = o.optString("host", "");
            s.path = o.optString("path", "");
            // tls 字段："" 或 "tls"
            String tls = o.optString("tls", "");
            s.security = "tls".equalsIgnoreCase(tls) ? "tls" : "none";
            if (o.has("sni")) s.sni = o.optString("sni");
            // 部分订阅把 ws 头放在 host 字段（已处理）；grpc 用 path 当 serviceName
            if ("grpc".equals(s.network)) s.serviceName = s.path;
            return s;
        } catch (Exception e) {
            return null;
        }
    }

    private static ServerConfig parseTrojan(String uri) {
        ServerConfig s = new ServerConfig();
        s.protocol = "trojan";
        s.security = "tls";
        String body = uri.substring("trojan://".length());
        int hash = body.indexOf('#');
        if (hash >= 0) {
            s.name = decode(body.substring(hash + 1));
            body = body.substring(0, hash);
        }
        String query = "";
        int q = body.indexOf('?');
        if (q >= 0) {
            query = body.substring(q + 1);
            body = body.substring(0, q);
        }
        int at = body.indexOf('@');
        if (at < 0) return null;
        s.id = decode(body.substring(0, at));
        String hostport = body.substring(at + 1);
        int colon = hostport.lastIndexOf(':');
        if (colon < 0) return null;
        s.address = hostport.substring(0, colon).replaceAll("^\\[|\\]$", "");
        try {
            s.port = Integer.parseInt(hostport.substring(colon + 1));
        } catch (Exception e) {
            return null;
        }
        for (String kv : query.split("&")) {
            int eq = kv.indexOf('=');
            if (eq < 0) continue;
            String k = kv.substring(0, eq);
            String v = decode(kv.substring(eq + 1));
            switch (k) {
                case "sni": case "peer": s.sni = v; break;
                case "fp": s.fp = v; break;
                case "alpn": s.alpn = v; break;
                case "type": s.network = v; break;
                case "path": s.path = v; break;
                case "host": s.host = v; break;
                case "serviceName": s.serviceName = v; break;
                default: break;
            }
        }
        return s;
    }

    private static ServerConfig parseSS(String uri) {
        try {
            ServerConfig s = new ServerConfig();
            s.protocol = "ss";
            String body = uri.substring("ss://".length());
            int hash = body.indexOf('#');
            if (hash >= 0) {
                s.name = decode(body.substring(hash + 1));
                body = body.substring(0, hash);
            }
            String userinfo;
            String hostport;
            int at = body.indexOf('@');
            if (at >= 0) {
                userinfo = body.substring(0, at);
                hostport = body.substring(at + 1);
            } else {
                // 整段 base64：method:password@host:port 或 method:password（host 在外部）
                String decoded = tryBase64Str(body);
                if (decoded == null || !decoded.contains("@")) return null;
                int split = decoded.lastIndexOf('@');
                userinfo = decoded.substring(0, split);
                hostport = decoded.substring(split + 1);
            }
            // userinfo 可能是 base64(method:password)
            if (userinfo.contains(":") == false) {
                String decoded = tryBase64Str(userinfo);
                if (decoded != null && decoded.contains(":")) userinfo = decoded;
            }
            int ci = userinfo.indexOf(':');
            if (ci < 0) return null;
            s.ssMethod = userinfo.substring(0, ci);
            s.id = userinfo.substring(ci + 1);
            if (!hostport.isEmpty()) {
                int colon = hostport.lastIndexOf(':');
                if (colon < 0) return null;
                s.address = hostport.substring(0, colon).replaceAll("^\\[|\\]$", "");
                s.port = Integer.parseInt(hostport.substring(colon + 1));
            }
            return s;
        } catch (Exception e) {
            return null;
        }
    }

    private static String tryBase64Str(String s) {
        return tryBase64(s);
    }

    private static String tryBase64(String s) {
        // 去掉空白后尝试解码
        String t = s.trim();
        try {
            byte[] raw = Base64.decode(t, Base64.DEFAULT);
            return new String(raw, StandardCharsets.UTF_8);
        } catch (Exception e) {
            // 也尝试 URL-safe
            try {
                byte[] raw = Base64.decode(t, Base64.URL_SAFE);
                return new String(raw, StandardCharsets.UTF_8);
            } catch (Exception e2) {
                return null;
            }
        }
    }

    private static String fetch(String urlStr) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(12000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0");
            int code = conn.getResponseCode();
            if (code >= 400) return null;
            BufferedReader r = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) {
                sb.append(line).append("\n");
                if (sb.length() > 2 * 1024 * 1024) throw new Exception("订阅超过 2 MB");
            }
            r.close();
            return sb.toString();
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
