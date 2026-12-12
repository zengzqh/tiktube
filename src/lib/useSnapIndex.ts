import { useLayoutEffect, useRef, useState } from "react";

/** Keep the same card snapped when the phone rotates or the bottom bar disappears. */
export function useSnapIndex(start: number, count: number) {
  const scroller = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState(start);
  const current = useRef(start);
  const hasItems = count > 0;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !hasItems) return;
    let height = 0;
    let raf = 0;
    const align = () => {
      height = el.clientHeight;
      if (height) el.scrollTop = current.current * height;
    };
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!height || height !== el.clientHeight) return;
        const next = Math.round(el.scrollTop / height);
        current.current = next;
        setIdx(next);
      });
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(el);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      el.removeEventListener("scroll", onScroll);
    };
  }, [hasItems]);
  useLayoutEffect(() => {
    const next = Math.max(0, Math.min(count - 1, current.current));
    current.current = next;
    setIdx(next);
  }, [count]);
  return { scroller, idx };
}
