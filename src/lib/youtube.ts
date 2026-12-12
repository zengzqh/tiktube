import { BriefCache } from "./briefCache";
import { getText, postJson, getJson, lang, onClearMemoryCache } from "./http";

/** 从 YouTube 电脑网页版抓取：搜索页 / 频道页 / 观看页(next 接口) 都是直接解析网页里的 ytInitialData */

export interface YTVideo {
  id: string;
  title: string;
  channel: string;
  handle?: string;
  avatar?: string;
  dur?: string;
  views?: string;
  published?: string;
  short?: boolean;
  cat?: string;
}

export interface YTPage {
  videos: YTVideo[];
  shorts: YTVideo[];
  token?: string;
}

export interface YTComment {
  id: string;
  author: string;
  avatar?: string;
  text: string;
  likes?: string;
  time?: string;
  replies?: string;
}

export interface YTWatch {
  title: string;
  views?: string;
  published?: string;
  description?: string;
  channel: { name: string; handle?: string; avatar?: string; subs?: string };
  related: YTVideo[];
  commentToken?: string;
  commentCount?: string;
}

export const ytThumb = (id: string, q: "mq" | "hq" | "sd" = "hq") => `https://i.ytimg.com/vi/${id}/${q}default.jpg`;

const txt = (t: any): string => {
  if (!t) return "";
  if (typeof t === "string") return t;
  if (t.simpleText) return t.simpleText;
  if (t.content) return t.content;
  if (Array.isArray(t.runs)) return t.runs.map((r: any) => r.text).join("");
  return "";
};

function walk(o: any, fn: (k: string, v: any) => void) {
  if (!o || typeof o !== "object") return;
  if (Array.isArray(o)) {
    for (const x of o) walk(x, fn);
    return;
  }
  for (const k in o) {
    fn(k, o[k]);
    walk(o[k], fn);
  }
}

function initialData(html: string): any {
  const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/) || html.match(/ytInitialData"\]\s*=\s*(\{[\s\S]*?\});<\/script>/);
  if (!m) throw new Error("no ytInitialData");
  return JSON.parse(m[1]);
}

const refOf = (s: string): string | undefined => {
  const m = s.match(/"(?:url|canonicalBaseUrl)":"\/(@[^"/?]+|channel\/UC[\w-]+)/) || s.match(/"browseId":"(UC[\w-]+)"/);
  if (!m) return undefined;
  return m[1].replace("channel/", "");
};

