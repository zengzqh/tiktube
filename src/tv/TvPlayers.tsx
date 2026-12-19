import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Tv } from "lucide-react";
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  EyeOff,
  Gauge,
  Heart,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Img, Spinner } from "../components/ui";
import { SpeedSheet, formatSpeed } from "../components/SpeedSheet";
import { compact, formatClock, openExternal } from "../lib/format";
import { goBack, useLayer } from "../lib/nav";
import {
  addToSet,
  addWebHidden,
  pushHistory,
  setPrefs,
  toggleItem,
  toggleWebFollow,
  toggleWebLike,
  toggleWebMark,
  usePrefs,
  type TTMini,
  type WebMini,
  type YTMini,
} from "../lib/store";
import {
  getCachedDirectVideo,
  prefetchVideoStreams,
  ttBuildStreamUrl,
  ttDesktopVideo,
  ttEmbedPlayer,
  type TTVideo,
} from "../lib/tiktok";
import { useResume } from "../lib/useResume";
import { ytThumb, ytWatch, type YTVideo, type YTWatch } from "../lib/youtube";
import { Player as YtIframePlayer } from "../yt/Player";
import { SITE_NAME, videoUrl, type ShortSite, type Video } from "../web/model";
import { getCachedWebVideo, playerUrl, prefetchWebStreams, resolveVideo } from "../web/source";
import { focusFirstInScope, useTvKeys } from "./focus";

export type TvShortEntry =
  | { site: "tt"; video: TTVideo }
  | { site: ShortSite; video: Video };

function isTTMini(v: TTVideo): TTMini {
  return {
    id: v.id,
    author: v.author,
    desc: v.desc.slice(0, 90),
    cover: v.cover && v.cover.length < 512 ? v.cover : undefined,
    cat: v.cat,
  };
}

function toWebMini(v: Video): WebMini {
  return {
    id: v.id,
    author: v.author,
    authorId: v.authorId,
    title: v.title.slice(0, 100),
    cover: v.cover && v.cover.length <= 384 && v.cover.startsWith("https://") ? v.cover : undefined,
    duration: v.duration,
    cat: v.cat,
  };
}

function toYTMini(v: YTVideo): YTMini {
  return {
    id: v.id,
    title: v.title,
    channel: v.channel,
    handle: v.handle,
    dur: v.dur,
    views: v.views,
    cat: v.cat,
  };
}

function safePlay(el: HTMLMediaElement | null | undefined, onFail?: () => void) {
  if (!el) return;
  try {
    const res = el.play() as unknown;
    if (res && typeof (res as Promise<void>).catch === "function") {
      (res as Promise<void>).catch(() => {
        onFail?.();
      });
    }
  } catch {
    onFail?.();
  }
}

function canNativeVideo(): boolean {
  return typeof window !== "undefined" && typeof (window as any).LiteTTBridge?.playNativeVideo === "function";
}

function isLegacyTvWebView(): boolean {
  return typeof document !== "undefined" && document.documentElement.classList.contains("tv-legacy");
}

