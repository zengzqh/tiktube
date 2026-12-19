import { BriefCache } from "../lib/briefCache";
import { registerPlugin } from "@capacitor/core";
import { getNativeStreamPort, isNative, requestRaw, onClearMemoryCache } from "../lib/http";
import { CATS } from "../lib/cats";
import {
  channelLink,
  mediaUrl,
  mergeUsers,
  mergeVideos,
  ORIGIN,
  tagUrl,
  userUrl,
  validId,
  videoId,
  videoUrl,
  type Channel,
  type Page,
  type ShortSite,
  type Site,
  type Video,
  type WebHashtag,
  type WebSearchResult,
  type WebSearchSort,
  type WebSearchTime,
  type WebUser,
} from "./model";
import {
  biliSources,
  cleanSnapshot,
  collectHashtags,
  parseDesktopHtml,
  parseDesktopHtmlUsers,
  parsePayload,
  parseUsers,
  readCards,
} from "./parse";

const pages = registerPlugin<{
  read(opts: { url: string; target?: string; key: string; page: number }): Promise<unknown>;
  cancel(opts: { key: string }): Promise<void>;
}>("DesktopPages");
const biliApi = "https://api.bilibili.com/x";
const dyParams = "device_platform=webapp&aid=6383&channel=channel_pc_web";
const regions: Record<string, number> = {
  动画: 1, 音乐: 3, 舞蹈: 129, 游戏: 4, 知识: 36, 科技: 188, 生活: 160, 美食: 211, 动物圈: 217,
  鬼畜: 119, 运动: 234, 汽车: 223, 时尚: 155, 娱乐: 5, 影视: 181, 资讯: 202, 纪录片: 177, 国创: 168, 番剧: 13,
};

/** Prefer the actual web navigation. Supplement missing topics with regional feeds or web search. */
export function channelsFor(site: Site, live: Channel[]): Channel[] {
  const names = site === "bili" ? ["热门", ...Object.keys(regions)] : ["音乐", "搞笑", "游戏", "美食", "体育", "旅行", "生活", "娱乐", "时尚", "二次元", "知识", "三农", "短剧"];
  const options = ["推荐", ...names, ...live.map((c) => c.name), ...CATS.map((c) => c.zh)];
  return [...new Set(options)].map((name) => ({
    name, rid: site === "bili" ? regions[name] : undefined,
    href: live.find((c) => c.name === name)?.href,
  }));
}

export function catalogUrl(site: Site, channel: Channel, query: string, page = 1) {
  const home = ORIGIN[site];
  if (!query && channel.href) {
    const href = channelLink(site, channel.href);
    if (href) return href;
  }
  const term = query || (channel.name === "推荐" ? "" : channel.name);
  const q = encodeURIComponent(term);
  if (site === "douyin") return term ? `${home}/search/${q}?type=video` : `${home}/`;
  if (site === "kuaishou") return term ? `${home}/search/video?searchKey=${q}` : `${home}/brilliant`;
  if (!query && channel.name === "热门") return `${home}/v/popular/all/`;
  return term ? `https://search.bilibili.com/video?keyword=${q}&page=${page}` : `${home}/`;
}

function check(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("cancelled");
}

const MOBILE_SAFARI_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";

function randomHex(len: number): string {
  let out = "";
  const hex = "0123456789abcdef";
  for (let i = 0; i < len; i++) out += hex[(Math.random() * 16) | 0];
  return out;
}

const GUEST_BILI_COOKIE = `buvid3=${randomHex(8)}-${randomHex(4)}-4${randomHex(3)}-8${randomHex(3)}-${randomHex(12)}infoc; b_nut=${Math.floor(Date.now() / 1000)}`;
const GUEST_KS_COOKIE = `did=web_${randomHex(32)}; kpf=PC_WEB; kpn=KUAISHOU_VISION`;

async function request(
  site: Site,
  url: string,
  signal?: AbortSignal,
  body?: object,
  timeoutMs = 6500,
  extraHeaders?: Record<string, string>
) {
  check(signal);
  const origin = ORIGIN[site];
  const siteCookie = site === "bili" ? GUEST_BILI_COOKIE : site === "kuaishou" ? GUEST_KS_COOKIE : undefined;
  const headers: Record<string, string> = {
    Referer: `${origin}/`,
    Origin: origin,
    ...(siteCookie ? { Cookie: siteCookie } : {}),
    ...(body ? { "Content-Type": "application/json" } : {}),
    ...extraHeaders,
  };
  const res = await requestRaw({ url, method: body ? "POST" : "GET", headers, body, timeoutMs, directOnly: true });
  check(signal);
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
  return res.text;
}

let seq = 0;
async function renderPage(site: Site, url: string, signal: AbortSignal | undefined, page: number, target?: string): Promise<Page> {
  check(signal);
  const readViaHttp = async (): Promise<Page> => {
    const html = await request(site, url, signal);
    const cards = typeof DOMParser === "undefined" ? { videos: [], channels: [], users: [] } : readCards(site, new DOMParser().parseFromString(html, "text/html"));
    return {
      videos: mergeVideos(parseDesktopHtml(site, html, target), cards.videos),
      channels: cards.channels,
      users: mergeUsers(parseDesktopHtmlUsers(site, html), cards.users || []),
    };
  };
  if (!isNative) {
    // Browser preview and the CLI have no Android renderer. Use only readable first-party responses.
    return readViaHttp();
  }
  const key = `page-${++seq}`;
  const stop = () => { void pages.cancel({ key }).catch(() => {}); };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const result = await pages.read({ key, url, page, target });
    check(signal);
    const cleaned = cleanSnapshot(site, result);
    if (cleaned.videos.length || cleaned.users?.length) return cleaned;
    return await readViaHttp().catch(() => cleaned);
  } catch {
    check(signal);
    return readViaHttp();
  } finally { signal?.removeEventListener("abort", stop); }
}

