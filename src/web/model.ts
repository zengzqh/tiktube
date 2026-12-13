import type { DesktopSite } from "../lib/progress";
import type { WebMini } from "../lib/store";

export type Site = DesktopSite;
export type ShortSite = "douyin" | "kuaishou";
export interface Source {
  src: string;
  audio?: string; // Bilibili DASH has independent video and audio tracks
}
export interface Video extends WebMini {
  cid?: string;
  views?: string;
  avatar?: string;
  likes?: number;
  comments?: number;
  shares?: number;
  plays?: number;
  music?: string;
  createTime?: number;
  w?: number;
  h?: number;
  sources?: Source[];
}
export interface WebUser {
  id: string;
  name: string;
  handle?: string;
  avatar?: string;
  bio?: string;
  followers?: number;
  likes?: number;
  videos?: number;
  verified?: boolean;
}
export interface WebHashtag {
  name: string;
  id?: string;
  views?: number;
  videoCount?: number;
  desc?: string;
}
export type WebSearchSort = "0" | "1" | "3";
export type WebSearchTime = "0" | "1" | "7" | "30" | "180";
export interface WebSearchResult {
  users: WebUser[];
  videos: Video[];
  hashtags: WebHashtag[];
  cursor?: string;
  hasMore?: boolean;
}
export interface Channel {
  name: string;
  href?: string;
  rid?: number;
}
export interface Page {
  videos: Video[];
  channels: Channel[];
  users?: WebUser[];
  cursor?: string;
}
export const ORIGIN = {
  douyin: "https://www.douyin.com",
  kuaishou: "https://www.kuaishou.com",
  bili: "https://www.bilibili.com",
};
export const SITE_NAME = { douyin: "抖音", kuaishou: "快手", bili: "bilibili" };
const ID = { douyin: /^\d{8,24}$/, kuaishou: /^[\w-]{6,48}$/, bili: /^BV[a-zA-Z0-9]{10}$/ };
export const validId = (site: Site, id: string) => ID[site].test(id);
export function videoUrl(site: Site, id: string) {
  return `${ORIGIN[site]}/${site === "kuaishou" ? "short-video" : "video"}/${encodeURIComponent(id)}`;
}
export function userUrl(site: Site, authorId: string) {
  if (site === "douyin") return `${ORIGIN.douyin}/user/${encodeURIComponent(authorId)}`;
  if (site === "kuaishou") return `${ORIGIN.kuaishou}/profile/${encodeURIComponent(authorId)}`;
  return `https://space.bilibili.com/${encodeURIComponent(authorId)}`;
}
export function tagUrl(site: ShortSite, tag: string) {
  const clean = tag.trim().replace(/^#+/, "");
  return site === "douyin"
    ? `${ORIGIN.douyin}/search/${encodeURIComponent(`#${clean}`)}?type=video`
    : `${ORIGIN.kuaishou}/search/video?searchKey=${encodeURIComponent(clean)}`;
}
function queryParam(search: string, key: string): string | undefined {
  if (!search) return;
  const rx = new RegExp(`(?:^|[?&])${key}=([^&]*)`);
  const m = search.match(rx);
  if (!m) return;
  try { return decodeURIComponent(m[1].replace(/\+/g, " ")); } catch { return m[1]; }
}

export function videoId(site: Site, input: string): string | undefined {
  if (site === "bili" && validId(site, input)) return input;
  if (site === "douyin" && /^\d{15,24}$/.test(input.trim())) return input.trim();
  try {
    const url = new URL(input, ORIGIN[site]);
    if (url.origin !== ORIGIN[site]) return;
    const id = (site === "douyin" && queryParam(url.search, "modal_id")) ||
      url.pathname.match(site === "kuaishou" ? /^\/short-video\/([\w-]+)/ : /^\/video\/([\w-]+)/)?.[1];
    if (id && validId(site, id)) return id;
  } catch { /* not a link */ }
}

const CDN: Record<Site, string[]> = {
  douyin: ["douyinvod.com", "douyincdn.com", "douyinpic.com", "douyin.com", "iesdouyin.com", "snssdk.com", "zijieapi.com", "pstatp.com", "bytegecko.com", "byteoversea.com", "amemv.com", "bytecdn.cn", "bytev.com", "bytev.biz", "byteimg.com", "bytedance.com"],
  kuaishou: ["kwaivideo.com", "kwaicdn.com", "kwimgs.com", "eckwai.com", "kwai.com", "kwai.net", "gifshow.com", "yximgs.com", "ks-cdn.com", "kuaishou.com", "kuaishouzt.com", "ksapisrv.com"],
  bili: ["bilivideo.com", "bilivideo.cn", "bilivideo.net", "biliapi.net", "biliapi.com", "hdslb.com", "szbdyd.com", "acgvideo.com", "akamaized.net", "upos-hz-mirrorakam.akamaized.net"],
};

/** Never treat a scraped URL as an arbitrary proxy destination. Android checks each redirect too. */
export function webUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value || value.length > 6000) return;
  try {
    const url = new URL(value.startsWith("//") ? `https:${value}` : value);
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:" || url.port || url.username || url.password) return;
    return url.href;
  } catch { return; }
}
export function mediaUrl(site: Site, raw: unknown): string | undefined {
  const value = webUrl(raw);
  if (!value) return;
  const { hostname, pathname } = new URL(value);
  if (/\.(?:jpg|png|webp|avif|m3u8|flv)$/i.test(pathname)) return;
  if (CDN[site].some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) return value;
}

