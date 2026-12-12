import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Heart,
  MessageCircle,
  Bookmark,
  Share2,
  Plus,
  Check,
  Volume2,
  VolumeX,
  Music2,
  MoreHorizontal,
  Loader2,
  Play,
  Send,
  RefreshCw,
  ExternalLink,
  Gauge,
  FastForward,
  Scan,
} from "lucide-react";
import { TTVideo, getCachedDirectVideo, ttBuildStreamUrl, ttDesktopVideo } from "../lib/tiktok";
import { getNativeStreamPort } from "../lib/http";
import {
  usePrefs,
  toggleItem,
  bump,
  addToSet,
  clampSpeed,
  type TTMini,
} from "../lib/store";
import { compact, share, openExternal, formatClock } from "../lib/format";
import { useSnapIndex } from "../lib/useSnapIndex";
import { useResume } from "../lib/useResume";
import { SpeedSheet, formatSpeed } from "../components/SpeedSheet";
import { Sheet, Avatar } from "../components/ui";

const mini = (v: TTVideo): TTMini => ({ id: v.id, author: v.author, desc: v.desc.slice(0, 90), cover: v.cover && v.cover.length < 512 ? v.cover : undefined, cat: v.cat });
export const ttUrl = (v: { author: string; id: string }) =>
  `https://www.tiktok.com/@${v.author && v.author !== "tiktok" ? v.author : "i"}/video/${v.id}`;

function Desc({ text, onTag }: { text: string; onTag?: (tag: string) => void }) {
  const parts = text.split(/(#[^\s#]+)/g);
  return (
    <p className="line-clamp-3 text-[14px] leading-snug">
      {parts.map((p, i) =>
        p.startsWith("#") ? (
          onTag ? (
            <button
              key={i}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTag(p.slice(1));
              }}
              className="pointer-events-auto mr-1 font-bold text-white active:opacity-70"
            >
              {p}
            </button>
          ) : (
            <b key={i}>{p} </b>
          )
        ) : (
          <span key={i}>{p}</span>
        )
      )}
    </p>
  );
}

interface CardProps {
  v: TTVideo;
  active: boolean;
  near: boolean;
  nextUp?: boolean;
  soundOn: boolean;
  setSoundOn: (b: boolean) => void;
  bottomInset: number;
  onCreator: (id: string) => void;
  onTag?: (tag: string) => void;
  onComment: (v: TTVideo) => void;
  onMore: (v: TTVideo) => void;
  onOpenSpeed: () => void;
  clean: boolean;
  setClean: (b: boolean) => void;
}

