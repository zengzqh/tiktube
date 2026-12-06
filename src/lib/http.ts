import { Capacitor, CapacitorHttp } from "@capacitor/core";

/**
 * 网络层（国际网络/代理直连极速版）：
 *  - 在 Android APK 内使用 CapacitorHttp 原生直连官网电脑网页版（无跨域限制，设置快速连接/读取超时防止挂起）
 *  - 在 Node 自检脚本（selftest）内直连请求并完整保留 Cookie 会话头
 *  - 对并发相同 URL 请求自动去重复用（In-flight Dedup），所有响应与会话 Cookie 仅驻留内存
 */

export const isNative = (() => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
})();

const isNode = typeof process !== "undefined" && !!(process as any).versions?.node && typeof window === "undefined";

// 伪装成电脑版 Chrome，这样拿到的就是"电脑网页版"
export const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const lang = { hl: "zh-CN", gl: "US" };

const DEFAULT_TIMEOUT_MS = 6500;

function withTimeout<T>(p: Promise<T>, ms: number, label = "timeout"): Promise<T> {
  if (!ms || ms <= 0) return p;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function fetchTimed(url: string, init?: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  if (typeof AbortController === "undefined") {
    return withTimeout(fetch(url, init), timeoutMs);
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function nativeHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    "User-Agent": DESKTOP_UA,
    "Accept-Language": `${lang.hl},zh;q=0.9,en-US;q=0.8,en;q=0.7`,
    Cookie: "CONSENT=YES+1; SOCS=CAI",
    ...extra,
  };
}

const PROXIES = [
  (u: string) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
  (u: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
];

function asText(d: unknown): string {
  if (d === null || d === undefined) return "";
  return typeof d === "string" ? d : JSON.stringify(d);
}

export function parseSetCookieHeader(raw: string | string[] | undefined): Array<[string, string]> {
  if (!raw) return [];
  const chunks = Array.isArray(raw)
    ? raw
    : raw.split(/,\s*(?=[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/);
  const out: Array<[string, string]> = [];
  const skip = new Set(["path", "domain", "expires", "max-age", "samesite", "secure", "httponly", "priority"]);
  for (const entry of chunks) {
    const first = entry.split(";", 1)[0];
    const eq = first.indexOf("=");
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const val = first.slice(eq + 1).trim();
    if (!name || skip.has(name.toLowerCase())) continue;
    out.push([name, val]);
  }
  return out;
}

async function webFetch(url: string, init?: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
  try {
    const r = await fetchTimed(url, init, timeoutMs);
    if (r.ok) return await r.text();
  } catch {
    /* 跨域失败，尝试预览代理 */
  }
  if (isNode || (init?.method && init.method !== "GET")) throw new Error("blocked");
  for (const p of PROXIES) {
    try {
      const r = await fetchTimed(p(url), undefined, Math.min(timeoutMs, 4500));
      if (r.ok) {
        const t = await r.text();
        if (t.length > 80) return t;
      }
    } catch {
      /* next */
    }
  }
  throw new Error("network");
}

const mem = new Map<string, { t: number; v: string }>();
const inflightGet = new Map<string, Promise<string>>();
const MEM_MAX = 90; // 内存缓存条数上限，兼顾极速秒开与低内存占用
const TTL = 15 * 60 * 1000;
const clearHooks = new Set<() => void>();

export function onClearMemoryCache(fn: () => void) {
  clearHooks.add(fn);
}

function remember(k: string, v: string) {
  if (mem.has(k)) mem.delete(k);
  if (mem.size >= MEM_MAX) {
    const first = mem.keys().next().value;
    if (first !== undefined) mem.delete(first);
  }
  mem.set(k, { t: Date.now(), v });
}

export function clearMemoryCache() {
  mem.clear();
  inflightGet.clear();
  clearHooks.forEach((fn) => {
    try {
      fn();
    } catch {
      /* ignore */
    }
  });
  try {
    (window as any).LiteTTBridge?.clear?.();
  } catch {
    /* ignore */
  }
}

export interface RawHttpResponse {
  status: number;
  text: string;
  headers: Record<string, string>;
  setCookies: Array<[string, string]>;
}

/**
 * 底层直连请求（保留响应头与 Set-Cookie，带严格超时控制防止代理慢节点卡死）
 */
export async function requestRaw(opts: {
  url: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
}): Promise<RawHttpResponse> {
  const method = opts.method ?? "GET";
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const connectTimeout = Math.min(timeoutMs, 4500);

  if (isNative) {
    const headers = nativeHeaders(opts.headers);
    const call =
      method === "POST"
        ? CapacitorHttp.post({
            url: opts.url,
            headers,
            data: opts.body,
            responseType: "text",
            shouldEncodeUrlParams: false,
            connectTimeout,
            readTimeout: timeoutMs,
          })
        : CapacitorHttp.get({
            url: opts.url,
            headers,
            responseType: "text",
            shouldEncodeUrlParams: false,
            connectTimeout,
            readTimeout: timeoutMs,
          });
    const res = await withTimeout(call, timeoutMs + 800, "native http timeout");
    const normHeaders: Record<string, string> = {};
    let rawSetCookie: string | undefined;
    for (const [k, v] of Object.entries(res.headers || {})) {
      const lk = k.toLowerCase();
      normHeaders[lk] = String(v);
      if (lk === "set-cookie") rawSetCookie = rawSetCookie ? `${rawSetCookie}, ${v}` : String(v);
    }
    return {
      status: res.status,
      text: asText(res.data),
      headers: normHeaders,
      setCookies: parseSetCookieHeader(rawSetCookie),
    };
  }

  if (isNode) {
    const headers = nativeHeaders(opts.headers);
    const r = await fetchTimed(
      opts.url,
      {
        method,
        headers,
        body: opts.body !== undefined ? (typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body)) : undefined,
        redirect: "follow",
      },
      timeoutMs
    );
    const text = await r.text();
    const normHeaders: Record<string, string> = {};
    r.headers.forEach((v, k) => {
      normHeaders[k.toLowerCase()] = v;
    });
    const scList = typeof (r.headers as any).getSetCookie === "function" ? (r.headers as any).getSetCookie() : normHeaders["set-cookie"];
    return {
      status: r.status,
      text,
      headers: normHeaders,
      setCookies: parseSetCookieHeader(scList),
    };
  }

  const text = await webFetch(
    opts.url,
    {
      method,
      headers: opts.body !== undefined ? { "Content-Type": "application/json", ...(opts.headers || {}) } : opts.headers,
      body: opts.body !== undefined ? (typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body)) : undefined,
    },
    timeoutMs
  );
  return { status: 200, text, headers: {}, setCookies: [] };
}

export async function getText(url: string, extraHeaders?: Record<string, string>, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
  const cacheKey = extraHeaders ? `${url}::${JSON.stringify(extraHeaders)}` : url;
  const hit = mem.get(cacheKey);
  if (hit && Date.now() - hit.t < TTL) return hit.v;

  const pending = inflightGet.get(cacheKey);
  if (pending) return pending;

  const job = (async () => {
    let text: string;
    if (isNative || isNode) {
      const res = await requestRaw({ url, method: "GET", headers: extraHeaders, timeoutMs });
      if (res.status >= 400) throw new Error("HTTP " + res.status);
      text = res.text;
    } else {
      text = await webFetch(url, undefined, timeoutMs);
    }
    remember(cacheKey, text);
    return text;
  })().finally(() => {
    inflightGet.delete(cacheKey);
  });

  inflightGet.set(cacheKey, job);
  return job;
}

export async function postJson(url: string, body: unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<any> {
  let text: string;
  if (isNative || isNode) {
    const res = await requestRaw({
      url,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://www.youtube.com",
        Referer: "https://www.youtube.com/",
      },
      body,
      timeoutMs,
    });
    if (res.status >= 400) throw new Error("HTTP " + res.status);
    text = res.text;
  } else {
    text = await webFetch(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      timeoutMs
    );
  }
  return JSON.parse(text);
}

export async function getJson(url: string, extraHeaders?: Record<string, string>, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<any> {
  return JSON.parse(await getText(url, extraHeaders, timeoutMs));
}

// ── Android 预热离屏桌面版 WebView 桥接调用 ───────────────────────────────────
let bridgeSeq = 1;
const bridgeWaiters = new Map<string, (payload: string) => void>();

if (typeof window !== "undefined") {
  (window as any).__onLiteTTBridge = (reqId: string, payload: string) => {
    const fn = bridgeWaiters.get(reqId);
    if (fn) {
      bridgeWaiters.delete(reqId);
      fn(payload || "");
    }
  };
}

export function hasNativeTTBridge(): boolean {
  return typeof window !== "undefined" && typeof (window as any).LiteTTBridge?.search === "function";
}

export function warmNativeTTBridge(): void {
  try {
    (window as any).LiteTTBridge?.warm?.();
  } catch {
    /* ignore */
  }
}

export function nativeTTBridgeFetchJson(apiUrl: string, timeoutMs = 4800): Promise<string> {
  if (typeof window === "undefined" || typeof (window as any).LiteTTBridge?.fetchJson !== "function") {
    return Promise.resolve("");
  }
  const reqId = `ttf_${Date.now()}_${bridgeSeq++}`;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      if (bridgeWaiters.has(reqId)) {
        bridgeWaiters.delete(reqId);
        resolve("");
      }
    }, timeoutMs);
    bridgeWaiters.set(reqId, (payload) => {
      window.clearTimeout(timer);
      resolve(payload);
    });
    try {
      (window as any).LiteTTBridge.fetchJson(reqId, apiUrl);
    } catch {
      window.clearTimeout(timer);
      bridgeWaiters.delete(reqId);
      resolve("");
    }
  });
}

export function nativeTTBridgeSearch(pageUrl: string, apiHint = "/api/search/", timeoutMs = 6000): Promise<string> {
  if (!hasNativeTTBridge()) return Promise.resolve("");
  const reqId = `tt_${Date.now()}_${bridgeSeq++}`;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      if (bridgeWaiters.has(reqId)) {
        bridgeWaiters.delete(reqId);
        resolve("");
      }
    }, timeoutMs);
    bridgeWaiters.set(reqId, (payload) => {
      window.clearTimeout(timer);
      resolve(payload);
    });
    try {
      (window as any).LiteTTBridge.search(reqId, pageUrl, apiHint);
    } catch {
      window.clearTimeout(timer);
      bridgeWaiters.delete(reqId);
      resolve("");
    }
  });
}
