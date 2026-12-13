import { compact } from "../lib/format";
import {
  channelLink,
  mediaUrl,
  mergeUsers,
  mergeVideos,
  validId,
  videoId,
  webUrl,
  type Page,
  type Site,
  type Source,
  type Video,
  type WebHashtag,
  type WebUser,
} from "./model";

// These parsers run on both desktop HTTP responses and JS-rendered pages in the isolated WebView.
const text = (v: unknown, max = 140) => (typeof v === "string" ? v.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim().slice(0, max) : "");
const num = (v: unknown): number | undefined => {
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.floor(v);
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return;
    if (/^\d+(?:\.\d+)?[w万]$/i.test(s)) return Math.floor(parseFloat(s) * 10000);
    if (/^\d+(?:\.\d+)?亿$/.test(s)) return Math.floor(parseFloat(s) * 100000000);
    const n = Number(s);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }
  return undefined;
};
const count = (n: unknown) => Number.isFinite(Number(n)) ? compact(Number(n)) : text(n, 16);
const seconds = (value: unknown) => {
  const n = String(value || "").split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
  return n > 0 && Number.isFinite(n) ? n : undefined;
};
const array = (v: unknown): any[] => Array.isArray(v) ? v : [];

function douyinTimeFromId(id: string): number | undefined {
  if (!/^\d{15,24}$/.test(id)) return;
  let q = 0;
  let rem = 0;
  for (let i = 0; i < id.length; i++) {
    const cur = rem * 10 + (id.charCodeAt(i) - 48);
    const digit = Math.floor(cur / 4294967296);
    q = q * 10 + digit;
    rem = cur - digit * 4294967296;
  }
  if (q > 1451606400 && q < 4102444800) return q;
}

function normalizeTs(raw: unknown): number | undefined {
  const n = num(raw);
  if (!n || n <= 0) return;
  const ts = n > 1e11 ? Math.floor(n / 1000) : n;
  if (ts > 1451606400 && ts < 4102444800) return ts;
}