function launchNativeVideo(streamUrl: string, title: string): boolean {
  if (!streamUrl || !streamUrl.startsWith("http://127.0.0.1:")) return false;
  try {
    const bridge = (window as any).LiteTTBridge;
    if (typeof bridge?.playNativeVideo === "function") {
      bridge.playNativeVideo(streamUrl, title);
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function TvSeekBar({
  cur,
  dur,
  buf = 0,
  color = "bg-rose-500",
  onSeek,
  onInteract,
}: {
  cur: number;
  dur: number;
  buf?: number;
  color?: string;
  onSeek: (sec: number) => void;
  onInteract?: () => void;
}) {
  const safeDur = dur > 0 && Number.isFinite(dur) ? dur : 0;
  const pct = safeDur > 0 ? Math.min(100, Math.max(0, (cur / safeDur) * 100)) : 0;
  const bufPct = safeDur > 0 ? Math.min(100, Math.max(pct, (buf / safeDur) * 100)) : 0;
  return (
    <div className="flex items-center gap-4 text-sm text-white/85">
      <span className="w-16 font-mono tabular-nums">{formatClock(cur)}</span>
      <div className="relative flex h-7 flex-1 items-center">
        <div className="h-2 w-full overflow-hidden rounded-full bg-white/20">
          {bufPct > 0 && <div className="h-full bg-white/30" style={{ width: `${bufPct}%` }} />}
          <div className={`-mt-2 h-full ${color}`} style={{ width: `${pct}%` }} />
        </div>
        <input
          type="range"
          aria-label="播放进度条"
          min={0}
          max={Math.max(1, Math.round(safeDur))}
          step={1}
          disabled={safeDur <= 0}
          value={Math.min(Math.round(cur), Math.max(1, Math.round(safeDur)))}
          onChange={(e) => {
            onInteract?.();
            onSeek(Number(e.currentTarget.value));
          }}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
        <div
          className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full bg-white shadow"
          style={{ left: `calc(${pct}% - 8px)` }}
        />
      </div>
      <span className="w-16 text-right font-mono tabular-nums">{safeDur > 0 ? formatClock(safeDur) : "--:--"}</span>
    </div>
  );
}

/** TV 10-foot YouTube Player with seekbar, remote OSD & related rail */
export function TvYtPlayer({
  initialVideo,
  onClose,
}: {
  initialVideo: YTVideo;
  onClose: () => void;
}) {
  useLayer(true, onClose);
  const p = usePrefs();
  const [video, setVideo] = useState<YTVideo>(initialVideo);
  const [watch, setWatch] = useState<YTWatch>();
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(!p.sound);
  const [osd, setOsd] = useState(true);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [timeState, setTimeState] = useState({ cur: 0, dur: 0 });
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number }>({ time: 0, seq: 0 });
  const [seekHint, setSeekHint] = useState("");
  const timeRef = useRef({ cur: 0, dur: 0 });

  useEffect(() => {
    setWatch(undefined);
    setTimeState({ cur: 0, dur: 0 });
    timeRef.current = { cur: 0, dur: 0 };
    pushHistory(toYTMini(video));
    let alive = true;
    ytWatch(video.id)
      .then((d) => {
        if (alive) setWatch(d);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [video]);

  const reveal = useCallback(() => setOsd(true), []);

  const seekTo = useCallback((sec: number) => {
    const dur = timeRef.current.dur;
    const clamped = dur > 0 ? Math.max(0, Math.min(dur, sec)) : Math.max(0, sec);
    timeRef.current.cur = clamped;
    setTimeState((s) => ({ ...s, cur: clamped }));
    setSeekRequest((prev) => ({ time: clamped, seq: prev.seq + 1 }));
    setSeekHint(formatClock(clamped));
  }, []);

  const seekBy = useCallback((delta: number) => {
    seekTo(timeRef.current.cur + delta);
    setOsd(true);
  }, [seekTo]);

  useEffect(() => {
    if (!seekHint) return;
    const t = window.setTimeout(() => setSeekHint(""), 1200);
    return () => window.clearTimeout(t);
  }, [seekHint]);

  useEffect(() => {
    if (!osd || speedOpen) return;
    const t = window.setTimeout(() => setOsd(false), 6000);
    return () => window.clearTimeout(t);
  }, [osd, speedOpen, video.id]);

  useEffect(() => {
    if (osd && !speedOpen) {
      const t = window.setTimeout(() => focusFirstInScope("[data-tv-osd-primary]"), 40);
      return () => window.clearTimeout(t);
    }
  }, [osd, speedOpen]);

  useTvKeys((act) => {
    if (speedOpen) return;
    if (act === "menu") setOsd((v) => !v);
    else if (act === "playPause") { setPaused((v) => !v); reveal(); }
    else if (act === "play") { setPaused(false); reveal(); }
    else if (act === "pause") { setPaused(true); reveal(); }
    else if (act === "ff") seekBy(15);
    else if (act === "rw") seekBy(-15);
  });

  useEffect(() => {
    if (osd || speedOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const key = e.key || "";
      const code = e.keyCode || (e as any).which || 0;
      if (key === "ArrowLeft" || code === 37) { e.preventDefault(); e.stopPropagation(); seekBy(-10); }
      else if (key === "ArrowRight" || code === 39) { e.preventDefault(); e.stopPropagation(); seekBy(10); }
      else if (key === "Enter" || code === 13 || code === 23) { e.preventDefault(); e.stopPropagation(); setPaused((v) => !v); setOsd(true); }
      else if (key === "ArrowUp" || key === "ArrowDown" || code === 38 || code === 40) { e.preventDefault(); e.stopPropagation(); setOsd(true); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [osd, speedOpen, seekBy]);

  const liked = p.ytLikes.some((x) => x.id === video.id);
  const later = p.ytSaved.some((x) => x.id === video.id);
  const chId = watch?.channel.handle || video.handle || video.channel;
  const followed = chId ? p.ytSubs.some((f) => f.id === chId) : false;

  return (
    <div
      className="fixed inset-0 z-50 bg-black text-white"
      data-tv-scope="yt-player"
      {...(!osd ? { "data-tv-player-keys": "1" } : {})}
      onMouseMove={reveal}
      onClick={reveal}
    >
      <YtIframePlayer
        key={video.id}
        video={video}
        muted={muted}
        paused={paused}
        seekRequest={seekRequest}
        onProgress={(cur, dur) => {
          timeRef.current = { cur, dur };
          setTimeState({ cur, dur });
        }}
      />

      {!osd && timeState.dur > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/15">
          <div
            className="h-full bg-red-500"
            style={{ width: `${Math.min(100, (timeState.cur / timeState.dur) * 100)}%` }}
          />
        </div>
      )}

      {seekHint && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-black/80 px-6 py-3 text-xl font-bold">
          跳转至 {seekHint}
        </div>
      )}

      {osd && (
        <div className="pointer-events-auto absolute inset-0 flex flex-col justify-between bg-gradient-to-b from-black/80 via-transparent to-black/95 p-8">
          <div className="flex items-start justify-between gap-6">
            <div className="flex min-w-0 items-center gap-4">
              <button
                onClick={goBack}
                className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base font-medium hover:bg-white/25"
              >
                <ArrowLeft className="h-5 w-5" /> 返回
              </button>
              <div className="min-w-0">
                <div className="line-clamp-1 text-2xl font-bold">{watch?.title || video.title}</div>
                <div className="mt-1 flex items-center gap-3 text-sm text-white/70">
                  <span>{watch?.channel.name || video.channel}</span>
                  {watch?.views && <span>{watch.views}</span>}
                  {watch?.published && <span>{watch.published}</span>}
                </div>
              </div>
            </div>
            <div className="shrink-0 rounded-full bg-red-600/90 px-4 py-1.5 text-sm font-semibold">
              YouTube TV · 左右键快进快退 · 菜单键显隐
            </div>
          </div>

          <div className="space-y-4">
            <TvSeekBar
              cur={timeState.cur}
              dur={timeState.dur}
              color="bg-red-500"
              onSeek={seekTo}
              onInteract={reveal}
            />

            <div className="flex flex-wrap items-center gap-3">
              <button
                data-tv-osd-primary=""
                data-tv-autofocus=""
                onClick={() => setPaused((v) => !v)}
                className="flex items-center gap-2 rounded-2xl bg-white px-5 py-3 text-base font-bold text-black"
              >
                {paused ? <Play className="h-5 w-5 fill-black" /> : <Pause className="h-5 w-5" />}
                {paused ? "继续播放" : "暂停"}
              </button>
              <button onClick={() => seekBy(-15)} className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base">
                <RotateCcw className="h-5 w-5" /> -15s
              </button>
              <button onClick={() => seekBy(15)} className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base">
                <RotateCw className="h-5 w-5" /> +15s
              </button>
              <button
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  setPrefs({ sound: !next });
                }}
                className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base"
              >
                {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                {muted ? "取消静音" : "静音"}
              </button>
              <button
                onClick={() => setSpeedOpen(true)}
                className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base"
              >
                <Gauge className="h-5 w-5" /> 倍速 {formatSpeed(p.ytSpeed)}
              </button>
              <button
                onClick={() => toggleItem("ytLikes", toYTMini(video))}
                className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-base ${liked ? "bg-rose-500 text-white" : "bg-white/15"}`}
              >
                <Heart className={`h-5 w-5 ${liked ? "fill-white" : ""}`} />
                {liked ? "已赞" : "点赞"}
              </button>
              <button
                onClick={() => toggleItem("ytSaved", toYTMini(video))}
                className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-base ${later ? "bg-sky-500 text-white" : "bg-white/15"}`}
              >
                <Clock className="h-5 w-5" /> {later ? "已加稍后看" : "稍后看"}
              </button>
              {chId && (
                <button
                  onClick={() =>
                    toggleItem("ytSubs", {
                      id: chId,
                      name: watch?.channel.name || video.channel,
                      avatar: watch?.channel.avatar || video.avatar,
                    })
                  }
                  className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-base ${followed ? "bg-emerald-500 text-white" : "bg-white/15"}`}
                >
                  {followed ? <Check className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
                  {followed ? "已订阅" : "订阅频道"}
                </button>
              )}
              <button
                onClick={() => openExternal(`https://www.youtube.com/watch?v=${video.id}`)}
                className="flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-3 text-base text-white/80"
              >
                <ExternalLink className="h-5 w-5" /> 原网页
              </button>
            </div>

            {watch?.related && watch.related.length > 0 && (
              <div>
                <div className="mb-2 text-sm font-medium text-white/70">相关推荐（方向键选择后按 OK 切集）</div>
                <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
                  {watch.related.slice(0, 8).map((r) => (
                    <button
                      key={r.id}
                      data-tv-card=""
                      onClick={() => { setVideo(r); setPaused(false); }}
                      className="w-56 shrink-0 overflow-hidden rounded-2xl bg-white/10 text-left"
                    >
                      <div className="relative aspect-video bg-zinc-900">
                        <Img src={ytThumb(r.id)} className="h-full w-full object-cover" />
                        {r.dur && (
                          <span className="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1.5 py-0.5 text-xs">
                            {r.dur}
                          </span>
                        )}
                      </div>
                      <div className="line-clamp-2 px-3 py-2 text-sm font-medium">{r.title}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <SpeedSheet site="yt" open={speedOpen} onClose={() => setSpeedOpen(false)} />
    </div>
  );
}

const BILI_RATES = [0.75, 1, 1.25, 1.5, 2];

/** TV 10-foot Bilibili HTML5/MP4 Player */
export function TvBiliPlayer({
  video,
  onClose,
}: {
  video: Video;
  onClose: () => void;
}) {
  useLayer(true, onClose);
  const p = usePrefs();
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [detail, setDetail] = useState<Video | undefined>(() => getCachedWebVideo("bili", video.id));
  const [attempt, setAttempt] = useState(0);
  const [candidate, setCandidate] = useState(0);
  const [error, setError] = useState(false);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(!p.sound);
  const [rate, setRate] = useState(1);
  const [osd, setOsd] = useState(true);
  const [timeState, setTimeState] = useState({ cur: 0, dur: video.duration || 0, buf: 0 });
  const nativeTriedRef = useRef(false);

  useEffect(() => {
    nativeTriedRef.current = false;
  }, [video.id, attempt]);

  useEffect(() => {
    const cached = attempt === 0 ? getCachedWebVideo("bili", video.id) : undefined;
    if (cached?.sources?.length) {
      setDetail(cached);
      setError(false);
      setCandidate(0);
      return;
    }
    const ctl = new AbortController();
    setDetail(undefined);
    setError(false);
    setCandidate(0);
    resolveVideo("bili", video, ctl.signal, attempt > 0)
      .then(setDetail)
      .catch(() => {
        if (!ctl.signal.aborted) setError(true);
      });
    return () => ctl.abort();
  }, [video, attempt]);

  const source = detail?.sources?.[candidate];
  const src = playerUrl("bili", source?.src) || "";
  const audioSrc = playerUrl("bili", source?.audio, true);
  useResume(videoRef, `bili:${video.id}`, src);

  useEffect(() => {
    try {
      if (videoRef.current) videoRef.current.playbackRate = rate;
      if (audioRef.current) audioRef.current.playbackRate = rate;
    } catch {
      /* older WebView may reject playbackRate before metadata */
    }
  }, [rate, src]);

  useEffect(() => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v || !a || !audioSrc) return;
    const sync = () => {
      try {
        if (Math.abs(a.currentTime - v.currentTime) > 0.4) a.currentTime = v.currentTime;
        a.playbackRate = v.playbackRate;
        a.volume = v.volume;
        a.muted = v.muted;
      } catch {
        /* ignore */
      }
    };
    const play = () => {
      sync();
      safePlay(a, () => {
        v.pause();
        setError(true);
      });
    };
    const pause = () => a.pause();
    const tick = () => { sync(); if (!v.paused && a.paused) play(); };
    v.addEventListener("play", play);
    v.addEventListener("pause", pause);
    for (const ev of ["seeked", "timeupdate", "ratechange", "volumechange"]) v.addEventListener(ev, tick);
    return () => {
      a.pause();
      v.removeEventListener("play", play);
      v.removeEventListener("pause", pause);
      for (const ev of ["seeked", "timeupdate", "ratechange", "volumechange"]) v.removeEventListener(ev, tick);
    };
  }, [audioSrc, src]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) { safePlay(v); setPaused(false); }
    else { v.pause(); setPaused(true); }
  }, []);

  const seekTo = useCallback((sec: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration, sec));
    setTimeState((s) => ({ ...s, cur: v.currentTime }));
  }, []);

  const seekBy = useCallback((delta: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    seekTo(v.currentTime + delta);
    setOsd(true);
  }, [seekTo]);

  useEffect(() => {
    if (!osd) return;
    const t = window.setTimeout(() => setOsd(false), 5500);
    return () => window.clearTimeout(t);
  }, [osd]);

  useEffect(() => {
    if (osd) {
      const t = window.setTimeout(() => focusFirstInScope("[data-tv-osd-primary]"), 40);
      return () => window.clearTimeout(t);
    }
  }, [osd]);

  useTvKeys((act) => {
    if (act === "menu") setOsd((v) => !v);
    else if (act === "playPause") { togglePlay(); setOsd(true); }
    else if (act === "ff") seekBy(15);
    else if (act === "rw") seekBy(-15);
  });

  useEffect(() => {
    if (osd) return;
    const onKey = (e: KeyboardEvent) => {
      const key = e.key || "";
      const code = e.keyCode || (e as any).which || 0;
      if (key === "ArrowLeft" || code === 37) { e.preventDefault(); e.stopPropagation(); seekBy(-10); }
      else if (key === "ArrowRight" || code === 39) { e.preventDefault(); e.stopPropagation(); seekBy(10); }
      else if (key === "Enter" || code === 13 || code === 23) { e.preventDefault(); e.stopPropagation(); togglePlay(); setOsd(true); }
      else if (key === "ArrowUp" || key === "ArrowDown" || code === 38 || code === 40) { e.preventDefault(); e.stopPropagation(); setOsd(true); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [osd, seekBy, togglePlay]);

  const saved = p.webSaved.bili.find((v) => v.id === video.id);
  const item = detail || video;
  const fail = () => {
    if (candidate + 1 < (detail?.sources?.length || 0)) setCandidate((n) => n + 1);
    else if (attempt === 0) setAttempt(1);
    else if (isLegacyTvWebView() && !audioSrc && src && !nativeTriedRef.current && launchNativeVideo(src, item.title || item.id)) {
      nativeTriedRef.current = true;
      setPaused(true);
    } else setError(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black text-white"
      data-tv-scope="bili-player"
      {...(!osd ? { "data-tv-player-keys": "1" } : {})}
      onClick={() => setOsd(true)}
    >
      {src && !error && (
        <video
          ref={videoRef}
          src={src}
          autoPlay
          playsInline
          muted={muted}
          poster={item.cover}
          onCanPlay={(e) => {
            if (!paused && e.currentTarget.paused) safePlay(e.currentTarget);
          }}
          onError={fail}
          onPlay={() => setPaused(false)}
          onPause={() => setPaused(true)}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            const buf = v.buffered.length > 0 ? v.buffered.end(v.buffered.length - 1) : 0;
            setTimeState({ cur: v.currentTime, dur: v.duration || item.duration || 0, buf });
          }}
          style={{ width: "100%", height: "100%" }}
          className="h-full w-full object-contain"
        />
      )}
      {audioSrc && <audio ref={audioRef} src={audioSrc} preload="auto" onError={fail} />}
      {!detail && !error && <Spinner />}

      {!osd && !error && timeState.dur > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/15">
          <div
            className="h-full bg-pink-400"
            style={{ width: `${Math.min(100, (timeState.cur / timeState.dur) * 100)}%` }}
          />
        </div>
      )}

      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/90 text-center">
          <p className="text-xl font-semibold">暂未获取到可播放的公开网页流</p>
          <p className="text-sm text-white/60">可能受地区、登录校验或旧版 WebView 解码限制影响。</p>
          <div className="flex gap-4">
            <button data-tv-autofocus="" onClick={() => setAttempt((n) => n + 1)} className="rounded-2xl bg-white/20 px-6 py-3 text-base font-medium">
              重新取流
            </button>
            {src && !audioSrc && canNativeVideo() && (
              <button
                onClick={() => {
                  videoRef.current?.pause();
                  setPaused(true);
                  launchNativeVideo(src, item.title || item.id);
                }}
                className="rounded-2xl bg-pink-500 px-6 py-3 text-base font-medium"
              >
                原生硬解播放
              </button>
            )}
            <button onClick={() => openExternal(videoUrl("bili", video.id))} className="rounded-2xl bg-sky-500/80 px-6 py-3 text-base font-medium">
              打开原网页
            </button>
            <button onClick={goBack} className="rounded-2xl bg-white/10 px-6 py-3 text-base">
              返回
            </button>
          </div>
        </div>
      )}

      {osd && !error && (
        <div className="absolute inset-0 flex flex-col justify-between bg-gradient-to-b from-black/80 via-transparent to-black/90 p-8">
          <div className="flex items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <button onClick={goBack} className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base font-medium">
                <ArrowLeft className="h-5 w-5" /> 返回
              </button>
              <div className="min-w-0">
                <div className="line-clamp-1 text-2xl font-bold">{item.title || item.id}</div>
                <div className="mt-1 text-sm text-white/70">{SITE_NAME.bili} · {item.author}</div>
              </div>
            </div>
            <div className="rounded-full bg-pink-500/80 px-4 py-1.5 text-sm font-semibold">
              OK 暂停/播放 · 左右键快进快退
            </div>
          </div>

          <div className="space-y-4">
            <TvSeekBar
              cur={timeState.cur}
              dur={timeState.dur}
              buf={timeState.buf}
              color="bg-pink-400"
              onSeek={seekTo}
              onInteract={() => setOsd(true)}
            />
            <div className="flex flex-wrap items-center gap-3">
              <button data-tv-osd-primary="" data-tv-autofocus="" onClick={togglePlay} className="flex items-center gap-2 rounded-2xl bg-white px-5 py-3 text-base font-bold text-black">
                {paused ? <Play className="h-5 w-5 fill-black" /> : <Pause className="h-5 w-5" />}
                {paused ? "播放" : "暂停"}
              </button>
              <button onClick={() => seekBy(-15)} className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base">
                <RotateCcw className="h-5 w-5" /> -15s
              </button>
              <button onClick={() => seekBy(15)} className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base">
                <RotateCw className="h-5 w-5" /> +15s
              </button>
              <button
                onClick={() => {
                  const next = BILI_RATES[(BILI_RATES.indexOf(rate) + 1) % BILI_RATES.length];
                  setRate(next);
                }}
                className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base"
              >
                <Gauge className="h-5 w-5" /> {rate.toFixed(rate % 1 === 0 ? 1 : 2)}x
              </button>
              <button
                onClick={() => { const next = !muted; setMuted(next); setPrefs({ sound: !next }); }}
                className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base"
              >
                {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                {muted ? "取消静音" : "静音"}
              </button>
              <button
                onClick={() => toggleWebMark("bili", item, "favorite")}
                className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-base ${saved?.favorite ? "bg-pink-500 text-white" : "bg-white/15"}`}
              >
                <Bookmark className="h-5 w-5" /> {saved?.favorite ? "已收藏" : "收藏"}
              </button>
              <button
                onClick={() => toggleWebMark("bili", item, "later")}
                className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-base ${saved?.later ? "bg-sky-500 text-white" : "bg-white/15"}`}
              >
                <Clock className="h-5 w-5" /> {saved?.later ? "已加稍后看" : "稍后看"}
              </button>
              <button onClick={() => setAttempt((n) => n + 1)} className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base">
                <RefreshCw className="h-5 w-5" /> 换源重载
              </button>
              {src && !audioSrc && canNativeVideo() && (
                <button
                  onClick={() => {
                    videoRef.current?.pause();
                    setPaused(true);
                    launchNativeVideo(src, item.title || item.id);
                  }}
                  className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base"
                >
                  <Tv className="h-5 w-5" /> 原生播放
                </button>
              )}
              <button onClick={() => openExternal(videoUrl("bili", video.id))} className="flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-3 text-base text-white/80">
                <ExternalLink className="h-5 w-5" /> 原网页
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** TV 10-foot ambient stage player for Short Video feeds (TikTok / Douyin / Kuaishou) */
export function TvShortPlayer({
  entries,
  initialIndex,
  onClose,
}: {
  entries: TvShortEntry[];
  initialIndex: number;
  onClose: () => void;
}) {
  useLayer(true, onClose);
  const p = usePrefs();
  const [idx, setIdx] = useState(Math.max(0, Math.min(entries.length - 1, initialIndex)));
  const current = entries[idx];
  const videoRef = useRef<HTMLVideoElement>(null);

  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(!p.sound);
  const [osd, setOsd] = useState(true);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [ttResolved, setTtResolved] = useState<TTVideo | null>(null);
  const [webResolved, setWebResolved] = useState<Video | null>(null);
  const [srcIdx, setSrcIdx] = useState(0);
  const [embedFallback, setEmbedFallback] = useState(false);
  const [streamError, setStreamError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [timeState, setTimeState] = useState({ cur: 0, dur: 0, buf: 0 });

  const speed = useMemo(() => {
    if (!current) return 1;
    if (current.site === "tt") return p.ttSpeed;
    if (current.site === "douyin") return p.douyinSpeed;
    return p.kuaishouSpeed;
  }, [current, p.ttSpeed, p.douyinSpeed, p.kuaishouSpeed]);

  useEffect(() => {
    setReloadNonce(0);
  }, [idx]);

  // 预解析接下来 2 条短视频，切集零等待
  useEffect(() => {
    const upcoming = entries.slice(idx + 1, idx + 3);
    const ttNext = upcoming.filter((e): e is { site: "tt"; video: TTVideo } => e.site === "tt").map((e) => e.video);
    if (ttNext.length) prefetchVideoStreams(ttNext, 2);
    for (const site of ["douyin", "kuaishou"] as const) {
      const next = upcoming.filter((e): e is { site: ShortSite; video: Video } => e.site === site).map((e) => e.video);
      if (next.length) prefetchWebStreams(site, next, 2);
    }
  }, [entries, idx]);

  useEffect(() => {
    if (!current) return;
    setPaused(false);
    setSrcIdx(0);
    setEmbedFallback(false);
    setStreamError(false);
    setTtResolved(null);
    setWebResolved(null);
    setTimeState({ cur: 0, dur: 0, buf: 0 });
    const ctl = new AbortController();

    if (current.site === "tt") {
      const v = current.video;
      const cached = reloadNonce === 0 ? getCachedDirectVideo(v.id) : undefined;
      if (cached?.play) {
        setTtResolved(cached);
        return () => ctl.abort();
      }
      if (!v.play || reloadNonce > 0) {
        setLoading(true);
        ttDesktopVideo(v.author, v.id, reloadNonce > 0)
          .then((res) => {
            if (!ctl.signal.aborted) {
              if (res) setTtResolved(res);
              else if (reloadNonce > 0) setEmbedFallback(true);
            }
          })
          .catch(() => {
            if (!ctl.signal.aborted && reloadNonce > 0) setEmbedFallback(true);
          })
          .finally(() => { if (!ctl.signal.aborted) setLoading(false); });
      }
    } else {
      const v = current.video;
      const cached = reloadNonce === 0 ? getCachedWebVideo(current.site, v.id) : undefined;
      if (cached?.sources?.length) {
        setWebResolved(cached);
        return () => ctl.abort();
      }
      if (!v.sources?.length || reloadNonce > 0) {
        setLoading(true);
        resolveVideo(current.site, v, ctl.signal, reloadNonce > 0)
          .then((res) => {
            if (!ctl.signal.aborted) {
              if (res?.sources?.length) setWebResolved(res);
              else setStreamError(true);
            }
          })
          .catch(() => {
            if (!ctl.signal.aborted) setStreamError(true);
          })
          .finally(() => { if (!ctl.signal.aborted) setLoading(false); });
      }
    }
    return () => ctl.abort();
  }, [idx, current, reloadNonce]);

  const ttItem = current?.site === "tt" ? (ttResolved || current.video) : undefined;
  const webItem = current && current.site !== "tt" ? (webResolved || current.video) : undefined;

  const streamUrl = useMemo(() => {
    if (!current) return "";
    if (current.site === "tt" && ttItem) {
      return ttBuildStreamUrl(ttItem, { forceRefresh: reloadNonce > 0, nonce: reloadNonce });
    }
    if (current.site !== "tt" && webItem) {
      const s = webItem.sources?.[srcIdx];
      return playerUrl(current.site, s?.src) || "";
    }
    return "";
  }, [current, ttItem, webItem, srcIdx, reloadNonce]);

  useResume(videoRef, current ? `${current.site}:${current.video.id}` : "tt:none", streamUrl);
  const nativeShortTriedRef = useRef(false);

  useEffect(() => {
    nativeShortTriedRef.current = false;
  }, [idx, reloadNonce]);

  useEffect(() => {
    try {
      const v = videoRef.current;
      if (v) v.playbackRate = speed;
    } catch {
      /* older WebView may reject playbackRate before metadata */
    }
  }, [speed, streamUrl]);

  useEffect(() => {
    if (!osd || speedOpen) return;
    const t = window.setTimeout(() => setOsd(false), 5000);
    return () => window.clearTimeout(t);
  }, [osd, speedOpen, idx]);

  useEffect(() => {
    if (osd && !speedOpen) {
      const t = window.setTimeout(() => focusFirstInScope("[data-tv-osd-primary]"), 40);
      return () => window.clearTimeout(t);
    }
  }, [osd, speedOpen]);

  const stepVideo = useCallback((delta: number) => {
    setIdx((cur) => Math.max(0, Math.min(entries.length - 1, cur + delta)));
    setOsd(true);
  }, [entries.length]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) { safePlay(v); setPaused(false); }
    else { v.pause(); setPaused(true); }
  }, []);

  const seekTo = useCallback((sec: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration, sec));
    setTimeState((s) => ({ ...s, cur: v.currentTime }));
  }, []);

  const seekBy = useCallback((delta: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    seekTo(v.currentTime + delta);
    setOsd(true);
  }, [seekTo]);

  useTvKeys((act) => {
    if (speedOpen) return;
    if (act === "menu") setOsd((v) => !v);
    else if (act === "playPause") { togglePlay(); setOsd(true); }
    else if (act === "next") stepVideo(1);
    else if (act === "prev") stepVideo(-1);
    else if (act === "ff") seekBy(8);
    else if (act === "rw") seekBy(-8);
  });

  useEffect(() => {
    if (osd || speedOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const key = e.key || "";
      const code = e.keyCode || (e as any).which || 0;
      if (key === "ArrowDown" || code === 40) { e.preventDefault(); e.stopPropagation(); stepVideo(1); }
      else if (key === "ArrowUp" || code === 38) { e.preventDefault(); e.stopPropagation(); stepVideo(-1); }
      else if (key === "ArrowLeft" || code === 37) { e.preventDefault(); e.stopPropagation(); seekBy(-8); }
      else if (key === "ArrowRight" || code === 39) { e.preventDefault(); e.stopPropagation(); seekBy(8); }
      else if (key === "Enter" || code === 13 || code === 23) { e.preventDefault(); e.stopPropagation(); togglePlay(); setOsd(true); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [osd, speedOpen, stepVideo, seekBy, togglePlay]);

  if (!current) return null;

  const title = current.site === "tt" ? (ttItem?.desc || ttItem?.id) : (webItem?.title || webItem?.id);
  const author = current.site === "tt" ? `@${ttItem?.author}` : (webItem?.author || SITE_NAME[current.site]);
  const cover = current.site === "tt" ? ttItem?.cover : webItem?.cover;
  const likes = current.site === "tt" ? ttItem?.likes : webItem?.likes;

  const isLiked =
    current.site === "tt"
      ? p.ttLikes.some((x) => x.id === current.video.id)
      : p.webLikes[current.site].some((x) => x.id === current.video.id);

  const isFav =
    current.site === "tt"
      ? p.ttFavs.some((x) => x.id === current.video.id)
      : Boolean(p.webSaved[current.site].find((x) => x.id === current.video.id)?.favorite);

  const followId = current.site === "tt" ? ttItem?.author : (webItem?.authorId || webItem?.author);
  const isFollowed =
    current.site === "tt"
      ? Boolean(followId && p.ttFollows.some((f) => f.id === followId))
      : Boolean(followId && p.webFollows[current.site].some((f) => f.id === followId));

  const onLike = () => {
    if (current.site === "tt" && ttItem) toggleItem("ttLikes", isTTMini(ttItem));
    else if (current.site !== "tt" && webItem) toggleWebLike(current.site, webItem);
  };

  const onFav = () => {
    if (current.site === "tt" && ttItem) toggleItem("ttFavs", isTTMini(ttItem));
    else if (current.site !== "tt" && webItem) toggleWebMark(current.site, toWebMini(webItem), "favorite");
  };

  const onFollow = () => {
    if (!followId) return;
    if (current.site === "tt" && ttItem) {
      toggleItem("ttFollows", { id: followId, name: ttItem.nick || followId, avatar: ttItem.avatar });
    } else if (current.site !== "tt" && webItem) {
      toggleWebFollow(current.site, { id: followId, name: webItem.author || followId, avatar: webItem.avatar });
    }
  };

  const onNotInterested = () => {
    if (current.site === "tt") addToSet("ttHidden", current.video.id);
    else addWebHidden(current.site, current.video.id);
    if (idx < entries.length - 1) stepVideo(1);
    else goBack();
  };

  const pageLink =
    current.site === "tt"
      ? `https://www.tiktok.com/@${ttItem?.author && ttItem.author !== "tiktok" ? ttItem.author : "i"}/video/${current.video.id}`
      : videoUrl(current.site, current.video.id);

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden bg-black text-white"
      data-tv-scope="short-player"
      {...(!osd ? { "data-tv-player-keys": "1" } : {})}
      onClick={() => setOsd(true)}
    >
      {cover && (
        <img
          src={cover}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full scale-105 object-cover opacity-20"
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black via-black/75 to-black/80" />

      <div className="relative z-10 flex h-full w-full items-center justify-center">
        {current.site === "tt" && embedFallback ? (
          <iframe
            key={`embed-${current.video.id}-${muted ? 1 : 0}`}
            src={ttEmbedPlayer(current.video.id, muted)}
            title={title}
            allow="autoplay; fullscreen"
            className="aspect-[9/16] h-full max-h-screen border-0 bg-black shadow-2xl"
          />
        ) : streamUrl && !streamError ? (
          <video
            key={`${current.site}-${current.video.id}-${streamUrl}`}
            ref={videoRef}
            src={streamUrl}
            poster={cover}
            autoPlay
            loop
            playsInline
            muted={muted}
            onCanPlay={(e) => {
              if (!paused && e.currentTarget.paused) safePlay(e.currentTarget);
            }}
            onPlay={() => setPaused(false)}
            onPause={() => setPaused(true)}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              const buf = v.buffered.length > 0 ? v.buffered.end(v.buffered.length - 1) : 0;
              setTimeState({ cur: v.currentTime, dur: v.duration || (current.site === "tt" ? ttItem?.duration : webItem?.duration) || 0, buf });
            }}
            onError={() => {
              if (current.site !== "tt") {
                if (webItem?.sources && srcIdx + 1 < webItem.sources.length) {
                  setSrcIdx((n) => n + 1);
                } else if (reloadNonce === 0) {
                  setReloadNonce(1);
                } else if (isLegacyTvWebView() && streamUrl && !nativeShortTriedRef.current && launchNativeVideo(streamUrl, title || current.video.id)) {
                  nativeShortTriedRef.current = true;
                  setPaused(true);
                } else {
                  setStreamError(true);
                }
              } else {
                if (reloadNonce === 0) {
                  setReloadNonce(1);
                } else if (isLegacyTvWebView() && streamUrl && !nativeShortTriedRef.current && launchNativeVideo(streamUrl, title || current.video.id)) {
                  nativeShortTriedRef.current = true;
                  setPaused(true);
                } else if (!embedFallback) {
                  setEmbedFallback(true);
                }
              }
            }}
            style={{ width: "100%", height: "100%" }}
            className="h-full max-h-screen max-w-full bg-black object-contain"
          />
        ) : streamError ? (
          <div className="flex flex-col items-center gap-4 text-center text-white">
            <p className="text-xl font-semibold">暂未获取到可播放的公开视频流</p>
            <p className="text-sm text-white/60">可按重载、使用原生硬解播放或切换下一条重试</p>
            <div className="flex gap-3">
              <button
                data-tv-autofocus=""
                onClick={() => { setStreamError(false); setReloadNonce((n) => n + 1); }}
                className="rounded-2xl bg-white/20 px-5 py-3 text-base font-medium"
              >
                重试解析
              </button>
              {streamUrl && canNativeVideo() && (
                <button
                  onClick={() => {
                    videoRef.current?.pause();
                    setPaused(true);
                    launchNativeVideo(streamUrl, title || current.video.id);
                  }}
                  className="rounded-2xl bg-cyan-500 px-5 py-3 text-base font-medium"
                >
                  原生硬解播放
                </button>
              )}
              {idx < entries.length - 1 && (
                <button
                  onClick={() => stepVideo(1)}
                  className="rounded-2xl bg-rose-500 px-5 py-3 text-base font-medium"
                >
                  下一条
                </button>
              )}
              <button onClick={goBack} className="rounded-2xl bg-white/10 px-5 py-3 text-base">
                返回
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 text-white/75">
            {cover && <Img src={cover} className="h-80 rounded-2xl object-cover opacity-60" />}
            <Spinner />
            <span className="text-sm">{loading ? "正在解析高清流..." : "等待视频流就绪"}</span>
          </div>
        )}
      </div>

      {!osd && !streamError && timeState.dur > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-1 bg-white/15">
          <div
            className="h-full bg-rose-500"
            style={{ width: `${Math.min(100, (timeState.cur / timeState.dur) * 100)}%` }}
          />
        </div>
      )}

      {osd && (
        <div className="absolute inset-0 z-20 flex flex-col justify-between bg-gradient-to-b from-black/75 via-transparent to-black/90 p-8">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <button onClick={goBack} className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base font-medium">
                <ArrowLeft className="h-5 w-5" /> 返回
              </button>
              <span className="rounded-full bg-white/15 px-4 py-1.5 text-sm font-semibold">
                {current.site === "tt" ? "TikTok" : SITE_NAME[current.site]} · {idx + 1} / {entries.length}
              </span>
            </div>
            <div className="rounded-full bg-black/60 px-4 py-1.5 text-sm text-white/80">
              上/下键切视频 · 左/右键快进快退 · 菜单键显隐控制栏
            </div>
          </div>

          <div className="space-y-4">
            <div className="min-w-0 max-w-4xl space-y-1.5">
              <div className="text-xl font-bold text-cyan-300">{author}</div>
              <div className="line-clamp-2 text-lg leading-snug text-white/95">{title}</div>
            </div>

            <TvSeekBar
              cur={timeState.cur}
              dur={timeState.dur}
              buf={timeState.buf}
              color="bg-rose-500"
              onSeek={seekTo}
              onInteract={() => setOsd(true)}
            />

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                data-tv-osd-primary=""
                data-tv-autofocus=""
                onClick={togglePlay}
                className="flex items-center gap-2 rounded-2xl bg-white px-5 py-3 text-base font-bold text-black"
              >
                {paused ? <Play className="h-5 w-5 fill-black" /> : <Pause className="h-5 w-5" />}
                {paused ? "播放" : "暂停"}
              </button>
              <button
                disabled={idx <= 0}
                onClick={() => stepVideo(-1)}
                className="flex items-center gap-1.5 rounded-2xl bg-white/15 px-4 py-3 text-base disabled:opacity-40"
              >
                <ChevronUp className="h-5 w-5" /> 上一条
              </button>
              <button
                disabled={idx >= entries.length - 1}
                onClick={() => stepVideo(1)}
                className="flex items-center gap-1.5 rounded-2xl bg-white/15 px-4 py-3 text-base disabled:opacity-40"
              >
                <ChevronDown className="h-5 w-5" /> 下一条
              </button>
              <button onClick={() => seekBy(-8)} className="flex items-center gap-1.5 rounded-2xl bg-white/15 px-3.5 py-3 text-base">
                <RotateCcw className="h-4 w-4" /> -8s
              </button>
              <button onClick={() => seekBy(8)} className="flex items-center gap-1.5 rounded-2xl bg-white/15 px-3.5 py-3 text-base">
                <RotateCw className="h-4 w-4" /> +8s
              </button>
              <button
                onClick={onLike}
                className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-base ${isLiked ? "bg-rose-500 text-white" : "bg-white/15"}`}
              >
                <Heart className={`h-5 w-5 ${isLiked ? "fill-white" : ""}`} />
                {likes ? compact(likes) : isLiked ? "已赞" : "点赞"}
              </button>
              <button
                onClick={onFav}
                className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-base ${isFav ? "bg-amber-500 text-white" : "bg-white/15"}`}
              >
                <Bookmark className={`h-5 w-5 ${isFav ? "fill-white" : ""}`} />
                {isFav ? "已收藏" : "收藏"}
              </button>
              {followId && (
                <button
                  onClick={onFollow}
                  className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-base ${isFollowed ? "bg-emerald-500 text-white" : "bg-white/15"}`}
                >
                  {isFollowed ? <Check className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
                  {isFollowed ? "已关注" : "关注"}
                </button>
              )}
              <button
                onClick={() => { const next = !muted; setMuted(next); setPrefs({ sound: !next }); }}
                className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base"
              >
                {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                {muted ? "声音关" : "声音开"}
              </button>
              <button
                onClick={() => setSpeedOpen(true)}
                className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base"
              >
                <Gauge className="h-5 w-5" /> {formatSpeed(speed)}
              </button>
              <button
                onClick={() => setReloadNonce((n) => n + 1)}
                className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base"
              >
                <RefreshCw className="h-5 w-5" /> 重载流
              </button>
              {streamUrl && canNativeVideo() && (
                <button
                  onClick={() => {
                    videoRef.current?.pause();
                    setPaused(true);
                    launchNativeVideo(streamUrl, title || current.video.id);
                  }}
                  className="flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-base"
                >
                  <Tv className="h-5 w-5" /> 原生播放
                </button>
              )}
              <button
                onClick={onNotInterested}
                className="flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-3 text-base text-white/80"
              >
                <EyeOff className="h-5 w-5" /> 不感兴趣
              </button>
              <button
                onClick={() => openExternal(pageLink)}
                className="flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-3 text-base text-white/80"
              >
                <ExternalLink className="h-5 w-5" /> 原网页
              </button>
            </div>
          </div>
        </div>
      )}

      <SpeedSheet site={current.site} open={speedOpen} onClose={() => setSpeedOpen(false)} />
    </div>
  );
}
