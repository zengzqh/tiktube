import { BriefCache } from "../lib/briefCache";
import { registerPlugin } from "@capacitor/core";
import { getNativeStreamPort, isNative, requestRaw, onClearMemoryCache } from "../lib/http";
import { CATS } from "../lib/cats";
import { channelLink, mediaUrl, mergeVideos, ORIGIN, validId, videoId, videoUrl, type Channel, type Page, type Site, type Video } from "./model";
import { biliSources, cleanSnapshot, parseDesktopHtml, parsePayload, readCards } from "./parse";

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

function check(signal: AbortSignal) {
  if (signal.aborted) throw new Error("cancelled");
}

async function request(site: Site, url: string, signal: AbortSignal, body?: object) {
  check(signal);
  const origin = ORIGIN[site];
  const headers = { Referer: `${origin}/`, Origin: origin, ...(body ? { "Content-Type": "application/json" } : {}) };
  const res = await requestRaw({ url, method: body ? "POST" : "GET", headers, body, timeoutMs: 5500, directOnly: true });
  check(signal);
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
  return res.text;
}

let seq = 0;
async function renderPage(site: Site, url: string, signal: AbortSignal, page: number, target?: string): Promise<Page> {
  check(signal);
  if (!isNative) {
    // Browser preview and the CLI have no Android renderer. Use only readable first-party responses.
    const html = await request(site, url, signal);
    const cards = typeof DOMParser === "undefined" ? { videos: [], channels: [] } : readCards(site, new DOMParser().parseFromString(html, "text/html"));
    return { videos: mergeVideos(parseDesktopHtml(site, html, target), cards.videos), channels: cards.channels };
  }
  const key = `page-${++seq}`;
  const stop = () => { void pages.cancel({ key }).catch(() => {}); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    const result = await pages.read({ key, url, page, target });
    check(signal);
    return cleanSnapshot(site, result);
  } finally { signal.removeEventListener("abort", stop); }
}

// Only fields used by the guest desktop player and cards, no account operations.
const photo = `author { name } photo { id caption duration coverUrl photoUrl viewCount }`;
async function ksQuery(signal: AbortSignal, keyword: string, cursor?: string, id?: string) {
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

async function webCatalog(site: Site, channel: Channel, query: string, page: number, signal: AbortSignal, cursor?: string): Promise<Page> {
  const term = query || (channel.name !== "推荐" ? channel.name : "");
  const q = encodeURIComponent(term);
  let data;
  if (site === "douyin") {
    const path = term ? `search/item/?${dyParams}&search_channel=aweme_video_web&keyword=${q}&offset=${(page - 1) * 18}`
      : `tab/feed/?${dyParams}&channel_id=0&max_cursor=${Number(cursor) || 0}`;
    data = JSON.parse(await request(site, `${ORIGIN.douyin}/aweme/v1/web/${path}&count=18`, signal));
  } else if (site === "kuaishou") {
    data = await ksQuery(signal, term, cursor);
  } else {
    const path = !query && channel.rid ? `dynamic/region?rid=${channel.rid}&pn=${page}&ps=20`
      : !query && channel.name === "热门" ? `popular?pn=${page}&ps=20`
      : term ? `search/type?search_type=video&keyword=${q}&page=${page}`
      : `index/top/feed/rcmd?fresh_idx=${page}&ps=20&feed_version=V8`;
    data = JSON.parse(await request(site, `${biliApi}/web-interface/${path}`, signal));
    if (!query && channel.rid && page === 1 && !data?.data?.archives?.length) {
      data = JSON.parse(await request(site, `${biliApi}/web-interface/ranking/v2?rid=${channel.rid}&type=all`, signal));
    }
    if (!term && !data?.data?.item?.length && !data?.data?.list?.length) {
      data = JSON.parse(await request(site, `${biliApi}/web-interface/popular?pn=${page}&ps=20`, signal));
    }
  }
  const next = data?.pcursor ?? data?.max_cursor ?? data?.cursor;
  return { channels: [], videos: parsePayload(site, data).slice(0, 48), cursor: next == null ? undefined : String(next).slice(0, 256) };
}

const catalogCache = new BriefCache<Page>(12, 45_000);
onClearMemoryCache(() => catalogCache.clear());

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
  const url = `${biliApi}/player/playurl?bvid=${info.id}&cid=${info.cid}&qn=64&fnver=0&fourk=0`;
  // Muxed MP4 and DASH support varies by video; neither format should wait for
  // the other's full timeout before it can become playable.
  return new Promise<Video>((resolve, reject) => {
    let failed = 0;
    for (const flag of [1, 16]) {
      const task = async () => {
        const response = JSON.parse(await request("bili", `${url}&fnval=${flag}`, signal));
        const sources = biliSources(response);
        if (!sources.length) throw new Error("No playable format");
        return { ...info, sources };
      };
      task().then(resolve, () => { if (++failed === 2) reject(new Error("No public Bilibili format")); });
    }
  });
}

/** Saved cards contain no signed links; look up a fresh public stream by ID each time. */
const streamCache = new Map<string, { time: number; video: Video }>();
onClearMemoryCache(() => streamCache.clear());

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
  const desktop = async () => {
    const result = await renderPage(site, url, signal, 1, id);
    const match = result.videos.find((v) => v.id === id && v.sources?.length);
    if (!match) throw new Error("No desktop stream");
    return mergeVideos([match], [video])[0];
  };
  if (isNative && site !== "bili") {
    // The unsigned guest API may be rejected. Start the real desktop page immediately,
    // rather than waiting through API + HTML timeouts before attempting page execution.
    return new Promise<Video>((resolve, reject) => {
      let failed = 0;
      for (const task of [api(), desktop()]) task.then(resolve, () => {
        if (++failed === 2) reject(new Error("No playable public stream"));
      });
    });
  }
  try { return await api(); } catch { check(signal); }
  try {
    const html = await request(site, url, signal);
    const match = parseDesktopHtml(site, html, id).find((v) => v.sources?.length);
    if (match) return mergeVideos([match], [video])[0];
  } catch { check(signal); }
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