function urls(v: any, depth = 0): string[] {
  if (!v || depth > 4) return [];
  if (typeof v === "string") return [v];
  const values = Array.isArray(v) ? v : [v.url_list, v.urlList, v.UrlList, v.mainUrl, v.main_url, v.src, v.url, v.baseUrl, v.base_url, v.backupUrl, v.backup_url];
  const out: string[] = [];
  const limit = Math.min(values.length, 12);
  for (let i = 0; i < limit; i++) {
    const sub = urls(values[i], depth + 1);
    for (let j = 0; j < sub.length; j++) out.push(sub[j]);
  }
  return out;
}
function mp4(site: Site, ...raw: unknown[]): Source[] {
  const valid = urls(raw).map((u) => mediaUrl(site, u)).filter((u): u is string => !!u);
  return [...new Set(valid)].slice(0, 5).map((src) => ({ src }));
}
function douyin(o: any): Video | undefined {
  const id = String(o.aweme_id || o.awemeId || o.aweme_id_str || "");
  if (!validId("douyin", id) || o.is_ads || o.isAds || o.images?.length) return;
  const v = o.video || o.videoInfo || {};
  const au = o.author || o.authorInfo || {};
  const st = o.statistics || {};
  const rates = array(v.bit_rate || v.bitRateList || v.bitRate).filter((r) => r && !r.is_bytevc1 && !r.is_h265 && !/h265|bytevc/i.test(r.gear_name || r.gearName));
  const sources = mp4("douyin", v.play_addr_h264, v.playAddrH264,
    ...rates.sort((a, b) => Number(a.bit_rate || a.bitRate || 0) - Number(b.bit_rate || b.bitRate || 0)).slice(0, 3).map((r) => r.play_addr || r.playAddr || r.playApi),
    v.play_addr, v.playAddr, v.playApi, v.playUrl);
  const authorId = text(au.sec_uid || au.secUid || au.uid || au.unique_id || au.uniqueId || au.short_id || "", 128) || undefined;
  return {
    id,
    title: text(o.desc || o.caption || o.title),
    author: text(au.nickname || au.nickName || au.name, 50),
    authorId,
    avatar: webUrl(urls(au.avatar_thumb || au.avatarThumb || au.avatar_medium || au.avatarMedium)[0]),
    cover: webUrl(urls(v.cover || v.origin_cover || v.originCover || o.cover)[0]),
    duration: seconds(Number(v.duration || o.duration) / 1000),
    views: count(st.play_count || st.playCount),
    plays: num(st.play_count ?? st.playCount),
    likes: num(st.digg_count ?? st.diggCount),
    comments: num(st.comment_count ?? st.commentCount),
    shares: num(st.share_count ?? st.shareCount),
    music: text(o.music?.title || o.music?.music_name || o.music?.musicName, 80) || undefined,
    createTime: normalizeTs(o.create_time ?? o.createTime) ?? douyinTimeFromId(id),
    w: num(v.width),
    h: num(v.height),
    sources,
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
  const tracks: any[] = [];
  for (const set of array(manifest?.adaptationSet)) {
    for (const r of array(set?.representation)) {
      if (!/hev|h265/i.test(r?.codecs || "")) tracks.push(r);
    }
  }
  const rawAuthorId = author?.id || author?.userId || photo.userId || photo.authorId;
  const authorId = rawAuthorId ? text(String(rawAuthorId), 128) : undefined;
  return {
    id,
    title: text(photo.caption || photo.title),
    author: text(author?.name || photo.userName || photo.user_name, 50),
    authorId,
    avatar: webUrl(urls(author?.headerUrl || author?.headUrl || photo.headUrl)[0]),
    cover: webUrl(urls(photo.coverUrl || photo.coverUrls || photo.cover_url || photo.poster)[0]),
    duration: seconds(Number(photo.duration) / 1000),
    views: count(photo.viewCount || photo.view_count),
    plays: num(photo.viewCount ?? photo.view_count),
    likes: num(photo.realLikeCount ?? photo.likeCount ?? photo.like_count),
    comments: num(photo.commentCount ?? photo.comment_count),
    shares: num(photo.shareCount ?? photo.share_count),
    music: text(photo.soundTrack?.name || photo.music?.name, 80) || undefined,
    createTime: normalizeTs(photo.timestamp ?? photo.createTime),
    w: num(photo.width),
    h: num(photo.height),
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
    for (const k of Object.keys(o)) visit(o[k], depth + 1);
  };
  visit(data, 0);
  if (site === "bili" && target && validId(site, target)) {
    const sources = biliSources(data);
    if (sources.length) result.push({ id: target, title: "", author: "", sources });
  }
  return mergeVideos(result);
}

function douyinUser(o: any): WebUser | undefined {
  const u = o.user_info || o.userInfo || o.user || o;
  if (!u || typeof u !== "object") return;
  const id = text(u.sec_uid || u.secUid || u.uid || u.unique_id || u.uniqueId || u.short_id || "", 128);
  const name = text(u.nickname || u.nickName || u.name, 50);
  if (!id && !name) return;
  if (!(u.nickname || u.nickName || u.follower_count !== undefined || u.followerCount !== undefined || u.sec_uid || u.secUid)) return;
  return {
    id: id || name,
    name: name || id,
    handle: text(u.unique_id || u.uniqueId || u.short_id || "", 40) || undefined,
    avatar: webUrl(urls(u.avatar_thumb || u.avatarThumb || u.avatar_medium || u.avatar_larger)[0]),
    bio: text(u.signature || u.desc, 180) || undefined,
    followers: num(u.follower_count ?? u.followerCount ?? u.fans_count),
    likes: num(u.total_favorited ?? u.totalFavorited ?? u.favoriting_count),
    videos: num(u.aweme_count ?? u.awemeCount),
    verified: Boolean(u.custom_verify || u.enterprise_verify_reason || u.verified),
  };
}

function kuaishouUser(o: any, refs: any): WebUser | undefined {
  const deref = (v: any) => v?.__ref ? refs[v.__ref] : v;
  const u = deref(o.user_info || o.user || o.author) || o;
  if (!u || typeof u !== "object") return;
  const id = text(String(u.id || u.userId || u.eid || ""), 128);
  const name = text(u.name || u.userName || u.user_name, 50);
  if (!id || !name) return;
  if (!(u.headerUrl || u.headUrl || u.fansCount !== undefined || u.fan !== undefined || u.user_text !== undefined || u.verified !== undefined || o.author)) return;
  return {
    id,
    name,
    handle: text(u.kwaiId || u.eid || "", 40) || undefined,
    avatar: webUrl(urls(u.headerUrl || u.headUrl || u.avatar)[0]),
    bio: text(u.user_text || u.desc || u.description, 180) || undefined,
    followers: num(u.fansCount ?? u.fan ?? u.followerCount),
    likes: num(u.likeCount),
    videos: num(u.photoCount ?? u.workCount),
    verified: Boolean(u.verified || u.isVerified),
  };
}

export function parseUsers(site: Site, data: any): WebUser[] {
  if (site === "bili") return [];
  const found: WebUser[] = [];
  let visited = 0;
  const refs = data?.defaultClient || data?.default || data;
  const visit = (o: any, depth: number) => {
    if (!o || typeof o !== "object" || depth > 14 || ++visited > 18000 || found.length >= 40) return;
    if (!Array.isArray(o)) {
      const u = site === "douyin" ? douyinUser(o) : kuaishouUser(o, refs);
      if (u) found.push(u);
    }
    for (const k of Object.keys(o)) visit(o[k], depth + 1);
  };
  visit(data, 0);
  return mergeUsers(found);
}

export function collectHashtags(videos: Video[], extra: WebHashtag[] = []): WebHashtag[] {
  const map = new Map<string, WebHashtag>();
  const add = (t: WebHashtag) => {
    const clean = text(t.name.replace(/^#+/, ""), 48);
    if (!clean) return;
    const key = clean.toLowerCase();
    const prev = map.get(key);
    if (!prev) map.set(key, { ...t, name: clean });
    else map.set(key, {
      ...prev,
      id: prev.id || t.id,
      views: prev.views ?? t.views,
      videoCount: prev.videoCount ?? t.videoCount,
      desc: prev.desc || t.desc,
    });
  };
  for (const t of extra) add(t);
  for (const v of videos) {
    const titleStr = v.title || "";
    const tagRe = /#([^\s#.,!?;:，。！？；：]+)/g;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(titleStr)) !== null) {
      const tag = m[1];
      if (!tag) continue;
      const key = tag.toLowerCase();
      const prev = map.get(key);
      if (!prev) map.set(key, { name: tag, videoCount: 1 });
      else map.set(key, { ...prev, videoCount: (prev.videoCount || 0) + 1 });
    }
  }
  return [...map.values()].slice(0, 24);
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
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    const [, attrs, script] = match;
    if (!script || script.length > 5_000_000) continue;
    try {
      if (/RENDER_DATA|__NEXT_DATA__|application\/json/.test(attrs)) {
        const raw = script.trim();
        batches.push(parsePayload(site, JSON.parse(raw.startsWith("%") ? decodeURIComponent(raw) : raw), target));
      } else {
        const stateRe = /(?:__playinfo__|__INITIAL_STATE__|__APOLLO_STATE__|_ROUTER_DATA|__INIT_PROPS__|__SSR_DATA__)\s*=\s*/g;
        let m: RegExpExecArray | null;
        while ((m = stateRe.exec(script)) !== null) {
          batches.push(parsePayload(site, assignedJSON(script, m.index + m[0].length), target));
        }
      }
    } catch { /* another script may contain the public state */ }
  }
  return mergeVideos(...batches);
}

export function parseDesktopHtmlUsers(site: Site, html: string): WebUser[] {
  const batches: WebUser[][] = [];
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    const [, attrs, script] = match;
    if (!script || script.length > 5_000_000) continue;
    try {
      if (/RENDER_DATA|__NEXT_DATA__|application\/json/.test(attrs)) {
        const raw = script.trim();
        batches.push(parseUsers(site, JSON.parse(raw.startsWith("%") ? decodeURIComponent(raw) : raw)));
      } else {
        const stateRe = /(?:__INITIAL_STATE__|__APOLLO_STATE__|_ROUTER_DATA|__INIT_PROPS__|__SSR_DATA__)\s*=\s*/g;
        let m: RegExpExecArray | null;
        while ((m = stateRe.exec(script)) !== null) {
          batches.push(parseUsers(site, assignedJSON(script, m.index + m[0].length)));
        }
      }
    } catch { /* another script may contain the public state */ }
  }
  return mergeUsers(...batches);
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
    videos.push({
      id: item.id,
      title: text(item.title),
      author: text(item.author, 50),
      authorId: item.authorId ? text(String(item.authorId), 128) : undefined,
      avatar: webUrl(item.avatar),
      views: text(item.views, 16),
      plays: num(item.plays),
      likes: num(item.likes),
      comments: num(item.comments),
      shares: num(item.shares),
      music: item.music ? text(item.music, 80) : undefined,
      createTime: normalizeTs(item.createTime),
      w: num(item.w),
      h: num(item.h),
      duration: seconds(item.duration),
      cover: webUrl(item.cover),
      cid: /^\d{1,18}$/.test(item.cid) ? String(item.cid) : undefined,
      sources,
    });
  }
  const channels: Page["channels"] = [];
  for (const c of array(data?.channels).slice(0, 60)) {
    const name = text(c?.name, 12);
    const href = typeof c?.href === "string" && channelLink(site, c.href);
    if (name && href && !channels.some((x) => x.name === name)) channels.push({ name, href });
  }
  const users: WebUser[] = [];
  for (const u of array(data?.users).slice(0, 30)) {
    const id = text(u?.id, 128);
    const name = text(u?.name, 50);
    if (!id && !name) continue;
    users.push({
      id: id || name,
      name: name || id,
      handle: u?.handle ? text(u.handle, 40) : undefined,
      avatar: webUrl(u?.avatar),
      bio: u?.bio ? text(u.bio, 180) : undefined,
      followers: num(u?.followers),
      likes: num(u?.likes),
      videos: num(u?.videos),
      verified: Boolean(u?.verified),
    });
  }
  return { videos: mergeVideos(videos), channels, users: mergeUsers(users) };
}

