import { getText, isNative, nativeBridgeCall, setVlessRoutingActive } from "./http";

export interface VlessNode {
  id: string;
  name: string;
  uuid: string;
  host: string;
  port: number;
  network: string;   // tcp | ws | grpc | ...
  security: string;  // none | tls | reality
  sni?: string;
  wsHost?: string;
  wsPath?: string;
  alpn?: string;
  allowInsecure?: boolean;
  unsupportedReason?: string;
  latencyMs?: number;
}

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

function checkSupport(network: string, security: string): string | undefined {
  const n = network.toLowerCase();
  const s = security.toLowerCase();
  if (s === "reality") return "暂不支持 Reality（轻量内核支持 TCP/WS + TLS）";
  if (s !== "none" && s !== "tls") return `不支持的传输安全层: ${security}`;
  if (n !== "tcp" && n !== "ws" && n !== "raw") return `暂不支持传输协议: ${network}`;
  return undefined;
}

function stableNodeId(uuid: string, host: string, port: number, network: string, wsPath: string): string {
  const raw = `${uuid.toLowerCase()}|${host.toLowerCase()}|${port}|${network}|${wsPath}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `vl_${(h >>> 0).toString(36)}`;
}

export function parseVlessUri(rawUri: string): VlessNode | null {
  const trimmed = rawUri.trim();
  if (!/^vless:\/\//i.test(trimmed)) return null;
  try {
    // Replace scheme with https:// for reliable URL parsing while preserving fragment/query
    const normalized = "https://" + trimmed.slice("vless://".length);
    const u = new URL(normalized);
    const uuid = decodeURIComponent(u.username || "").trim();
    const host = (u.hostname || "").replace(/^\[|\]$/g, "").trim();
    const port = u.port ? Number(u.port) : 443;
    if (!UUID_RE.test(uuid) || !host || !Number.isInteger(port) || port <= 0 || port > 65535) {
      return null;
    }

    const q = u.searchParams;
    const rawNet = (q.get("type") || "tcp").toLowerCase();
    const network = rawNet === "raw" ? "tcp" : rawNet;
    const security = (q.get("security") || "none").toLowerCase();
    const sni = (q.get("sni") || q.get("peer") || "").trim();
    const wsHost = (q.get("host") || "").trim();
    const wsPath = decodeURIComponent((q.get("path") || "/").trim()) || "/";
    const alpn = (q.get("alpn") || "").trim();
    const allowInsecure = q.get("allowInsecure") === "1" || q.get("insecure") === "1" || q.get("allowInsecure") === "true";

    let remark = "";
    if (u.hash && u.hash.length > 1) {
      try {
        remark = decodeURIComponent(u.hash.slice(1)).trim();
      } catch {
        remark = u.hash.slice(1).trim();
      }
    }
    const name = remark || `${host}:${port}`;
    const unsupportedReason = checkSupport(network, security);

    return {
      id: stableNodeId(uuid, host, port, network, wsPath),
      name: name.slice(0, 80),
      uuid,
      host,
      port,
      network,
      security,
      sni: sni || undefined,
      wsHost: wsHost || undefined,
      wsPath: network === "ws" ? wsPath : undefined,
      alpn: alpn || undefined,
      allowInsecure: allowInsecure || undefined,
      unsupportedReason,
    };
  } catch {
    return null;
  }
}

function tryDecodeBase64(text: string): string {
  const compact = text.replace(/\s+/g, "");
  if (!compact || compact.includes("://") || compact.includes("proxies:")) return "";
  if (!/^[A-Za-z0-9+/_=-]{12,}$/.test(compact)) return "";
  try {
    let std = compact.replace(/-/g, "+").replace(/_/g, "/");
    while (std.length % 4 !== 0) std += "=";
    if (typeof atob === "function") {
      const bin = atob(std);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }
    return Buffer.from(std, "base64").toString("utf8");
  } catch {
    return "";
  }
}

function stripYamlQuotes(v: string): string {
  const t = v.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).trim();
  }
  return t;
}

/** Lightweight parser for Clash/Mihomo YAML `proxies:` items where `type: vless` */
function parseClashYamlVless(raw: string): VlessNode[] {
  if (!/\btype\s*:\s*["']?vless["']?/i.test(raw)) return [];
  const out: VlessNode[] = [];
  const lines = raw.split(/\r?\n/);
  let cur: Record<string, string> | null = null;
  let inWsOpts = false;
  let inRealityOpts = false;

  const flush = () => {
    if (!cur) return;
    if ((cur.type || "").toLowerCase() === "vless" && cur.server && cur.uuid) {
      const port = Number(cur.port || 443);
      if (UUID_RE.test(cur.uuid) && Number.isInteger(port) && port > 0 && port <= 65535) {
        const net = (cur.network || "tcp").toLowerCase();
        const network = net === "raw" ? "tcp" : net;
        const security = cur.hasReality ? "reality" : cur.tls === "true" ? "tls" : "none";
        const wsPath = cur.wsPath || "/";
        const node: VlessNode = {
          id: stableNodeId(cur.uuid, cur.server, port, network, wsPath),
          name: (cur.name || `${cur.server}:${port}`).slice(0, 80),
          uuid: cur.uuid,
          host: cur.server,
          port,
          network,
          security,
          sni: cur.servername || cur.sni || undefined,
          wsHost: cur.wsHost || undefined,
          wsPath: network === "ws" ? wsPath : undefined,
          alpn: cur.alpn || undefined,
          allowInsecure: cur.skipCert === "true" || undefined,
          unsupportedReason: checkSupport(network, security),
        };
        out.push(node);
      }
    }
    cur = null;
    inWsOpts = false;
    inRealityOpts = false;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // Inline JSON-like Clash item: - { name: ..., type: vless, ... }
    if (/^-\s*\{/.test(trimmed) && /\btype\s*:\s*["']?vless["']?/i.test(trimmed)) {
      flush();
      const getField = (k: string) => {
        const m = trimmed.match(new RegExp(`(?:^|[,{])\\s*${k}\\s*:\\s*("[^"]*"|'[^']*'|[^,}]+)`));
        return m ? stripYamlQuotes(m[1]) : "";
      };
      const uuid = getField("uuid");
      const server = getField("server");
      const port = Number(getField("port") || 443);
      if (UUID_RE.test(uuid) && server && Number.isInteger(port) && port > 0 && port <= 65535) {
        const network = (getField("network") || "tcp").toLowerCase();
        const hasReality = /reality-opts\s*:/.test(trimmed);
        const security = hasReality ? "reality" : getField("tls") === "true" ? "tls" : "none";
        const wsPath = getField("path") || "/";
        out.push({
          id: stableNodeId(uuid, server, port, network, wsPath),
          name: (getField("name") || `${server}:${port}`).slice(0, 80),
          uuid,
          host: server,
          port,
          network,
          security,
          sni: getField("servername") || getField("sni") || undefined,
          wsHost: getField("Host") || undefined,
          wsPath: network === "ws" ? wsPath : undefined,
          allowInsecure: getField("skip-cert-verify") === "true" || undefined,
          unsupportedReason: checkSupport(network, security),
        });
      }
      continue;
    }

    const itemStart = line.match(/^\s*-\s+([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (itemStart) {
      flush();
      cur = { [itemStart[1]]: stripYamlQuotes(itemStart[2]) };
      continue;
    }
    if (!cur) continue;
    if (/^[a-zA-Z0-9_-]+\s*:/.test(line)) {
      flush();
      continue;
    }

    const kv = trimmed.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    const val = stripYamlQuotes(kv[2]);
    if (key === "ws-opts") { inWsOpts = true; inRealityOpts = false; continue; }
    if (key === "reality-opts") { inRealityOpts = true; inWsOpts = false; cur.hasReality = "1"; continue; }
    if (key === "grpc-opts" || key === "h2-opts" || key === "http-opts") { inWsOpts = false; inRealityOpts = false; continue; }

    if (inWsOpts) {
      if (key === "path") cur.wsPath = val;
      else if (key === "Host" || key === "host") cur.wsHost = val;
    } else if (!inRealityOpts) {
      if (key === "skip-cert-verify") cur.skipCert = val.toLowerCase();
      else cur[key] = val;
    }
  }
  flush();
  return out;
}

export function parseSubscriptionText(raw: string): VlessNode[] {
  const input = (raw || "").trim();
  if (!input) return [];

  const decoded = tryDecodeBase64(input);
  const candidate = decoded || input;

  const nodes: VlessNode[] = [];
  const seen = new Set<string>();
  const push = (n: VlessNode | null) => {
    if (!n || seen.has(n.id)) return;
    seen.add(n.id);
    nodes.push(n);
  };

  for (const line of candidate.split(/[\r\n]+/)) {
    const t = line.trim();
    if (/^vless:\/\//i.test(t)) {
      push(parseVlessUri(t));
    }
  }

  if (nodes.length === 0) {
    for (const n of parseClashYamlVless(candidate)) {
      push(n);
    }
  }

  return nodes;
}

export async function fetchSubscription(url: string): Promise<VlessNode[]> {
  const clean = url.trim();
  if (!/^https?:\/\//i.test(clean)) {
    throw new Error("订阅链接必须以 http:// 或 https:// 开头");
  }
  let text = "";
  if (isNative && typeof window !== "undefined" && typeof (window as any).LiteTTBridge?.nativeHttpRequest === "function") {
    const headers = JSON.stringify({ "User-Agent": "clash-verge/v1.7.7 v2rayN/6.0" });
    // Try direct first so fetching subscription doesn't fail if current proxy node is down, then fallback via proxy
    let raw = await nativeBridgeCall(
      "sub",
      (reqId) => (window as any).LiteTTBridge.nativeHttpRequest(reqId, clean, "GET", headers, "", 10000, false),
      11500
    );
    let parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || parsed.error || Number(parsed.status) >= 400 || !parsed.text) {
      raw = await nativeBridgeCall(
        "subp",
        (reqId) => (window as any).LiteTTBridge.nativeHttpRequest(reqId, clean, "GET", headers, "", 10000, true),
        11500
      );
      parsed = raw ? JSON.parse(raw) : null;
    }
    if (!parsed || parsed.error) throw new Error(parsed?.error || "拉取订阅失败");
    if (Number(parsed.status) >= 400) throw new Error(`订阅服务器返回 HTTP ${parsed.status}`);
    text = String(parsed.text || "");
  } else {
    text = await getText(clean, undefined, 9000);
  }
  const nodes = parseSubscriptionText(text);
  if (nodes.length === 0) {
    throw new Error("订阅内容中未找到可用的 vless:// 节点");
  }
  return nodes;
}

