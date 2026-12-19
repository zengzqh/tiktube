import {
  DESKTOP_UA,
  getJson,
  getNativeStreamPort,
  getText,
  hasNativeTTBridge,
  isNative,
  lang,
  nativeTTBridgeFetchJson,
  nativeTTBridgeResolveVideo,
  nativeTTBridgeSearch,
  onClearMemoryCache,
  requestRaw,
  warmNativeTTBridge,
} from "./http";
import { signTikTokQuery } from "./tiktokSign";
import { CATS, catById } from "./cats";
import { pickCategory } from "./store";
import { pick, shuffle } from "./format";
import { DEMO_TT } from "./demo";

/**
 * TikTok 电脑网页版极速数据与搜索引擎（国际网络直连 www.tiktok.com，免登录，仅驻留内存）：
 *  - 极速会话：单轮并行轻量握手（免下载 MB 级网页 HTML）+ 自适应熔断器
 *  - 双路竞速：预热离屏桌面版 WebView 同源 fetchJson 与签名原生 HTTP 并行竞速，先到先得
 *  - 流式渐进返回（onPartial）：首个数据源到达即刻渲染，后台无感补全与预解析免 Cookie MP4 直链
 */

export interface TTVideo {
  id: string;
  author: string;
  nick?: string;
  avatar?: string;
  verified?: boolean;
  desc: string;
  cover?: string;
  play?: string;
  /** 按 H.264 优先与高码率排序的电脑网页版候选视频流列表 */
  playCandidates?: string[];
  directPlay?: boolean;
  plays?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  collects?: number;
  duration?: number;
  createTime?: number;
  music?: string;
  w?: number;
  h?: number;
  cat?: string;
}

export interface TTUser {
  id: string;
  nick: string;
  avatar?: string;
  bio?: string;
  followers?: number;
  hearts?: number;
  videosCount?: number;
  verified?: boolean;
  secUid?: string;
}

export interface TTCreator {
  user: TTUser;
  videos: TTVideo[];
}

export interface TTHashtag {
  id?: string;
  name: string;
  views?: number;
  videoCount?: number;
  desc?: string;
}

export type TTSearchSort = "0" | "1" | "3"; // 0=综合排序, 1=最多点赞, 3=最新发布
export type TTSearchPublishTime = "0" | "1" | "7" | "30" | "180"; // 0=不限, 1=一天内, 7=一周内, 30=一月内, 180=半年内

export interface TTSearchOptions {
  offset?: string;
  searchId?: string;
  sort?: TTSearchSort;
  publishTime?: TTSearchPublishTime;
  /** 流式回调：最快的数据源一返回即推送局部结果，无需等待最慢请求 */
  onPartial?: (partial: TTSearchResult) => void;
}

export interface TTSearchResult {
  users: TTUser[];
  videos: TTVideo[];
  hashtags: TTHashtag[];
  cursor?: string;
  searchId?: string;
  hasMore?: boolean;
}

const ORIGIN = "https://www.tiktok.com";
const APP_ID = 1988;

const creatorCache = new Map<string, { t: number; v: TTCreator }>();
const creatorInflight = new Map<string, Promise<TTCreator>>();
const videoCache = new Map<string, { t: number; v: TTVideo }>();
const videoInflight = new Map<string, Promise<TTVideo | null>>();
const searchCache = new Map<string, { t: number; v: TTSearchResult }>();
const challengeIdCache = new Map<string, string>();

function setBounded<K, V>(map: Map<K, V>, key: K, val: V, max: number) {
  if (map.has(key)) map.delete(key);
  if (map.size >= max) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
  map.set(key, val);
}

function toNum(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function urlOf(v: any): string | undefined {
  if (!v) return undefined;
  if (typeof v === "string") return v || undefined;
  if (Array.isArray(v)) return v.find((x) => typeof x === "string" && x.length > 0);
  if (Array.isArray(v.url_list)) return v.url_list.find((x: any) => typeof x === "string" && x.length > 0);
  if (Array.isArray(v.urlList)) return v.urlList.find((x: any) => typeof x === "string" && x.length > 0);
  if (Array.isArray(v.UrlList)) return v.UrlList.find((x: any) => typeof x === "string" && x.length > 0);
  if (Array.isArray(v.urls)) return v.urls.find((x: any) => typeof x === "string" && x.length > 0);
  return undefined;
}

function snowflakeHigh32(id: string): number {
  let q = 0;
  let rem = 0;
  for (let i = 0; i < id.length; i++) {
    const cur = rem * 10 + (id.charCodeAt(i) - 48);
    const digit = Math.floor(cur / 4294967296);
    q = q * 10 + digit;
    rem = cur - digit * 4294967296;
  }
  return q;
}

/** 从 TikTok 雪花 ID 高 32 位推算发布时间戳（秒） */
export function ttVideoTimestamp(v: { id: string; createTime?: number }): number | undefined {
  if (v.createTime && v.createTime > 1_400_000_000) return v.createTime;
  if (/^\d{15,22}$/.test(v.id)) {
    const ts = snowflakeHigh32(v.id);
    if (ts > 1_450_000_000 && ts < 4_000_000_000) return ts;
  }
  return undefined;
}

export function formatTTTime(ts?: number): string {
  if (!ts) return "";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}天前`;
  const d = new Date(ts * 1000);
  const now = new Date();
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}-${d.getDate()}`;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function formatTTDuration(sec?: number): string {
  if (!sec || sec <= 0 || !Number.isFinite(sec)) return "";
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

/** 扫描并提取 HTML 中指定 script 标签的 JSON 对象 */
function extractScriptJson(html: string, id: string): any {
  let from = 0;
  while (from < html.length) {
    const at = html.indexOf(id, from);
    if (at === -1) break;
    from = at + id.length;
    const tagEnd = html.indexOf(">", from);
    if (tagEnd === -1) continue;
    const close = html.indexOf("</script>", tagEnd);
    if (close === -1) continue;
    const body = html.slice(tagEnd + 1, close).trim();
    if (body.startsWith("{")) {
      try {
        return JSON.parse(body);
      } catch {
        /* try next */
      }
    }
  }
  const re = new RegExp(`<script[^>]+id=["']${id}["'][^>]*>([\\s\\S]*?)</script>`, "i");
  const m = html.match(re);
  if (!m) throw new Error("no " + id);
  return JSON.parse(m[1]);
}

// ── 电脑网页版极速匿名会话管理（单轮并行握手，不阻塞下载大体积 HTML） ────────────
interface TTSession {
  cookies: Record<string, string>;
  webId: string;
  region: string;
  csrfToken?: string;
  abTestVersions?: string;
  msToken?: string;
  expiresAt: number;
}

let currentSession: TTSession | null = null;
let sessionInflight: Promise<TTSession> | null = null;
let httpApiFailStreak = 0;
let httpApiCircuitUntil = 0;
let ttBridgeHealthy = false;
let warmedOnce = false;

onClearMemoryCache(() => {
  currentSession = null;
  sessionInflight = null;
  httpApiFailStreak = 0;
  httpApiCircuitUntil = 0;
  ttBridgeHealthy = false;
  warmedOnce = false;
  creatorCache.clear();
  creatorInflight.clear();
  videoCache.clear();
  videoInflight.clear();
  searchCache.clear();
  challengeIdCache.clear();
  prewarmedCreators.length = 0;
});

function randomWebId(): string {
  let id = "74";
  for (let i = 0; i < 17; i++) id += String(Math.floor(Math.random() * 10));
  return id;
}

function cookieHeaderOf(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function mergeCookies(jar: Record<string, string>, list: Array<[string, string]>) {
  for (const [k, v] of list) {
    if (k && v) jar[k] = v;
  }
}

async function getTTSession(forceNew = false): Promise<TTSession> {
  const targetRegion = lang.gl || "US";
  if (!forceNew && currentSession && Date.now() < currentSession.expiresAt && currentSession.region === targetRegion) {
    return currentSession;
  }
  if (!forceNew && sessionInflight) return sessionInflight;

  const task = (async (): Promise<TTSession> => {
    const cookies: Record<string, string> = {};
    const region = targetRegion;
    const webId = randomWebId();

    const bootParams = new URLSearchParams({
      aid: String(APP_ID),
      count: "1",
      app_name: "tiktok_web",
      device_platform: "web_pc",
      device_id: webId,
      region,
      priority_region: region,
    });

    // 单轮并行获取 ttwid 与 msToken（仅 KB 级响应，2.5s 快速超时，绝不串行下载 MB 级网页）
    await Promise.allSettled([
      requestRaw({
        url: `${ORIGIN}/ttwid/union/register/`,
        method: "POST",
        timeoutMs: 2500,
        headers: {
          "Content-Type": "application/json",
          Accept: "*/*",
          Origin: ORIGIN,
          Referer: `${ORIGIN}/`,
        },
        body: {
          region,
          aid: APP_ID,
          needFid: false,
          service: "www.tiktok.com",
          migrate_info: { ticket: "", source: "node" },
          cbUrlProtocol: "https",
          union: true,
        },
      }).then((reg) => mergeCookies(cookies, reg.setCookies)),
      requestRaw({
        url: `${ORIGIN}/api/recommend/item_list/?${bootParams.toString()}`,
        method: "GET",
        timeoutMs: 2500,
        headers: {
          Accept: "application/json, text/plain, */*",
          Referer: `${ORIGIN}/`,
          Origin: ORIGIN,
        },
      }).then((boot) => mergeCookies(cookies, boot.setCookies)),
    ]);

    const snap: TTSession = {
      cookies,
      webId,
      region,
      csrfToken: cookies.tt_csrf_token,
      msToken: cookies.msToken,
      expiresAt: Date.now() + 20 * 60 * 1000,
    };
    currentSession = snap;
    return snap;
  })().finally(() => {
    sessionInflight = null;
  });

  sessionInflight = task;
  return task;
}

const prewarmedCreators: { id: string; cat: string }[] = [];

/** 进入启动页或 TikTok 时后台静默预热连接、匿名会话、Android 离屏 WebView 及首批偏好创作者 */
export function warmTikTok(): void {
  warmNativeTTBridge();
  if (warmedOnce) return;
  warmedOnce = true;
  void getTTSession().catch(() => {});
  const ids = CATS.map((c) => c.id);
  for (let i = 0; i < 1; i++) {
    const cat = pickCategory(ids);
    const pool = catById(cat)!.tt.filter((x) => !prewarmedCreators.some((p) => p.id === x));
    if (!pool.length) continue;
    const u = pick(pool);
    prewarmedCreators.push({ id: u, cat });
    void ttCreator(u, cat).catch(() => {});
  }
}

function buildCommonPairs(session: TTSession): Array<[string, string]> {
  const tz = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";
    } catch {
      return "America/New_York";
    }
  })();
  const appLang = lang.hl.startsWith("zh") ? "zh-Hans" : "en";
  return [
    ["aid", String(APP_ID)],
    ["app_name", "tiktok_web"],
    ["app_language", appLang],
    ["device_platform", "web_pc"],
    ["device_id", session.webId],
    ["region", session.region],
    ["priority_region", session.region],
    ["language", appLang],
    ["WebIdLastTime", String(Math.floor(Date.now() / 1000))],
    ["channel", "tiktok_web"],
    ["cookie_enabled", "true"],
    ["os", "windows"],
    ["browser_language", lang.hl || "zh-CN"],
    ["browser_name", "Mozilla"],
    ["browser_online", "true"],
    ["browser_platform", "Win32"],
    ["browser_version", "5.0 (Windows)"],
    ["focus_state", "true"],
    ["is_fullscreen", "false"],
    ["is_page_visible", "true"],
    ["history_len", "3"],
    ["screen_height", "1080"],
    ["screen_width", "1920"],
    ["tz_name", tz],
    ["webcast_language", appLang],
    ["referer", ""],
    ["root_referer", `${ORIGIN}/`],
  ];
}

