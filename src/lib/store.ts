import { useSyncExternalStore } from "react";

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
  id: string; // tiktok uniqueId 或 youtube handle
  name: string;
  avatar?: string;
}

export interface Prefs {
  onboarded: boolean;
  cats: string[];
  weights: Record<string, number>;
  region: string;
  sound: boolean;
  ytLikes: YTMini[];
  ytSaved: YTMini[];
  ytHistory: YTMini[];
  ytSubs: Follow[];
  ytDislikes: string[];
  ttLikes: TTMini[];
  ttFavs: TTMini[];
  ttFollows: Follow[];
  ttHidden: string[];
  ttSearchHistory: string[];
  ttSpeed: number;
  ttCustomSpeeds: number[];
}

const KEY = "liteview.prefs.v1";
const CAPS = { ytLikes: 120, ytSaved: 120, ytHistory: 40, ytSubs: 60, ytDislikes: 100, ttLikes: 80, ttFavs: 80, ttFollows: 60, ttHidden: 150, ttSearchHistory: 20, ttCustomSpeeds: 8 };

const defaults: Prefs = {
  onboarded: false,
  cats: [],
  weights: {},
  region: "US",
  sound: true,
  ytLikes: [],
  ytSaved: [],
  ytHistory: [],
  ytSubs: [],
  ytDislikes: [],
  ttLikes: [],
  ttFavs: [],
  ttFollows: [],
  ttHidden: [],
  ttSearchHistory: [],
  ttSpeed: 1,
  ttCustomSpeeds: [],
};

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaults, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { ...defaults };
}

let state: Prefs = load();
const subs = new Set<() => void>();
let timer: number | undefined;

function persist() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, 250);
}

export function setPrefs(patch: Partial<Prefs> | ((p: Prefs) => Partial<Prefs>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  subs.forEach((f) => f());
  persist();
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

type ListKey = "ytLikes" | "ytSaved" | "ytHistory" | "ytSubs" | "ttLikes" | "ttFavs" | "ttFollows";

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

export const TT_PRESET_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;

export function clampTTSpeed(raw: number): number {
  if (!Number.isFinite(raw)) return 1;
  const clamped = Math.max(0.25, Math.min(4, raw));
  return Math.round(clamped * 100) / 100;
}

export function setTTSpeed(rate: number) {
  setPrefs({ ttSpeed: clampTTSpeed(rate) });
}

export function saveTTCustomSpeed(rate: number) {
  const r = clampTTSpeed(rate);
  const isPreset = (TT_PRESET_SPEEDS as readonly number[]).some((x) => Math.abs(x - r) < 0.005);
  setPrefs((p) => {
    const existing = (p.ttCustomSpeeds || []).filter((x) => Math.abs(x - r) >= 0.005);
    const next = isPreset ? existing : [r, ...existing].slice(0, CAPS.ttCustomSpeeds);
    return { ttSpeed: r, ttCustomSpeeds: next };
  });
}

export function removeTTCustomSpeed(rate: number) {
  setPrefs((p) => {
    const next = (p.ttCustomSpeeds || []).filter((x) => Math.abs(x - rate) >= 0.005);
    const cur = Math.abs((p.ttSpeed || 1) - rate) < 0.005 ? 1 : p.ttSpeed || 1;
    return { ttCustomSpeeds: next, ttSpeed: cur };
  });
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

export function resetAll() {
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
    return (localStorage.getItem(KEY) || "").length * 2;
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
