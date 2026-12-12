import { compact } from "../lib/format";
import { channelLink, mediaUrl, mergeVideos, validId, videoId, webUrl, type Page, type Site, type Source, type Video } from "./model";

// These parsers run on both desktop HTTP responses and JS-rendered pages in the isolated WebView.
const text = (v: unknown, max = 140) => (typeof v === "string" ? v.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim().slice(0, max) : "");
const count = (n: unknown) => Number.isFinite(Number(n)) ? compact(Number(n)) : text(n, 16);
const seconds = (value: unknown) => {
  const n = String(value || "").split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
  return n > 0 && Number.isFinite(n) ? n : undefined;
};
const array = (v: unknown): any[] => Array.isArray(v) ? v : [];

function urls(v: any, depth = 0): string[] {
  if (!v || depth > 4) return [];
  if (typeof v === "string") return [v];
  const values = Array.isArray(v) ? v : [v.url_list, v.urlList, v.UrlList, v.mainUrl, v.main_url, v.src, v.url, v.baseUrl, v.base_url, v.backupUrl, v.backup_url];
  return values.slice(0, 12).flatMap((x: unknown) => urls(x, depth + 1));
}
function mp4(site: Site, ...raw: unknown[]): Source[] {
  const valid = urls(raw).map((u) => mediaUrl(site, u)).filter((u): u is string => !!u);
  return [...new Set(valid)].slice(0, 5).map((src) => ({ src }));
}
function douyin(o: any): Video | undefined {
  const id = String(o.aweme_id || o.awemeId || o.aweme_id_str || "");
  if (!validId("douyin", id) || o.is_ads || o.isAds || o.images?.length) return;
  const v = o.video || o.videoInfo || {};
  const rates = array(v.bit_rate || v.bitRateList || v.bitRate).filter((r) => r && !r.is_bytevc1 && !r.is_h265 && !/h265|bytevc/i.test(r.gear_name || r.gearName));
  const sources = mp4("douyin", v.play_addr_h264, v.playAddrH264,
    ...rates.sort((a, b) => Number(a.bit_rate || a.bitRate || 0) - Number(b.bit_rate || b.bitRate || 0)).slice(0, 3).map((r) => r.play_addr || r.playAddr || r.playApi),
    v.play_addr, v.playAddr, v.playApi, v.playUrl);
  return {
    id, title: text(o.desc || o.caption || o.title), author: text(o.author?.nickname || o.authorInfo?.nickname, 50),
    cover: webUrl(urls(v.cover || v.origin_cover || v.originCover || o.cover)[0]),
    duration: seconds(Number(v.duration || o.duration) / 1000), views: count(o.statistics?.play_count || o.statistics?.playCount), sources,
  };
}
function kuaishou(o: any, refs: any): Video | undefined {
  const deref = (v: any) => v?.__ref ? refs[v.__ref] : v;
  const photo = deref(o.photo) || o;
  const id = String(photo.id || photo.photoId || photo.photo_id || "");
  if (!validId("kuaishou", id) || !(photo.caption || photo.photoUrl || photo.manifest || photo.mainMvUrls || photo.playUrl || photo.coverUrl)) return;
  const author = deref(o.author || photo.user || photo.author);
  let manifest = photo.manifest;
  if (typeof manifest === "string") {
    try { manifest = JSON.parse(manifest); } catch { manifest = null; }
  }
  const tracks = array(manifest?.adaptationSet).flatMap((set) => array(set?.representation)).filter((r) => !/hev|h265/i.test(r?.codecs || ""));
  return {
    id, title: text(photo.caption || photo.title), author: text(author?.name || photo.userName || photo.user_name, 50),
    cover: webUrl(urls(photo.coverUrl || photo.coverUrls || photo.cover_url || photo.poster)[0]),
    duration: seconds(Number(photo.duration) / 1000), views: count(photo.viewCount || photo.view_count),
    sources: mp4("kuaishou", photo.photoUrl, photo.playUrl, photo.photo_url, photo.mainMvUrls, photo.playUrls, ...tracks.slice(0, 4)),
  };
}
function bili(o: any): Video | undefined {
  const id = String(o.bvid || "");
  if (!validId("bili", id) || !o.title) return;
  return {
    id, title: text(o.title), author: text(o.owner?.name || o.author || o.up_name, 50),
    cover: webUrl(o.pic || o.cover), views: count(o.stat?.view ?? o.play), duration: seconds(o.duration),
    cid: /^\d+$/.test(o.cid) ? String(o.cid) : undefined,
  };
}

/** Do not mistake the first segment of a multi-part FLV for a full video, or a DASH video for muxed MP4. */
export function biliSources(data: any): Source[] {
  const d = data?.data || data?.result || data;
  if (!d || d.is_preview) return [];
  if (d.durl?.length === 1 && !String(d.format).includes("flv")) {
    const muxed = mp4("bili", d.durl[0]);
    if (muxed.length) return muxed;
  }
  const videos = array(d.dash?.video).filter((v) => v && (!v.codecs || /^avc/i.test(v.codecs)));
  const audio = array(d.dash?.audio).filter((v) => v && (!v.codecs || /^mp4a/i.test(v.codecs)));
  videos.sort((a, b) => b.height - a.height);
  audio.sort((a, b) => b.bandwidth - a.bandwidth);
  const selected = videos.find((v) => v.height <= 1080) || videos[0];
  const tracks = mp4("bili", audio[0]);
  if (d.dash?.audio?.length && !tracks.length) return [];
  return mp4("bili", selected).map(({ src }, i) => ({ src, audio: (tracks[i] || tracks[0])?.src }));
}