// Only fields used by the guest desktop player and cards, no account operations.
const photo = `author { name } photo { id caption duration coverUrl photoUrl viewCount }`;
async function ksQuery(signal: AbortSignal | undefined, keyword: string, cursor?: string, id?: string) {
  const operationName = id ? "visionVideoDetail" : keyword ? "visionSearchPhoto" : "visionRecommend";
  const variables = id ? { photoId: id, type: "short-video", page: "detail" }
    : { ...(keyword && { keyword }), pcursor: cursor || "", page: keyword ? "search" : "brilliant" };
  const query = id
    ? `query visionVideoDetail($photoId: String, $type: String, $page: String) { visionVideoDetail(photoId: $photoId, type: $type, page: $page) { ${photo} } }`
    : `query ${operationName}(${keyword ? "$keyword: String," : ""} $pcursor: String, $page: String) {
       ${operationName}(${keyword ? "keyword: $keyword," : ""} pcursor: $pcursor, page: $page) { feeds { ${photo} } pcursor } }`;
  const data = JSON.parse(await request("kuaishou", `${ORIGIN.kuaishou}/graphql`, signal, { operationName, variables, query }));
  return data?.data?.[operationName];
}

async function webCatalog(site: Site, channel: Channel, query: string, page: number, signal?: AbortSignal, cursor?: string): Promise<Page> {
  const term = query || (channel.name !== "推荐" ? channel.name : "");
  const q = encodeURIComponent(term);
  let data;
  if (site === "douyin") {
    const path = term ? `search/item/?${dyParams}&search_channel=aweme_video_web&keyword=${q}&offset=${(page - 1) * 18}`
      : `tab/feed/?${dyParams}&channel_id=0&max_cursor=${Number(cursor) || 0}`;
    try {
      data = JSON.parse(await request(site, `${ORIGIN.douyin}/aweme/v1/web/${path}&count=18`, signal));
    } catch {
      data = null;
    }
    if (!term && !parsePayload(site, data).length) {
      data = JSON.parse(await request(site, `${ORIGIN.douyin}/aweme/v1/web/channel/feed/?${dyParams}&tag_id=300201&count=18`, signal));
    }
  } else if (site === "kuaishou") {
    data = await ksQuery(signal, term, cursor);
  } else {
    const path = !query && channel.rid ? `dynamic/region?rid=${channel.rid}&pn=${page}&ps=20`
      : !query && channel.name === "热门" ? `popular?pn=${page}&ps=20`
      : term ? `search/type?search_type=video&keyword=${q}&page=${page}`
      : `index/top/feed/rcmd?fresh_idx=${page}&ps=20&feed_version=V8`;
    try {
      data = JSON.parse(await request(site, `${biliApi}/web-interface/${path}`, signal));
    } catch {
      data = null;
    }
    if (!query && channel.rid && page === 1 && !data?.data?.archives?.length) {
      try {
        data = JSON.parse(await request(site, `${biliApi}/web-interface/ranking/v2?rid=${channel.rid}&type=all`, signal));
      } catch { /* fall through */ }
    }
    if (!term && !data?.data?.item?.length && !data?.data?.list?.length && !data?.data?.archives?.length) {
      data = JSON.parse(await request(site, `${biliApi}/web-interface/popular?pn=${page}&ps=20`, signal));
    }
  }
  const next = data?.pcursor ?? data?.max_cursor ?? data?.cursor;
  return {
    channels: [],
    videos: parsePayload(site, data).slice(0, 48),
    users: site === "bili" ? [] : parseUsers(site, data),
    cursor: next == null ? undefined : String(next).slice(0, 256),
  };
}

const catalogCache = new BriefCache<Page>(12, 45_000);
const searchResultCache = new BriefCache<WebSearchResult>(24, 90_000);
const streamCache = new Map<string, { time: number; video: Video }>();
onClearMemoryCache(() => {
  catalogCache.clear();
  searchResultCache.clear();
  streamCache.clear();
});

export async function browse(site: Site, channel: Channel, query: string, page: number, signal: AbortSignal, cursor?: string,
  onChannels?: (channels: Channel[]) => void): Promise<Page> {
  check(signal);
  const key = JSON.stringify([site, channel, query, page, cursor]);
  const hit = catalogCache.get(key);
  if (hit) { onChannels?.(hit.channels); return hit; }
  const result = await browseFresh(site, channel, query, page, signal, cursor, onChannels);
  check(signal);
  if (result.videos.length) catalogCache.set(key, result);
  return result;
}

