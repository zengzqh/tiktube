import { useCallback, useEffect, useRef, useState } from "react";
import { YT_PLAYER_ORIGIN, ytEmbedUrl, type YTVideo } from "../lib/youtube";
import { getPrefs, usePrefs } from "../lib/store";
import { positionOf, recordPosition, flushPositions } from "../lib/progress";
import { formatSpeed } from "../components/SpeedSheet";

interface Props {
  video: YTVideo;
  muted: boolean;
  short?: boolean;
  paused?: boolean;
  onLoad?: () => void;
  onProgress?: (cur: number, dur: number) => void;
  seekRequest?: { time: number; seq: number };
}

/** Shared IFrame API session for watch pages and Shorts. Mount only for the topmost video. */
export function Player({ video, muted, short, paused, onLoad, onProgress, seekRequest }: Props) {
  const { ytSpeed } = usePrefs();
  const frame = useRef<HTMLIFrameElement>(null);
  const progressCb = useRef(onProgress);
  progressCb.current = onProgress;
  const key = `yt:${video.id}` as const;
  // Never change src to apply speed, mute, or a new checkpoint: that reloads the player.
  const [start] = useState(() => positionOf(key));
  const [src] = useState(() => ytEmbedUrl(video.id, { muted, short, start }));
  const [actual, setActual] = useState<number>();
  const [showRate, setShowRate] = useState(false);
  const post = useCallback((message: object) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify(message), YT_PLAYER_ORIGIN);
  }, []);
  const command = useCallback((func: string, ...args: unknown[]) => post({ event: "command", func, args }), [post]);
  const applySpeed = useCallback(() => {
    const rate = getPrefs().ytSpeed;
    command("setPlaybackRate", rate);
    // Modern Android WebViews can also apply the exact rate when the API rounds to a preset.
    post({ event: "liteview:rate", rate });
  }, [command, post]);
  const listen = useCallback(() => {
    post({ event: "listening", id: video.id, channel: "widget" });
    command("addEventListener", "onStateChange");
    command("addEventListener", "onPlaybackRateChange");
  }, [command, post, video.id]);

  useEffect(() => {
    let connected = false;
    let started = false;
    let playerState = -1;
    let duration = 0;
    let current: number | undefined;
    const flush = () => {
      if (current !== undefined) recordPosition(key, current, duration);
      flushPositions();
    };
    const receive = (e: MessageEvent) => {
      if (e.origin !== YT_PLAYER_ORIGIN || e.source !== frame.current?.contentWindow) return;
      let message = e.data;
      if (typeof message === "string") {
        try { message = JSON.parse(message); } catch { return; }
      }
      if (!message || typeof message !== "object") return;
      const { event, info } = message;
      if (event === "onPlaybackRateChange") {
        if (Number.isFinite(info)) setActual(info);
        return;
      }
      if (!["onReady", "initialDelivery", "infoDelivery", "onStateChange", "liteview:media"].includes(event)) return;
      if (info?.videoData?.video_id && info.videoData.video_id !== video.id) return;
      if (!connected || event === "onReady") {
        connected = true;
        applySpeed();
      }
      if (Number.isFinite(info?.playbackRate)) setActual(info.playbackRate);
      if (Number.isFinite(info?.duration) && info.duration > 0) duration = info.duration;
      const state = event === "onStateChange" ? info : info?.playerState;
      if (typeof state === "number") playerState = state;
      if (playerState === 1 && !started) {
        started = true;
        applySpeed();
        if (start && (!duration || start < duration) && !(info?.currentTime >= start - 0.5)) {
          command("seekTo", start, true);
        }
      }
      if (playerState === 0) current = 0;
      else if (Number.isFinite(info?.currentTime) && (started || info.currentTime > 0)) {
        // Ignore initial zeroes from an unloaded iframe; they must not erase a bookmark.
        if (current !== undefined || !start || info.currentTime >= Math.min(start, 1)) current = info.currentTime;
      }
      if (current !== undefined) {
        recordPosition(key, current, duration);
        progressCb.current?.(current, duration);
      } else if (duration > 0) {
        progressCb.current?.(start || 0, duration);
      }
      if (state === 2 || state === 0) flush();
    };
    window.addEventListener("message", receive);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    let attempts = 0;
    const timer = window.setInterval(() => {
      if (connected || attempts++ >= 20) window.clearInterval(timer);
      else listen();
    }, 500);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("message", receive);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      flush();
    };
  }, [key, video.id, start, command, listen, applySpeed]);

  useEffect(() => {
    applySpeed();
    setShowRate(false);
    const timer = window.setTimeout(() => setShowRate(true), 1500);
    return () => window.clearTimeout(timer);
  }, [ytSpeed, applySpeed]);
  useEffect(() => { command(muted ? "mute" : "unMute"); }, [muted, command]);
  useEffect(() => {
    if (paused !== undefined) command(paused ? "pauseVideo" : "playVideo");
  }, [paused, command]);
  useEffect(() => {
    if (seekRequest && seekRequest.seq > 0 && Number.isFinite(seekRequest.time)) {
      command("seekTo", Math.max(0, seekRequest.time), true);
    }
  }, [seekRequest, command]);

  return (
    <>
      <iframe ref={frame} src={src} title={video.title} onLoad={() => { listen(); applySpeed(); onLoad?.(); }}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen; accelerometer; gyroscope" allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        className={`absolute inset-0 h-full w-full border-0 bg-black ${short ? "pointer-events-none" : ""}`} />
      {showRate && actual && Math.abs(actual - ytSpeed) > 0.01 && (
        <span className="pointer-events-none absolute left-1/2 top-12 z-10 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-xs">播放器实际倍速 {formatSpeed(actual)}</span>
      )}
    </>
  );
}