export function applyVlessToNative(enabled: boolean, node?: VlessNode): void {
  const active = Boolean(enabled && node && !node.unsupportedReason);
  setVlessRoutingActive(active);
  if (typeof window === "undefined") return;
  try {
    const bridge = (window as any).LiteTTBridge;
    if (typeof bridge?.setVlessProxy === "function") {
      bridge.setVlessProxy(active, active && node ? JSON.stringify(node) : "");
    }
  } catch {
    /* ignore */
  }
}

export async function testVlessNode(node: VlessNode): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  if (node.unsupportedReason) {
    return { ok: false, error: node.unsupportedReason };
  }
  if (!isNative || typeof window === "undefined" || typeof (window as any).LiteTTBridge?.testVlessNode !== "function") {
    return { ok: false, error: "浏览器预览无法直连 VLESS TCP/TLS，请在 Android TV 端测速" };
  }
  const raw = await nativeBridgeCall(
    "vtest",
    (reqId) => (window as any).LiteTTBridge.testVlessNode(reqId, JSON.stringify(node)),
    7500
  );
  if (!raw) return { ok: false, error: "测速超时" };
  try {
    return JSON.parse(raw);
  } catch {
    return { ok: false, error: "测速结果解析失败" };
  }
}

export interface QrPushInfo {
  ok: boolean;
  url?: string;
  lanIp?: string;
  port?: number;
  token?: string;
  error?: string;
}

export function startQrPushServer(): QrPushInfo {
  if (typeof window === "undefined") return { ok: false, error: "unavailable" };
  try {
    const bridge = (window as any).LiteTTBridge;
    if (typeof bridge?.startQrPush === "function") {
      return JSON.parse(bridge.startQrPush() || "{}");
    }
  } catch {
    /* ignore */
  }
  return {
    ok: false,
    error: "当前为网页预览模式，扫码推送局域网服务器仅在 Android TV 客户端中可用；您仍可直接在下方输入订阅链接或 vless:// 节点。",
  };
}

export function stopQrPushServer(): void {
  if (typeof window === "undefined") return;
  try {
    (window as any).LiteTTBridge?.stopQrPush?.();
  } catch {
    /* ignore */
  }
}

export function onQrPushReceived(handler: (payload: string) => void): () => void {
  if (typeof window === "undefined") return () => {};
  (window as any).__onLiteVlessPush = (payload: string) => {
    if (payload) handler(payload);
  };
  return () => {
    if ((window as any).__onLiteVlessPush) {
      delete (window as any).__onLiteVlessPush;
    }
  };
}