async function browseFresh(site: Site, channel: Channel, query: string, page: number, signal: AbortSignal, cursor?: string,
  onChannels?: (channels: Channel[]) => void): Promise<Page> {
  const id = query && videoId(site, query);
  if (id) return { videos: [{ id, title: id, author: "" }], channels: [], cursor: "no_more" };
  const url = catalogUrl(site, channel, query, page);
  const rendered = async () => {
    const result = await renderPage(site, url, signal, page);
    if (result.channels.length && !signal.aborted) onChannels?.(result.channels);
    return result;
  };
  const api = () => webCatalog(site, channel, query, page, signal, cursor);
  const hasLink = !query && channel.href && !channel.rid;
  const home = !query && channel.name === "推荐" && page === 1;
  // First homepage: collect actual channel links without delaying a faster public feed result.
  const usable = async (request: Promise<Page | null>): Promise<Page> => {
    const result = await request;
    if (!result?.videos.length) throw new Error("No public desktop videos");
    return result;
  };
  if (home && isNative) {
    // Race independent public sources: a slow API must not block an already rendered feed.
    return new Promise<Page>((resolve, reject) => {
      let failed = 0;
      for (const work of [rendered(), api()]) {
        usable(work).then(resolve, () => { if (++failed === 2) reject(new Error("No public desktop videos")); });
      }
    });
  }
  const first = await (hasLink ? rendered() : api()).catch(() => null);
  if (first?.videos.length) return first;
  check(signal);
  return usable(hasLink ? api() : rendered());
}

async function biliVideo(video: Video, signal: AbortSignal): Promise<Video | undefined> {
  let info = video;
  if (!info.cid) {
    const details = JSON.parse(await request("bili", `${biliApi}/web-interface/view?bvid=${video.id}`, signal));
    info = parsePayload("bili", details, video.id)[0] || video;
  }
  if (!info.cid) return;
  const base = `${biliApi}/player/playurl?bvid=${info.id}&cid=${info.cid}&qn=64&fnver=0&fourk=0`;
  const fetchFormat = async (extraQuery: string): Promise<Video> => {
    const response = JSON.parse(await request("bili", `${base}&${extraQuery}`, signal));
    const sources = biliSources(response);
    if (!sources.length) throw new Error("No playable format");
    return { ...info, sources };
  };
  // Android 6.0 / TV <video> plays muxed MP4 natively, whereas raw DASH .m4s fails without MSE.
  // Try both muxed MP4 endpoints (desktop fnval=1 & guest html5) first; fall back to DASH only if needed.
  try {
    return await new Promise<Video>((resolve, reject) => {
      let failed = 0;
      const mp4Queries = ["fnval=1", "fnval=1&platform=html5&high_quality=1"];
      for (const q of mp4Queries) {
        fetchFormat(q).then(resolve, () => {
          if (++failed === mp4Queries.length) reject(new Error("No muxed MP4"));
        });
      }
    });
  } catch {
    check(signal);
    try {
      const lowRes = JSON.parse(await request("bili", `${biliApi}/player/playurl?bvid=${info.id}&cid=${info.cid}&qn=32&fnver=0&fourk=0&fnval=1&platform=html5`, signal));
      const sources = biliSources(lowRes);
      if (sources.length) return { ...info, sources };
    } catch { /* fall through */ }
    check(signal);
    return fetchFormat("fnval=16");
  }
}

/** Saved cards contain no signed links; look up a fresh public stream by ID each time. */
export async function resolveVideo(site: Site, video: Video, signal: AbortSignal, fresh = false): Promise<Video> {
  check(signal);
  const key = `${site}:${video.id}`;
  const cached = streamCache.get(key);
  if (!fresh && cached && Date.now() - cached.time < 90_000) return cached.video;
  // Feed payloads often already contain a playable URL. Do not refetch the detail page before playback.
  if (!fresh && video.sources?.some((s) => mediaUrl(site, s.src))) return video;
  const result = await resolveFreshVideo(site, video, signal);
  check(signal);
  if (streamCache.size >= 24) streamCache.delete(streamCache.keys().next().value!);
  streamCache.set(key, { time: Date.now(), video: result });
  return result;
}

const prefetchInflight = new Set<string>();

export function getCachedWebVideo(site: Site, id: string): Video | undefined {
  const cached = streamCache.get(`${site}:${id}`);
  return cached && Date.now() - cached.time < 90_000 ? cached.video : undefined;
}

/** 后台静默预解析前 N 条国内平台视频流（点开即秒播，不触发多余错误） */
export function prefetchWebStreams(site: Site, videos: Video[], count = 2): void {
  let n = 0;
  for (const v of videos) {
    if (n >= count) break;
    if (!v || !validId(site, v.id)) continue;
    if (v.sources?.some((s) => mediaUrl(site, s.src))) continue;
    const key = `${site}:${v.id}`;
    if (streamCache.has(key) || prefetchInflight.has(key)) continue;
    n++;
    prefetchInflight.add(key);
    const ctl = new AbortController();
    const timer = typeof window !== "undefined" ? window.setTimeout(() => ctl.abort(), 7000) : 0;
    void resolveVideo(site, v, ctl.signal)
      .catch(() => {})
      .finally(() => {
        if (timer) window.clearTimeout(timer);
        prefetchInflight.delete(key);
      });
  }
}

