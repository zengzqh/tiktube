import type { DesktopSite } from "../lib/progress";
import type { WebMini } from "../lib/store";

export type Site = DesktopSite;
export interface Source {
  src: string;
  audio?: string; // Bilibili DASH has independent video and audio tracks
}
export interface Video extends WebMini {
  cid?: string;
  views?: string;
  sources?: Source[];
}
export interface Channel {
  name: string;
  href?: string;
  rid?: number;
}
export interface Page {
  videos: Video[];
  channels: Channel[];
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
export function videoId(site: Site, input: string): string | undefined {
  if (site === "bili" && validId(site, input)) return input;
  try {
    const url = new URL(input, ORIGIN[site]);
    if (url.origin !== ORIGIN[site]) return;
    const id = (site === "douyin" && url.searchParams.get("modal_id")) ||
      url.pathname.match(site === "kuaishou" ? /^\/short-video\/([\w-]+)/ : /^\/video\/([\w-]+)/)?.[1];
    if (id && validId(site, id)) return id;
  } catch { /* not a link */ }
}

const CDN: Record<Site, string[]> = {
  douyin: ["douyinvod.com", "douyincdn.com", "douyinpic.com", "douyin.com", "amemv.com", "bytecdn.cn", "bytev.com", "bytev.biz", "byteimg.com", "bytedance.com"],
  kuaishou: ["kwaivideo.com", "kwaicdn.com", "kwai.net", "gifshow.com", "yximgs.com", "ks-cdn.com", "kuaishou.com", "kuaishouzt.com", "ksapisrv.com"],
  bili: ["bilivideo.com", "bilivideo.cn", "bilivideo.net", "biliapi.net", "hdslb.com", "upos-hz-mirrorakam.akamaized.net"],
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
    if (url.origin !== ORIGIN[site] || url.username || url.password || url.searchParams.has("modal_id")) return;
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
  for (const video of batches.flat()) {
    const prev = byId.get(video.id);
    if (!prev) byId.set(video.id, video);
    else {
      byId.set(video.id, {
        ...prev,
        title: prev.title || video.title,
        author: prev.author || video.author,
        cover: prev.cover || video.cover,
        duration: prev.duration || video.duration,
        views: prev.views || video.views,
        cid: prev.cid || video.cid,
        sources: video.sources?.length ? video.sources : prev.sources,
      });
    }
  }
  return [...byId.values()];
}