export function parsePayload(site: Site, data: any, target?: string): Video[] {
  const result: Video[] = [];
  let visited = 0;
  const refs = data?.defaultClient || data?.default || data;
  const visit = (o: any, depth: number) => {
    if (!o || typeof o !== "object" || depth > 18 || ++visited > 30000 || result.length >= 120) return;
    if (!Array.isArray(o)) {
      const v = site === "douyin" ? douyin(o) : site === "kuaishou" ? kuaishou(o, refs) : bili(o);
      if (v && (!target || target === v.id)) result.push(v);
    }
    for (const entry of Object.values(o)) visit(entry, depth + 1);
  };
  visit(data, 0);
  if (site === "bili" && target && validId(site, target)) {
    const sources = biliSources(data);
    if (sources.length) result.push({ id: target, title: "", author: "", sources });
  }
  return mergeVideos(result);
}

// Parse JSON only. Never run a downloaded inline script in the app's origin.
function assignedJSON(script: string, start: number) {
  const begin = script.indexOf("{", start);
  if (begin < 0) return;
  let depth = 0, quote = false;
  for (let i = begin; i < script.length; i++) {
    if (quote && script[i] === "\\") i++;
    else if (script[i] === '"') quote = !quote;
    else if (!quote && script[i] === "{") depth++;
    else if (!quote && script[i] === "}" && --depth === 0) return JSON.parse(script.slice(begin, i + 1));
  }
}

export function parseDesktopHtml(site: Site, html: string, target?: string): Video[] {
  const batches: Video[][] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const [, attrs, script] = match;
    if (!script || script.length > 5_000_000) continue;
    try {
      if (/RENDER_DATA|__NEXT_DATA__|application\/json/.test(attrs)) {
        const raw = script.trim();
        batches.push(parsePayload(site, JSON.parse(raw.startsWith("%") ? decodeURIComponent(raw) : raw), target));
      } else {
        for (const m of script.matchAll(/(?:__playinfo__|__INITIAL_STATE__|__APOLLO_STATE__|_ROUTER_DATA|__INIT_PROPS__|__SSR_DATA__)\s*=\s*/g)) {
          batches.push(parsePayload(site, assignedJSON(script, m.index! + m[0].length), target));
        }
      }
    } catch { /* another script may contain the public state */ }
  }
  return mergeVideos(...batches);
}

/** Validate the small projection returned by the renderer just like any remote response. */
export function cleanSnapshot(site: Site, data: any): Page {
  const videos: Video[] = [];
  for (const item of array(data?.videos).slice(0, 60)) {
    if (!item || typeof item.id !== "string" || !validId(site, item.id)) continue;
    const sources: Source[] = [];
    for (const s of array(item.sources).slice(0, 5)) {
      const src = mediaUrl(site, s?.src);
      const audio = site === "bili" ? mediaUrl(site, s?.audio) : undefined;
      if (src && (!s?.audio || audio)) sources.push({ src, audio });
    }
    videos.push({ id: item.id, title: text(item.title), author: text(item.author, 50), views: text(item.views, 16),
      duration: seconds(item.duration), cover: webUrl(item.cover), cid: /^\d{1,18}$/.test(item.cid) ? String(item.cid) : undefined, sources });
  }
  const channels: Page["channels"] = [];
  for (const c of array(data?.channels).slice(0, 60)) {
    const name = text(c?.name, 12);
    const href = typeof c?.href === "string" && channelLink(site, c.href);
    if (name && href && !channels.some((x) => x.name === name)) channels.push({ name, href });
  }
  return { videos: mergeVideos(videos), channels };
}

/** Fallback for desktop cards rendered after hydration, including /?modal_id=… links. */
export function readCards(site: Site, doc: Document): Page {
  const videos: Video[] = [];
  const channels: Page["channels"] = [];
  for (const a of doc.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = a.getAttribute("href") || "";
    const id = videoId(site, href);
    if (!id) {
      const channel = channelLink(site, href);
      const name = text(a.textContent);
      if (channel && name && name.length <= 10 && !channels.some((x) => x.name === name)) channels.push({ name, href: channel });
      continue;
    }
    const card = a.closest('article,li,[data-e2e="search_video-item"],.bili-video-card,.video-card') || a.parentElement || a;
    const img = card.querySelector("img");
    const title = text(a.title || img?.alt || card.querySelector("h3,[title]")?.getAttribute("title") || card.textContent);
    const author = text(card.querySelector('a[href*="/user/"],a[href*="space.bilibili"],.author-name')?.textContent, 50);
    videos.push({ id, title, author, cover: webUrl(img?.dataset.src || img?.src) });
    if (videos.length >= 100) break;
  }
  return { videos: mergeVideos(videos), channels };
}
