import { useEffect, useRef } from "react";

/**
 * 轻量"返回层"管理：每个全屏页面 / 弹层都会压入一个 history 记录，
 * 这样安卓返回键 / 手势返回会先关闭最上层，而不是直接退出应用。
 */
type Layer = { id: number; fn: () => void };
const layers: Layer[] = [];
let ignore = 0;
let nid = 1;
let rootBackHandler: (() => boolean) | null = null;

declare global {
  interface Window {
    __onLiteBack?: () => "handled" | "exit";
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (ignore > 0) {
      ignore--;
      return;
    }
    const l = layers.pop();
    if (l) {
      l.fn();
      return;
    }
    rootBackHandler?.();
  });
}

function pushLayer(fn: () => void) {
  const id = nid++;
  layers.push({ id, fn });
  history.pushState({ l: id }, "");
  return id;
}

function dropLayer(id: number) {
  const i = layers.findIndex((l) => l.id === id);
  if (i < 0) return;
  layers.splice(i, 1);
  ignore++;
  history.back();
}

export function setRootBackHandler(fn: (() => boolean) | null) {
  rootBackHandler = fn;
}

export function layerDepth(): number {
  return layers.length;
}

export function popTopLayer(): boolean {
  const l = layers.pop();
  if (!l) return false;
  if (typeof history !== "undefined" && history.state && history.state.l) {
    ignore++;
    history.back();
  }
  l.fn();
  return true;
}

export function handleBackPress(): "handled" | "exit" {
  if (popTopLayer()) return "handled";
  if (rootBackHandler?.()) return "handled";
  return "exit";
}

if (typeof window !== "undefined") {
  window.__onLiteBack = handleBackPress;
}

export function useLayer(active: boolean, onPop: () => void) {
  const ref = useRef(onPop);
  ref.current = onPop;
  useEffect(() => {
    if (!active) return;
    const id = pushLayer(() => ref.current());
    return () => dropLayer(id);
  }, [active]);
}

export const goBack = () => {
  if (popTopLayer()) return;
  if (rootBackHandler?.()) return;
  history.back();
};