function parseValidApiEnvelope(text: string): any {
  const trimmed = (text || "").trim();
  if (!trimmed.startsWith("{") || /_wafchallengeid/i.test(trimmed.slice(0, 1200))) {
    throw new Error("tt non-json");
  }
  const data = JSON.parse(trimmed);
  const keys = Object.keys(data);
  const emptyEnvelope = keys.length > 0 && keys.every((k) => k === "status_code" || k === "statusCode" || k === "log_pb");
  if (emptyEnvelope) throw new Error("tt empty envelope");
  return data;
}

async function ttHttpSignedGet(
  path: string,
  query: Record<string, string | number | undefined>,
  opts: { referer?: string; keepEmpty?: string[]; envCode?: number; timeoutMs?: number } = {}
): Promise<any> {
  if (Date.now() < httpApiCircuitUntil) throw new Error("tt circuit open");
  const keep = new Set(opts.keepEmpty || []);
  const session = await getTTSession(false);
  const pairs = buildCommonPairs(session);
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    const s = String(v);
    if (s === "" && !keep.has(k)) continue;
    pairs.push([k, s]);
  }
  const signedQuery = signTikTokQuery(pairs, {
    userAgent: DESKTOP_UA,
    msToken: session.msToken || "",
    envCode: opts.envCode,
  });
  const headers: Record<string, string> = {
    Accept: "application/json, text/plain, */*",
    Origin: ORIGIN,
    Referer: opts.referer || `${ORIGIN}/`,
    "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
  };
  const ck = cookieHeaderOf(session.cookies);
  if (ck) headers.Cookie = ck;
  if (session.csrfToken) headers["x-secsdk-csrf-token"] = session.csrfToken;

  try {
    const res = await requestRaw({
      url: `${ORIGIN}${path}?${signedQuery}`,
      method: "GET",
      headers,
      timeoutMs: opts.timeoutMs ?? 3800,
    });
    if (res.setCookies.length) {
      mergeCookies(session.cookies, res.setCookies);
      if (session.cookies.msToken) session.msToken = session.cookies.msToken;
    }
    if (!res.text || res.status >= 400) throw new Error("tt status " + res.status);
    const data = parseValidApiEnvelope(res.text);
    httpApiFailStreak = 0;
    return data;
  } catch (e) {
    httpApiFailStreak++;
    if (httpApiFailStreak >= 2 && hasNativeTTBridge() && ttBridgeHealthy) {
      // 在 Android 内仅当离屏 WebView 已确认可用时，连续被风控才短暂熔断纯 HTTP 等待
      httpApiCircuitUntil = Date.now() + 3 * 60 * 1000;
    }
    throw e;
  }
}

async function ttBridgeDirectGet(
  path: string,
  query: Record<string, string | number | undefined>,
  keepEmpty: string[] = [],
  timeoutMs = 4200
): Promise<any> {
  if (!hasNativeTTBridge()) throw new Error("no bridge");
  const keep = new Set(keepEmpty);
  const params = new URLSearchParams();
  params.set("aid", String(APP_ID));
  params.set("app_name", "tiktok_web");
  params.set("device_platform", "web_pc");
  params.set("app_language", lang.hl.startsWith("zh") ? "zh-Hans" : "en");
  params.set("region", lang.gl || "US");
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    const s = String(v);
    if (s === "" && !keep.has(k)) continue;
    params.set(k, s);
  }
  const raw = await nativeTTBridgeFetchJson(`${ORIGIN}${path}?${params.toString()}`, timeoutMs);
  if (!raw) throw new Error("empty bridge json");
  const outer = JSON.parse(raw);
  if (outer?.kind === "api" && typeof outer.body === "string") {
    const parsed = parseValidApiEnvelope(outer.body);
    ttBridgeHealthy = true;
    return parsed;
  }
  throw new Error("invalid bridge payload");
}

function raceFirstSuccess<T>(tasks: Promise<T>[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let failed = 0;
    let lastErr: unknown;
    for (const p of tasks) {
      p.then(resolve, (err) => {
        lastErr = err;
        failed++;
        if (failed >= tasks.length) reject(lastErr || new Error("all failed"));
      });
    }
  });
}

/** 双路并行竞速请求电脑网页版 API：预热 WebView 同源 fetch 与签名 HTTP 谁先成功用谁 */
async function ttApiGet(
  path: string,
  query: Record<string, string | number | undefined>,
  opts: { referer?: string; keepEmpty?: string[]; envCode?: number; timeoutMs?: number } = {}
): Promise<any> {
  const racers: Promise<any>[] = [];
  if (hasNativeTTBridge()) {
    racers.push(ttBridgeDirectGet(path, query, opts.keepEmpty, opts.timeoutMs ?? 4200));
  }
  if (Date.now() >= httpApiCircuitUntil || !hasNativeTTBridge()) {
    racers.push(ttHttpSignedGet(path, query, opts));
  }
  if (racers.length === 1) return racers[0];
  return raceFirstSuccess(racers);
}

function allUrlsOf(v: any): string[] {
  if (!v) return [];
  if (typeof v === "string") return v.startsWith("http") ? [v] : [];
  const arr = Array.isArray(v)
    ? v
    : v.UrlList || v.urlList || v.url_list || v.urls;
  if (!Array.isArray(arr)) return [];
  return arr.filter((x: any) => typeof x === "string" && x.startsWith("http"));
}

/**
 * 从 TikTok 电脑网页版 itemStruct.video 提取全部候选播放流：
 *  1) 优先 H.264 编码（避免 Android 硬解不支持 h265_hvc1/bytevc1 报错），同编码按高码率优先
 *  2) 优先排 /aweme/v1/play/ 官方重定向流端点，再排 v16/v19/tiktokcdn 边缘节点
 */
export function collectPlayCandidates(vid: any, it?: any): string[] {
  const h264Urls: string[] = [];
  const otherGearUrls: string[] = [];
  const bitrates = Array.isArray(vid?.bitrateInfo)
    ? [...vid.bitrateInfo]
    : Array.isArray(vid?.bit_rate)
      ? [...vid.bit_rate]
      : [];

  bitrates.sort((a: any, b: any) => (Number(b?.Bitrate ?? b?.bit_rate) || 0) - (Number(a?.Bitrate ?? a?.bit_rate) || 0));
  for (const gear of bitrates) {
    const codec = String(gear?.CodecType ?? gear?.codec_type ?? "").toLowerCase();
    const list = allUrlsOf(gear?.PlayAddr ?? gear?.play_addr);
    if (!list.length) continue;
    if (codec.includes("h264") || codec.includes("avc")) {
      h264Urls.push(...list);
    } else {
      otherGearUrls.push(...list);
    }
  }

  const rawOrdered: string[] = [
    ...h264Urls,
    ...allUrlsOf(vid?.playAddr),
    ...allUrlsOf(vid?.PlayAddrStruct),
    ...allUrlsOf(vid?.play_addr),
    ...allUrlsOf(vid?.downloadAddr),
    ...allUrlsOf(vid?.download_addr),
    ...allUrlsOf(it?.playAddr),
    ...allUrlsOf(it?.video?.urls),
    ...otherGearUrls,
  ];

  const isPlayRedirect = (u: string) => u.includes("tiktok.com/aweme/v1/play/");
  const dedup = new Set<string>();
  for (const u of rawOrdered) {
    if (isPlayRedirect(u)) dedup.add(u);
  }
  for (const u of rawOrdered) {
    if (!isPlayRedirect(u)) dedup.add(u);
  }
  return [...dedup].slice(0, 6);
}