async function resolveFreshVideo(site: Site, video: Video, signal: AbortSignal): Promise<Video> {
  const { id } = video;
  if (!validId(site, id)) throw new Error("Invalid video ID");
  const url = videoUrl(site, id);
  const api = async () => {
    let detail: Video | undefined;
    if (site === "bili") detail = await biliVideo(video, signal);
    else {
      const raw = site === "kuaishou" ? await ksQuery(signal, "", undefined, id)
        : JSON.parse(await request(site, `${ORIGIN.douyin}/aweme/v1/web/aweme/detail/?${dyParams}&aweme_id=${id}`, signal));
      detail = parsePayload(site, raw, id)[0];
    }
    if (!detail?.sources?.length) throw new Error("No API stream");
    return mergeVideos([detail], [video])[0];
  };
  const ssr = async () => {
    const targetUrl = site === "douyin" ? `https://www.iesdouyin.com/share/video/${id}/` : url;
    const html = await request(
      site,
      targetUrl,
      signal,
      undefined,
      6500,
      site === "douyin" ? { "User-Agent": MOBILE_SAFARI_UA, Referer: "https://www.iesdouyin.com/", Origin: "https://www.iesdouyin.com" } : undefined
    );
    const match = parseDesktopHtml(site, html, id).find((v) => v.sources?.length);
    if (!match) throw new Error("No SSR stream");
    return mergeVideos([match], [video])[0];
  };
  const desktop = async () => {
    const result = await renderPage(site, url, signal, 1, id);
    const match = result.videos.find((v) => v.id === id && v.sources?.length);
    if (!match) throw new Error("No desktop stream");
    return mergeVideos([match], [video])[0];
  };
  if (isNative && site !== "bili") {
    // Race API, SSR HTML (_ROUTER_DATA / __APOLLO_STATE__), and DesktopPages WebView concurrently.
    return new Promise<Video>((resolve, reject) => {
      const tasks = [api(), ssr(), desktop()];
      let failed = 0;
      for (const task of tasks) {
        task.then(resolve, () => {
          if (++failed === tasks.length) reject(new Error("No playable public stream"));
        });
      }
    });
  }
  try { return await api(); } catch { check(signal); }
  try { return await ssr(); } catch { check(signal); }
  return desktop();
}

export function playerUrl(site: Site, raw: string | undefined, audio = false) {
  const src = mediaUrl(site, raw);
  if (!src) return undefined;
  // Only on the device: the same APK's in-memory Range relay supplies the site's Referer.
  const port = isNative ? getNativeStreamPort() : 0;
  if (!port) return src;
  const params = new URLSearchParams({ site, u: src, audio: audio ? "1" : "0" });
  return `http://127.0.0.1:${port}/webstream?${params}`;
}

// ── 抖音 / 快手：TikTok 风格完整搜索、联想、热搜、话题与创作者主页 ───────────────────

export function formatWebDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "";
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatWebTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return "";
  const diff = Math.floor(Date.now() / 1000) - ts;
  if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}天前`;
  const d = new Date(ts * 1000);
  const now = new Date();
  const mm = d.getMonth() + 1;
  const dd = d.getDate();
  return d.getFullYear() === now.getFullYear() ? `${mm}-${dd}` : `${d.getFullYear()}-${mm}-${dd}`;
}

export interface HotItem {
  q: string;
  tag?: "热" | "新" | "荐";
  cat: string;
}

const DOUYIN_HOT_POOL: HotItem[] = [
  { q: "热门音乐现场", tag: "热", cat: "music" },
  { q: "搞笑日常合集", tag: "热", cat: "funny" },
  { q: "街头美食探店", tag: "荐", cat: "food" },
  { q: "可爱猫咪狗狗", tag: "新", cat: "pets" },
  { q: "舞蹈翻跳挑战", tag: "热", cat: "dance" },
  { q: "旅行风景大片", tag: "荐", cat: "travel" },
  { q: "高能游戏集锦", tag: "新", cat: "game" },
  { q: "体育精彩瞬间", tag: "热", cat: "sports" },
  { q: "数码科技评测", tag: "荐", cat: "tech" },
  { q: "动漫混剪燃向", tag: "新", cat: "anime" },
  { q: "居家健身跟练", tag: "荐", cat: "fitness" },
  { q: "电影高分混剪", tag: "热", cat: "movie" },
  { q: "实用手工技巧", tag: "荐", cat: "diy" },
  { q: "汽车性能实拍", tag: "新", cat: "car" },
  { q: "科普涨知识", tag: "荐", cat: "science" },
];

const KUAISHOU_HOT_POOL: HotItem[] = [
  { q: "乡村生活日常", tag: "热", cat: "travel" },
  { q: "爆笑段子合集", tag: "热", cat: "funny" },
  { q: "家常菜教学", tag: "荐", cat: "food" },
  { q: "热门翻唱现场", tag: "新", cat: "music" },
  { q: "热门游戏解说", tag: "热", cat: "game" },
  { q: "萌宠治愈时刻", tag: "荐", cat: "pets" },
  { q: "创意手工制作", tag: "新", cat: "diy" },
  { q: "健身燃脂打卡", tag: "荐", cat: "fitness" },
  { q: "热舞教学分解", tag: "热", cat: "dance" },
  { q: "影视精彩解说", tag: "荐", cat: "movie" },
  { q: "球场绝杀集锦", tag: "新", cat: "sports" },
  { q: "二次元宅舞", tag: "荐", cat: "anime" },
  { q: "科技小发明", tag: "新", cat: "tech" },
  { q: "趣味科普实验", tag: "荐", cat: "science" },
  { q: "美妆护肤教程", tag: "新", cat: "beauty" },
];

export function webHotSuggestions(site: ShortSite, likedCats: string[] = []): HotItem[] {
  const pool = site === "douyin" ? DOUYIN_HOT_POOL : KUAISHOU_HOT_POOL;
  const preferred = pool.filter((h) => likedCats.includes(h.cat));
  const others = pool.filter((h) => !likedCats.includes(h.cat));
  return [...preferred, ...others];
}

export async function webLiveHotWords(site: ShortSite, signal?: AbortSignal): Promise<HotItem[]> {
  if (site !== "douyin") return [];
  try {
    const raw = await request("douyin", `${ORIGIN.douyin}/aweme/v1/web/hot/search/list/?${dyParams}`, signal, undefined, 2500);
    const data = JSON.parse(raw);
    const list = data?.data?.word_list || data?.word_list || [];
    if (!Array.isArray(list)) return [];
    const out: HotItem[] = [];
    for (const item of list.slice(0, 12)) {
      const word = typeof item?.word === "string" ? item.word.trim() : "";
      if (!word) continue;
      const label = Number(item?.label);
      const tag: HotItem["tag"] = label === 3 ? "热" : label === 1 ? "新" : label === 8 ? "荐" : undefined;
      out.push({ q: word, tag, cat: "news" });
    }
    return out;
  } catch {
    return [];
  }
}

export function webLocalSuggest(site: ShortSite, q: string): string[] {
  const clean = q.trim();
  if (!clean) return [];
  const lower = clean.toLowerCase().replace(/^[@#]/, "");
  const out: string[] = [];
  const add = (s?: string) => {
    const t = (s || "").trim();
    if (!t || out.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    out.push(t);
  };
  for (const h of webHotSuggestions(site)) {
    if (h.q.toLowerCase().includes(lower)) add(h.q);
  }
  for (const c of CATS) {
    if (c.zh.includes(lower) || c.id.includes(lower)) {
      add(c.zh);
      add(`${c.zh}视频`);
      add(`${c.zh}推荐`);
    }
  }
  if (!clean.includes(" ") && lower.length >= 2) add(`#${lower}`);
  return out.slice(0, 8);
}

