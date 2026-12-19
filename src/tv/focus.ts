import { useEffect, useRef } from "react";
import { handleBackPress } from "../lib/nav";

export type TvDirection = "up" | "down" | "left" | "right";
export type TvAction = "menu" | "playPause" | "play" | "pause" | "ff" | "rw" | "next" | "prev";

export interface RectBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const TV_KEY_EVENT = "lite-tv-key";

declare global {
  interface Window {
    __onLiteTVKey?: (action: string) => void;
  }
}

if (typeof window !== "undefined") {
  window.__onLiteTVKey = (action: string) => {
    window.dispatchEvent(new CustomEvent<string>(TV_KEY_EVENT, { detail: action }));
  };
}

/** Pure spatial scoring function (also tested in feature-test.ts). */
export function pickSpatialNext<T>(
  current: RectBox,
  candidates: { item: T; rect: RectBox }[],
  dir: TvDirection
): T | undefined {
  const cx = (current.left + current.right) / 2;
  const cy = (current.top + current.bottom) / 2;
  let best: T | undefined;
  let bestScore = Infinity;

  for (const c of candidates) {
    const r = c.rect;
    if (r.right - r.left <= 0 || r.bottom - r.top <= 0) continue;
    const tx = (r.left + r.right) / 2;
    const ty = (r.top + r.bottom) / 2;

    let primary = 0;
    let secondary = 0;
    let overlap = 0;

    if (dir === "left") {
      if (tx >= cx - 2) continue;
      primary = Math.max(0, current.left - r.right) + (cx - tx) * 0.25;
      overlap = Math.max(0, Math.min(current.bottom, r.bottom) - Math.max(current.top, r.top));
      secondary = overlap > 0 ? 0 : Math.abs(ty - cy);
    } else if (dir === "right") {
      if (tx <= cx + 2) continue;
      primary = Math.max(0, r.left - current.right) + (tx - cx) * 0.25;
      overlap = Math.max(0, Math.min(current.bottom, r.bottom) - Math.max(current.top, r.top));
      secondary = overlap > 0 ? 0 : Math.abs(ty - cy);
    } else if (dir === "up") {
      if (ty >= cy - 2) continue;
      primary = Math.max(0, current.top - r.bottom) + (cy - ty) * 0.25;
      overlap = Math.max(0, Math.min(current.right, r.right) - Math.max(current.left, r.left));
      secondary = overlap > 0 ? 0 : Math.abs(tx - cx);
    } else {
      if (ty <= cy + 2) continue;
      primary = Math.max(0, r.top - current.bottom) + (ty - cy) * 0.25;
      overlap = Math.max(0, Math.min(current.right, r.right) - Math.max(current.left, r.left));
      secondary = overlap > 0 ? 0 : Math.abs(tx - cx);
    }

    // Strongly favor aligned elements in the same row/column
    const alignPenalty = overlap > 0 ? Math.abs((dir === "left" || dir === "right" ? ty - cy : tx - cx)) * 0.35 : secondary * 2.4;
    const score = primary + alignPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = c.item;
    }
  }
  return best;
}

function getActiveScope(): HTMLElement {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
  if (dialogs.length > 0) return dialogs[dialogs.length - 1];
  const scopes = Array.from(document.querySelectorAll<HTMLElement>("[data-tv-scope]"));
  if (scopes.length > 0) return scopes[scopes.length - 1];
  return document.body;
}

function isVisible(el: HTMLElement): boolean {
  if (el.offsetParent === null && getComputedStyle(el).position !== "fixed") return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function getFocusables(scope: HTMLElement): HTMLElement[] {
  const selector = [
    "button:not([disabled]):not([data-tv-skip])",
    "a[href]:not([data-tv-skip])",
    "input:not([disabled]):not([type='hidden']):not([data-tv-skip])",
    "[data-tv-focus]:not([disabled])",
  ].join(",");
  return Array.from(scope.querySelectorAll<HTMLElement>(selector)).filter(isVisible);
}

export function focusElement(el: HTMLElement | undefined | null) {
  if (!el) return;
  try {
    el.focus({ preventScroll: true });
  } catch {
    try { el.focus(); } catch { /* ignore */ }
  }
  try {
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  } catch {
    try { el.scrollIntoView(false); } catch { /* ignore */ }
  }
}

export function focusFirstInScope(preferredSelector?: string) {
  const scope = getActiveScope();
  if (preferredSelector) {
    const pref = scope.querySelector<HTMLElement>(preferredSelector);
    if (pref && isVisible(pref)) {
      focusElement(pref);
      return;
    }
  }
  const items = getFocusables(scope);
  const auto = items.find((el) => el.hasAttribute("data-tv-autofocus")) || items[0];
  focusElement(auto);
}

export function useTvKeys(handler: (action: TvAction) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const onNative = (e: Event) => {
      const action = (e as CustomEvent<string>).detail as TvAction;
      if (action) ref.current(action);
    };
    window.addEventListener(TV_KEY_EVENT, onNative);
    return () => window.removeEventListener(TV_KEY_EVENT, onNative);
  }, []);
}

