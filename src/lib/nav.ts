import { useEffect, useRef } from "react";

/**
 * 轻量"返回层"管理：每个全屏页面 / 弹层都会压入一个 history 记录，
 * 这样安卓返回键 / 手势返回会先关闭最上层，而不是直接退出应用。
 */
type Layer = { id: number; fn: () => void };
const layers: Layer[] = [];
let ignore = 0;
let nid = 1;

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (ignore > 0) {
      ignore--;
      return;
    }
    const l = layers.pop();
    l?.fn();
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

export function useLayer(active: boolean, onPop: () => void) {
  const ref = useRef(onPop);
  ref.current = onPop;
  useEffect(() => {
    if (!active) return;
    const id = pushLayer(() => ref.current());
    return () => dropLayer(id);
  }, [active]);
}

export const goBack = () => history.back();