export function channelLink(site: Site, href: string): string | undefined {
  if (!href || href.length > 400) return;
  try {
    const url = new URL(href, ORIGIN[site]);
    if (url.origin !== ORIGIN[site] || url.username || url.password || /(?:^|[?&])modal_id=/.test(url.search)) return;
    const pattern = {
      douyin: /^\/(?:channel|jingxuan|discover|hot|tag)(?:\/|$)/,
      kuaishou: /^\/(?:brilliant|channel|tag|new-reco)(?:\/|$)/,
      bili: /^\/(?:v|channel|popular)(?:\/|$)/,
    };
    if (pattern[site].test(url.pathname)) return url.href;
  } catch { /* invalid page link */ }
}

export function mergeVideos(...batches: Video[][]): Video[] {
  const byId = new Map<string, Video>();
  for (const batch of batches) {
    for (const video of batch) {
      const prev = byId.get(video.id);
      if (!prev) byId.set(video.id, video);
      else {
        byId.set(video.id, {
          ...prev,
          title: prev.title || video.title,
          author: prev.author || video.author,
          authorId: prev.authorId || video.authorId,
          avatar: prev.avatar || video.avatar,
          cover: prev.cover || video.cover,
          duration: prev.duration || video.duration,
          views: prev.views || video.views,
          likes: prev.likes ?? video.likes,
          comments: prev.comments ?? video.comments,
          shares: prev.shares ?? video.shares,
          plays: prev.plays ?? video.plays,
          music: prev.music || video.music,
          createTime: prev.createTime ?? video.createTime,
          w: prev.w ?? video.w,
          h: prev.h ?? video.h,
          cat: prev.cat || video.cat,
          cid: prev.cid || video.cid,
          sources: video.sources?.length ? video.sources : prev.sources,
        });
      }
    }
  }
  return [...byId.values()];
}

export function mergeUsers(...batches: WebUser[][]): WebUser[] {
  const byKey = new Map<string, WebUser>();
  for (const batch of batches) {
    for (const user of batch) {
      if (!user?.id && !user?.name) continue;
      const key = (user.id || user.name).toLowerCase();
      const prev = byKey.get(key);
      if (!prev) byKey.set(key, user);
      else {
        byKey.set(key, {
          ...prev,
          name: prev.name || user.name,
          handle: prev.handle || user.handle,
          avatar: prev.avatar || user.avatar,
          bio: prev.bio || user.bio,
          followers: prev.followers ?? user.followers,
          likes: prev.likes ?? user.likes,
          videos: prev.videos ?? user.videos,
          verified: prev.verified || user.verified,
        });
      }
    }
  }
  return [...byKey.values()];
}