/** Global D-pad spatial navigation & remote key handler when TV mode is active. */
export function useTvNavigation(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    document.documentElement.classList.add("tv-mode");
    const timer = window.setTimeout(() => focusFirstInScope(), 80);

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName || "";
      const key = e.key || "";
      const code = e.keyCode || (e as any).which || 0;
      const isTextInput =
        (tag === "INPUT" && (target as HTMLInputElement).type !== "range" && (target as HTMLInputElement).type !== "button") ||
        tag === "TEXTAREA";

      // Back button on remote
      if (
        key === "Escape" ||
        key === "GoBack" ||
        key === "BrowserBack" ||
        code === 27 ||
        code === 4 ||
        ((key === "Backspace" || code === 8) && !isTextInput)
      ) {
        e.preventDefault();
        if (handleBackPress() === "exit") {
          try {
            (window as any).LiteTTBridge?.exitApp?.();
          } catch {
            /* ignore */
          }
        }
        return;
      }

      // Browser media keys fallback (for desktop/USB remotes)
      if (key === "MediaPlayPause" || code === 179) { window.__onLiteTVKey?.("playPause"); e.preventDefault(); return; }
      if (key === "MediaPlay" || code === 126) { window.__onLiteTVKey?.("play"); e.preventDefault(); return; }
      if (key === "MediaPause" || code === 127) { window.__onLiteTVKey?.("pause"); e.preventDefault(); return; }
      if (key === "ContextMenu" || code === 82 || (key.toLowerCase() === "m" && !isTextInput)) { window.__onLiteTVKey?.("menu"); e.preventDefault(); return; }

      // D-pad Center / OK
      if (code === 23 || key === "DPadCenter" || key === "Select") {
        const active = document.activeElement as HTMLElement | null;
        if (active && active !== document.body) {
          e.preventDefault();
          active.click();
        }
        return;
      }
      if ((key === "Enter" || code === 13) && !isTextInput) {
        const active = document.activeElement as HTMLElement | null;
        if (active && active !== document.body && active.tagName !== "BUTTON" && active.tagName !== "A" && active.tagName !== "INPUT") {
          e.preventDefault();
          active.click();
        }
        return;
      }

      const dirMap: Record<string, TvDirection> = {
        ArrowUp: "up",
        ArrowDown: "down",
        ArrowLeft: "left",
        ArrowRight: "right",
      };
      const codeDirMap: Record<number, TvDirection> = {
        38: "up",
        40: "down",
        37: "left",
        39: "right",
      };
      const dir = dirMap[key] || codeDirMap[code];
      if (!dir) return;

      // Range sliders use Left/Right to scrub value
      if (tag === "INPUT" && (target as HTMLInputElement).type === "range" && (dir === "left" || dir === "right")) {
        return;
      }

      // Text inputs only exit on Left/Right at caret edges, or on Up/Down
      if (isTextInput) {
        const inp = target as HTMLInputElement;
        const pos = inp.selectionStart ?? 0;
        const len = inp.value.length;
        if (dir === "left" && pos > 0) return;
        if (dir === "right" && pos < len) return;
      }

      const scope = getActiveScope();
      // Let custom scopes (like full-screen TV players with hidden OSD) opt out of spatial nav when desired
      if (scope.hasAttribute("data-tv-player-keys")) return;

      const items = getFocusables(scope);
      if (!items.length) return;

      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || !scope.contains(active) || !isVisible(active)) {
        e.preventDefault();
        focusFirstInScope();
        return;
      }

      const currentRect = active.getBoundingClientRect();
      const candidates = items
        .filter((el) => el !== active)
        .map((el) => ({ item: el, rect: el.getBoundingClientRect() }));

      const next = pickSpatialNext(currentRect, candidates, dir);
      if (next) {
        e.preventDefault();
        focusElement(next);
      } else if (dir === "left" && scope.getAttribute("data-tv-scope") === "root") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("lite-tv-left-edge"));
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      document.documentElement.classList.remove("tv-mode");
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [enabled]);
}
