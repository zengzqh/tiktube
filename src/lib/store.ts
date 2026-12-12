import { useSyncExternalStore } from "react";
import { PROGRESS_KEY, resetPositions, trackSavedVideos, type DesktopSite, type MediaKey } from "./progress";
import type { VlessNode } from "./vless";

/**
 * 极简偏好存储（localStorage，几 KB）：
 *  - 只保存：喜欢的类型、点赞/收藏/关注的"精简条目"、少量历史
 *  - 每个列表都有数量上限，永远不会膨胀
 *  - 不保存视频、不保存图片、不保存网页内容
 */
export interface YTMini {
  id: string;
  title: string;
  channel: string;
  handle?: string; // @xxx 或 UCxxxx
  avatar?: string;
  dur?: string;
  views?: string;
  short?: boolean;
  cat?: string;
}
export interface TTMini {
  id: string;
  author: string;
  desc: string;
  cover?: string;
  cat?: string;
}
export interface Follow {
  id: string; // tiktok uniqueId、youtube handle 或 抖音/快手作者 ID/名称
  name: string;
  avatar?: string;
}

export interface YTList {
  id: string;
  name: string;
  ids: string[];
}
export interface WebMini {
  id: string;
  author: string;
  authorId?: string;
  title: string;
  cover?: string;
  duration?: number;
  cat?: string;
}

export type ShortWebSite = "douyin" | "kuaishou";
type WebMark = "favorite" | "later";
type WebEntry = WebMini & Partial<Record<WebMark, boolean>>;

export interface Prefs {
  onboarded: boolean;
  cats: string[];
  weights: Record<string, number>;
  region: string;
  sound: boolean;
  ytLikes: YTMini[];
  ytSaved: YTMini[]; // existing watch-later list
  ytLists: YTList[];
  ytListVideos: Record<string, YTMini>;
  ytSpeed: number;
  ytCustomSpeeds: number[];
  webSaved: Record<DesktopSite, WebEntry[]>;
  webLikes: Record<ShortWebSite, WebMini[]>;
  webFollows: Record<ShortWebSite, Follow[]>;
  webHidden: Record<ShortWebSite, string[]>;
  webSearchHistory: Record<ShortWebSite, string[]>;
  douyinSpeed: number;
  douyinCustomSpeeds: number[];
  kuaishouSpeed: number;
  kuaishouCustomSpeeds: number[];
  ytHistory: YTMini[];
  ytSubs: Follow[];
  ytDislikes: string[];
  ttLikes: TTMini[];
  ttFavs: TTMini[];
  ttLater: TTMini[];
  ttFollows: Follow[];
  ttHidden: string[];
  ttSearchHistory: string[];
  ttSpeed: number;
  ttCustomSpeeds: number[];
  vlessEnabled: boolean;
  vlessSubUrl: string;
  vlessActiveId: string;
  vlessNodes: VlessNode[];
}

const KEY = "liteview.prefs.v1";
const CAPS = { ytLikes: 120, ytSaved: 120, ytHistory: 40, ytSubs: 60, ytDislikes: 100, ttLikes: 80, ttFavs: 80, ttLater: 80, ttFollows: 60, ttHidden: 150, ttSearchHistory: 20, customSpeeds: 8, ytLists: 12, listItems: 80, webSaved: 80, webLikes: 80, webFollows: 60, webHidden: 150, webSearchHistory: 20, vlessNodes: 80 };

const defaults: Prefs = {
  onboarded: false,
  cats: [],
  weights: {},
  region: "US",
  sound: true,
  ytLikes: [],
  ytSaved: [],
  ytLists: [{ id: "favorites", name: "收藏", ids: [] }],
  ytListVideos: {},
  ytSpeed: 1,
  ytCustomSpeeds: [],
  webSaved: { douyin: [], bili: [], kuaishou: [] },
  webLikes: { douyin: [], kuaishou: [] },
  webFollows: { douyin: [], kuaishou: [] },
  webHidden: { douyin: [], kuaishou: [] },
  webSearchHistory: { douyin: [], kuaishou: [] },
  douyinSpeed: 1,
  douyinCustomSpeeds: [],
  kuaishouSpeed: 1,
  kuaishouCustomSpeeds: [],
  ytHistory: [],
  ytSubs: [],
  ytDislikes: [],
  ttLikes: [],
  ttFavs: [],
  ttLater: [],
  ttFollows: [],
  ttHidden: [],
  ttSearchHistory: [],
  ttSpeed: 1,
  ttCustomSpeeds: [],
  vlessEnabled: false,
  vlessSubUrl: "",
  vlessActiveId: "",
  vlessNodes: [],
};

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...defaults,
        ...parsed,
        webSaved: { ...defaults.webSaved, ...(parsed?.webSaved || {}) },
        webLikes: { ...defaults.webLikes, ...(parsed?.webLikes || {}) },
        webFollows: { ...defaults.webFollows, ...(parsed?.webFollows || {}) },
        webHidden: { ...defaults.webHidden, ...(parsed?.webHidden || {}) },
        webSearchHistory: { ...defaults.webSearchHistory, ...(parsed?.webSearchHistory || {}) },
      };
    }
  } catch {
    /* ignore */
  }
  return { ...defaults };
}

