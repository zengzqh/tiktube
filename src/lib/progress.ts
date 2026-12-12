/** Only saved videos get a position. No stream URLs, timestamps or viewing log. */
export type DesktopSite = "douyin" | "bili" | "kuaishou";
export type Platform = "tt" | "yt" | DesktopSite;
export type MediaKey = `${Platform}:${string}`;

export const PROGRESS_KEY = "liteview.progress.v1";
let tracked = new Set<MediaKey>();
const positions = new Map<MediaKey, number>();
let timer: ReturnType<typeof setTimeout> | undefined;
let dirty = false;

try {
  for (const [key, value] of Object.entries(JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}"))) {
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) positions.set(key as MediaKey, value);
  }
} catch { /* private browsing, corrupt data */ }

export function flushPositions() {
  clearTimeout(timer);
  timer = undefined;
  if (!dirty) return;
  try {
    if (positions.size) localStorage.setItem(PROGRESS_KEY, JSON.stringify(Object.fromEntries(positions)));
    else localStorage.removeItem(PROGRESS_KEY);
    dirty = false;
  } catch { /* keep the in-memory position */ }
}

/** Rebuilt on list edits, not on each timeupdate. Deleting the last reference also deletes the position. */
export function trackSavedVideos(keys: Set<MediaKey>) {
  tracked = keys;
  for (const key of positions.keys()) {
    if (!tracked.has(key)) {
      positions.delete(key);
      dirty = true;
    }
  }
  flushPositions();
}

export const positionOf = (key: MediaKey) => positions.get(key) || 0;

export function recordPosition(key: MediaKey, time: number, duration?: number) {
  if (!tracked.has(key) || !Number.isFinite(time) || time < 0) return;
  const finished = duration && duration > 0 && duration - time <= Math.min(3, duration * 0.05);
  const next = finished ? 0 : Math.floor(time);
  if (positionOf(key) === next) return;
  if (next) positions.set(key, next);
  else positions.delete(key);
  dirty = true;
  // Throttle rather than debounce: a long uninterrupted video still gets checkpoints.
  timer ??= setTimeout(flushPositions, 6000);
}

export function resetPositions() {
  tracked.clear();
  positions.clear();
  dirty = true;
  flushPositions();
}
