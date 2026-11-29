import { getText } from "./http";
import { CATS, catById } from "./cats";
import { pickCategory } from "./store";
import { pick, shuffle } from "./format";

/**
 * 从 TikTok 电脑网页版抓取：
 *  - https://www.tiktok.com/embed/@用户名   → 该创作者的最新视频列表（含可直接播放的 playAddr）
 *  - https://www.tiktok.com/foryou          → 网页版"推荐"页里的视频（用来发现更多创作者）
 *  - https://www.tiktok.com/@用户/video/ID  → 单个视频详情（用于收藏夹里重新取播放地址）
 * 抓取到的数据只放内存，不落盘。
 */

export interface TTVideo {
  id: string;
  author: string;
  nick?: string;
  avatar?: string;
  desc: string;
  cover?: string;
  play?: string;
  plays?: number;
  likes?: number;
  comments?: number;
  shares?: number;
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
  verified?: boolean;
}

export interface TTCreator {
  user: TTUser;
  videos: TTVideo[];
}

const creatorCache = new Map<string, { t: number; v: TTCreator }>();

function scriptJson(html: string, id: string): any {
  const re = new RegExp(`<script id="${id}"[^>]*>([\\s\\S]*?)</script>`);
  const m = html.match(re);
  if (!m) throw new Error("no " + id);
  return JSON.parse(m[1]);
}

export async function ttCreator(uniqueId: string, cat?: string): Promise<TTCreator> {
  const key = uniqueId.toLowerCase();
  const hit = creatorCache.get(key);
  if (hit && Date.now() - hit.t < 15 * 60 * 1000) return hit.v;
  const html = await getText(`https://www.tiktok.com/embed/@${encodeURIComponent(uniqueId)}`);
  const d = scriptJson(html, "__FRONTITY_CONNECT_STATE__");
  const entry: any = Object.values(d.source?.data || {}).find((e: any) => e && (e.userInfo || e.videoList));
  const ui = entry?.userInfo;
  if (!ui || !ui.uniqueId) throw new Error("no user");
  const user: TTUser = {
    id: ui.uniqueId,
    nick: ui.nickname || ui.uniqueId,
    avatar: ui.avatarThumbUrl,
    bio: ui.signature,
    followers: ui.followerCount,
    hearts: ui.heartCount,
    verified: ui.verified,
  };
  const videos: TTVideo[] = (entry.videoList || [])
    .filter((v: any) => v && v.id && !v.privateItem)
    .map((v: any) => ({
      id: String(v.id),
      author: v.authorUniqueId || user.id,
      nick: user.nick,
      avatar: user.avatar,
      desc: v.desc || "",
      cover: v.originCoverUrl || v.coverUrl,
      play: v.playAddr || undefined,
      plays: v.playCount,
      w: v.width,
      h: v.height,
      cat,
    }));
  const res = { user, videos };
  if (creatorCache.size > 40) creatorCache.delete(creatorCache.keys().next().value as string);
  creatorCache.set(key, { t: Date.now(), v: res });
  return res;
}

function mapItem(it: any, cat?: string): TTVideo | null {
  if (!it?.id || !it.video) return null;
  const st = it.stats || {};
  return {
    id: String(it.id),
    author: it.author?.uniqueId || "",
    nick: it.author?.nickname,
    avatar: it.author?.avatarThumb || it.author?.avatarMedium,
    desc: it.desc || "",
    cover: it.video.originCover || it.video.cover,
    play: it.video.playAddr || undefined,
    plays: st.playCount,
    likes: st.diggCount,
    comments: st.commentCount,
    shares: st.shareCount,
    music: typeof it.music === "string" ? it.music : it.music?.title,
    w: it.video.width,
    h: it.video.height,
    cat,
  };
}

/** 网页版"推荐"页：通常只有少量视频，但能发现新的创作者 */
export async function ttForYouPage(): Promise<TTVideo[]> {
  const html = await getText(`https://www.tiktok.com/foryou?t=${Math.floor(Date.now() / 60000)}`);
  const d = scriptJson(html, "__UNIVERSAL_DATA_FOR_REHYDRATION__");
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

/** 单个视频详情（取新的播放地址） */
export async function ttDetail(author: string, id: string): Promise<TTVideo | null> {
  const html = await getText(`https://www.tiktok.com/@${encodeURIComponent(author)}/video/${id}`);
  const d = scriptJson(html, "__UNIVERSAL_DATA_FOR_REHYDRATION__");
  const it = d.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct;
  return it ? mapItem(it) : null;
}

export const ttEmbedPlayer = (id: string, muted = false) =>
  `https://www.tiktok.com/player/v1/${id}?autoplay=1&loop=1&music_info=1&description=0&rel=0&controls=0&progress_bar=1&play_button=0&volume_control=0&fullscreen_button=0&timestamp=0&native_context_menu=0&closed_caption=0&muted=${muted ? 1 : 0}`;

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
      // 全部访问过则重置，实现无限刷
      this.visited.clear();
    }
    return out;
  }

  async more(count = 3): Promise<TTVideo[]> {
    const batch = this.nextCreators(count);
    const tasks: Promise<TTVideo[]>[] = batch.map((c) => ttCreator(c.id, c.cat).then((r) => shuffle(r.videos).slice(0, 5)).catch(() => []));
    const disc = this.discovered.splice(0, 1);
    for (const d of disc) tasks.push(ttCreator(d.id).then((r) => shuffle(r.videos).slice(0, 4)).catch(() => []));
    if (!this.triedForYou) {
      this.triedForYou = true;
      tasks.push(
        ttForYouPage()
          .then((vs) => {
            for (const v of vs) if (!this.visited.has(v.author) && !CATS.some((c) => c.tt.includes(v.author))) this.discovered.push({ id: v.author });
            return vs.filter((v) => v.play);
          })
          .catch(() => [])
      );
    }
    const lists = await Promise.all(tasks);
    // 交错混合，避免同一个创作者连续出现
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
  const lists = await Promise.all(ids.map((id) => ttCreator(id).then((r) => r.videos).catch(() => [] as TTVideo[])));
  return lists.flat().sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
}

/** 搜索：用户名直达 + 在已抓取的推荐池里按关键字匹配 */
export async function ttSearch(q: string): Promise<{ users: TTUser[]; videos: TTVideo[] }> {
  const name = q.trim().replace(/^@/, "");
  const users: TTUser[] = [];
  const videos: TTVideo[] = [];
  const cands = Array.from(new Set([name, name.replace(/\s+/g, ""), name.replace(/\s+/g, ".")])).filter(Boolean);
  const rs = await Promise.all(cands.map((c) => ttCreator(c).catch(() => null)));
  const seen = new Set<string>();
  for (const r of rs) {
    if (r && !seen.has(r.user.id)) {
      seen.add(r.user.id);
      users.push(r.user);
      videos.push(...r.videos);
    }
  }
  // 同类别创作者里匹配分类名/关键词
  const lower = name.toLowerCase();
  const cat = CATS.find((c) => c.zh === name || c.id === lower || c.yt.some((k) => k.includes(lower)));
  if (cat) {
    const rs2 = await Promise.all(cat.tt.slice(0, 4).map((u) => ttCreator(u, cat.id).catch(() => null)));
    for (const r of rs2) {
      if (r && !seen.has(r.user.id)) {
        seen.add(r.user.id);
        users.push(r.user);
        videos.push(...r.videos.slice(0, 4));
      }
    }
  }
  return { users, videos };
}