/** Fallback for desktop cards rendered after hydration, including /?modal_id=… links. */
export function readCards(site: Site, doc: Document): Page {
  const videos: Video[] = [];
  const channels: Page["channels"] = [];
  const users: WebUser[] = [];
  const anchors = Array.prototype.slice.call(doc.querySelectorAll("a[href]")) as HTMLAnchorElement[];
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const href = a.getAttribute("href") || "";
    const id = videoId(site, href);
    if (!id) {
      const channel = channelLink(site, href);
      const name = text(a.textContent);
      if (channel && name && name.length <= 10 && !channels.some((x) => x.name === name)) channels.push({ name, href: channel });
      const um = href.match(/\/(?:user|profile)\/([^/?#]+)/);
      if (um && name && name.length <= 36) {
        const img = a.querySelector("img");
        users.push({ id: decodeURIComponent(um[1]), name, avatar: webUrl(img?.dataset.src || img?.src) });
      }
      continue;
    }
    const card = a.closest('article,li,[data-e2e="search_video-item"],.bili-video-card,.video-card') || a.parentElement || a;
    const img = card.querySelector("img");
    const title = text(a.title || img?.alt || card.querySelector("h3,[title]")?.getAttribute("title") || card.textContent);
    const authorLink = card.querySelector<HTMLAnchorElement>('a[href*="/user/"],a[href*="/profile/"],a[href*="space.bilibili"],.author-name');
    const author = text(authorLink?.textContent, 50);
    const am = (authorLink?.getAttribute("href") || "").match(/\/(?:user|profile)\/([^/?#]+)/);
    videos.push({
      id,
      title,
      author,
      authorId: am ? decodeURIComponent(am[1]) : undefined,
      cover: webUrl(img?.dataset.src || img?.src),
    });
    if (videos.length >= 100) break;
  }
  return { videos: mergeVideos(videos), channels, users: mergeUsers(users) };
}