export async function webSuggest(site: ShortSite, q: string, onPartial?: (list: string[]) => void, signal?: AbortSignal): Promise<string[]> {
  const clean = q.trim();
  if (!clean) return [];
  const out = webLocalSuggest(site, clean);
  const merge = (items: string[]) => {
    const merged: string[] = [];
    for (const item of [...items, ...out]) {
      const t = item.trim();
      if (t && !merged.some((x) => x.toLowerCase() === t.toLowerCase())) merged.push(t);
    }
    out.length = 0;
    out.push(...merged.slice(0, 10));
    onPartial?.([...out]);
  };

  try {
    if (site === "douyin") {
      const raw = await request(
        "douyin",
        `${ORIGIN.douyin}/aweme/v1/web/search/sug/?${dyParams}&keyword=${encodeURIComponent(clean)}`,
        signal,
        undefined,
        2200
      );
      const data = JSON.parse(raw);
      const list = data?.sug_list || data?.data?.sug_list || [];
      const words = Array.isArray(list) ? list.map((x: any) => String(x?.content || x?.word || "")).filter(Boolean) : [];
      if (words.length) merge(words);
    } else {
      const raw = await request(
        "kuaishou",
        `${ORIGIN.kuaishou}/graphql`,
        signal,
        {
          operationName: "visionSearchSuggest",
          variables: { keyword: clean },
          query: "query visionSearchSuggest($keyword: String) { visionSearchSuggest(keyword: $keyword) { keywords } }",
        },
        2200
      );
      const data = JSON.parse(raw);
      const words = data?.data?.visionSearchSuggest?.keywords;
      if (Array.isArray(words) && words.length) merge(words.map(String));
    }
  } catch { /* fallback to local suggestions */ }

  return out.slice(0, 10);
}