function fromVideoRenderer(r: any): YTVideo | null {
  if (!r.videoId) return null;
  const by = r.longBylineText || r.ownerText || r.shortBylineText;
  const run = by?.runs?.[0];
  const be = run?.navigationEndpoint?.browseEndpoint;
  const handle = be?.canonicalBaseUrl?.replace(/^\//, "") || be?.browseId;
  const avatar = r.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.thumbnail?.thumbnails?.[0]?.url || r.channelThumbnail?.channelThumbnailWithLinkRenderer?.thumbnail?.thumbnails?.[0]?.url;
  const dur = txt(r.lengthText) || undefined;
  return {
    id: r.videoId,
    title: txt(r.title),
    channel: run?.text || "",
    handle,
    avatar,
    dur,
    views: txt(r.shortViewCountText) || txt(r.viewCountText) || undefined,
    published: txt(r.publishedTimeText) || undefined,
  };
}

const isViews = (s: string) => /观看|播放|views?|^[\d.,]+\s*[万亿kKmMbB]?$/.test(s.trim());
const isTime = (s: string) => /前|ago|直播|Streamed|Premiered/.test(s) && !isViews(s);

function fromLockup(l: any): YTVideo | null {
  if (l.contentType && !String(l.contentType).includes("VIDEO")) return null;
  const id = l.contentId;
  if (!id || String(id).length !== 11) return null;
  const meta = l.metadata?.lockupMetadataViewModel;
  const title = txt(meta?.title);
  const parts: string[] = [];
  walk(meta?.metadata?.contentMetadataViewModel?.metadataRows, (k, v) => {
    if (k === "text" && v?.content) parts.push(v.content);
  });
  const views = parts.find(isViews);
  const published = parts.find(isTime);
  const channel = parts.find((p) => p !== views && p !== published) || "";
  let dur: string | undefined;
  walk(l.contentImage, (k, v) => {
    if (k === "thumbnailBadgeViewModel" && v?.text && !dur) dur = v.text;
  });
  const avatar = meta?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources?.[0]?.url;
  const handle = meta?.image ? refOf(JSON.stringify(meta.image)) : undefined;
  return { id, title, channel, handle, avatar, dur, views, published };
}

function fromShort(s: any): YTVideo | null {
  const id = s.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || String(s.entityId || "").replace("shorts-shelf-item-", "");
  if (!id || id.length !== 11) return null;
  const title = txt(s.overlayMetadata?.primaryText) || String(s.accessibilityText || "").split(",")[0];
  return { id, title, channel: "", views: txt(s.overlayMetadata?.secondaryText) || undefined, short: true, dur: "Shorts" };
}

function fromReel(r: any): YTVideo | null {
  if (!r.videoId) return null;
  return { id: r.videoId, title: txt(r.headline), channel: "", views: txt(r.viewCountText) || undefined, short: true, dur: "Shorts" };
}

export function parseItems(data: any): YTPage {
  const vids = new Map<string, YTVideo>();
  const shorts = new Map<string, YTVideo>();
  let token: string | undefined;
  walk(data, (k, v) => {
    if (!v || typeof v !== "object") return;
    let item: YTVideo | null = null;
    if (k === "videoRenderer" || k === "compactVideoRenderer" || k === "gridVideoRenderer") item = fromVideoRenderer(v);
    else if (k === "lockupViewModel") item = fromLockup(v);
    else if (k === "shortsLockupViewModel") {
      const s = fromShort(v);
      if (s) shorts.set(s.id, s);
    } else if (k === "reelItemRenderer") {
      const s = fromReel(v);
      if (s) shorts.set(s.id, s);
    } else if (k === "continuationItemRenderer") {
      const t = v.continuationEndpoint?.continuationCommand?.token;
      if (t) token = t;
    }
    if (item && item.title && !vids.has(item.id)) {
      const secs = durSecs(item.dur);
      if (secs !== null && secs <= 61) item.short = true;
      vids.set(item.id, item);
    }
  });
  return { videos: [...vids.values()], shorts: [...shorts.values()], token };
}

export function durSecs(d?: string): number | null {
  if (!d || !/^\d+(:\d+)+$/.test(d)) return null;
  return d.split(":").reduce((a, b) => a * 60 + Number(b), 0);
}

const ctx = () => ({ client: { clientName: "WEB", clientVersion: "2.20250101.00.00", hl: lang.hl, gl: lang.gl } });
const enc = encodeURIComponent;

const searchCache = new BriefCache<YTPage>(16, 60_000);
const searchPending = new Map<string, Promise<YTPage>>();
onClearMemoryCache(() => { searchCache.clear(); searchPending.clear(); });

export async function ytSearch(q: string): Promise<YTPage> {
  const key = `${lang.hl}:${lang.gl}:${q}`;
  const hit = searchCache.get(key);
  if (hit) return hit;
  const pending = searchPending.get(key);
  if (pending) return pending;
  const job = searchFresh(q).then((page) => {
    if (page.videos.length || page.shorts.length) searchCache.set(key, page);
    return page;
  }).finally(() => { if (searchPending.get(key) === job) searchPending.delete(key); });
  searchPending.set(key, job);
  return job;
}

async function searchFresh(q: string): Promise<YTPage> {
  const html = await getText(`https://www.youtube.com/results?search_query=${enc(q)}&hl=${lang.hl}&gl=${lang.gl}`);
  return parseItems(initialData(html));
}

export interface YTTopic {
  name: string;
  continuation?: string;
  browseId?: string;
  params?: string;
}

/** The web home page supplies regional chips and their browse commands. */
export function parseYTTopics(data: unknown): YTTopic[] {
  const topics = new Map<string, YTTopic>();
  walk(data, (key, value) => {
    if (!value || (key !== "chipCloudChipRenderer" && key !== "chipViewModel")) return;
    const name = txt(value.text || value.displayText || value.title).trim();
    if (!name || name.length > 24 || /^(全部|所有|all)$/i.test(name) || topics.size >= 40) return;
    const ep = value.navigationEndpoint || value.onTap?.innertubeCommand || value.serviceEndpoint;
    const browse = ep?.browseEndpoint;
    topics.set(name, { name, continuation: ep?.continuationCommand?.token, browseId: browse?.browseId, params: browse?.params });
  });
  return [...topics.values()];
}

export async function ytTopics(): Promise<YTTopic[]> {
  const html = await getText(`https://www.youtube.com/?hl=${lang.hl}&gl=${lang.gl}`);
  return parseYTTopics(initialData(html));
}

export async function ytTopic(topic: YTTopic): Promise<YTPage> {
  if (topic.continuation) return ytMore(topic.continuation, true);
  if (topic.browseId) {
    const d = await postJson("https://www.youtube.com/youtubei/v1/browse?prettyPrint=false", {
      context: ctx(), browseId: topic.browseId, params: topic.params,
    });
    return parseItems(d);
  }
  const paths: Record<string, string> = { 音乐: "music", 游戏: "gaming", 体育: "sports", 资讯: "news" };
  const path = paths[topic.name];
  if (!path) throw new Error("no public browse endpoint");
  return parseItems(initialData(await getText(`https://www.youtube.com/${path}?hl=${lang.hl}&gl=${lang.gl}`)));
}

export async function ytMore(token: string, browse = false): Promise<YTPage> {
  const endpoint = browse ? "browse" : "search";
  const d = await postJson(`https://www.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, { context: ctx(), continuation: token });
  return parseItems(d);
}

export async function ytSuggest(q: string): Promise<string[]> {
  if (!q.trim()) return [];
  try {
    const d = await getJson(`https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=${lang.hl}&q=${enc(q)}`);
    return (d?.[1] || []).slice(0, 8);
  } catch {
    return [];
  }
}

export async function ytWatch(id: string): Promise<YTWatch> {
  const d = await postJson("https://www.youtube.com/youtubei/v1/next?prettyPrint=false", { context: ctx(), videoId: id });
  let primary: any, secondary: any;
  walk(d, (k, v) => {
    if (k === "videoPrimaryInfoRenderer") primary = v;
    if (k === "videoSecondaryInfoRenderer") secondary = v;
  });
  const owner = secondary?.owner?.videoOwnerRenderer;
  const be = owner?.navigationEndpoint?.browseEndpoint;
  const page = parseItems(d.contents?.twoColumnWatchNextResults?.secondaryResults || {});
  let commentToken: string | undefined;
  for (const c of d.contents?.twoColumnWatchNextResults?.results?.results?.contents || []) {
    const s = c.itemSectionRenderer;
    if (s?.sectionIdentifier === "comment-item-section") {
      commentToken = s.contents?.[0]?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    }
  }
  let commentCount: string | undefined;
  for (const p of d.engagementPanels || []) {
    const r = p.engagementPanelSectionListRenderer;
    if (r?.panelIdentifier === "engagement-panel-comments-section") {
      commentCount = txt(r.header?.engagementPanelTitleHeaderRenderer?.contextualInfo) || undefined;
    }
  }
  return {
    title: txt(primary?.title),
    views: txt(primary?.viewCount?.videoViewCountRenderer?.viewCount) || txt(primary?.viewCount?.videoViewCountRenderer?.shortViewCount) || undefined,
    published: txt(primary?.dateText) || undefined,
    description: secondary?.attributedDescription?.content || txt(secondary?.description) || undefined,
    channel: {
      name: txt(owner?.title),
      handle: be?.canonicalBaseUrl?.replace(/^\//, "") || be?.browseId,
      avatar: owner?.thumbnail?.thumbnails?.[0]?.url,
      subs: txt(owner?.subscriberCountText) || undefined,
    },
    related: page.videos,
    commentToken,
    commentCount,
  };
}

export async function ytComments(token: string): Promise<{ comments: YTComment[]; token?: string }> {
  const d = await postJson("https://www.youtube.com/youtubei/v1/next?prettyPrint=false", { context: ctx(), continuation: token });
  const muts = d.frameworkUpdates?.entityBatchUpdate?.mutations || [];
  const toolbars = new Map<string, any>();
  const comments: YTComment[] = [];
  for (const m of muts) {
    const t = m.payload?.engagementToolbarStateEntityPayload;
    if (t) toolbars.set(m.entityKey, t);
  }
  for (const m of muts) {
    const c = m.payload?.commentEntityPayload;
    if (!c) continue;
    if (c.properties?.replyLevel > 0) continue;
    comments.push({
      id: c.properties.commentId,
      author: c.author?.displayName || "",
      avatar: c.author?.avatarThumbnailUrl,
      text: c.properties?.content?.content || "",
      likes: c.toolbar?.likeCountNotliked && c.toolbar.likeCountNotliked !== "0" ? c.toolbar.likeCountNotliked : undefined,
      time: c.properties?.publishedTime,
      replies: c.toolbar?.replyCount && c.toolbar.replyCount !== "0" ? c.toolbar.replyCount : undefined,
    });
  }
  let next: string | undefined;
  for (const e of d.onResponseReceivedEndpoints || []) {
    const items = e.reloadContinuationItemsCommand?.continuationItems || e.appendContinuationItemsAction?.continuationItems || [];
    const last = items[items.length - 1];
    const t = last?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    if (t) next = t;
  }
  return { comments, token: next };
}

export interface YTChannel {
  name: string;
  avatar?: string;
  description?: string;
  videos: YTVideo[];
  token?: string;
}

export async function ytChannel(ref: string): Promise<YTChannel> {
  const path = ref.startsWith("@") ? ref : ref.startsWith("UC") ? `channel/${ref}` : ref;
  const html = await getText(`https://www.youtube.com/${path}/videos?hl=${lang.hl}&gl=${lang.gl}`);
  const d = initialData(html);
  const meta = d.metadata?.channelMetadataRenderer;
  const page = parseItems(d.contents || {});
  return {
    name: meta?.title || ref,
    avatar: meta?.avatar?.thumbnails?.[0]?.url,
    description: meta?.description,
    videos: page.videos.map((v) => ({ ...v, channel: v.channel || meta?.title || "", handle: v.handle || ref, avatar: v.avatar || meta?.avatar?.thumbnails?.[0]?.url })),
    token: page.token,
  };
}

export const YT_PLAYER_ORIGIN = "https://www.youtube-nocookie.com";
export const ytEmbedUrl = (id: string, opts: { autoplay?: boolean; muted?: boolean; short?: boolean; start?: number } = {}) => {
  const p = new URLSearchParams({
    autoplay: opts.autoplay === false ? "0" : "1",
    playsinline: "1",
    rel: "0",
    modestbranding: "1",
    hl: lang.hl,
    mute: opts.muted ? "1" : "0",
  });
  p.set("enablejsapi", "1");
  if (typeof location !== "undefined" && location.origin.startsWith("http")) p.set("origin", location.origin);
  if (opts.start && opts.start > 0) p.set("start", String(Math.floor(opts.start)));
  if (opts.short) {
    p.set("controls", "0");
    p.set("loop", "1");
    p.set("playlist", id);
  }
  return `${YT_PLAYER_ORIGIN}/embed/${enc(id)}?${p.toString()}`;
};
