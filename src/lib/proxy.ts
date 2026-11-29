import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * 网络代理模块（VLESS / VMess / Trojan / SS）
 * --------------------------------------------------
 * 把"翻墙"能力做成跨平台统一接口，让网页 UI（设置页）无需关心底层：
 *   - 安卓 APK：通过 LiteProxy 原生插件驱动 Xray-core（本地进程 + WebView 代理）
 *   - 电脑版（Electron）：通过 window.liteProxy 桥接，由主进程驱动 Xray-core
 *   - 普通浏览器预览：不支持内置代理（会提示去用 APK / 电脑版）
 *
 * 订阅（subscription）既可以是单条 vless://... 链接，也可以是订阅地址
 * （内容为 base64 或纯文本，内部是一行行的节点链接）。应用会自动解析并连接。
 */

export interface ProxyPrefs {
  enabled: boolean; // 上次连接状态；是否启动自动连接由 autoConnect 单独决定
  subscription: string; // 订阅链接或单条节点链接
  autoConnect: boolean; // 打开应用自动连接
}

export interface ProxyStatus {
  supported: boolean; // 当前平台是否支持内置代理
  running: boolean; // 代理内核是否在运行
  servers: number; // 解析出的节点数量
  error?: string; // 最近一次错误信息
  subscription?: string;
}

export interface ProxyPlatformApi {
  setSubscription?(arg: { subscription: string; autoConnect: boolean }): Promise<unknown>;
  start?(): Promise<unknown>;
  stop?(): Promise<unknown>;
  getStatus?(): Promise<unknown>;
  httpGet?(arg: { url: string; headers?: Record<string, string> }): Promise<{ data: string } | string>;
  httpPost?(arg: { url: string; headers?: Record<string, string>; data?: unknown }): Promise<{ data: string } | string>;
}

const PREF_KEY = "liteview.proxy.v1";

// 安卓原生插件（CI 构建时打包进 APK）
const LiteProxy = registerPlugin<ProxyPlatformApi>("LiteProxy");

function desktopApi(): ProxyPlatformApi | null {
  const w = window as unknown as { liteProxy?: ProxyPlatformApi };
  if (w.liteProxy && typeof w.liteProxy.httpGet === "function") return w.liteProxy;
  return null;
}

/** 返回当前可用的底层代理实现，没有则返回 null */
export function platformApi(): ProxyPlatformApi | null {
  // 安卓原生：使用打包进 APK 的 LiteProxy 插件
  if (Capacitor.isNativePlatform()) {
    return Capacitor.isPluginAvailable("LiteProxy") ? LiteProxy : null;
  }
  // 电脑版（Electron）：使用主进程通过 window.liteProxy 暴露的桥接
  return desktopApi();
}

/** 当前运行环境是否支持内置代理（APK 或电脑版） */
export function proxySupported(): boolean {
  return platformApi() !== null;
}

let proxyActive = false;
export function isProxyActive(): boolean {
  return proxyActive;
}
export function setProxyActive(v: boolean): void {
  proxyActive = v;
}

export function getProxyPrefs(): ProxyPrefs {
  const def: ProxyPrefs = { enabled: false, subscription: "", autoConnect: true };
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw) return { ...def, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return def;
}

export function setProxyPrefs(p: ProxyPrefs): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

function normalize(raw: unknown): ProxyStatus {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    supported: true,
    running: !!o.running,
    servers: typeof o.servers === "number" ? o.servers : 0,
    error: typeof o.error === "string" ? o.error : undefined,
    subscription: typeof o.subscription === "string" ? o.subscription : undefined,
  };
}

/** 保存订阅并（重新）连接 */
export async function connect(): Promise<ProxyStatus> {
  const api = platformApi();
  if (!api) throw new Error("当前环境不支持内置代理，请使用 APK 或电脑版");
  const p = getProxyPrefs();
  if (!p.subscription.trim()) throw new Error("请先在设置里填写订阅链接");
  if (api.setSubscription) await api.setSubscription({ subscription: p.subscription, autoConnect: p.autoConnect });
  const st = (api.start ? await api.start() : {}) as unknown;
  const status = normalize(st);
  proxyActive = !!status.running;
  setProxyPrefs({ ...p, enabled: proxyActive });
  return status;
}

export async function disconnect(): Promise<void> {
  const api = platformApi();
  if (api?.stop) await api.stop();
  proxyActive = false;
  const p = getProxyPrefs();
  setProxyPrefs({ ...p, enabled: false });
}

export async function getStatus(): Promise<ProxyStatus> {
  const api = platformApi();
  if (!api) return { supported: false, running: false, servers: 0 };
  try {
    const status = normalize(await (api.getStatus ? api.getStatus() : {}));
    proxyActive = status.running;
    return status;
  } catch {
    return { supported: true, running: false, servers: 0 };
  }
}

let startup: Promise<void> | undefined;
/** 统一的启动屏障：请求等待自动连接完成，避免启动期间误走直连。 */
export function autoStart(): Promise<void> {
  if (startup) return startup;
  startup = (async () => {
    const p = getProxyPrefs();
    if (!p.autoConnect || !p.subscription.trim() || !proxySupported()) return;
    try {
      await connect();
    } catch (error) {
      proxyActive = false;
      console.warn("[proxy] 自动连接失败，请在设置中检查节点", error);
    }
  })();
  return startup;
}

/** 供 http.ts 使用：通过代理内核发原生 GET 请求 */
export async function platformHttpGet(url: string, headers: Record<string, string>): Promise<string> {
  const api = platformApi();
  if (!api?.httpGet) throw new Error("代理 HTTP 不可用");
  const res = await api.httpGet({ url, headers });
  if (typeof res === "string") return res;
  return res?.data ?? "";
}

/** 供 http.ts 使用：通过代理内核发原生 POST 请求 */
export async function platformHttpPost(url: string, headers: Record<string, string>, data: unknown): Promise<string> {
  const api = platformApi();
  if (!api?.httpPost) throw new Error("代理 HTTP 不可用");
  const res = await api.httpPost({ url, headers, data });
  if (typeof res === "string") return res;
  return res?.data ?? "";
}