let state: Prefs = load();
const subs = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function syncTracked() {
  const keys = new Set<MediaKey>();
  for (const v of [...state.ttFavs, ...state.ttLater]) keys.add(`tt:${v.id}`);
  for (const v of state.ytSaved) keys.add(`yt:${v.id}`);
  for (const l of state.ytLists) for (const id of l.ids) keys.add(`yt:${id}`);
  for (const site of Object.keys(state.webSaved) as DesktopSite[]) {
    for (const v of state.webSaved[site]) keys.add(`${site}:${v.id}`);
  }
  trackSavedVideos(keys);
}
syncTracked();

function flushPrefs() {
  if (!timer) return;
  clearTimeout(timer);
  timer = undefined;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch { /* preferences still work in memory */ }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushPrefs);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flushPrefs(); });
}

export function setPrefs(patch: Partial<Prefs> | ((p: Prefs) => Partial<Prefs>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  if (p.ttFavs || p.ttLater || p.ytSaved || p.ytLists || p.webSaved) syncTracked();
  subs.forEach((f) => f());
  clearTimeout(timer);
  timer = setTimeout(flushPrefs, 250);
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state
  );
}

export const getPrefs = () => state;

type ListKey = "ytLikes" | "ytSaved" | "ytHistory" | "ytSubs" | "ttLikes" | "ttFavs" | "ttLater" | "ttFollows";

/** 切换：存在则移除，不存在则加到最前面 */
export function toggleItem<T extends { id: string }>(key: ListKey, item: T) {
  setPrefs((p) => {
    const list = p[key] as unknown as T[];
    const exists = list.some((x) => x.id === item.id);
    const next = exists ? list.filter((x) => x.id !== item.id) : [item, ...list].slice(0, CAPS[key]);
    return { [key]: next } as Partial<Prefs>;
  });
}

export function pushHistory(item: YTMini) {
  setPrefs((p) => ({ ytHistory: [item, ...p.ytHistory.filter((x) => x.id !== item.id)].slice(0, CAPS.ytHistory) }));
}

export function addToSet(key: "ytDislikes" | "ttHidden", id: string) {
  setPrefs((p) => ({ [key]: [id, ...p[key].filter((x) => x !== id)].slice(0, CAPS[key]) } as Partial<Prefs>));
}
export function removeFromSet(key: "ytDislikes" | "ttHidden", id: string) {
  setPrefs((p) => ({ [key]: p[key].filter((x) => x !== id) } as Partial<Prefs>));
}

export function pushTTSearchHistory(q: string) {
  const clean = q.trim().slice(0, 48);
  if (!clean) return;
  setPrefs((p) => ({
    ttSearchHistory: [clean, ...(p.ttSearchHistory || []).filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, CAPS.ttSearchHistory),
  }));
}

export function removeTTSearchHistory(q: string) {
  setPrefs((p) => ({ ttSearchHistory: (p.ttSearchHistory || []).filter((x) => x !== q) }));
}

export function clearTTSearchHistory() {
  setPrefs({ ttSearchHistory: [] });
}

// One compact copy per video across custom lists, regardless of how many contain it.
function writeLists(lists: YTList[], item?: YTMini) {
  const catalog = { ...state.ytListVideos };
  if (item) {
    const { id, title, channel, handle, dur, short, cat } = item;
    catalog[id] = { id, title: title.slice(0, 120), channel: channel.slice(0, 48), handle: handle?.slice(0, 100), dur, short, cat };
  }
  const used = new Set(lists.flatMap((l) => l.ids));
  for (const id of Object.keys(catalog)) if (!used.has(id)) delete catalog[id];
  setPrefs({ ytLists: lists, ytListVideos: catalog });
}