// ── 通用数据映射（兼容驼峰与下划线两种网页版字段格式） ─────────────────────────
export function mapItem(it: any, cat?: string): TTVideo | null {
  if (!it) return null;
  const rawId = it.id ?? it.aweme_id;
  if (!rawId) return null;
  const vid = it.video || {};
  const authorObj = it.author || {};
  const author = authorObj.uniqueId || authorObj.unique_id || it.authorUniqueId || "";
  if (!author && !vid && !it.playAddr) return null;
  const st = it.statsV2 || it.stats || it.statistics || {};
  const cover =
    urlOf(vid.originCover) ||
    urlOf(vid.origin_cover) ||
    urlOf(vid.cover) ||
    urlOf(vid.dynamicCover) ||
    urlOf(vid.dynamic_cover) ||
    it.originCoverUrl ||
    it.coverUrl;
  const playCandidates = collectPlayCandidates(vid, it);
  const play = playCandidates[0] || undefined;
  if (!cover && !play && !it.desc) return null;

  const v: TTVideo = {
    id: String(rawId),
    author: author || "tiktok",
    nick: authorObj.nickname || authorObj.nickName || it.nick || undefined,
    avatar:
      urlOf(authorObj.avatarThumb) ||
      urlOf(authorObj.avatar_thumb) ||
      urlOf(authorObj.avatarMedium) ||
      urlOf(authorObj.avatar_medium) ||
      it.avatar ||
      undefined,
    verified: Boolean(authorObj.verified || authorObj.custom_verify || authorObj.enterprise_verify_reason),
    desc: it.desc || it.contents?.[0]?.desc || "",
    cover,
    play,
    playCandidates: playCandidates.length ? playCandidates : undefined,
    plays: toNum(st.playCount ?? st.play_count ?? it.playCount),
    likes: toNum(st.diggCount ?? st.digg_count),
    comments: toNum(st.commentCount ?? st.comment_count),
    shares: toNum(st.shareCount ?? st.share_count),
    collects: toNum(st.collectCount ?? st.collect_count),
    duration: toNum(vid.duration),
    createTime: toNum(it.createTime ?? it.create_time),
    music: typeof it.music === "string" ? it.music : it.music?.title || it.music?.musicName,
    w: toNum(vid.width ?? it.width),
    h: toNum(vid.height ?? it.height),
    cat,
  };
  v.createTime = ttVideoTimestamp(v);
  return v;
}

function mapUser(raw: any): TTUser | null {
  if (!raw || typeof raw !== "object") return null;
  const u = raw.user_info || raw.userInfo?.user || raw.user || raw;
  const st = raw.userInfo?.statsV2 || raw.userInfo?.stats || raw.stats || u;
  const id = String(u?.uniqueId || u?.unique_id || "").trim();
  if (!id) return null;
  return {
    id,
    nick: u.nickname || u.nickName || id,
    avatar:
      urlOf(u.avatarThumb) ||
      urlOf(u.avatar_thumb) ||
      urlOf(u.avatarMedium) ||
      urlOf(u.avatar_medium) ||
      urlOf(u.avatarLarger) ||
      u.avatarThumbUrl ||
      u.avatar ||
      undefined,
    bio: u.signature || u.bio || undefined,
    followers: toNum(st?.followerCount ?? st?.follower_count ?? u.follower_count ?? u.followerCount),
    hearts: toNum(st?.heartCount ?? st?.heart ?? st?.total_favorited ?? u.total_favorited ?? u.heartCount),
    videosCount: toNum(st?.videoCount ?? st?.aweme_count ?? u.aweme_count ?? u.videoCount),
    verified: Boolean(u.verified || u.custom_verify || u.enterprise_verify_reason || u.verification_type),
    secUid: u.secUid || u.sec_uid || undefined,
  };
}

function mapHashtag(raw: any): TTHashtag | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw.challenge_info || raw.challengeInfo?.challenge || raw.challenge || raw;
  const st = raw.challengeInfo?.statsV2 || raw.challengeInfo?.stats || c?.stats || c;
  const name = String(c?.cha_name || c?.title || c?.hashtagName || c?.name || "")
    .trim()
    .replace(/^#+/, "");
  if (!name) return null;
  return {
    id: c.cid || c.id ? String(c.cid || c.id) : undefined,
    name,
    views: toNum(st?.viewCount ?? st?.view_count ?? c.view_count ?? c.viewCount),
    videoCount: toNum(st?.videoCount ?? st?.user_count ?? c.user_count ?? c.videoCount),
    desc: c.desc || undefined,
  };
}

function collectHashtagsFromVideos(videos: TTVideo[], seed: TTHashtag[] = []): TTHashtag[] {
  const map = new Map<string, { tag: TTHashtag; score: number }>();
  for (const h of seed) {
    const k = h.name.toLowerCase();
    if (!k) continue;
    map.set(k, { tag: h, score: 100 });
  }
  const tagRe = /#([^\s#@.,!?;:'"()[\]{}<>]{1,36})/g;
  for (const v of videos) {
    let m: RegExpExecArray | null;
    tagRe.lastIndex = 0;
    while ((m = tagRe.exec(v.desc || "")) !== null) {
      const name = m[1];
      const k = name.toLowerCase();
      if (k === "fyp" || k === "foryou" || k === "foryoupage" || k === "viral") {
        const cur = map.get(k);
        if (!cur) map.set(k, { tag: { name }, score: 0.3 });
        continue;
      }
      const cur = map.get(k);
      if (cur) cur.score += 1;
      else map.set(k, { tag: { name }, score: 1 });
    }
  }
  return [...map.values()]
    .sort((a, b) => b.score - a.score)
    .map((x) => x.tag)
    .slice(0, 20);
}

// ── 创作者与单视频解析（含并发去重与直链预解析） ──────────────────────────────
export async function ttUserProfile(uniqueId: string): Promise<TTUser | null> {
  const clean = uniqueId.trim().replace(/^@/, "");
  if (!clean) return null;
  try {
    const html = await getText(`${ORIGIN}/@${encodeURIComponent(clean)}`, undefined, 4800);
    const d = extractScriptJson(html, "__UNIVERSAL_DATA_FOR_REHYDRATION__");
    const info = d?.__DEFAULT_SCOPE__?.["webapp.user-detail"]?.userInfo;
    if (info?.user) return mapUser({ userInfo: info });
  } catch {
    /* fallback */
  }
  try {
    const d = await ttApiGet(
      "/api/user/detail/",
      { uniqueId: clean, secUid: "", from_page: "user" },
      { referer: `${ORIGIN}/@${encodeURIComponent(clean)}`, keepEmpty: ["secUid", "uniqueId"], timeoutMs: 3500 }
    );
    if (d?.userInfo?.user) return mapUser(d);
  } catch {
    /* ignore */
  }
  return null;
}

export async function ttCreator(uniqueId: string, cat?: string): Promise<TTCreator> {
  const clean = uniqueId.trim().replace(/^@/, "");
  const key = clean.toLowerCase();
  const hit = creatorCache.get(key);
  if (hit && Date.now() - hit.t < 15 * 60 * 1000) return hit.v;

  const pending = creatorInflight.get(key);
  if (pending) return pending;

  const job = (async (): Promise<TTCreator> => {
    try {
      const html = await getText(`${ORIGIN}/embed/@${encodeURIComponent(clean)}`, undefined, 8000);
      const d = extractScriptJson(html, "__FRONTITY_CONNECT_STATE__");
      const entry: any = Object.values(d.source?.data || {}).find((e: any) => e && (e.userInfo || e.videoList));
      const ui = entry?.userInfo;
      if (ui && ui.uniqueId) {
        const user: TTUser = {
          id: ui.uniqueId,
          nick: ui.nickname || ui.uniqueId,
          avatar: ui.avatarThumbUrl,
          bio: ui.signature,
          followers: toNum(ui.followerCount),
          hearts: toNum(ui.heartCount),
          verified: Boolean(ui.verified),
        };
        const videos: TTVideo[] = (entry.videoList || [])
          .filter((v: any) => v && v.id && !v.privateItem)
          .map((v: any) => {
            const cands = collectPlayCandidates(v.video, v);
            const item: TTVideo = {
              id: String(v.id),
              author: v.authorUniqueId || user.id,
              nick: user.nick,
              avatar: user.avatar,
              verified: user.verified,
              desc: v.desc || "",
              cover: v.originCoverUrl || v.coverUrl,
              play: cands[0] || v.playAddr || undefined,
              playCandidates: cands.length ? cands : v.playAddr ? [v.playAddr] : undefined,
              plays: toNum(v.playCount),
              w: toNum(v.width),
              h: toNum(v.height),
              cat,
            };
            item.createTime = ttVideoTimestamp(item);
            return item;
          });
        const res = { user, videos };
        setBounded(creatorCache, key, { t: Date.now(), v: res }, 60);
        return res;
      }
    } catch {
      /* fallback to profile + post list */
    }

    const profile = await ttUserProfile(clean);
    if (!profile) throw new Error("no user");
    let videos: TTVideo[] = [];
    if (profile.secUid) {
      try {
        const list = await ttApiGet(
          "/api/post/item_list/",
          {
            secUid: profile.secUid,
            cursor: "0",
            count: 18,
            coverFormat: "2",
            needPinnedItemIds: "true",
            locate_item_id: "",
            post_item_list_request_type: "0",
          },
          { referer: `${ORIGIN}/@${encodeURIComponent(profile.id)}`, keepEmpty: ["locate_item_id"], envCode: 64, timeoutMs: 3800 }
        );
        videos = (list?.itemList || []).map((it: any) => mapItem(it, cat)).filter(Boolean) as TTVideo[];
      } catch {
        /* ignore */
      }
    }
    const res = { user: profile, videos };
    setBounded(creatorCache, key, { t: Date.now(), v: res }, 60);
    return res;
  })().finally(() => {
    creatorInflight.delete(key);
  });

  creatorInflight.set(key, job);
  return job;
}