export function applyWebVideoFilters(videos: Video[], sort: WebSearchSort = "0", publishTime: WebSearchTime = "0"): Video[] {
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

function usersFromVideos(videos: Video[]): WebUser[] {
  const list: WebUser[] = [];
  for (const v of videos) {
    if (!v.author) continue;
    list.push({
      id: v.authorId || v.author,
      name: v.author,
      avatar: v.avatar,
    });
  }
  return mergeUsers(list);
}

function extractDouyinTags(data: any): WebHashtag[] {
  const tags: WebHashtag[] = [];
  const visit = (o: any, depth: number) => {
    if (!o || typeof o !== "object" || depth > 10 || tags.length >= 24) return;
    if (!Array.isArray(o)) {
      const name = typeof o.hashtag_name === "string" ? o.hashtag_name
        : typeof o.cha_name === "string" ? o.cha_name : "";
      if (name) {
        tags.push({
          name,
          id: o.hashtag_id || o.cid ? String(o.hashtag_id || o.cid) : undefined,
          views: typeof o.view_count === "number" ? o.view_count : undefined,
          videoCount: typeof o.user_count === "number" ? o.user_count : undefined,
          desc: typeof o.desc === "string" ? o.desc : undefined,
        });
      }
    }
    for (const v of Object.values(o)) visit(v, depth + 1);
  };
  visit(data, 0);
  return tags;
}

export interface WebSearchOptions {
  page?: number;
  cursor?: string;
  sort?: WebSearchSort;
  publishTime?: WebSearchTime;
  signal?: AbortSignal;
  onPartial?: (partial: WebSearchResult) => void;
}

export async function webSearchGeneral(site: ShortSite, q: string, opts: WebSearchOptions = {}): Promise<WebSearchResult> {
  const raw = q.trim();
  if (!raw) return { users: [], videos: [], hashtags: [] };
  const page = opts.page ?? 1;
  const sort = opts.sort ?? "0";
  const publishTime = opts.publishTime ?? "0";
  const cacheKey = `gen|${site}|${raw.toLowerCase()}|${page}|${opts.cursor || ""}|${sort}|${publishTime}`;
  const hit = searchResultCache.get(cacheKey);
  if (hit) {
    opts.onPartial?.(hit);
    return hit;
  }

  // 1. Direct video URL / ID paste
  if (page === 1) {
    const id = videoId(site, raw);
    if (id) {
      const resolved = await resolveVideo(site, { id, title: id, author: "" }, opts.signal ?? new AbortController().signal).catch(
        () => ({ id, title: id, author: "" } as Video)
      );
      const directUsers = usersFromVideos([resolved]);
      const directRes: WebSearchResult = {
        users: directUsers,
        videos: [resolved],
        hashtags: collectHashtags([resolved]),
        hasMore: false,
      };
      opts.onPartial?.(directRes);
      searchResultCache.set(cacheKey, directRes);
      return directRes;
    }
  }

  const cleanKw = raw.replace(/^[@#]+/, "").trim() || raw;
  const kwEncoded = encodeURIComponent(cleanKw);
  let videos: Video[] = [];
  let users: WebUser[] = [];
  let extraTags: WebHashtag[] = [];
  let nextCursor: string | undefined;
  let hasMore = false;

  const apiTask = async () => {
    if (site === "douyin") {
      const sortParam = sort === "3" ? "2" : sort;
      const offset = Number(opts.cursor) || (page - 1) * 18;
      const url = `${ORIGIN.douyin}/aweme/v1/web/general/search/single/?${dyParams}&keyword=${kwEncoded}&offset=${offset}&count=18&sort_type=${sortParam}&publish_time=${publishTime}&search_channel=aweme_general`;
      let parsedData: any = null;
      try {
        parsedData = JSON.parse(await request("douyin", url, opts.signal));
      } catch {
        const fallbackUrl = `${ORIGIN.douyin}/aweme/v1/web/search/item/?${dyParams}&search_channel=aweme_video_web&keyword=${kwEncoded}&offset=${offset}&count=18&sort_type=${sortParam}&publish_time=${publishTime}`;
        parsedData = JSON.parse(await request("douyin", fallbackUrl, opts.signal));
      }
      const v = parsePayload("douyin", parsedData);
      const u = parseUsers("douyin", parsedData);
      extraTags = extractDouyinTags(parsedData);
      const next = parsedData?.cursor ?? parsedData?.offset;
      hasMore = Boolean(parsedData?.has_more ?? (v.length >= 6));
      nextCursor = next != null ? String(next) : hasMore ? String(offset + 18) : undefined;
      return { videos: v, users: u };
    }
    const ksData = await ksQuery(opts.signal, cleanKw, opts.cursor);
    const v = parsePayload("kuaishou", ksData);
    const u = parseUsers("kuaishou", ksData);
    const pcursor = ksData?.pcursor;
    hasMore = Boolean(pcursor && pcursor !== "no_more");
    nextCursor = hasMore ? String(pcursor) : undefined;
    return { videos: v, users: u };
  };

  const desktopTask = async () => {
    const searchUrl = catalogUrl(site, { name: "推荐" }, cleanKw, page);
    const rendered = await renderPage(site, searchUrl, opts.signal, page);
    if (rendered.videos.length > 0 && !nextCursor) {
      hasMore = page < 5;
      nextCursor = String(page + 1);
    }
    return { videos: rendered.videos, users: rendered.users || [] };
  };

  let done = false;
  const absorb = (chunk: { videos: Video[]; users: WebUser[] }) => {
    if (done || (!chunk.videos.length && !chunk.users.length)) return;
    videos = mergeVideos(videos, chunk.videos);
    users = mergeUsers(users, chunk.users);
    const filtered = applyWebVideoFilters(videos, sort, publishTime);
    const mergedUsers = mergeUsers(users, usersFromVideos(filtered));
    opts.onPartial?.({
      users: mergedUsers,
      videos: filtered,
      hashtags: collectHashtags(filtered, extraTags),
      cursor: nextCursor,
      hasMore,
    });
  };

  if (isNative) {
    const first = await new Promise<{ videos: Video[]; users: WebUser[] } | null>((resolve) => {
      let settled = false;
      let failed = 0;
      for (const work of [apiTask(), desktopTask()]) {
        work.then(
          (r) => {
            if (!r.videos.length && !r.users.length) {
              if (++failed === 2 && !settled) { settled = true; resolve(null); }
              return;
            }
            absorb(r);
            if (!settled) { settled = true; resolve(r); }
          },
          () => {
            if (++failed === 2 && !settled) { settled = true; resolve(null); }
          }
        );
      }
    });
    if (!first) {
      done = true;
      throw new Error("Search unavailable");
    }
  } else {
    const apiRes = await apiTask().catch(() => null);
    if (apiRes && (apiRes.videos.length || apiRes.users.length)) {
      absorb(apiRes);
    } else {
      const dRes = await desktopTask();
      absorb(dRes);
    }
  }
  done = true;

  const finalVideos = applyWebVideoFilters(videos, sort, publishTime);
  const finalUsers = mergeUsers(users, usersFromVideos(finalVideos));
  const finalResult: WebSearchResult = {
    users: finalUsers,
    videos: finalVideos,
    hashtags: collectHashtags(finalVideos, extraTags),
    cursor: nextCursor,
    hasMore,
  };
  if (finalVideos.length || finalUsers.length) {
    searchResultCache.set(cacheKey, finalResult);
  }
  return finalResult;
}

export async function webSearchVideos(site: ShortSite, q: string, opts: WebSearchOptions = {}): Promise<WebSearchResult> {
  const cleanKw = q.trim().replace(/^[@#]+/, "").trim();
  if (!cleanKw) return { users: [], videos: [], hashtags: [] };
  const page = opts.page ?? 1;
  const sort = opts.sort ?? "0";
  const publishTime = opts.publishTime ?? "0";
  const cacheKey = `vid|${site}|${cleanKw.toLowerCase()}|${page}|${opts.cursor || ""}|${sort}|${publishTime}`;
  const hit = searchResultCache.get(cacheKey);
  if (hit) {
    opts.onPartial?.(hit);
    return hit;
  }

  if (site === "douyin") {
    try {
      const sortParam = sort === "3" ? "2" : sort;
      const offset = Number(opts.cursor) || (page - 1) * 18;
      const url = `${ORIGIN.douyin}/aweme/v1/web/search/item/?${dyParams}&search_channel=aweme_video_web&keyword=${encodeURIComponent(cleanKw)}&offset=${offset}&count=18&sort_type=${sortParam}&publish_time=${publishTime}`;
      const data = JSON.parse(await request("douyin", url, opts.signal));
      const videos = applyWebVideoFilters(parsePayload("douyin", data), sort, publishTime);
      if (videos.length > 0) {
        const hasMore = Boolean(data?.has_more ?? videos.length >= 6);
        const res: WebSearchResult = {
          users: usersFromVideos(videos),
          videos,
          hashtags: collectHashtags(videos, extractDouyinTags(data)),
          cursor: data?.cursor != null ? String(data.cursor) : hasMore ? String(offset + 18) : undefined,
          hasMore,
        };
        searchResultCache.set(cacheKey, res);
        opts.onPartial?.(res);
        return res;
      }
    } catch { /* fallback to general */ }
  }
  return webSearchGeneral(site, q, opts);
}

export async function webSearchUsers(
  site: ShortSite,
  q: string,
  opts: { page?: number; cursor?: string; signal?: AbortSignal; onPartial?: (users: WebUser[]) => void } = {}
): Promise<{ users: WebUser[]; cursor?: string; hasMore?: boolean }> {
  const cleanKw = q.trim().replace(/^[@#]+/, "").trim();
  if (!cleanKw) return { users: [] };
  const page = opts.page ?? 1;
  let users: WebUser[] = [];
  let cursor: string | undefined;
  let hasMore = false;

  try {
    if (site === "douyin") {
      const offset = Number(opts.cursor) || (page - 1) * 15;
      const raw = await request(
        "douyin",
        `${ORIGIN.douyin}/aweme/v1/web/discover/search/?${dyParams}&keyword=${encodeURIComponent(cleanKw)}&offset=${offset}&count=15&search_channel=aweme_user_web`,
        opts.signal
      );
      const data = JSON.parse(raw);
      users = parseUsers("douyin", data);
      hasMore = Boolean(data?.has_more);
      cursor = data?.cursor != null ? String(data.cursor) : hasMore ? String(offset + 15) : undefined;
      if (users.length) opts.onPartial?.(users);
    } else {
      const raw = await request(
        "kuaishou",
        `${ORIGIN.kuaishou}/graphql`,
        opts.signal,
        {
          operationName: "visionSearchUser",
          variables: { keyword: cleanKw, pcursor: opts.cursor || "", page: "search" },
          query: "query visionSearchUser($keyword: String, $pcursor: String, $page: String) { visionSearchUser(keyword: $keyword, pcursor: $pcursor, page: $page) { users { id name headerUrl fansCount verified } pcursor } }",
        }
      );
      const data = JSON.parse(raw);
      const node = data?.data?.visionSearchUser;
      users = parseUsers("kuaishou", node);
      hasMore = Boolean(node?.pcursor && node.pcursor !== "no_more");
      cursor = hasMore ? String(node.pcursor) : undefined;
      if (users.length) opts.onPartial?.(users);
    }
  } catch { /* fallback below */ }

  if (!users.length && isNative) {
    try {
      const uUrl = site === "douyin"
        ? `${ORIGIN.douyin}/search/${encodeURIComponent(cleanKw)}?type=user`
        : `${ORIGIN.kuaishou}/search/author?searchKey=${encodeURIComponent(cleanKw)}`;
      const rendered = await renderPage(site, uUrl, opts.signal, page);
      users = mergeUsers(rendered.users || [], usersFromVideos(rendered.videos));
      if (users.length) opts.onPartial?.(users);
    } catch { /* fallback to general search */ }
  }

  if (!users.length && page === 1) {
    const gen = await webSearchGeneral(site, cleanKw, { signal: opts.signal }).catch(() => null);
    if (gen) {
      users = mergeUsers(gen.users, usersFromVideos(gen.videos));
    }
  }

  return { users, cursor, hasMore };
}

export async function webHashtag(
  site: ShortSite,
  tagName: string,
  page = 1,
  cursor?: string,
  signal?: AbortSignal
): Promise<{ info: WebHashtag; videos: Video[]; cursor?: string; hasMore?: boolean }> {
  const clean = tagName.trim().replace(/^#+/, "");
  if (!clean) return { info: { name: "" }, videos: [] };
  const res = await webSearchGeneral(site, `#${clean}`, { page, cursor, signal }).catch(async () => {
    const rendered = await renderPage(site, tagUrl(site, clean), signal, page);
    return {
      users: rendered.users || [],
      videos: rendered.videos,
      hashtags: collectHashtags(rendered.videos),
      cursor: page < 5 ? String(page + 1) : undefined,
      hasMore: rendered.videos.length > 0 && page < 5,
    };
  });
  const tagInfo = res.hashtags.find((t) => t.name.toLowerCase() === clean.toLowerCase()) || {
    name: clean,
    videoCount: res.videos.length || undefined,
  };
  return {
    info: tagInfo,
    videos: res.videos,
    cursor: res.cursor,
    hasMore: res.hasMore,
  };
}

export async function webCreator(
  site: ShortSite,
  authorName: string,
  authorId?: string,
  signal?: AbortSignal
): Promise<{ user: WebUser; videos: Video[] }> {
  let user: WebUser = { id: authorId || authorName, name: authorName };
  let videos: Video[] = [];

  if (authorId) {
    try {
      if (site === "douyin") {
        const raw = await request(
          "douyin",
          `${ORIGIN.douyin}/aweme/v1/web/aweme/post/?${dyParams}&sec_user_id=${encodeURIComponent(authorId)}&count=18&max_cursor=0`,
          signal
        );
        const data = JSON.parse(raw);
        videos = parsePayload("douyin", data);
        const parsedUsers = parseUsers("douyin", data);
        if (parsedUsers[0]) user = mergeUsers([parsedUsers[0]], [user])[0];
      } else {
        const raw = await request(
          "kuaishou",
          `${ORIGIN.kuaishou}/graphql`,
          signal,
          {
            operationName: "visionProfilePhotoList",
            variables: { userId: authorId, pcursor: "", page: "profile" },
            query: `query visionProfilePhotoList($userId: String, $pcursor: String, $page: String) { visionProfilePhotoList(userId: $userId, pcursor: $pcursor, page: $page) { feeds { ${photo} } pcursor } }`,
          }
        );
        const data = JSON.parse(raw);
        videos = parsePayload("kuaishou", data);
        const parsedUsers = parseUsers("kuaishou", data);
        if (parsedUsers[0]) user = mergeUsers([parsedUsers[0]], [user])[0];
      }
    } catch { /* fallback to desktop user page */ }

    if (!videos.length && isNative) {
      try {
        const rendered = await renderPage(site, userUrl(site, authorId), signal, 1);
        videos = rendered.videos;
        if (rendered.users?.[0]) user = mergeUsers([rendered.users[0]], [user])[0];
      } catch { /* fallback to search by name */ }
    }
  }

  if (!videos.length && authorName) {
    const searchName = authorName.replace(/^@+/, "").trim();
    if (searchName) {
      const res = await webSearchGeneral(site, searchName, { signal }).catch(() => null);
      if (res) {
        const lower = searchName.toLowerCase();
        const exact = res.videos.filter(
          (v) => (authorId && v.authorId === authorId) || v.author.toLowerCase() === lower || v.author.toLowerCase().includes(lower)
        );
        videos = exact.length ? exact : res.videos;
        const matchedUser = res.users.find(
          (u) => (authorId && u.id === authorId) || u.name.toLowerCase() === lower
        );
        if (matchedUser) user = mergeUsers([matchedUser], [user])[0];
      }
    }
  }

  if (!user.avatar && videos[0]?.avatar) {
    user = { ...user, avatar: videos[0].avatar };
  }
  return { user, videos };
}

function sortByNewest(videos: Video[]): Video[] {
  return [...videos].sort((a, b) => (b.createTime ?? 0) - (a.createTime ?? 0));
}

export async function webFollowingFeed(
  site: ShortSite,
  follows: { id: string; name: string; avatar?: string }[],
  onPartial?: (videos: Video[]) => void,
  signal?: AbortSignal
): Promise<Video[]> {
  let acc: Video[] = [];
  await Promise.all(
    follows.slice(0, 12).map((f) =>
      webCreator(site, f.name, f.id !== f.name ? f.id : undefined, signal)
        .then((res) => {
          if (!res.videos.length) return;
          acc = sortByNewest(mergeVideos(acc, res.videos));
          onPartial?.(acc);
        })
        .catch(() => {})
    )
  );
  return sortByNewest(acc);
}
