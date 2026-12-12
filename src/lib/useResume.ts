import { useLayoutEffect, type RefObject } from "react";
import { flushPositions, positionOf, recordPosition, type MediaKey } from "./progress";

/** Only the foreground player owns the checkpoint, never a preloaded neighbour. */
export function useResume(ref: RefObject<HTMLVideoElement | null>, key: MediaKey, source: string, active = true) {
  useLayoutEffect(() => {
    const video = ref.current;
    if (!active || !source || !video) return;
    let ready = false;
    const restore = () => {
      if (ready || !Number.isFinite(video.duration) || video.duration <= 0) return;
      const t = positionOf(key);
      if (t && t < video.duration) {
        try { video.currentTime = t; } catch { return; }
      }
      ready = true;
    };
    const update = () => {
      if (ready && video.readyState >= HTMLMediaElement.HAVE_METADATA && !video.error) {
        recordPosition(key, video.ended ? 0 : video.currentTime, video.duration);
      }
    };
    const flush = () => {
      update();
      flushPositions();
    };
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) restore();
    video.addEventListener("loadedmetadata", restore);
    video.addEventListener("durationchange", restore);
    video.addEventListener("timeupdate", update);
    video.addEventListener("seeked", update);
    video.addEventListener("pause", flush);
    video.addEventListener("ended", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      flush();
      video.removeEventListener("loadedmetadata", restore);
      video.removeEventListener("durationchange", restore);
      video.removeEventListener("timeupdate", update);
      video.removeEventListener("seeked", update);
      video.removeEventListener("pause", flush);
      video.removeEventListener("ended", flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [ref, key, active, source]);
}