function VideoCard({
  v,
  active,
  near,
  nextUp,
  soundOn,
  setSoundOn,
  bottomInset,
  onCreator,
  onTag,
  onComment,
  onMore,
  onOpenSpeed,
  clean,
  setClean,
}: CardProps) {
  const p = usePrefs();
  const liked = p.ttLikes.some((x) => x.id === v.id);
  const faved = p.ttFavs.some((x) => x.id === v.id);
  const followed = p.ttFollows.some((x) => x.id === v.author);
  const userSpeed = clampSpeed(p.ttSpeed || 1);

  const [resolved, setResolved] = useState<TTVideo | null>(() => getCachedDirectVideo(v.id) || null);
  const [candIdx, setCandIdx] = useState(0);
  const [retryNonce, setRetryNonce] = useState(0);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  const [holdBoost, setHoldBoost] = useState(false);
  const [hearts, setHearts] = useState<{ id: number; x: number; y: number }[]>([]);

  // 播放进度与拖拽状态
  const [duration, setDuration] = useState<number>(() => v.duration || getCachedDirectVideo(v.id)?.duration || 0);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedRatio, setBufferedRatio] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubRatio, setScrubRatio] = useState(0);

  const vid = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const scrubPointerId = useRef<number | null>(null);
  const lastLiveSeek = useRef(0);

  const lastTap = useRef(0);
  const tapTimer = useRef<number | undefined>(undefined);
  const holdTimer = useRef<number | undefined>(undefined);
  const holdStartPos = useRef<{ x: number; y: number } | null>(null);
  const holdTriggered = useRef(false);
  const retryStage = useRef(0);

  const nativeProxy = getNativeStreamPort() > 0;
  const holdBoostRate = userSpeed >= 2 ? Math.min(4, clampSpeed(userSpeed + 1)) : 2;
  const effectiveSpeed = holdBoost ? holdBoostRate : userSpeed;

  const candidates = useMemo(() => {
    const out: string[] = [];
    const add = (u?: string) => {
      if (u && u.startsWith("http") && !out.includes(u)) out.push(u);
    };
    if (resolved?.playCandidates) resolved.playCandidates.forEach(add);
    add(resolved?.play);
    if (v.playCandidates) v.playCandidates.forEach(add);
    add(v.play);
    return out;
  }, [resolved, v.play, v.playCandidates]);

  const effectiveAuthor =
    resolved?.author && resolved.author !== "tiktok" ? resolved.author : v.author;

  const streamSrc = useMemo(() => {
    const primary = candidates[candIdx] || candidates[0];
    return ttBuildStreamUrl(
      {
        id: v.id,
        author: effectiveAuthor,
        play: primary,
        playCandidates: candidates,
      },
      {
        primary,
        forceRefresh: retryNonce > 0,
        nonce: retryNonce || undefined,
      }
    );
  }, [v.id, effectiveAuthor, candidates, candIdx, retryNonce]);

  useResume(vid, `tt:${v.id}`, streamSrc, active && !failed);

  const applyVideoPlaybackRate = useCallback(
    (el: HTMLVideoElement | null) => {
      if (!el) return;
      try {
        if ("preservesPitch" in el) (el as any).preservesPitch = true;
        if ("webkitPreservesPitch" in el) (el as any).webkitPreservesPitch = true;
        if (Math.abs(el.playbackRate - effectiveSpeed) > 0.005) {
          el.playbackRate = effectiveSpeed;
        }
      } catch {
        /* ignore */
      }
    },
    [effectiveSpeed]
  );

  // 邻近卡片或缺少流地址时，静默通过 TikTok 电脑网页版预取 H.264 视频流与访客 Cookie
  useEffect(() => {
    if (!(active || near)) return;
    let dead = false;
    const needFetch = (!nativeProxy && candidates.length === 0) || (near && !active && !resolved && candidates.length <= 1);
    if (needFetch) {
      ttDesktopVideo(v.author, v.id, false)
        .then((d) => {
          if (!dead && d?.play) {
            setResolved(d);
            if (d.duration && d.duration > 0) {
              setDuration((prev) => (prev > 0 ? prev : d.duration!));
            }
            setFailed(false);
          }
        })
        .catch(() => {});
    }
    return () => {
      dead = true;
    };
  }, [active, near, nativeProxy, candidates.length, resolved, v.author, v.id]);

  useEffect(() => {
    const el = vid.current;
    if (!el || failed || !streamSrc) return;
    el.muted = !soundOn;
    applyVideoPlaybackRate(el);
    if (active && !paused) {
      const pr = el.play();
      let stale = false;
      if (pr)
        pr.catch((error) => {
          if (stale || error.name === "AbortError") return;
          el.muted = true;
          setSoundOn(false);
          el.play().catch(() => {});
        });
      return () => { stale = true; };
    } else {
      el.pause();
      if (!active) {
        try {
          el.currentTime = 0;
          setCurrentTime(0);
        } catch {
          /* ignore */
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, paused, soundOn, streamSrc, failed]);

  useEffect(() => {
    applyVideoPlaybackRate(vid.current);
  }, [applyVideoPlaybackRate, streamSrc, active]);

  useEffect(() => {
    if (!active) {
      setPaused(false);
      setHoldBoost(false);
      setScrubbing(false);
    }
  }, [active]);

  useEffect(() => {
    if (clean || !active) {
      lastTap.current = 0;
      holdTriggered.current = false;
      setHoldBoost(false);
      setScrubbing(false);
    }
    return () => {
      window.clearTimeout(tapTimer.current);
      window.clearTimeout(holdTimer.current);
    };
  }, [active, clean]);

  const syncDurationFromEl = (el: HTMLVideoElement) => {
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setDuration(el.duration);
    } else {
      const fallback = v.duration || resolved?.duration || 0;
      if (fallback > 0) setDuration(fallback);
    }
  };

  const syncBufferedFromEl = (el: HTMLVideoElement) => {
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
    if (dur > 0 && el.buffered && el.buffered.length > 0) {
      try {
        const end = el.buffered.end(el.buffered.length - 1);
        setBufferedRatio(Math.max(0, Math.min(1, end / dur)));
      } catch {
        /* ignore */
      }
    }
  };

  const handleVideoError = () => {
    if (!nativeProxy && candIdx + 1 < candidates.length) {
      setCandIdx((i) => i + 1);
      return;
    }
    if (retryStage.current < 2) {
      retryStage.current += 1;
      setReady(false);
      ttDesktopVideo(effectiveAuthor, v.id, true)
        .then((d) => {
          if (d?.play) {
            setResolved(d);
            setCandIdx(0);
          }
          setRetryNonce((n) => n + 1);
        })
        .catch(() => {
          if (nativeProxy && retryStage.current === 1) {
            setRetryNonce((n) => n + 1);
          } else {
            setFailed(true);
          }
        });
      return;
    }
    setFailed(true);
  };

  const retryFromWebpage = (e: React.MouseEvent) => {
    e.stopPropagation();
    retryStage.current = 0;
    setFailed(false);
    setReady(false);
    setCandIdx(0);
    ttDesktopVideo(effectiveAuthor, v.id, true)
      .then((d) => {
        if (d?.play) setResolved(d);
        setRetryNonce((n) => n + 1);
      })
      .catch(() => {
        setRetryNonce((n) => n + 1);
      });
  };

  const doLike = (x?: number, y?: number) => {
    if (!liked) {
      toggleItem("ttLikes", mini(v));
      bump(v.cat, 2);
    }
    if (x !== undefined) {
      const id = Date.now() + Math.random();
      setHearts((h) => [...h, { id, x, y: y! }]);
      setTimeout(() => setHearts((h) => h.filter((k) => k.id !== id)), 850);
    }
  };

  // 长按临时倍速手势 + 单击暂停 / 双击点赞
  const clearHold = () => {
    window.clearTimeout(holdTimer.current);
    holdStartPos.current = null;
    if (holdBoost) setHoldBoost(false);
  };

  const onOverlayPointerDown = (e: React.PointerEvent) => {
    if (failed || paused || clean) return;
    holdTriggered.current = false;
    holdStartPos.current = { x: e.clientX, y: e.clientY };
    window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => {
      holdTriggered.current = true;
      setHoldBoost(true);
    }, 450);
  };

  const onOverlayPointerMove = (e: React.PointerEvent) => {
    if (!holdStartPos.current) return;
    const dx = Math.abs(e.clientX - holdStartPos.current.x);
    const dy = Math.abs(e.clientY - holdStartPos.current.y);
    if (dx > 12 || dy > 12) {
      window.clearTimeout(holdTimer.current);
      holdStartPos.current = null;
    }
  };

  const onOverlayPointerEnd = () => {
    clearHold();
  };

  const onTap = (e: React.MouseEvent) => {
    if (clean) {
      setClean(false);
      return;
    }
    if (holdTriggered.current) {
      holdTriggered.current = false;
      return;
    }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const now = Date.now();
    if (now - lastTap.current < 280) {
      window.clearTimeout(tapTimer.current);
      lastTap.current = 0;
      doLike(x, y);
    } else {
      lastTap.current = now;
      tapTimer.current = window.setTimeout(() => {
        if (!failed) setPaused((pz) => !pz);
      }, 280);
    }
  };

  // ── 可拖拽 / 点击跳转播放进度条逻辑 ──────────────────────────────────────────
  const effDuration = useMemo(() => {
    const el = vid.current;
    if (el && Number.isFinite(el.duration) && el.duration > 0) return el.duration;
    return duration || v.duration || resolved?.duration || 0;
  }, [duration, v.duration, resolved?.duration]);

  const computeTrackRatio = (clientX: number): number => {
    const tr = trackRef.current;
    if (!tr) return 0;
    const rect = tr.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const commitSeekRatio = (ratio: number) => {
    const el = vid.current;
    const dur = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : effDuration;
    if (!el || dur <= 0) return;
    const target = Math.max(0, Math.min(dur, ratio * dur));
    try {
      el.currentTime = target;
      setCurrentTime(target);
    } catch {
      /* ignore */
    }
  };

  const onScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (failed) return;
    scrubPointerId.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const ratio = computeTrackRatio(e.clientX);
    setScrubbing(true);
    setScrubRatio(ratio);
  };

  const onScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    const ratio = computeTrackRatio(e.clientX);
    setScrubRatio(ratio);
    const now = Date.now();
    if (now - lastLiveSeek.current > 180) {
      lastLiveSeek.current = now;
      commitSeekRatio(ratio);
    }
  };

  const finishScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    const ratio = computeTrackRatio(e.clientX);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    scrubPointerId.current = null;
    commitSeekRatio(ratio);
    setScrubbing(false);
  };

  const playRatio = scrubbing
    ? scrubRatio
    : effDuration > 0
      ? Math.max(0, Math.min(1, currentTime / effDuration))
      : 0;
  const displayTime = scrubbing && effDuration > 0 ? scrubRatio * effDuration : currentTime;

  const coverUrl = v.cover || resolved?.cover;
  const w = v.w ?? resolved?.w;
  const h = v.h ?? resolved?.h;
  const contain = clean || (w && h && w > h);
  const baseLikes = v.likes ?? resolved?.likes;
  const likeNum = baseLikes !== undefined ? baseLikes + (liked ? 1 : 0) : undefined;
  const commentNum = v.comments ?? resolved?.comments;
  const shareNum = v.shares ?? resolved?.shares;
  const playNum = v.plays ?? resolved?.plays;
  const isCustomRate = Math.abs(userSpeed - 1) > 0.005;

  return (
    <div className="relative h-full w-full snap-start snap-always overflow-hidden bg-black">
      {/* 封面 */}
      {coverUrl && (
        <img
          src={coverUrl}
          alt=""
          referrerPolicy="no-referrer"
          className={`absolute inset-0 h-full w-full ${contain ? "object-contain" : "object-cover"} landscape:object-contain transition-opacity duration-300 ${ready && active && !failed ? "opacity-0" : "opacity-100"}`}
        />
      )}

      {/* 播放器：通过电脑网页版视频流 + 本地 Cookie 流代理直接播放 */}
      {!failed && streamSrc && (active || near) && (
        <video
          ref={vid}
          src={streamSrc}
          loop
          playsInline
          muted={!soundOn}
          preload={active || nextUp ? "auto" : "metadata"}
          onLoadedMetadata={(e) => {
            syncDurationFromEl(e.currentTarget);
            applyVideoPlaybackRate(e.currentTarget);
          }}
          onDurationChange={(e) => syncDurationFromEl(e.currentTarget)}
          onLoadedData={(e) => {
            syncDurationFromEl(e.currentTarget);
            applyVideoPlaybackRate(e.currentTarget);
            setReady(true);
          }}
          onPlay={(e) => applyVideoPlaybackRate(e.currentTarget)}
          onPlaying={(e) => {
            applyVideoPlaybackRate(e.currentTarget);
            setReady(true);
            setFailed(false);
          }}
          onProgress={(e) => syncBufferedFromEl(e.currentTarget)}
          onError={handleVideoError}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            syncDurationFromEl(el);
            syncBufferedFromEl(el);
            if (!scrubbing) {
              setCurrentTime(el.currentTime);
            }
          }}
          className={`absolute inset-0 h-full w-full ${contain ? "object-contain" : "object-cover"} landscape:object-contain`}
        />
      )}

      {/* 点击与长按倍速手势层 */}
      <div
        className="absolute inset-0"
        aria-label={clean ? "显示操作栏" : "播放或暂停"}
        onClick={onTap}
        onPointerDown={onOverlayPointerDown}
        onPointerMove={onOverlayPointerMove}
        onPointerUp={onOverlayPointerEnd}
        onPointerCancel={onOverlayPointerEnd}
        onPointerLeave={onOverlayPointerEnd}
      >
        {!clean && hearts.map((ht) => (
          <Heart
            key={ht.id}
            className="animate-heart-pop pointer-events-none absolute h-24 w-24 fill-rose-500 text-rose-500 drop-shadow-lg"
            style={{ left: ht.x, top: ht.y }}
          />
        ))}
        {!clean && paused && active && !failed && !scrubbing && (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/30 p-5">
            <Play className="h-12 w-12 fill-white/90 text-white/90" />
          </div>
        )}
        {active && !ready && !paused && !failed && (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <Loader2 className="h-9 w-9 animate-spin text-white/70" />
          </div>
        )}
        {!clean && active && holdBoost && !failed && (
          <div className="pointer-events-none absolute left-1/2 top-16 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/65 px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-lg backdrop-blur-md">
            <FastForward className="h-3.5 w-3.5 fill-rose-500 text-rose-500" />
            {formatSpeed(holdBoostRate)} 倍速快进中
          </div>
        )}
        {active && failed && (
          <div className="absolute left-1/2 top-1/2 flex w-[78%] max-w-[300px] -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-2xl bg-black/75 px-5 py-4 text-center backdrop-blur-md">
            <p className="text-[14px] font-medium text-white">该视频流暂不可用</p>
            <p className="mt-1 text-[12px] text-white/60">可能为图文作品、地区受限或节点超时</p>
            <div className="mt-3.5 flex items-center gap-2.5">
              <button
                type="button"
                onClick={retryFromWebpage}
                className="flex items-center gap-1.5 rounded-full bg-rose-500 px-3.5 py-1.5 text-[12px] font-semibold text-white active:opacity-80"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新取流
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openExternal(ttUrl({ author: effectiveAuthor, id: v.id }));
                }}
                className="flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-1.5 text-[12px] font-medium text-white active:bg-white/25"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                网页打开
              </button>
            </div>
          </div>
        )}
      </div>

      {!clean && <>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-black/75 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/40 to-transparent" />

      {/* 右侧操作栏（拖拽进度条时半透明避让画面） */}
      <div
        className={`tt-actions absolute right-2 flex flex-col items-center gap-[18px] transition-opacity duration-150 ${scrubbing ? "pointer-events-none opacity-20" : "opacity-100"}`}
        style={{ bottom: bottomInset + 14 }}
      >
        <div className="relative mb-1">
          <button onClick={() => onCreator(effectiveAuthor)}>
            <div className="rounded-full border-2 border-white">
              <Avatar src={v.avatar || resolved?.avatar} name={effectiveAuthor} size={46} />
            </div>
          </button>
          <button
            onClick={() => {
              toggleItem("ttFollows", { id: effectiveAuthor, name: v.nick || resolved?.nick || effectiveAuthor, avatar: v.avatar || resolved?.avatar });
              if (!followed) bump(v.cat, 3);
            }}
            className={`absolute -bottom-2.5 left-1/2 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full ${followed ? "bg-white text-rose-500" : "bg-rose-500 text-white"}`}
          >
            {followed ? <Check className="h-3 w-3" strokeWidth={3.5} /> : <Plus className="h-3.5 w-3.5" strokeWidth={3.5} />}
          </button>
        </div>
        <Action onClick={() => (liked ? toggleItem("ttLikes", mini(v)) : doLike())} label={likeNum !== undefined ? compact(likeNum) : "喜欢"}>
          <Heart className={`h-8 w-8 drop-shadow ${liked ? "fill-rose-500 text-rose-500" : "fill-white text-white"}`} />
        </Action>
        <Action onClick={() => onComment(v)} label={commentNum !== undefined ? compact(commentNum) : "评论"}>
          <MessageCircle className="h-8 w-8 fill-white text-white drop-shadow" />
        </Action>
        <Action
          onClick={() => {
            toggleItem("ttFavs", mini(v));
            if (!faved) bump(v.cat, 2);
          }}
          label={faved ? "已收藏" : "收藏"}
        >
          <Bookmark className={`h-8 w-8 drop-shadow ${faved ? "fill-amber-400 text-amber-400" : "fill-white text-white"}`} />
        </Action>
        <Action onClick={() => share(v.desc || "TikTok 视频", ttUrl({ author: effectiveAuthor, id: v.id }))} label={shareNum !== undefined ? compact(shareNum) : "分享"}>
          <Share2 className="h-8 w-8 fill-white text-white drop-shadow" />
        </Action>
        <Action onClick={() => onMore(v)} label="">
          <MoreHorizontal className="h-7 w-7 text-white drop-shadow" />
        </Action>
        <div
          className="animate-spin-slow flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-zinc-700 to-zinc-900 ring-8 ring-zinc-900/80"
          style={{ animationPlayState: paused ? "paused" : "running" }}
        >
          <Avatar src={v.avatar || resolved?.avatar} name={effectiveAuthor} size={24} />
        </div>
      </div>

      {/* 左下信息（拖拽进度条时淡出，方便查看画面） */}
      <div
        className={`pointer-events-none absolute left-3 right-20 text-white transition-opacity duration-150 ${scrubbing ? "opacity-15" : "opacity-100"}`}
        style={{ bottom: bottomInset + 14 }}
      >
        <button onClick={() => onCreator(effectiveAuthor)} className="pointer-events-auto mb-1.5 text-[16px] font-bold drop-shadow">
          @{effectiveAuthor}
        </button>
        <Desc text={v.desc || resolved?.desc || ""} onTag={onTag} />
        <div className="mt-2 flex items-center gap-1.5 text-[13px]">
          <Music2 className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {v.music || resolved?.music || "原声"} · {v.nick || resolved?.nick || effectiveAuthor}
          </span>
          {playNum !== undefined && <span className="shrink-0 text-white/70">· ▶ {compact(playNum)}</span>}
        </div>
      </div>

      {/* 右上角：倍速按钮（支持自定义倍速） + 静音按钮 */}
      <div className="absolute right-3 top-[calc(env(safe-area-inset-top)+3.25rem)] z-20 flex items-center gap-2 landscape:right-16">
        <button type="button" aria-label="清屏" onClick={() => setClean(true)} className="flex items-center gap-1 rounded-full bg-black/40 px-2.5 py-1.5 text-xs font-medium backdrop-blur">
          <Scan className="h-4 w-4" /> 清屏
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenSpeed();
          }}
          aria-label="播放倍速"
          className={`flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-semibold backdrop-blur transition active:scale-95 ${
            isCustomRate ? "bg-rose-500/90 text-white shadow" : "bg-black/35 text-white/90"
          }`}
        >
          <Gauge className="h-3.5 w-3.5" />
          <span className="tabular-nums">{formatSpeed(userSpeed)}</span>
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSoundOn(!soundOn);
          }}
          aria-label={soundOn ? "静音" : "开启声音"}
          className="rounded-full bg-black/35 p-2 backdrop-blur active:scale-95"
        >
          {soundOn ? <Volume2 className="h-4.5 w-4.5" /> : <VolumeX className="h-4.5 w-4.5" />}
        </button>
      </div>

      {/* 拖拽进度时的中央时间预览气泡 */}
      {scrubbing && effDuration > 0 && (
        <div className="pointer-events-none absolute bottom-12 left-1/2 z-30 flex -translate-x-1/2 items-baseline gap-1.5 rounded-full bg-black/70 px-4 py-1.5 tabular-nums shadow-lg backdrop-blur-md">
          <span className="text-[18px] font-bold text-white">{formatClock(displayTime)}</span>
          <span className="text-[13px] font-medium text-white/55">/ {formatClock(effDuration)}</span>
        </div>
      )}

      {/* 底部可拖拽 / 点击调节播放进度条 */}
      {!failed && (
        <div
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onPointerDown={onScrubPointerDown}
          onPointerMove={onScrubPointerMove}
          onPointerUp={finishScrub}
          onPointerCancel={finishScrub}
          className="pointer-events-auto absolute inset-x-0 bottom-0 z-30 flex h-8 cursor-pointer touch-none select-none items-center gap-2.5 px-3"
        >
          <div ref={trackRef} className={`relative flex-1 rounded-full bg-white/25 transition-all duration-150 ${scrubbing ? "h-[6px]" : "h-[3px]"}`}>
            {/* 缓冲条 */}
            {bufferedRatio > 0 && (
              <div
                className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-white/35"
                style={{ width: `${bufferedRatio * 100}%` }}
              />
            )}
            {/* 已播放进度 */}
            <div
              className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-white"
              style={{ width: `${playRatio * 100}%` }}
            />
            {/* 拖拽圆点滑块 */}
            <div
              className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-transform duration-150 ${
                scrubbing ? "h-4 w-4 scale-110 ring-4 ring-white/30" : "h-2.5 w-2.5"
              }`}
              style={{ left: `${playRatio * 100}%` }}
            />
          </div>
          {effDuration > 0 && (
            <span className="shrink-0 text-[10px] font-medium tabular-nums text-white/75 drop-shadow">
              {formatClock(displayTime)} / {formatClock(effDuration)}
            </span>
          )}
        </div>
      )}
      </>}
    </div>
  );
}

function Action({ children, label, onClick }: { children: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-0.5 active:scale-90">
      {children}
      {label && <span className="text-[12px] font-medium text-white drop-shadow">{label}</span>}
    </button>
  );
}

interface FeedProps {
  clean: boolean;
  setClean: (b: boolean) => void;
  videos: TTVideo[];
  startIndex?: number;
  active?: boolean;
  loading?: boolean;
  bottomInset?: number;
  onNeedMore?: () => void;
  onCreator: (id: string) => void;
  onTag?: (tag: string) => void;
  soundOn: boolean;
  setSoundOn: (b: boolean) => void;
  empty?: React.ReactNode;
}

export function VideoFeed({
  videos,
  startIndex = 0,
  active = true,
  loading,
  bottomInset = 24,
  onNeedMore,
  onCreator,
  onTag,
  soundOn,
  setSoundOn,
  empty,
  clean,
  setClean,
}: FeedProps) {
  const { idx, scroller } = useSnapIndex(startIndex, videos.length);
  const [comment, setComment] = useState<TTVideo | null>(null);
  const [more, setMore] = useState<TTVideo | null>(null);
  const [speedOpen, setSpeedOpen] = useState(false);
  useEffect(() => {
    if (onNeedMore && videos.length - idx <= 5 && !loading) onNeedMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, videos.length]);

  if (!videos.length) {
    return <div className="flex h-full items-center justify-center bg-black text-white/60">{loading ? <Loader2 className="h-8 w-8 animate-spin" /> : empty}</div>;
  }

  return (
    <div className="relative h-full w-full bg-black">
      <div ref={scroller} className="h-full w-full snap-y snap-mandatory overflow-y-scroll overscroll-contain">
        {videos.map((v, i) =>
          Math.abs(i - idx) <= 3 ? (
            <div key={v.id} className="h-full w-full snap-start snap-always">
              <VideoCard
                v={v}
                active={active && i === idx}
                clean={clean}
                setClean={setClean}
                near={active && (i === idx + 1 || i === idx + 2)}
                nextUp={i === idx + 1}
                soundOn={soundOn}
                setSoundOn={setSoundOn}
                bottomInset={bottomInset}
                onCreator={onCreator}
                onTag={onTag}
                onComment={setComment}
                onMore={setMore}
                onOpenSpeed={() => setSpeedOpen(true)}
              />
            </div>
          ) : (
            <div key={v.id} className="h-full w-full snap-start snap-always bg-black" />
          )
        )}
        {loading && (
          <div className="flex h-24 w-full items-center justify-center bg-black">
            <Loader2 className="h-6 w-6 animate-spin text-white/60" />
          </div>
        )}
      </div>
      <CommentSheet v={comment} onClose={() => setComment(null)} />
      <MoreSheet
        v={more}
        onClose={() => setMore(null)}
        onOpenSpeed={() => {
          setMore(null);
          setSpeedOpen(true);
        }}
      />
      <SpeedSheet site="tt" open={speedOpen} onClose={() => setSpeedOpen(false)} />
    </div>
  );
}

function CommentSheet({ v, onClose }: { v: TTVideo | null; onClose: () => void }) {
  const [list, setList] = useState<Record<string, string[]>>({});
  const [text, setText] = useState("");
  const mine = v ? list[v.id] || [] : [];
  return (
    <Sheet open={!!v} onClose={onClose} title={v?.comments !== undefined ? `${compact(v.comments)} 条评论` : "评论"} height="68%" z={70}>
      <div className="flex h-full flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-2">
          <div className="rounded-xl bg-white/5 p-3 text-xs leading-relaxed text-white/60">TikTok 电脑网页版在未登录时不开放评论区，因此这里无法显示其他人的评论。你可以在下面写下想法——仅保存在本次使用的内存中，不上传、不占空间。</div>
          {mine.map((m, i) => (
            <div key={i} className="flex gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-rose-500 text-sm font-bold">我</div>
              <div>
                <div className="text-xs text-white/50">我 · 刚刚</div>
                <div className="text-sm">{m}</div>
              </div>
            </div>
          ))}
        </div>
        <form
          className="flex gap-2 border-t border-white/10 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim() || !v) return;
            setList((l) => ({ ...l, [v.id]: [text.trim(), ...(l[v.id] || [])] }));
            setText("");
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="添加评论…" className="flex-1 rounded-full bg-white/10 px-4 py-2.5 text-sm outline-none placeholder:text-white/40" />
          <button className="rounded-full bg-rose-500 p-2.5">
            <Send className="h-5 w-5" />
          </button>
        </form>
      </div>
    </Sheet>
  );
}

function MoreSheet({
  v,
  onClose,
  onOpenSpeed,
}: {
  v: TTVideo | null;
  onClose: () => void;
  onOpenSpeed: () => void;
}) {
  const p = usePrefs();
  const curSpeed = formatSpeed(p.ttSpeed || 1);
  const Item = ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button onClick={onClick} className="w-full border-b border-white/5 px-5 py-4 text-left text-[15px] active:bg-white/5">
      {label}
    </button>
  );
  return (
    <Sheet open={!!v} onClose={onClose} title="更多" height="48%" z={70}>
      {v && (
        <>
          <Item label={p.ttLater.some((x) => x.id === v.id) ? "从稍后观看移除" : "加入稍后观看"} onClick={() => {
            toggleItem("ttLater", mini(v));
            history.back();
          }} />
          <Item label={`⚡ 播放倍速（当前 ${curSpeed} · 可自定义）`} onClick={onOpenSpeed} />
          <Item
            label="🙈 不感兴趣（以后少推荐这类内容）"
            onClick={() => {
              addToSet("ttHidden", v.id);
              bump(v.cat, -2);
              history.back();
              alert("已为你减少此类推荐，下次刷新生效");
            }}
          />
          <Item label="🔗 复制 / 分享链接" onClick={() => share(v.desc, ttUrl(v))} />
          <Item label="🌐 在 TikTok 网页打开" onClick={() => openExternal(ttUrl(v))} />
        </>
      )}
    </Sheet>
  );
}
