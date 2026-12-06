import { DESKTOP_UA, getJson, getText, hasNativeTTBridge, isNative, lang, nativeTTBridgeSearch, onClearMemoryCache, requestRaw } from "./http";
import { signTikTokQuery } from "./tiktokSign";
import { CATS, catById } from "./cats";
import { pickCategory } from "./store";
import { pick, shuffle } from "./format";
import { DEMO_TT } from "./demo";

/**
 * TikTok 电脑网页版数据与搜索引擎（国际网络直连 www.tiktok.com，免登录，仅驻留内存）：
 *  - 搜索：电脑网页版 /api/search/general/full/、/api/search/item/full/、/api/search/user/full/、/api/search/general/preview/
 *  - 兜底：Android 离屏桌面版 Chromium WebView 桥接（拦截官网搜索页真实请求与 DOM）+ 公开内嵌页 /embed/tag/、/embed/v2/、/embed/@用户
 *  - 推荐与主页：/embed/@用户名、/foryou、/@用户、/@用户/video/ID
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
  /** true 表示来自 embed CDN，无需 Cookie 即可直接 <video> 播放 */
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
const videoCache = new Map<string, { t: number; v: TTVideo }>();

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

/** 从 TikTok 雪花 ID 高 32 位推算发布时间戳（秒） */
export function ttVideoTimestamp(v: { id: string; createTime?: number }): number | undefined {
  if (v.createTime && v.createTime > 1_400_000_000) return v.createTime;
  if (/^\d{15,22}$/.test(v.id)) {
    try {
      const ts = Number(BigInt(v.id) >> 32n);
      if (ts > 1_450_000_000 && ts < 4_000_000_000) return ts;
    } catch {
      /* ignore */
    }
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

/** 扫描并提取 HTML 中指定 script 标签的 JSON 对象（兼容多次出现同名标识符） */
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

// ── 电脑网页版匿名会话管理（仅存内存） ──────────────────────────────────────────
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

onClearMemoryCache(() => {
  currentSession = null;
  sessionInflight = null;
  creatorCache.clear();
  videoCache.clear();
});

function randomWebId(): string {
  let id = "7";
  for (let i = 0; i < 18; i++) id += String(Math.floor(Math.random() * 10));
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

function parseAppContext(html: string): { wid?: string; region?: string; csrfToken?: string; abTestVersions?: string } {
  try {
    const d = extractScriptJson(html, "__UNIVERSAL_DATA_FOR_REHYDRATION__");
    const ctx = d?.__DEFAULT_SCOPE__?.["webapp.app-context"];
    if (!ctx || typeof ctx !== "object") return {};
    return {
      wid: typeof ctx.wid === "string" && ctx.wid ? ctx.wid : undefined,
      region: typeof ctx.region === "string" && ctx.region ? ctx.region : undefined,
      csrfToken: typeof ctx.csrfToken === "string" && ctx.csrfToken ? ctx.csrfToken : undefined,
      abTestVersions: typeof ctx.abTestVersion?.versionName === "string" ? ctx.abTestVersion.versionName : undefined,
    };
  } catch {
    return {};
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

    // 1. 注册匿名设备获取 ttwid Cookie
    try {
      const reg = await requestRaw({
        url: `${ORIGIN}/ttwid/union/register/`,
        method: "POST",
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
      });
      mergeCookies(cookies, reg.setCookies);
    } catch {
      /* ignore */
    }

    // 2. 访问电脑网页版公开入口提取 wid 与附加 Cookie
    let appCtx: { wid?: string; region?: string; csrfToken?: string; abTestVersions?: string } = {};
    for (const p of ["/explore", "/foryou"]) {
      try {
        const page = await requestRaw({
          url: `${ORIGIN}${p}`,
          method: "GET",
          headers: {
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            Referer: `${ORIGIN}/`,
            ...(Object.keys(cookies).length ? { Cookie: cookieHeaderOf(cookies) } : {}),
          },
        });
        mergeCookies(cookies, page.setCookies);
        appCtx = parseAppContext(page.text);
        if (appCtx.wid) break;
      } catch {
        /* try next */
      }
    }

    const webId = appCtx.wid || randomWebId();

    // 3. 触发一次推荐接口以换取 msToken Cookie
    if (!cookies.msToken) {
      try {
        const bootParams = new URLSearchParams({
          aid: String(APP_ID),
          count: "6",
          app_name: "tiktok_web",
          device_platform: "web_pc",
          device_id: webId,
          region,
          priority_region: region,
        });
        const boot = await requestRaw({
          url: `${ORIGIN}/api/recommend/item_list/?${bootParams.toString()}`,
          method: "GET",
          headers: {
            Accept: "application/json, text/plain, */*",
            Referer: `${ORIGIN}/`,
            Origin: ORIGIN,
            ...(Object.keys(cookies).length ? { Cookie: cookieHeaderOf(cookies) } : {}),
          },
        });
        mergeCookies(cookies, boot.setCookies);
      } catch {
        /* ignore */
      }
    }

    const snap: TTSession = {
      cookies,
      webId,
      region,
      csrfToken: appCtx.csrfToken || cookies.tt_csrf_token,
      abTestVersions: appCtx.abTestVersions,
      msToken: cookies.msToken,
      expiresAt: Date.now() + 10 * 60 * 1000,
    };
    currentSession = snap;
    return snap;
  })().finally(() => {
    sessionInflight = null;
  });

  sessionInflight = task;
  return task;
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

async function ttApiGet(
  path: string,
  query: Record<string, string | number | undefined>,
  opts: { referer?: string; keepEmpty?: string[]; envCode?: number } = {}
): Promise<any> {
  const keep = new Set(opts.keepEmpty || []);
  for (let attempt = 0; attempt < 2; attempt++) {
    const session = await getTTSession(attempt > 0);
    const pairs = buildCommonPairs(session);
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null) continue;
      const s = String(v);
      if (s === "" && !keep.has(k)) continue;
      pairs.push([k, s]);
    }
    if (session.abTestVersions && path.endsWith("item_list/")) {
      pairs.push(["clientABVersions", session.abTestVersions]);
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

    const res = await requestRaw({
      url: `${ORIGIN}${path}?${signedQuery}`,
      method: "GET",
      headers,
    });
    if (res.setCookies.length) {
      mergeCookies(session.cookies, res.setCookies);
      if (session.cookies.msToken) session.msToken = session.cookies.msToken;
    }
    if (!res.text || res.status >= 400 || /_wafchallengeid/i.test(res.text.slice(0, 1500))) {
      if (attempt === 0) continue;
      throw new Error("tt api blocked");
    }
    const trimmed = res.text.trim();
    if (!trimmed.startsWith("{")) {
      if (attempt === 0) continue;
      throw new Error("tt non-json");
    }
    const data = JSON.parse(trimmed);
    const keys = Object.keys(data);
    const emptyEnvelope = keys.length > 0 && keys.every((k) => k === "status_code" || k === "statusCode" || k === "log_pb");
    if (emptyEnvelope) {
      if (attempt === 0) continue;
      throw new Error("tt empty envelope");
    }
    return data;
  }
  throw new Error("tt api unreachable");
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
  const play =
    urlOf(vid.playAddr) ||
    urlOf(vid.play_addr) ||
    urlOf(vid.PlayAddrStruct) ||
    urlOf(vid.bitrateInfo?.[0]?.PlayAddr) ||
    urlOf(vid.downloadAddr) ||
    it.playAddr ||
    undefined;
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
    directPlay: Boolean(it.originCoverUrl || it.coverUrl),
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
        // 保留真实细分标签优先权，通用标签权重降低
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

// ── 创作者与单视频解析 ─────────────────────────────────────────────────────────
export async function ttUserProfile(uniqueId: string): Promise<TTUser | null> {
  const clean = uniqueId.trim().replace(/^@/, "");
  if (!clean) return null;
  try {
    const html = await getText(`${ORIGIN}/@${encodeURIComponent(clean)}`);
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
      { referer: `${ORIGIN}/@${encodeURIComponent(clean)}`, keepEmpty: ["secUid", "uniqueId"] }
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

  try {
    const html = await getText(`${ORIGIN}/embed/@${encodeURIComponent(clean)}`);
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
          const item: TTVideo = {
            id: String(v.id),
            author: v.authorUniqueId || user.id,
            nick: user.nick,
            avatar: user.avatar,
            verified: user.verified,
            desc: v.desc || "",
            cover: v.originCoverUrl || v.coverUrl,
            play: v.playAddr || undefined,
            directPlay: Boolean(v.playAddr),
            plays: toNum(v.playCount),
            w: toNum(v.width),
            h: toNum(v.height),
            cat,
          };
          item.createTime = ttVideoTimestamp(item);
          return item;
        });
      const res = { user, videos };
      if (creatorCache.size > 40) creatorCache.delete(creatorCache.keys().next().value as string);
      creatorCache.set(key, { t: Date.now(), v: res });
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
        { referer: `${ORIGIN}/@${encodeURIComponent(profile.id)}`, keepEmpty: ["locate_item_id"], envCode: 64 }
      );
      videos = (list?.itemList || []).map((it: any) => mapItem(it, cat)).filter(Boolean) as TTVideo[];
    } catch {
      /* ignore */
    }
  }
  const res = { user: profile, videos };
  if (creatorCache.size > 40) creatorCache.delete(creatorCache.keys().next().value as string);
  creatorCache.set(key, { t: Date.now(), v: res });
  return res;
}