function parseDesktopVideoHtml(html: string, vid: string): TTVideo | null {
  for (const sid of ["__UNIVERSAL_DATA_FOR_REHYDRATION__", "SIGI_STATE"]) {
    try {
      const d = extractScriptJson(html, sid);
      const it =
        d?.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct ||
        d?.ItemModule?.[vid] ||
        (d?.ItemModule ? Object.values(d.ItemModule)[0] : null);
      if (it) {
        const mapped = mapItem(it);
        if (mapped?.play) return mapped;
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

async function fetchEmbedVideoFallback(vid: string): Promise<TTVideo | null> {
  try {
    const html = await getText(`${ORIGIN}/embed/v2/${vid}`, undefined, 4500);
    const d = extractScriptJson(html, "__FRONTITY_CONNECT_STATE__");
    const pages = d?.source?.data || {};
    const page: any = pages[`/embed/v2/${vid}`] || Object.values(pages).find((p: any) => p?.videoData?.itemInfos);
    const info = page?.videoData?.itemInfos;
    if (!info) return null;
    const author = page?.videoData?.authorInfos || {};
    const music = page?.videoData?.musicInfos || {};
    const cands = allUrlsOf(info.video?.urls);
    const cover = urlOf(info.coversOrigin) || urlOf(info.covers) || urlOf(info.coversDynamic);
    const out: TTVideo = {
      id: String(info.id || vid),
      author: author.uniqueId || "tiktok",
      nick: author.nickName || author.uniqueId,
      avatar: urlOf(author.coversMedium) || urlOf(author.covers),
      verified: Boolean(author.verified),
      desc: info.text || "",
      cover,
      play: cands[0] || undefined,
      playCandidates: cands.length ? cands : undefined,
      plays: toNum(info.playCount),
      likes: toNum(info.diggCount),
      comments: toNum(info.commentCount),
      shares: toNum(info.shareCount),
      duration: toNum(info.video?.videoMeta?.duration),
      createTime: toNum(info.createTime),
      music: music.musicName || undefined,
      w: toNum(info.video?.videoMeta?.width),
      h: toNum(info.video?.videoMeta?.height),
    };
    out.createTime = ttVideoTimestamp(out);
    return out;
  } catch {
    return null;
  }
}

/**
 * 免登录从 TikTok 电脑网页版（/@author/video/<id>）提取 H.264 视频流 + 同步访客 Cookie：
 *  1) 直连电脑视频页解析 __UNIVERSAL_DATA_FOR_REHYDRATION__（自动写入 tt_chain_token / ttwid）
 *  2) 若遇区域或挑战页，自动调用原生桌面 WebView 取流桥接（LiteTTBridge.resolveVideo）
 *  3) 兜底回退 /embed/v2/<id>
 */
export async function ttDesktopVideo(author: string, id: string, force = false): Promise<TTVideo | null> {
  const vid = String(id).trim();
  if (!/^\d{8,25}$/.test(vid)) return null;
  if (!force) {
    const hit = videoCache.get(vid);
    if (hit && Date.now() - hit.t < 10 * 60 * 1000 && hit.v.play) return hit.v;
    const pending = videoInflight.get(vid);
    if (pending) return pending;
  } else {
    videoCache.delete(vid);
  }

  const safeAuthor = author && author !== "tiktok" && author !== "_" ? author.replace(/^@/, "") : "i";

  const job = (async (): Promise<TTVideo | null> => {
    // 1. 电脑网页版视频详情页直连取流（同时捕获最新 tt_chain_token Cookie）
    const authorTries = safeAuthor !== "i" ? [safeAuthor, "i"] : ["i"];
    for (const a of authorTries) {
      try {
        const url = force
          ? `${ORIGIN}/@${encodeURIComponent(a)}/video/${vid}?_r=${Date.now() % 10000}`
          : `${ORIGIN}/@${encodeURIComponent(a)}/video/${vid}`;
        const res = await requestRaw({
          url,
          method: "GET",
          timeoutMs: 8000,
          headers: {
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            Referer: `${ORIGIN}/`,
          },
        });
        if (res.status >= 200 && res.status < 400 && res.text) {
          const parsed = parseDesktopVideoHtml(res.text, vid);
          if (parsed?.play) {
            setBounded(videoCache, vid, { t: Date.now(), v: parsed }, 80);
            return parsed;
          }
        }
      } catch {
        /* try next */
      }
    }

    // 2. 原生桌面版 WebView 取流兜底（真实浏览器环境执行 webmssdk + CookieManager 同步）
    const rawBridge = await nativeTTBridgeResolveVideo(safeAuthor, vid, force, 6500);
    if (rawBridge) {
      try {
        const obj = JSON.parse(rawBridge);
        const bridgeUrls: string[] = Array.isArray(obj?.urls)
          ? obj.urls.filter((u: any) => typeof u === "string" && u.startsWith("http"))
          : [];
        let mapped: TTVideo | null = null;
        if (typeof obj?.item === "string" && obj.item.startsWith("{")) {
          mapped = mapItem(JSON.parse(obj.item));
        }
        if (mapped && bridgeUrls.length) {
          mapped.play = bridgeUrls[0];
          mapped.playCandidates = bridgeUrls.slice(0, 6);
          setBounded(videoCache, vid, { t: Date.now(), v: mapped }, 80);
          return mapped;
        }
        if (bridgeUrls.length) {
          const minimal: TTVideo = {
            id: vid,
            author: safeAuthor === "i" ? "tiktok" : safeAuthor,
            desc: "",
            play: bridgeUrls[0],
            playCandidates: bridgeUrls.slice(0, 6),
          };
          setBounded(videoCache, vid, { t: Date.now(), v: minimal }, 80);
          return minimal;
        }
      } catch {
        /* ignore */
      }
    }

    // 3. /embed/v2/<id> 兜底
    const em = await fetchEmbedVideoFallback(vid);
    if (em?.play) {
      setBounded(videoCache, vid, { t: Date.now(), v: em }, 80);
      return em;
    }
    return null;
  })().finally(() => {
    videoInflight.delete(vid);
  });

  if (!force) {
    videoInflight.set(vid, job);
  }
  return job;
}

export async function ttEmbedVideo(id: string): Promise<TTVideo | null> {
  return ttDesktopVideo("i", id, false);
}

/** 同步读取已缓存的电脑网页视频流信息（供播放器 0ms 秒播命中） */
export function getCachedDirectVideo(id: string): TTVideo | undefined {
  const hit = videoCache.get(String(id));
  return hit && Date.now() - hit.t < 10 * 60 * 1000 ? hit.v : undefined;
}

/** 后台静默预热前 N 条视频的电脑网页流与访客 Cookie，点开即秒播 */
export function prefetchVideoStreams(videos: TTVideo[], count = 3): void {
  let n = 0;
  for (const v of videos) {
    if (n >= count) break;
    if (videoCache.has(v.id) || videoInflight.has(v.id)) continue;
    if (!/^\d{8,25}$/.test(v.id)) continue;
    n++;
    void ttDesktopVideo(v.author, v.id, false);
  }
}

/**
 * 生成播放器实际使用的流地址：
 *  - Android 原生环境：走本地 127.0.0.1 流媒体代理，自动附带电脑网页版 tt_chain_token / ttwid Cookie
 *    与 Referer: https://www.tiktok.com/，支持 Range(206) 拖拽与 403 自动网页重取流
 *  - 浏览器预览环境：返回候选直链
 */
export function ttBuildStreamUrl(
  v: Pick<TTVideo, "id" | "author" | "play" | "playCandidates">,
  opts?: { primary?: string; forceRefresh?: boolean; nonce?: number }
): string {
  const ordered: string[] = [];
  const push = (u?: string) => {
    if (u && u.startsWith("http") && !ordered.includes(u)) ordered.push(u);
  };
  push(opts?.primary);
  push(v.play);
  if (v.playCandidates) {
    for (const c of v.playCandidates) push(c);
  }

  const port = getNativeStreamPort();
  if (port > 0) {
    const params = new URLSearchParams();
    params.set("vid", String(v.id));
    params.set("author", v.author || "i");
    if (opts?.forceRefresh) params.set("r", "1");
    if (opts?.nonce) params.set("n", String(opts.nonce));
    for (const u of ordered.slice(0, 5)) {
      params.append("u", u);
    }
    return `http://127.0.0.1:${port}/ttstream?${params.toString()}`;
  }

  return ordered[0] || "";
}

/** 网页版"推荐"页：通常只有少量视频，用于后台静默发现新创作者 */
export async function ttForYouPage(): Promise<TTVideo[]> {
  const html = await getText(`${ORIGIN}/foryou?t=${Math.floor(Date.now() / 60000)}`, undefined, 5500);
  const d = extractScriptJson(html, "__UNIVERSAL_DATA_FOR_REHYDRATION__");
  const out: TTVideo[] = [];
  const seen = new Set<any>();
  const walk = (o: any) => {
    if (!o || typeof o !== "object" || seen.has(o)) return;
    seen.add(o);
    if (o.id && o.video && o.author) {
      const m = mapItem(o);
      if (m && m.author) out.push(m);
      return;
    }
    for (const k in o) walk(o[k]);
  };
  walk(d.__DEFAULT_SCOPE__);
  return out;
}

/** 单个视频详情（直接通过 TikTok 电脑网页版取流并补全互动数据） */
export async function ttDetail(author: string, id: string): Promise<TTVideo | null> {
  return ttDesktopVideo(author, id, false);
}

export const ttEmbedPlayer = (id: string, muted = false) =>
  `${ORIGIN}/player/v1/${id}?autoplay=1&loop=1&music_info=1&description=0&rel=0&controls=0&progress_bar=1&play_button=0&volume_control=0&fullscreen_button=0&timestamp=0&native_context_menu=0&closed_caption=0&muted=${muted ? 1 : 0}`;

/** 推荐流生成器：支持首包流式秒出（首个创作者返回立即开播，不等待最慢节点或 /foryou 大页面） */
export class TTFeed {
  private visited = new Set<string>();
  private seen = new Set<string>();
  private discovered: { id: string }[] = [];
  private triedForYou = false;
  hidden: Set<string>;

  constructor(hidden: string[] = []) {
    this.hidden = new Set(hidden);
  }

  private nextCreators(n: number): { id: string; cat: string }[] {
    const ids = CATS.map((c) => c.id);
    const out: { id: string; cat: string }[] = [];
    while (out.length < n && prewarmedCreators.length > 0) {
      const pw = prewarmedCreators.shift()!;
      if (!this.visited.has(pw.id) && !out.some((o) => o.id === pw.id)) {
        this.visited.add(pw.id);
        out.push(pw);
      }
    }
    let guard = 0;
    while (out.length < n && guard++ < 60) {
      const cat = pickCategory(ids);
      const pool = catById(cat)!.tt.filter((u) => !this.visited.has(u) && !out.some((o) => o.id === u));
      if (!pool.length) continue;
      const id = pick(pool);
      this.visited.add(id);
      out.push({ id, cat });
    }
    if (out.length < n) {
      this.visited.clear();
    }
    return out;
  }

  private takeFresh(vs: TTVideo[]): TTVideo[] {
    const out: TTVideo[] = [];
    for (const v of vs) {
      if (v && !this.seen.has(v.id) && !this.hidden.has(v.id)) {
        this.seen.add(v.id);
        out.push(v);
      }
    }
    return out;
  }

  async more(count = 4, onFirstBatch?: (fast: TTVideo[]) => void): Promise<TTVideo[]> {
    const batch = this.nextCreators(count);
    const disc = this.discovered.splice(0, 1);

    // /foryou 仅在后台异步探索新创作者，绝不阻塞首页视频首屏加载
    if (!this.triedForYou) {
      this.triedForYou = true;
      void ttForYouPage()
        .then((vs) => {
          for (const v of vs) {
            if (!this.visited.has(v.author) && !CATS.some((c) => c.tt.includes(v.author))) {
              this.discovered.push({ id: v.author });
            }
          }
        })
        .catch(() => {});
    }

    let firstDelivered = false;
    const allCollected: TTVideo[][] = [];

    const tasks: Promise<void>[] = [
      ...batch.map((c) =>
        ttCreator(c.id, c.cat)
          .then((r) => {
            const picked = shuffle(r.videos).slice(0, 5);
            if (!picked.length) return;
            if (onFirstBatch && !firstDelivered) {
              const fast = this.takeFresh(picked.slice(0, 3));
              if (fast.length) {
                firstDelivered = true;
                onFirstBatch(fast);
              }
              if (picked.length > 3) allCollected.push(picked.slice(3));
            } else {
              allCollected.push(picked);
            }
          })
          .catch(() => {})
      ),
      ...disc.map((d) =>
        ttCreator(d.id)
          .then((r) => {
            const picked = shuffle(r.videos).slice(0, 4);
            if (picked.length) allCollected.push(picked);
          })
          .catch(() => {})
      ),
    ];

    await Promise.all(tasks);

    const rest: TTVideo[] = [];
    const max = Math.max(0, ...allCollected.map((l) => l.length));
    for (let i = 0; i < max; i++) {
      for (const l of shuffle(allCollected)) {
        const v = l[i];
        if (v) {
          const fresh = this.takeFresh([v]);
          if (fresh.length) rest.push(fresh[0]);
        }
      }
    }
    return rest;
  }
}

function sortByNewestId(list: TTVideo[]): TTVideo[] {
  return [...list].sort((a, b) => {
    if (/^\d+$/.test(a.id) && /^\d+$/.test(b.id)) {
      if (a.id.length !== b.id.length) return b.id.length - a.id.length;
      return b.id > a.id ? 1 : b.id < a.id ? -1 : 0;
    }
    return (b.createTime || 0) - (a.createTime || 0);
  });
}

/** 关注页：渐进式流式返回，先到的创作者先展示，随后自动按最新发布重排 */
export async function ttFollowingFeed(ids: string[], onPartial?: (vs: TTVideo[]) => void): Promise<TTVideo[]> {
  const acc: TTVideo[] = [];
  const seen = new Set<string>();
  await Promise.all(
    ids.map((id) =>
      ttCreator(id)
        .then((r) => {
          let added = false;
          for (const v of r.videos) {
            if (!seen.has(v.id)) {
              seen.add(v.id);
              acc.push(v);
              added = true;
            }
          }
          if (added && onPartial) onPartial(sortByNewestId(acc));
        })
        .catch(() => {})
    )
  );
  return sortByNewestId(acc);
}

// ── 话题 / 标签页解析（#hashtag，支持首包秒出） ───────────────────────────────
async function ttHashtagEmbed(tag: string): Promise<{ info?: TTHashtag; videos: TTVideo[] }> {
  const clean = tag.trim().replace(/^#+/, "").toLowerCase();
  if (!clean || clean.length > 50 || /[/?&]/.test(clean)) return { videos: [] };
  try {
    const html = await getText(`${ORIGIN}/embed/tag/${encodeURIComponent(clean)}`, undefined, 4800);
    const d = extractScriptJson(html, "__FRONTITY_CONNECT_STATE__");
    const block: any = Object.values(d?.source?.data || {}).find((v: any) => v && typeof v === "object" && (v.videoList || v.embedInfo));
    if (!block || block.isError) return { videos: [] };
    const ei = block.embedInfo || {};
    const info: TTHashtag = {
      id: ei.id ? String(ei.id) : undefined,
      name: clean,
      views: toNum(ei.viewCount ?? ei.playCount),
      videoCount: toNum(ei.videoCount),
      desc: ei.desc || ei.description || undefined,
    };
    if (info.id) challengeIdCache.set(clean, info.id);
    const videos: TTVideo[] = (block.videoList || [])
      .filter((v: any) => v && v.id && !v.privateItem)
      .map((v: any) => {
        const author = v.authorUniqueId || v.authorInfos?.uniqueId || "tiktok";
        const cands = collectPlayCandidates(v.video, v);
        const play = cands[0] || v.playAddr || urlOf(v.video?.urls) || undefined;
        const cover = v.originCoverUrl || v.coverUrl || urlOf(v.coversOrigin) || urlOf(v.covers);
        const item: TTVideo = {
          id: String(v.id),
          author,
          nick: v.authorNickname || v.authorInfos?.nickName || author,
          avatar: urlOf(v.authorInfos?.coversMedium) || urlOf(v.authorInfos?.covers) || v.avatarThumbUrl,
          verified: Boolean(v.verified || v.authorInfos?.verified),
          desc: v.desc ?? v.text ?? "",
          cover,
          play,
          playCandidates: cands.length ? cands : play ? [play] : undefined,
          plays: toNum(v.playCount),
          likes: toNum(v.diggCount),
          comments: toNum(v.commentCount),
          shares: toNum(v.shareCount),
          duration: toNum(v.duration ?? v.video?.duration ?? v.video?.videoMeta?.duration),
          w: toNum(v.width ?? v.video?.width ?? v.video?.videoMeta?.width),
          h: toNum(v.height ?? v.video?.height ?? v.video?.videoMeta?.height),
        };
        item.createTime = ttVideoTimestamp(item);
        return item;
      });
    return { info, videos };
  } catch {
    return { videos: [] };
  }
}

export async function ttHashtag(
  tagName: string,
  cursor = "0",
  onPartial?: (partial: { info: TTHashtag; videos: TTVideo[] }) => void
): Promise<{ info: TTHashtag; videos: TTVideo[]; cursor?: string; hasMore?: boolean }> {
  const clean = tagName.trim().replace(/^#+/, "");
  const key = clean.toLowerCase();
  let info: TTHashtag = { name: clean };
  const byId = new Map<string, TTVideo>();
  let nextCursor: string | undefined;
  let hasMore = false;

  const embedPromise =
    cursor === "0"
      ? ttHashtagEmbed(clean).then((em) => {
          if (em.info) {
            info = {
              ...info,
              id: info.id || em.info.id,
              views: info.views ?? em.info.views,
              videoCount: info.videoCount ?? em.info.videoCount,
              desc: info.desc || em.info.desc,
            };
          }
          for (const v of em.videos) byId.set(v.id, v);
          // embed/tag 通常 ~400ms 即返回且自带直链，立即推送首屏渲染！
          if (em.videos.length > 0 && onPartial) {
            onPartial({ info: { ...info }, videos: [...byId.values()] });
          }
          return em;
        })
      : Promise.resolve({ info: undefined, videos: [] as TTVideo[] });

  const cidPromise = (async () => {
    if (challengeIdCache.has(key)) return challengeIdCache.get(key);
    try {
      const det = await ttApiGet(
        "/api/challenge/detail/",
        { challengeName: clean },
        { referer: `${ORIGIN}/tag/${encodeURIComponent(clean)}`, timeoutMs: 3200 }
      );
      const parsed = mapHashtag(det);
      if (parsed) {
        info = { ...info, ...parsed };
        if (parsed.id) {
          challengeIdCache.set(key, parsed.id);
          return parsed.id;
        }
      }
    } catch {
      /* ignore */
    }
    return challengeIdCache.get(key);
  })();

  const [embedRes, cid] = await Promise.all([embedPromise, cidPromise]);
  const challengeID = cid || embedRes.info?.id;

  if (challengeID) {
    try {
      const list = await ttApiGet(
        "/api/challenge/item_list/",
        { challengeID, count: 24, cursor, fromWeb: 1 },
        { referer: `${ORIGIN}/tag/${encodeURIComponent(clean)}`, timeoutMs: 3600 }
      );
      for (const raw of list?.itemList || list?.item_list || []) {
        const m = mapItem(raw);
        if (!m) continue;
        const prev = byId.get(m.id);
        if (prev) {
          const mergedCands = [...new Set([...(m.playCandidates || []), ...(prev.playCandidates || []), ...(m.play ? [m.play] : []), ...(prev.play ? [prev.play] : [])])].slice(0, 6);
          byId.set(m.id, {
            ...prev,
            ...m,
            play: mergedCands[0] || m.play || prev.play,
            playCandidates: mergedCands.length ? mergedCands : undefined,
            cover: m.cover || prev.cover,
          });
        } else {
          byId.set(m.id, m);
        }
      }
      hasMore = Boolean(list?.hasMore ?? list?.has_more);
      if (hasMore && list?.cursor !== undefined) nextCursor = String(list.cursor);
    } catch {
      /* ignore */
    }
  }

  if (byId.size === 0 && cursor === "0" && hasNativeTTBridge()) {
    const raw = await nativeTTBridgeSearch(`${ORIGIN}/tag/${encodeURIComponent(clean)}`, "/api/challenge/item_list", 5000);
    const parsed = parseBridgePayload(raw);
    for (const v of parsed.videos) if (!byId.has(v.id)) byId.set(v.id, v);
    if (parsed.cursor) {
      nextCursor = parsed.cursor;
      hasMore = Boolean(parsed.hasMore);
    }
  }

  const outVideos = [...byId.values()];
  prefetchVideoStreams(outVideos, 4);
  return { info, videos: outVideos, cursor: nextCursor, hasMore };
}

// ── 搜索响应解析器 ────────────────────────────────────────────────────────────
function parseApiSearchPayload(data: any): TTSearchResult {
  const usersMap = new Map<string, TTUser>();
  const videosMap = new Map<string, TTVideo>();
  const tagsMap = new Map<string, TTHashtag>();

  const addUser = (raw: any) => {
    const u = mapUser(raw);
    if (u && !usersMap.has(u.id)) usersMap.set(u.id, u);
  };
  const addVid = (raw: any) => {
    const v = mapItem(raw);
    if (v && !videosMap.has(v.id)) videosMap.set(v.id, v);
  };
  const addTag = (raw: any) => {
    const t = mapHashtag(raw);
    if (t && !tagsMap.has(t.name.toLowerCase())) tagsMap.set(t.name.toLowerCase(), t);
  };

  if (Array.isArray(data?.data)) {
    for (const entry of data.data) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.item) addVid(entry.item);
      if (Array.isArray(entry.user_list)) {
        for (const u of entry.user_list) {
          addUser(u);
          if (Array.isArray(u?.items)) for (const it of u.items) addVid(it);
        }
      }
      if (Array.isArray(entry.challenge_list)) {
        for (const c of entry.challenge_list) addTag(c);
      }
    }
  }

  if (Array.isArray(data?.item_list)) {
    for (const it of data.item_list) addVid(it);
  }
  if (Array.isArray(data?.itemList)) {
    for (const it of data.itemList) addVid(it);
  }

  if (Array.isArray(data?.user_list)) {
    for (const u of data.user_list) {
      addUser(u);
      if (Array.isArray(u?.items)) for (const it of u.items) addVid(it);
    }
  }

  if (Array.isArray(data?.challenge_list)) {
    for (const c of data.challenge_list) addTag(c);
  }

  const videos = [...videosMap.values()];
  const hashtags = collectHashtagsFromVideos(videos, [...tagsMap.values()]);
  const hasMore = Boolean(data?.has_more ?? data?.hasMore);
  const cursor = data?.cursor !== undefined && data?.cursor !== null ? String(data.cursor) : undefined;
  const searchId = data?.log_pb?.impr_id || data?.rid || data?.extra?.logid || undefined;

  return {
    users: [...usersMap.values()],
    videos,
    hashtags,
    cursor: hasMore ? cursor : undefined,
    searchId,
    hasMore,
  };
}

function parseBridgePayload(rawPayload: string): TTSearchResult {
  if (!rawPayload) return { users: [], videos: [], hashtags: [] };
  try {
    const outer = JSON.parse(rawPayload);
    if (outer?.kind === "api" && typeof outer.body === "string") {
      return parseApiSearchPayload(JSON.parse(outer.body));
    }
    if (outer?.kind === "dom") {
      const videos: TTVideo[] = (outer.videos || [])
        .filter((v: any) => v?.id)
        .map((v: any) => {
          const item: TTVideo = {
            id: String(v.id),
            author: v.author || "tiktok",
            nick: v.author,
            desc: String(v.desc || "").replace(/\s+/g, " ").trim(),
            cover: v.cover || undefined,
          };
          item.createTime = ttVideoTimestamp(item);
          return item;
        });
      const users: TTUser[] = (outer.users || [])
        .filter((u: any) => u?.id)
        .map((u: any) => ({
          id: String(u.id),
          nick: u.nick || String(u.id),
          avatar: u.avatar || undefined,
        }));
      if (typeof outer.rehydration === "string" && outer.rehydration.startsWith("{")) {
        try {
          const d = JSON.parse(outer.rehydration);
          const seen = new Set<any>();
          const walk = (o: any) => {
            if (!o || typeof o !== "object" || seen.has(o)) return;
            seen.add(o);
            if (o.id && o.video && o.author) {
              const m = mapItem(o);
              if (m && !videos.some((x) => x.id === m.id)) videos.push(m);
              return;
            }
            for (const k in o) walk(o[k]);
          };
          walk(d.__DEFAULT_SCOPE__);
        } catch {
          /* ignore */
        }
      }
      return { users, videos, hashtags: collectHashtagsFromVideos(videos) };
    }
  } catch {
    /* ignore */
  }
  return { users: [], videos: [], hashtags: [] };
}

/** 识别粘贴的 TikTok 视频链接或纯数字视频 ID */
function parseDirectVideoInput(q: string): { author?: string; id: string } | null {
  const s = q.trim();
  if (/^\d{15,22}$/.test(s)) return { id: s };
  const m = s.match(/tiktok\.com\/(?:@([^/?#\s]+)\/(?:video|photo)\/|embed\/v2\/|embed\/|v\/)(\d{8,25})/i);
  if (m) return { author: m[1], id: m[2] };
  return null;
}

function applyVideoFilters(videos: TTVideo[], sort?: TTSearchSort, publishTime?: TTSearchPublishTime): TTVideo[] {
  let out = videos;
  if (publishTime && publishTime !== "0") {
    const days = Number(publishTime);
    if (Number.isFinite(days) && days > 0) {
      const minTs = Math.floor(Date.now() / 1000) - days * 86400;
      const filtered = out.filter((v) => !v.createTime || v.createTime >= minTs);
      if (filtered.length > 0) out = filtered;
    }
  }
  if (sort === "1") {
    out = [...out].sort((a, b) => (b.likes ?? b.plays ?? 0) - (a.likes ?? a.plays ?? 0));
  } else if (sort === "3") {
    out = [...out].sort((a, b) => (b.createTime ?? 0) - (a.createTime ?? 0));
  }
  return out;
}

function mergeResults(primary: TTSearchResult, extra: Partial<TTSearchResult>): TTSearchResult {
  const users = [...primary.users];
  const seenU = new Set(users.map((u) => u.id.toLowerCase()));
  for (const u of extra.users || []) {
    if (!seenU.has(u.id.toLowerCase())) {
      seenU.add(u.id.toLowerCase());
      users.push(u);
    }
  }
  const videos = [...primary.videos];
  const seenV = new Set(videos.map((v) => v.id));
  for (const v of extra.videos || []) {
    if (!seenV.has(v.id)) {
      seenV.add(v.id);
      videos.push(v);
    }
  }
  const hashtags = collectHashtagsFromVideos(videos, [...primary.hashtags, ...(extra.hashtags || [])]);
  return {
    users,
    videos,
    hashtags,
    cursor: primary.cursor ?? extra.cursor,
    searchId: primary.searchId ?? extra.searchId,
    hasMore: primary.hasMore ?? extra.hasMore,
  };
}

// ── 搜索联想建议与热搜词（支持 0ms 本地秒出 + 流式远端补全） ────────────────────
const HOT_POOL: { q: string; tag?: "热" | "新" | "荐"; cat: string }[] = [
  { q: "funny cats", tag: "热", cat: "pets" },
  { q: "khaby.lame", tag: "热", cat: "funny" },
  { q: "street food", tag: "荐", cat: "food" },
  { q: "dance challenge", tag: "热", cat: "dance" },
  { q: "cute dogs", tag: "荐", cat: "pets" },
  { q: "live music", tag: "新", cat: "music" },
  { q: "nba highlights", tag: "热", cat: "sports" },
  { q: "anime edit", tag: "荐", cat: "anime" },
  { q: "easy recipes", tag: "新", cat: "food" },
  { q: "tech gadgets", tag: "荐", cat: "tech" },
  { q: "travel vlog 4k", tag: "新", cat: "travel" },
  { q: "makeup tutorial", tag: "热", cat: "beauty" },
  { q: "gaming moments", tag: "荐", cat: "game" },
  { q: "supercar sound", tag: "新", cat: "car" },
  { q: "space nasa", tag: "荐", cat: "science" },
  { q: "home workout", tag: "新", cat: "fitness" },
  { q: "movie clips", tag: "热", cat: "movie" },
  { q: "diy life hacks", tag: "荐", cat: "diy" },
];

export function ttHotSuggestions(likedCats: string[] = []): { q: string; tag?: "热" | "新" | "荐"; cat: string }[] {
  const preferred = HOT_POOL.filter((h) => likedCats.includes(h.cat));
  const others = HOT_POOL.filter((h) => !likedCats.includes(h.cat));
  return [...preferred, ...others];
}

/** 0ms 本地即时联想（按键瞬间立即展示，无需等待网络） */
export function ttLocalSuggest(q: string): string[] {
  const clean = q.trim();
  if (!clean) return [];
  const lower = clean.toLowerCase().replace(/^[@#]/, "");
  const out: string[] = [];
  const add = (s?: string) => {
    const t = (s || "").trim();
    if (!t || out.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    out.push(t);
  };
  for (const h of HOT_POOL) {
    if (h.q.toLowerCase().includes(lower)) add(h.q);
  }
  for (const c of CATS) {
    if (c.zh.includes(lower) || c.id.includes(lower)) {
      add(c.zh);
      for (const kw of c.yt) add(kw);
    }
    for (const u of c.tt) {
      if (u.toLowerCase().includes(lower)) add(`@${u}`);
    }
  }
  if (!clean.includes(" ") && lower.length >= 2) add(`#${lower}`);
  return out.slice(0, 8);
}

export async function ttSuggest(q: string, onPartial?: (list: string[]) => void): Promise<string[]> {
  const clean = q.trim();
  if (!clean) return [];
  const out: string[] = [];
  const addFront = (items: string[]) => {
    const merged: string[] = [];
    const push = (s?: string) => {
      const t = (s || "").trim();
      if (!t || merged.some((x) => x.toLowerCase() === t.toLowerCase())) return;
      merged.push(t);
    };
    for (const s of items) push(s);
    for (const s of out) push(s);
    out.length = 0;
    out.push(...merged.slice(0, 10));
  };
  const addBack = (items: string[]) => {
    for (const s of items) {
      const t = (s || "").trim();
      if (!t || out.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
      out.push(t);
    }
  };

  addBack(ttLocalSuggest(clean));

  const ttTask = ttApiGet(
    "/api/search/general/preview/",
    { keyword: clean, app_language: lang.hl.startsWith("zh") ? "zh-Hans" : "en" },
    { referer: `${ORIGIN}/search?q=${encodeURIComponent(clean)}`, timeoutMs: 2000 }
  )
    .then((d) => {
      const list = d?.sug_list || d?.data?.sug_list || [];
      const words = Array.isArray(list) ? list.map((x: any) => String(x?.content || x?.word || "")).filter(Boolean) : [];
      if (words.length) {
        addFront(words);
        onPartial?.([...out].slice(0, 10));
      }
    })
    .catch(() => {});

  const googleTask = getJson(
    `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=${lang.hl}&q=${encodeURIComponent(clean)}`,
    undefined,
    1800
  )
    .then((d) => {
      const words = Array.isArray(d?.[1]) ? (d[1] as string[]).slice(0, 6) : [];
      if (words.length) {
        addBack(words);
        onPartial?.([...out].slice(0, 10));
      }
    })
    .catch(() => {});

  await Promise.all([ttTask, googleTask]);
  return out.slice(0, 10);
}

// ── 综合搜索 / 视频搜索 / 用户搜索（多源并行 + 首包流式秒出 + 内存缓存） ────────
export async function ttSearchGeneral(q: string, opts: TTSearchOptions = {}): Promise<TTSearchResult> {
  const raw = q.trim();
  if (!raw) return { users: [], videos: [], hashtags: [] };
  const isFirstPage = !opts.offset || opts.offset === "0";
  const cacheKey = `gen|${raw.toLowerCase()}|${opts.offset || "0"}|${opts.sort || "0"}|${opts.publishTime || "0"}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.t < 10 * 60 * 1000) {
    opts.onPartial?.(cached.v);
    prefetchVideoStreams(cached.v.videos, 4);
    return cached.v;
  }

  // 1. 直接粘贴 TikTok 视频链接或视频 ID 秒解
  if (isFirstPage) {
    const direct = parseDirectVideoInput(raw);
    if (direct) {
      const v = await ttDetail(direct.author || "_", direct.id);
      if (v) {
        const fastRes: TTSearchResult = { users: [], videos: [v], hashtags: collectHashtagsFromVideos([v]) };
        opts.onPartial?.(fastRes);
        const cr = v.author && v.author !== "tiktok" ? await ttCreator(v.author).catch(() => null) : null;
        const finalDirect: TTSearchResult = {
          users: cr ? [cr.user] : [],
          videos: cr ? [v, ...cr.videos.filter((x) => x.id !== v.id)] : [v],
          hashtags: collectHashtagsFromVideos([v]),
        };
        setBounded(searchCache, cacheKey, { t: Date.now(), v: finalDirect }, 40);
        return finalDirect;
      }
    }
  }

  const cleanKw = raw.replace(/^[@#]+/, "").trim() || raw;
  const tagCandidate = cleanKw.replace(/\s+/g, "").toLowerCase();
  const handleCandidate = raw.startsWith("@")
    ? cleanKw.replace(/\s+/g, "")
    : /^[a-zA-Z0-9._]{2,28}$/.test(cleanKw)
      ? cleanKw
      : "";
  const hasFilter = (opts.sort && opts.sort !== "0") || (opts.publishTime && opts.publishTime !== "0");

  let acc: TTSearchResult = { users: [], videos: [], hashtags: [] };
  let gotOfficialApi = false;

  const emitPartial = () => {
    if (!opts.onPartial) return;
    if (acc.videos.length === 0 && acc.users.length === 0) return;
    opts.onPartial({
      ...acc,
      videos: applyVideoFilters(acc.videos, opts.sort, opts.publishTime),
    });
    prefetchVideoStreams(acc.videos, 3);
  };

  // 2. 多通道同时并发竞速：谁先返回（~350-500ms）谁先上屏渲染，绝不互相拖慢！
  const apiPromise = ttApiGet(
    "/api/search/general/full/",
    {
      keyword: cleanKw,
      count: 16,
      offset: opts.offset ?? "0",
      search_id: opts.searchId,
      search_source: "normal_search",
      query_type: "general",
      is_filter_search: hasFilter ? 1 : 0,
      sort_type: opts.sort && opts.sort !== "0" ? opts.sort : undefined,
      publish_time: opts.publishTime && opts.publishTime !== "0" ? opts.publishTime : undefined,
      from_group: 1,
    },
    { referer: `${ORIGIN}/search?q=${encodeURIComponent(cleanKw)}`, timeoutMs: 4000 }
  )
    .then((d) => {
      const parsed = parseApiSearchPayload(d);
      if (parsed.videos.length > 0 || parsed.users.length > 0) {
        gotOfficialApi = true;
        acc = mergeResults(parsed, acc);
        emitPartial();
      }
    })
    .catch(() => {});

  const handlePromise =
    isFirstPage && handleCandidate
      ? ttCreator(handleCandidate)
          .then((cr) => {
            const chunk = { users: [cr.user], videos: cr.videos, hashtags: [] };
            acc = raw.startsWith("@") ? mergeResults(chunk, acc) : mergeResults(acc, chunk);
            emitPartial();
          })
          .catch(() => {})
      : Promise.resolve();

  const tagPromise =
    isFirstPage && tagCandidate.length >= 2 && tagCandidate.length <= 36
      ? ttHashtagEmbed(tagCandidate)
          .then((tr) => {
            if (tr.videos.length > 0 || tr.info) {
              const chunk = { users: [], videos: tr.videos, hashtags: tr.info ? [tr.info] : [] };
              acc = raw.startsWith("#") ? mergeResults(chunk, acc) : mergeResults(acc, chunk);
              emitPartial();
            }
          })
          .catch(() => {})
      : Promise.resolve();

  // 若输入命中分类词，同步并行拉取前 3 个头部创作者（无需等失败后再串行兜底！）
  const lower = cleanKw.toLowerCase();
  const matchedCat = isFirstPage
    ? CATS.find((c) => c.zh === cleanKw || c.zh.includes(cleanKw) || c.id === lower || c.yt.some((k) => k.toLowerCase() === lower))
    : undefined;
  const catPromise = matchedCat
    ? Promise.all([
        ttHashtagEmbed(matchedCat.id)
          .then((ct) => {
            if (ct.videos.length) {
              acc = mergeResults(acc, { videos: ct.videos, hashtags: ct.info ? [ct.info] : [{ name: matchedCat.id }] });
              emitPartial();
            }
          })
          .catch(() => {}),
        ...matchedCat.tt.slice(0, 3).map((u) =>
          ttCreator(u, matchedCat.id)
            .then((r) => {
              acc = mergeResults(acc, { users: [r.user], videos: r.videos.slice(0, 5) });
              emitPartial();
            })
            .catch(() => {})
        ),
      ]).then(() => {})
    : Promise.resolve();

  await Promise.all([apiPromise, handlePromise, tagPromise, catPromise]);

  // 3. 若预热 fetchJson 与公开页均未命中（例如生僻多词短语且 WebView 尚未热身完毕），走页面搜索桥接兜底
  if (!gotOfficialApi && acc.videos.length === 0 && acc.users.length === 0 && isFirstPage && hasNativeTTBridge()) {
    const params = new URLSearchParams({ q: cleanKw });
    const bridgeRaw = await nativeTTBridgeSearch(`${ORIGIN}/search?${params.toString()}`, "/api/search/general/full", 5500);
    const bridgeRes = parseBridgePayload(bridgeRaw);
    acc = mergeResults(bridgeRes, acc);
  }

  // 4. 仅在普通浏览器离线/跨域预览环境且完全无结果时展示演示数据（APK 内绝不使用）
  if (!isNative && isFirstPage && acc.videos.length === 0 && acc.users.length === 0 && typeof window !== "undefined") {
    acc = {
      users: [{ id: "demo.creator", nick: "TikTok 演示账号", followers: 1280000, hearts: 9600000, bio: "打包 APK 后在国际网络下将展示真实 TikTok 电脑网页版搜索结果", verified: true }],
      videos: DEMO_TT,
      hashtags: [{ name: cleanKw.replace(/\s+/g, ""), views: 12500000 }],
    };
  }

  acc = {
    ...acc,
    videos: applyVideoFilters(acc.videos, opts.sort, opts.publishTime),
  };
  if (acc.videos.length > 0 || acc.users.length > 0) {
    setBounded(searchCache, cacheKey, { t: Date.now(), v: acc }, 40);
    prefetchVideoStreams(acc.videos, 4);
  }
  return acc;
}

export async function ttSearchVideos(q: string, opts: TTSearchOptions = {}): Promise<TTSearchResult> {
  const cleanKw = q.trim().replace(/^[@#]+/, "").trim();
  if (!cleanKw) return { users: [], videos: [], hashtags: [] };
  const cacheKey = `vid|${cleanKw.toLowerCase()}|${opts.offset || "0"}|${opts.sort || "0"}|${opts.publishTime || "0"}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.t < 10 * 60 * 1000) {
    opts.onPartial?.(cached.v);
    return cached.v;
  }

  const isFirstPage = !opts.offset || opts.offset === "0";
  const hasFilter = (opts.sort && opts.sort !== "0") || (opts.publishTime && opts.publishTime !== "0");

  try {
    const d = await ttApiGet(
      "/api/search/item/full/",
      {
        keyword: cleanKw,
        count: 16,
        offset: opts.offset ?? "0",
        search_id: opts.searchId,
        search_source: "normal_search",
        is_filter_search: hasFilter ? 1 : 0,
        sort_type: opts.sort && opts.sort !== "0" ? opts.sort : undefined,
        publish_time: opts.publishTime && opts.publishTime !== "0" ? opts.publishTime : undefined,
      },
      { referer: `${ORIGIN}/search/video?q=${encodeURIComponent(cleanKw)}`, timeoutMs: 4000 }
    );
    const parsed = parseApiSearchPayload(d);
    if (parsed.videos.length > 0) {
      parsed.videos = applyVideoFilters(parsed.videos, opts.sort, opts.publishTime);
      setBounded(searchCache, cacheKey, { t: Date.now(), v: parsed }, 40);
      prefetchVideoStreams(parsed.videos, 4);
      return parsed;
    }
  } catch {
    /* fallback */
  }

  if (isFirstPage && hasNativeTTBridge()) {
    const raw = await nativeTTBridgeSearch(`${ORIGIN}/search/video?q=${encodeURIComponent(cleanKw)}`, "/api/search/item/full", 5200);
    const parsed = parseBridgePayload(raw);
    if (parsed.videos.length > 0) {
      parsed.videos = applyVideoFilters(parsed.videos, opts.sort, opts.publishTime);
      setBounded(searchCache, cacheKey, { t: Date.now(), v: parsed }, 40);
      prefetchVideoStreams(parsed.videos, 4);
      return parsed;
    }
  }

  return ttSearchGeneral(q, opts);
}

export async function ttSearchUsers(
  q: string,
  opts: { cursor?: string; searchId?: string; onPartial?: (users: TTUser[]) => void } = {}
): Promise<{ users: TTUser[]; cursor?: string; searchId?: string; hasMore?: boolean }> {
  const cleanKw = q.trim().replace(/^@+/, "").trim();
  if (!cleanKw) return { users: [] };
  const isFirst = !opts.cursor || opts.cursor === "0";
  const map = new Map<string, TTUser>();
  let cursor: string | undefined;
  let searchId: string | undefined;
  let hasMore: boolean | undefined;

  const exactPromise =
    isFirst && /^[a-zA-Z0-9._]{2,28}$/.test(cleanKw)
      ? ttCreator(cleanKw)
          .then((r) => r.user)
          .catch(() => ttUserProfile(cleanKw))
          .then((u) => {
            if (u) {
              map.set(u.id.toLowerCase(), u);
              opts.onPartial?.([...map.values()]);
            }
          })
          .catch(() => {})
      : Promise.resolve();

  const apiPromise = ttApiGet(
    "/api/search/user/full/",
    {
      keyword: cleanKw,
      count: 16,
      cursor: opts.cursor ?? "0",
      search_id: opts.searchId,
      search_source: "normal_search",
    },
    { referer: `${ORIGIN}/search/user?q=${encodeURIComponent(cleanKw)}`, timeoutMs: 4000 }
  )
    .then((d) => {
      const parsed = parseApiSearchPayload(d);
      for (const u of parsed.users) {
        const k = u.id.toLowerCase();
        if (!map.has(k)) map.set(k, u);
      }
      cursor = parsed.cursor;
      searchId = parsed.searchId;
      hasMore = parsed.hasMore;
      if (map.size > 0) opts.onPartial?.([...map.values()]);
    })
    .catch(() => {});

  await Promise.all([exactPromise, apiPromise]);

  if (map.size === 0 && isFirst && hasNativeTTBridge()) {
    const raw = await nativeTTBridgeSearch(`${ORIGIN}/search/user?q=${encodeURIComponent(cleanKw)}`, "/api/search/user/full", 5200);
    for (const u of parseBridgePayload(raw).users) {
      const k = u.id.toLowerCase();
      if (!map.has(k)) map.set(k, u);
    }
  }

  if (map.size === 0 && isFirst) {
    const gen = await ttSearchGeneral(cleanKw);
    for (const u of gen.users) map.set(u.id.toLowerCase(), u);
    for (const v of gen.videos) {
      const k = v.author.toLowerCase();
      if (v.author && v.author !== "tiktok" && !map.has(k)) {
        map.set(k, { id: v.author, nick: v.nick || v.author, avatar: v.avatar, verified: v.verified });
      }
    }
  }

  return {
    users: [...map.values()],
    cursor,
    searchId,
    hasMore,
  };
}

/** 兼容原有调用签名（如自检脚本 scripts/selftest.ts） */
export async function ttSearch(q: string): Promise<{ users: TTUser[]; videos: TTVideo[]; hashtags: TTHashtag[] }> {
  const r = await ttSearchGeneral(q);
  return { users: r.users, videos: r.videos, hashtags: r.hashtags };
}
