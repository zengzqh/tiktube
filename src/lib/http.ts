import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { autoStart, isProxyActive, proxySupported, platformHttpGet, platformHttpPost } from "./proxy";

/**
 * 网络层：
 *  - 在 Android APK 内使用 CapacitorHttp（原生请求，无跨域限制，可直接抓取电脑网页版 HTML）
 *  - 在普通浏览器预览时：先直连，失败再尝试公共 CORS 代理（仅用于预览）
 * 所有响应只存在内存里，不写入磁盘。
 */

export const isNative = (() => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
})();

// 伪装成电脑版 Chrome，这样拿到的就是"电脑网页版"
const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export const lang = { hl: "zh-CN", gl: "US" };

function nativeHeaders(extra?: Record<string, string>) {
  return {
    "User-Agent": DESKTOP_UA,
    "Accept-Language": `${lang.hl},zh;q=0.9,en;q=0.8`,
    Cookie: "CONSENT=YES+1; SOCS=CAI",
    ...extra,
  };
}

const PROXIES = [
  (u: string) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
  (u: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
];

function asText(d: unknown): string {
  return typeof d === "string" ? d : JSON.stringify(d);
}

async function webFetch(url: string, init?: RequestInit): Promise<string> {
  try {
    const r = await fetch(url, init);
    if (r.ok) return await r.text();
  } catch {
    /* 跨域失败，尝试代理 */
  }
  if (init?.method && init.method !== "GET") throw new Error("blocked");
  for (const p of PROXIES) {
    try {
      const r = await fetch(p(url));
      if (r.ok) {
        const t = await r.text();
        if (t.length > 200) return t;
      }
    } catch {
      /* next */
    }
  }
  throw new Error("network");
}

const mem = new Map<string, { t: number; v: string }>();
const MEM_MAX = 40; // 内存缓存条数上限，防止膨胀
const TTL = 10 * 60 * 1000;

function remember(k: string, v: string) {
  if (mem.size >= MEM_MAX) {
    const first = mem.keys().next().value;
    if (first !== undefined) mem.delete(first);
  }
  mem.set(k, { t: Date.now(), v });
}

export function clearMemoryCache() {
  mem.clear();
}

export async function getText(url: string): Promise<string> {
  await autoStart();
  const hit = mem.get(url);
  if (hit && Date.now() - hit.t < TTL) return hit.v;
  let text: string;
  if (isNative) {
    if (isProxyActive() && proxySupported()) {
      text = await platformHttpGet(url, nativeHeaders());
    } else {
      const res = await CapacitorHttp.get({ url, headers: nativeHeaders(), responseType: "text" });
      if (res.status >= 400) throw new Error("HTTP " + res.status);
      text = asText(res.data);
    }
  } else if (proxySupported()) {
    // 电脑版（Electron）：通过主进程代理内核转发，避免浏览器跨域限制
    text = await platformHttpGet(url, nativeHeaders());
  } else {
    text = await webFetch(url);
  }
  remember(url, text);
  return text;
}

export async function postJson(url: string, body: unknown): Promise<any> {
  await autoStart();
  let text: string;
  const ytHeaders = nativeHeaders({
    "Content-Type": "application/json",
    Origin: "https://www.youtube.com",
    Referer: "https://www.youtube.com/",
  });
  if (isNative) {
    if (isProxyActive() && proxySupported()) {
      text = await platformHttpPost(url, ytHeaders, body);
    } else {
      const res = await CapacitorHttp.post({ url, headers: ytHeaders, data: body });
      if (res.status >= 400) throw new Error("HTTP " + res.status);
      text = asText(res.data);
    }
  } else if (proxySupported()) {
    text = await platformHttpPost(url, ytHeaders, body);
  } else {
    text = await webFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  return JSON.parse(text);
}

export async function getJson(url: string): Promise<any> {
  return JSON.parse(await getText(url));
}