/** 通过 /embed/v2/<id> 获取免 Cookie 直链 MP4 与完整互动数据 */
export async function ttEmbedVideo(id: string): Promise<TTVideo | null> {
  const vid = String(id).trim();
  if (!/^\d{8,25}$/.test(vid)) return null;
  const hit = videoCache.get(vid);
  if (hit && Date.now() - hit.t < 15 * 60 * 1000) return hit.v;

  try {
    const html = await getText(`${ORIGIN}/embed/v2/${vid}`);
    const d = extractScriptJson(html, "__FRONTITY_CONNECT_STATE__");
    const pages = d?.source?.data || {};
    const page: any = pages[`/embed/v2/${vid}`] || Object.values(pages).find((p: any) => p?.videoData?.itemInfos);
    const info = page?.videoData?.itemInfos;
    if (!info) return null;
    const author = page?.videoData?.authorInfos || {};
    const music = page?.videoData?.musicInfos || {};
    const play = urlOf(info.video?.urls);
    const cover = urlOf(info.coversOrigin) || urlOf(info.covers) || urlOf(info.coversDynamic);
    const out: TTVideo = {
      id: String(info.id || vid),
      author: author.uniqueId || "tiktok",
      nick: author.nickName || author.uniqueId,
      avatar: urlOf(author.coversMedium) || urlOf(author.covers),
      verified: Boolean(author.verified),
      desc: info.text || "",
      cover,
      play,
      directPlay: Boolean(play),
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
    if (videoCache.size > 50) videoCache.delete(videoCache.keys().next().value as string);
    videoCache.set(vid, { t: Date.now(), v: out });
    return out;
  } catch {
    return null;
  }
}

/** 网页版"推荐"页：通常只有少量视频，但能发现新的创作者 */
export async function ttForYouPage(): Promise<TTVideo[]> {
  const html = await getText(`${ORIGIN}/foryou?t=${Math.floor(Date.now() / 60000)}`);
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

/** 单个视频详情（优先取免 Cookie 直链 embed/v2，再回退网页视频详情页） */
export async function ttDetail(author: string, id: string): Promise<TTVideo | null> {
  const em = await ttEmbedVideo(id);
  if (em?.play) return em;
  try {
    const safeAuthor = author && author !== "tiktok" ? author : "_";
    const html = await getText(`${ORIGIN}/@${encodeURIComponent(safeAuthor)}/video/${id}`);
    const d = extractScriptJson(html, "__UNIVERSAL_DATA_FOR_REHYDRATION__");
    const it = d.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct;
    return it ? mapItem(it) : em;
  } catch {
    return em;
  }
}

export const ttEmbedPlayer = (id: string, muted = false) =>
  `${ORIGIN}/player/v1/${id}?autoplay=1&loop=1&music_info=1&description=0&rel=0&controls=0&progress_bar=1&play_button=0&volume_control=0&fullscreen_button=0&timestamp=0&native_context_menu=0&closed_caption=0&muted=${muted ? 1 : 0}`;

/** 推荐流生成器：按"喜欢类型"的权重挑创作者，抓取并混合 */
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

  async more(count = 3): Promise<TTVideo[]> {
    const batch = this.nextCreators(count);
    const tasks: Promise<TTVideo[]>[] = batch.map((c) =>
      ttCreator(c.id, c.cat)
        .then((r) => shuffle(r.videos).slice(0, 5))
        .catch(() => [])
    );
    const disc = this.discovered.splice(0, 1);
    for (const d of disc)
      tasks.push(
        ttCreator(d.id)
          .then((r) => shuffle(r.videos).slice(0, 4))
          .catch(() => [])
      );
    if (!this.triedForYou) {
      this.triedForYou = true;
      tasks.push(
        ttForYouPage()
          .then((vs) => {
            for (const v of vs)
              if (!this.visited.has(v.author) && !CATS.some((c) => c.tt.includes(v.author))) this.discovered.push({ id: v.author });
            return vs.filter((v) => v.play);
          })
          .catch(() => [])
      );
    }
    const lists = await Promise.all(tasks);
    const out: TTVideo[] = [];
    const max = Math.max(0, ...lists.map((l) => l.length));
    for (let i = 0; i < max; i++) {
      for (const l of shuffle(lists)) {
        const v = l[i];
        if (v && !this.seen.has(v.id) && !this.hidden.has(v.id)) {
          this.seen.add(v.id);
          out.push(v);
        }
      }
    }
    return out;
  }
}

/** 关注页：按创作者最新发布排序（TikTok 视频 ID 随时间递增） */
export async function ttFollowingFeed(ids: string[]): Promise<TTVideo[]> {
  const lists = await Promise.all(
    ids.map((id) =>
      ttCreator(id)
        .then((r) => r.videos)
        .catch(() => [] as TTVideo[])
    )
  );
  return lists.flat().sort((a, b) => {
    try {
      return BigInt(b.id) > BigInt(a.id) ? 1 : -1;
    } catch {
      return (b.createTime || 0) - (a.createTime || 0);
    }
  });
}

// ── 话题 / 标签页解析（#hashtag） ──────────────────────────────────────────────
const challengeIdCache = new Map<string, string>();

async function ttHashtagEmbed(tag: string): Promise<{ info?: TTHashtag; videos: TTVideo[] }> {
  const clean = tag.trim().replace(/^#+/, "").toLowerCase();
  if (!clean || clean.length > 50 || /[/?&]/.test(clean)) return { videos: [] };
  try {
    const html = await getText(`${ORIGIN}/embed/tag/${encodeURIComponent(clean)}`);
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
        const play = v.playAddr || urlOf(v.video?.urls) || undefined;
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
          directPlay: Boolean(play),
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
  cursor = "0"
): Promise<{ info: TTHashtag; videos: TTVideo[]; cursor?: string; hasMore?: boolean }> {
  const clean = tagName.trim().replace(/^#+/, "");
  const key = clean.toLowerCase();
  let info: TTHashtag = { name: clean };
  const byId = new Map<string, TTVideo>();
  let nextCursor: string | undefined;
  let hasMore = false;

  const [embedRes, cid] = await Promise.all([
    cursor === "0" ? ttHashtagEmbed(clean) : Promise.resolve({ info: undefined, videos: [] as TTVideo[] }),
    (async () => {
      if (challengeIdCache.has(key)) return challengeIdCache.get(key);
      try {
        const det = await ttApiGet("/api/challenge/detail/", { challengeName: clean }, { referer: `${ORIGIN}/tag/${encodeURIComponent(clean)}` });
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
    })(),
  ]);

  if (embedRes.info) {
    info = {
      ...info,
      id: info.id || embedRes.info.id,
      views: info.views ?? embedRes.info.views,
      videoCount: info.videoCount ?? embedRes.info.videoCount,
      desc: info.desc || embedRes.info.desc,
    };
  }
  for (const v of embedRes.videos) byId.set(v.id, v);

  const challengeID = cid || embedRes.info?.id;
  if (challengeID) {
    try {
      const list = await ttApiGet(
        "/api/challenge/item_list/",
        { challengeID, count: 24, cursor, fromWeb: 1 },
        { referer: `${ORIGIN}/tag/${encodeURIComponent(clean)}` }
      );
      for (const raw of list?.itemList || list?.item_list || []) {
        const m = mapItem(raw);
        if (!m) continue;
        const prev = byId.get(m.id);
        if (prev?.directPlay && prev.play) {
          byId.set(m.id, { ...m, play: prev.play, directPlay: true, cover: m.cover || prev.cover });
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

  // Android 桌面版 WebView 兜底
  if (byId.size === 0 && cursor === "0" && hasNativeTTBridge()) {
    const raw = await nativeTTBridgeSearch(`${ORIGIN}/tag/${encodeURIComponent(clean)}`, "/api/challenge/item_list");
    const parsed = parseBridgePayload(raw);
    for (const v of parsed.videos) if (!byId.has(v.id)) byId.set(v.id, v);
    if (parsed.cursor) {
      nextCursor = parsed.cursor;
      hasMore = Boolean(parsed.hasMore);
    }
  }

  return { info, videos: [...byId.values()], cursor: nextCursor, hasMore };
}

// ── 搜索响应解析器（兼容 general / item / user 接口与 Android WebView 桥接） ────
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

  // /api/search/general/full/ -> data[]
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

  // /api/search/item/full/ -> item_list[]
  if (Array.isArray(data?.item_list)) {
    for (const it of data.item_list) addVid(it);
  }
  if (Array.isArray(data?.itemList)) {
    for (const it of data.itemList) addVid(it);
  }

  // /api/search/user/full/ -> user_list[]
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

// ── 搜索联想建议与热搜词 ────────────────────────────────────────────────────────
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

export async function ttSuggest(q: string): Promise<string[]> {
  const clean = q.trim();
  if (!clean) return [];
  const lower = clean.toLowerCase().replace(/^[@#]/, "");
  const out: string[] = [];
  const add = (s?: string) => {
    const t = (s || "").trim();
    if (!t || out.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    out.push(t);
  };

  const [ttPreview, googleSug] = await Promise.all([
    ttApiGet(
      "/api/search/general/preview/",
      { keyword: clean, app_language: lang.hl.startsWith("zh") ? "zh-Hans" : "en" },
      { referer: `${ORIGIN}/search?q=${encodeURIComponent(clean)}` }
    )
      .then((d) => {
        const list = d?.sug_list || d?.data?.sug_list || [];
        return Array.isArray(list) ? list.map((x: any) => String(x?.content || x?.word || "")).filter(Boolean) : [];
      })
      .catch(() => [] as string[]),
    getJson(`https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=${lang.hl}&q=${encodeURIComponent(clean)}`)
      .then((d) => (Array.isArray(d?.[1]) ? (d[1] as string[]).slice(0, 6) : []))
      .catch(() => [] as string[]),
  ]);

  for (const s of ttPreview) add(s);

  // 本地快速匹配创作者 / 分类 / 话题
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
  for (const s of googleSug) add(s);

  return out.slice(0, 10);
}

// ── 综合搜索 / 视频搜索 / 用户搜索 / 话题搜索 ──────────────────────────────────
export async function ttSearchGeneral(q: string, opts: TTSearchOptions = {}): Promise<TTSearchResult> {
  const raw = q.trim();
  if (!raw) return { users: [], videos: [], hashtags: [] };
  const isFirstPage = !opts.offset || opts.offset === "0";

  // 1. 支持直接粘贴 TikTok 视频链接或视频 ID
  if (isFirstPage) {
    const direct = parseDirectVideoInput(raw);
    if (direct) {
      const v = await ttDetail(direct.author || "_", direct.id);
      if (v) {
        const cr = v.author && v.author !== "tiktok" ? await ttCreator(v.author).catch(() => null) : null;
        return {
          users: cr ? [cr.user] : [],
          videos: cr ? [v, ...cr.videos.filter((x) => x.id !== v.id)] : [v],
          hashtags: collectHashtagsFromVideos([v]),
        };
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

  // 2. 并行请求电脑网页版综合搜索 API +（首页时）精准用户名 / 话题内嵌页增强
  const [apiRes, handleRes, tagRes] = await Promise.all([
    ttApiGet(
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
      { referer: `${ORIGIN}/search?q=${encodeURIComponent(cleanKw)}` }
    )
      .then(parseApiSearchPayload)
      .catch(() => null),
    isFirstPage && handleCandidate ? ttCreator(handleCandidate).catch(() => null) : Promise.resolve(null),
    isFirstPage && tagCandidate.length >= 2 && tagCandidate.length <= 36
      ? ttHashtagEmbed(tagCandidate).catch(() => ({ info: undefined, videos: [] as TTVideo[] }))
      : Promise.resolve({ info: undefined, videos: [] as TTVideo[] }),
  ]);

  let result: TTSearchResult = apiRes || { users: [], videos: [], hashtags: [] };

  // 3. 若签名 API 被拦截且在 Android APK 内，调用离屏桌面版 Chromium WebView 抓取官网搜索页
  if (result.videos.length === 0 && result.users.length === 0 && isFirstPage && hasNativeTTBridge()) {
    const params = new URLSearchParams({ q: cleanKw });
    const bridgeRaw = await nativeTTBridgeSearch(`${ORIGIN}/search?${params.toString()}`, "/api/search/general/full");
    const bridgeRes = parseBridgePayload(bridgeRaw);
    result = mergeResults(bridgeRes, result);
  }

  // 4. 融合精准账号与话题内嵌页结果
  if (handleRes) {
    result = mergeResults(
      raw.startsWith("@") ? { users: [handleRes.user], videos: handleRes.videos, hashtags: [] } : result,
      { users: [handleRes.user], videos: handleRes.videos }
    );
  }
  if (tagRes.videos.length > 0 || tagRes.info) {
    result = mergeResults(
      raw.startsWith("#") ? { users: [], videos: tagRes.videos, hashtags: tagRes.info ? [tagRes.info] : [] } : result,
      { videos: tagRes.videos, hashtags: tagRes.info ? [tagRes.info] : [] }
    );
  }

  // 5. 若仍为空（如关键词对应中文类型名），补充分类创作者池匹配
  if (isFirstPage && result.videos.length === 0) {
    const lower = cleanKw.toLowerCase();
    const cat = CATS.find((c) => c.zh === cleanKw || c.zh.includes(cleanKw) || c.id === lower || c.yt.some((k) => k.includes(lower)));
    if (cat) {
      const [catTag, ...catCreators] = await Promise.all([
        ttHashtagEmbed(cat.id).catch(() => ({ info: undefined, videos: [] as TTVideo[] })),
        ...cat.tt.slice(0, 4).map((u) => ttCreator(u, cat.id).catch(() => null)),
      ]);
      const extraUsers: TTUser[] = [];
      const extraVideos: TTVideo[] = [...catTag.videos];
      for (const r of catCreators) {
        if (r) {
          extraUsers.push(r.user);
          extraVideos.push(...r.videos.slice(0, 5));
        }
      }
      result = mergeResults(result, {
        users: extraUsers,
        videos: extraVideos,
        hashtags: catTag.info ? [catTag.info] : [{ name: cat.id }],
      });
    }
  }

  // 6. 仅在普通浏览器离线/跨域预览环境且完全无结果时展示演示数据（APK 内绝不使用）
  if (!isNative && isFirstPage && result.videos.length === 0 && result.users.length === 0 && typeof window !== "undefined") {
    result = {
      users: [{ id: "demo.creator", nick: "TikTok 演示账号", followers: 1280000, hearts: 9600000, bio: "打包 APK 后在国际网络下将展示真实 TikTok 电脑网页版搜索结果", verified: true }],
      videos: DEMO_TT,
      hashtags: [{ name: cleanKw.replace(/\s+/g, ""), views: 12500000 }],
    };
  }

  result.videos = applyVideoFilters(result.videos, opts.sort, opts.publishTime);
  return result;
}

export async function ttSearchVideos(q: string, opts: TTSearchOptions = {}): Promise<TTSearchResult> {
  const cleanKw = q.trim().replace(/^[@#]+/, "").trim();
  if (!cleanKw) return { users: [], videos: [], hashtags: [] };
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
      { referer: `${ORIGIN}/search/video?q=${encodeURIComponent(cleanKw)}` }
    );
    const parsed = parseApiSearchPayload(d);
    if (parsed.videos.length > 0) {
      parsed.videos = applyVideoFilters(parsed.videos, opts.sort, opts.publishTime);
      return parsed;
    }
  } catch {
    /* fallback */
  }

  if (isFirstPage && hasNativeTTBridge()) {
    const raw = await nativeTTBridgeSearch(`${ORIGIN}/search/video?q=${encodeURIComponent(cleanKw)}`, "/api/search/item/full");
    const parsed = parseBridgePayload(raw);
    if (parsed.videos.length > 0) {
      parsed.videos = applyVideoFilters(parsed.videos, opts.sort, opts.publishTime);
      return parsed;
    }
  }

  return ttSearchGeneral(q, opts);
}

export async function ttSearchUsers(
  q: string,
  opts: { cursor?: string; searchId?: string } = {}
): Promise<{ users: TTUser[]; cursor?: string; searchId?: string; hasMore?: boolean }> {
  const cleanKw = q.trim().replace(/^@+/, "").trim();
  if (!cleanKw) return { users: [] };
  const isFirst = !opts.cursor || opts.cursor === "0";

  const [apiRes, exactUser] = await Promise.all([
    ttApiGet(
      "/api/search/user/full/",
      {
        keyword: cleanKw,
        count: 16,
        cursor: opts.cursor ?? "0",
        search_id: opts.searchId,
        search_source: "normal_search",
      },
      { referer: `${ORIGIN}/search/user?q=${encodeURIComponent(cleanKw)}` }
    )
      .then(parseApiSearchPayload)
      .catch(() => null),
    isFirst && /^[a-zA-Z0-9._]{2,28}$/.test(cleanKw)
      ? ttCreator(cleanKw)
          .then((r) => r.user)
          .catch(() => ttUserProfile(cleanKw))
      : Promise.resolve(null),
  ]);

  const map = new Map<string, TTUser>();
  if (exactUser) map.set(exactUser.id.toLowerCase(), exactUser);
  for (const u of apiRes?.users || []) {
    const k = u.id.toLowerCase();
    if (!map.has(k)) map.set(k, u);
  }

  if (map.size === 0 && isFirst && hasNativeTTBridge()) {
    const raw = await nativeTTBridgeSearch(`${ORIGIN}/search/user?q=${encodeURIComponent(cleanKw)}`, "/api/search/user/full");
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
    cursor: apiRes?.cursor,
    searchId: apiRes?.searchId,
    hasMore: apiRes?.hasMore,
  };
}

/** 兼容原有调用签名（如自检脚本 scripts/selftest.ts） */
export async function ttSearch(q: string): Promise<{ users: TTUser[]; videos: TTVideo[]; hashtags: TTHashtag[] }> {
  const r = await ttSearchGeneral(q);
  return { users: r.users, videos: r.videos, hashtags: r.hashtags };
}