/** Returns an inline validation message, or an empty string on success. */
export function editYTList(input: string, id?: string, initial?: YTMini): string {
  const name = input.trim();
  if (!name || name.length > 28) return "请输入 1–28 个字符的列表名称";
  if (id === "favorites") return "内置列表不可改名";
  if (["稍后观看", "观看记录", "赞过的视频", ...state.ytLists.filter((l) => l.id !== id).map((l) => l.name)]
    .some((n) => n.toLowerCase() === name.toLowerCase())) return "这个名称已经用过了";
  if (id) {
    writeLists(state.ytLists.map((l) => l.id === id ? { ...l, name } : l));
  } else {
    if (state.ytLists.length > CAPS.ytLists) return `最多创建 ${CAPS.ytLists} 个自定义列表`;
    const list = { id: `list-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, ids: initial ? [initial.id] : [] };
    writeLists([...state.ytLists, list], initial);
  }
  return "";
}

export function deleteYTList(id: string) {
  if (id !== "favorites") writeLists(state.ytLists.filter((l) => l.id !== id));
}

export function toggleYTList(id: string, item: YTMini) {
  const list = state.ytLists.find((l) => l.id === id);
  if (!list) return;
  const removing = list.ids.includes(item.id);
  const ids = removing ? list.ids.filter((v) => v !== item.id) : [item.id, ...list.ids].slice(0, CAPS.listItems);
  writeLists(state.ytLists.map((l) => l === list ? { ...list, ids } : l), removing ? undefined : item);
}

function slimWebMini(item: WebMini): WebMini {
  const { id, title, author, authorId, duration, cover, cat } = item;
  return {
    id,
    title: title.slice(0, 100),
    author: author.slice(0, 48),
    authorId: authorId?.slice(0, 128),
    duration,
    cover: cover && cover.length <= 384 && cover.startsWith("https://") ? cover : undefined,
    cat,
  };
}

export function toggleWebMark(site: DesktopSite, item: WebMini, mark: WebMark) {
  const list = state.webSaved[site];
  const existing = list.find((x) => x.id === item.id);
  // Never spread a full player object into preferences (temporary CDN URLs can be huge).
  const entry: WebEntry = existing || slimWebMini(item);
  const changed = { ...entry, [mark]: !entry[mark] };
  const rest = list.filter((v) => v.id !== item.id);
  if (changed.favorite || changed.later) rest.unshift(changed);
  setPrefs({ webSaved: { ...state.webSaved, [site]: rest.slice(0, CAPS.webSaved) } });
}

export function toggleWebLike(site: ShortWebSite, item: WebMini) {
  setPrefs((p) => {
    const list = p.webLikes[site] || [];
    const exists = list.some((x) => x.id === item.id);
    const next = exists ? list.filter((x) => x.id !== item.id) : [slimWebMini(item), ...list].slice(0, CAPS.webLikes);
    return { webLikes: { ...p.webLikes, [site]: next } };
  });
}

export function toggleWebFollow(site: ShortWebSite, item: Follow) {
  setPrefs((p) => {
    const list = p.webFollows[site] || [];
    const exists = list.some((x) => x.id === item.id);
    const slim: Follow = {
      id: item.id.slice(0, 128),
      name: item.name.slice(0, 48),
      avatar: item.avatar && item.avatar.length <= 384 && item.avatar.startsWith("https://") ? item.avatar : undefined,
    };
    const next = exists ? list.filter((x) => x.id !== item.id) : [slim, ...list].slice(0, CAPS.webFollows);
    return { webFollows: { ...p.webFollows, [site]: next } };
  });
}

export function addWebHidden(site: ShortWebSite, id: string) {
  setPrefs((p) => {
    const list = p.webHidden[site] || [];
    return { webHidden: { ...p.webHidden, [site]: [id, ...list.filter((x) => x !== id)].slice(0, CAPS.webHidden) } };
  });
}

export function pushWebSearchHistory(site: ShortWebSite, q: string) {
  const clean = q.trim().slice(0, 48);
  if (!clean) return;
  setPrefs((p) => {
    const list = p.webSearchHistory[site] || [];
    const next = [clean, ...list.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, CAPS.webSearchHistory);
    return { webSearchHistory: { ...p.webSearchHistory, [site]: next } };
  });
}

export function removeWebSearchHistory(site: ShortWebSite, q: string) {
  setPrefs((p) => ({
    webSearchHistory: { ...p.webSearchHistory, [site]: (p.webSearchHistory[site] || []).filter((x) => x !== q) },
  }));
}

export function clearWebSearchHistory(site: ShortWebSite) {
  setPrefs((p) => ({ webSearchHistory: { ...p.webSearchHistory, [site]: [] } }));
}

export const PRESET_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export type SpeedSite = "tt" | "yt" | ShortWebSite;

export function clampSpeed(raw: number): number {
  if (!Number.isFinite(raw)) return 1;
  return Math.round(Math.max(0.25, Math.min(4, raw)) * 100) / 100;
}

export function setSpeed(site: SpeedSite, raw: number, action: "select" | "save" | "remove" = "select") {
  const rate = clampSpeed(raw);
  const speedKey = `${site}Speed` as const;
  const listKey = `${site}CustomSpeeds` as const;
  const rest = state[listKey].filter((x) => x !== rate);
  if (action === "remove") {
    setPrefs({ [listKey]: rest, [speedKey]: state[speedKey] === rate ? 1 : state[speedKey] });
  } else if (action === "save" && !PRESET_SPEEDS.includes(rate)) {
    setPrefs({ [speedKey]: rate, [listKey]: [rate, ...rest].slice(0, CAPS.customSpeeds) });
  } else {
    setPrefs({ [speedKey]: rate });
  }
}

/** 用户的互动会悄悄调整兴趣权重（"记住喜欢类型"） */
export function bump(cat: string | undefined, amount = 1) {
  if (!cat) return;
  setPrefs((p) => {
    const w = { ...p.weights, [cat]: Math.max(0, Math.min(20, (p.weights[cat] || 0) + amount)) };
    return { weights: w };
  });
}

export function setCats(cats: string[]) {
  setPrefs({ cats, onboarded: true });
}

export function saveVlessSubscription(nodes: VlessNode[], subUrl?: string) {
  const clipped = nodes.slice(0, CAPS.vlessNodes);
  setPrefs((p) => {
    const keepActive = clipped.some((n) => n.id === p.vlessActiveId)
      ? p.vlessActiveId
      : (clipped.find((n) => !n.unsupportedReason)?.id || clipped[0]?.id || "");
    return {
      vlessNodes: clipped,
      vlessActiveId: keepActive,
      ...(subUrl !== undefined ? { vlessSubUrl: subUrl.trim().slice(0, 1024) } : {}),
    };
  });
}

export function mergeVlessNodes(added: VlessNode[]) {
  setPrefs((p) => {
    const map = new Map<string, VlessNode>();
    for (const n of added) map.set(n.id, n);
    for (const n of p.vlessNodes) {
      if (!map.has(n.id)) map.set(n.id, n);
    }
    const list = [...map.values()].slice(0, CAPS.vlessNodes);
    const active = list.some((n) => n.id === p.vlessActiveId)
      ? p.vlessActiveId
      : (list.find((n) => !n.unsupportedReason)?.id || list[0]?.id || "");
    return { vlessNodes: list, vlessActiveId: active };
  });
}

export function updateVlessLatency(id: string, latencyMs?: number) {
  setPrefs((p) => ({
    vlessNodes: p.vlessNodes.map((n) => (n.id === id ? { ...n, latencyMs } : n)),
  }));
}

export function setVlessActive(id: string, enabled?: boolean) {
  setPrefs({
    vlessActiveId: id,
    ...(enabled !== undefined ? { vlessEnabled: enabled } : {}),
  });
}

export function clearVlessData() {
  setPrefs({
    vlessEnabled: false,
    vlessSubUrl: "",
    vlessActiveId: "",
    vlessNodes: [],
  });
}

export function resetAll() {
  clearTimeout(timer);
  timer = undefined;
  resetPositions();
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  state = { ...defaults };
  subs.forEach((f) => f());
}

export function storageBytes(): number {
  try {
    return ((localStorage.getItem(KEY) || "").length + (localStorage.getItem(PROGRESS_KEY) || "").length) * 2;
  } catch {
    return 0;
  }
}

/** 按权重随机挑一个类型：用户勾选的类型权重高，互动过的更高，少量探索其它类型 */
export function pickCategory(allIds: string[]): string {
  const p = state;
  const liked = p.cats.length ? p.cats : allIds;
  const entries: [string, number][] = allIds.map((id) => {
    let w = 0.15; // 探索
    if (liked.includes(id)) w += 3 + (p.weights[id] || 0) * 0.6;
    else w += (p.weights[id] || 0) * 0.4;
    return [id, w];
  });
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [id, w] of entries) {
    r -= w;
    if (r <= 0) return id;
  }
  return entries[0][0];
}
