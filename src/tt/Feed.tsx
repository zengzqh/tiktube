import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Heart, MessageCircle, Bookmark, Share2, Plus, Check, Volume2, VolumeX, Music2, MoreHorizontal, Loader2, Play, Send, RefreshCw, ExternalLink } from "lucide-react";
import { TTVideo, getCachedDirectVideo, ttBuildStreamUrl, ttDesktopVideo } from "../lib/tiktok";
import { getNativeStreamPort } from "../lib/http";
import { usePrefs, toggleItem, bump, addToSet, type TTMini } from "../lib/store";
import { compact, share, openExternal } from "../lib/format";
import { Sheet, Avatar } from "../components/ui";

const mini = (v: TTVideo): TTMini => ({ id: v.id, author: v.author, desc: v.desc.slice(0, 90), cover: v.cover, cat: v.cat });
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
  onHideFail?: () => void;
}

function VideoCard({ v, active, near, nextUp, soundOn, setSoundOn, bottomInset, onCreator, onTag, onComment, onMore }: CardProps) {
  const p = usePrefs();
  const liked = p.ttLikes.some((x) => x.id === v.id);
  const faved = p.ttFavs.some((x) => x.id === v.id);
  const followed = p.ttFollows.some((x) => x.id === v.author);

  const [resolved, setResolved] = useState<TTVideo | null>(() => getCachedDirectVideo(v.id) || null);
  const [candIdx, setCandIdx] = useState(0);
  const [retryNonce, setRetryNonce] = useState(0);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  const [hearts, setHearts] = useState<{ id: number; x: number; y: number }[]>([]);

  const vid = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const lastTap = useRef(0);
  const tapTimer = useRef<number | undefined>(undefined);
  const retryStage = useRef(0);

  const nativeProxy = getNativeStreamPort() > 0;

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
    if (active && !paused) {
      const pr = el.play();
      if (pr)
        pr.catch(() => {
          el.muted = true;
          setSoundOn(false);
          el.play().catch(() => {});
        });
    } else {
      el.pause();
      if (!active) {
        try {
          el.currentTime = 0;
        } catch {
          /* ignore */
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, paused, soundOn, streamSrc, failed]);

  useEffect(() => {
    if (!active) setPaused(false);
  }, [active]);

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

  const onTap = (e: React.MouseEvent) => {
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

  const seek = (e: React.PointerEvent) => {
    const el = vid.current;
    if (!el || !el.duration) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    el.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * el.duration;
  };

  const coverUrl = v.cover || resolved?.cover;
  const w = v.w ?? resolved?.w;
  const h = v.h ?? resolved?.h;
  const landscape = w && h && w > h;
  const baseLikes = v.likes ?? resolved?.likes;
  const likeNum = baseLikes !== undefined ? baseLikes + (liked ? 1 : 0) : undefined;
  const commentNum = v.comments ?? resolved?.comments;
  const shareNum = v.shares ?? resolved?.shares;
  const playNum = v.plays ?? resolved?.plays;

  return (
    <div className="relative h-full w-full snap-start snap-always overflow-hidden bg-black">
      {/* 封面 */}
      {coverUrl && (
        <img
          src={coverUrl}
          alt=""
          referrerPolicy="no-referrer"
          className={`absolute inset-0 h-full w-full ${landscape ? "object-contain" : "object-cover"} transition-opacity duration-300 ${ready && active && !failed ? "opacity-0" : "opacity-100"}`}
        />
      )}

      {/* 播放器：通过电脑网页版视频流 + 本地 Cookie 流代理直接播放，彻底告别 iframe Unable to load player */}
      {!failed && streamSrc && (active || near) && (
        <video
          ref={vid}
          src={streamSrc}
          loop
          playsInline
          muted={!soundOn}
          preload={active || nextUp ? "auto" : "metadata"}
          onLoadedData={() => setReady(true)}
          onPlaying={() => {
            setReady(true);
            setFailed(false);
          }}
          onError={handleVideoError}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            if (bar.current && el.duration) bar.current.style.width = (el.currentTime / el.duration) * 100 + "%";
          }}
          className={`absolute inset-0 h-full w-full ${landscape ? "object-contain" : "object-cover"}`}
        />
      )}

      {/* 点击层 */}
      <div className="absolute inset-0" onClick={onTap}>
        {hearts.map((ht) => (
          <Heart key={ht.id} className="animate-heart-pop pointer-events-none absolute h-24 w-24 fill-rose-500 text-rose-500 drop-shadow-lg" style={{ left: ht.x, top: ht.y }} />
        ))}
        {paused && active && !failed && (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/30 p-5">
            <Play className="h-12 w-12 fill-white/90 text-white/90" />
          </div>
        )}
        {active && !ready && !paused && !failed && (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <Loader2 className="h-9 w-9 animate-spin text-white/70" />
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

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-black/70 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/40 to-transparent" />

      {/* 右侧操作栏 */}
      <div className="absolute right-2 flex flex-col items-center gap-[18px]" style={{ bottom: bottomInset + 18 }}>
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
        <div className="animate-spin-slow flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-zinc-700 to-zinc-900 ring-8 ring-zinc-900/80" style={{ animationPlayState: paused ? "paused" : "running" }}>
          <Avatar src={v.avatar || resolved?.avatar} name={effectiveAuthor} size={24} />
        </div>
      </div>

      {/* 左下信息 */}
      <div className="pointer-events-none absolute left-3 right-20 text-white" style={{ bottom: bottomInset + 18 }}>
        <button onClick={() => onCreator(effectiveAuthor)} className="pointer-events-auto mb-1.5 text-[16px] font-bold drop-shadow">
          @{effectiveAuthor}
        </button>
        <Desc text={v.desc || resolved?.desc || ""} onTag={onTag} />
        <div className="mt-2 flex items-center gap-1.5 text-[13px]">
          <Music2 className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{v.music || resolved?.music || "原声"} · {v.nick || resolved?.nick || effectiveAuthor}</span>
          {playNum !== undefined && <span className="shrink-0 text-white/70">· ▶ {compact(playNum)}</span>}
        </div>
      </div>

      {/* 静音 */}
      <button onClick={() => setSoundOn(!soundOn)} className="absolute right-3 top-16 rounded-full bg-black/35 p-2 backdrop-blur">
        {soundOn ? <Volume2 className="h-4.5 w-4.5" /> : <VolumeX className="h-4.5 w-4.5" />}
      </button>

      {/* 进度条 */}
      {!failed && (
        <div onPointerDown={seek} onPointerMove={(e) => e.buttons && seek(e)} className="absolute inset-x-0 z-10 h-4 touch-none" style={{ bottom: bottomInset - 8 }}>
          <div className="absolute inset-x-0 bottom-2 h-[2px] bg-white/25">
            <div ref={bar} className="h-full w-0 bg-white" />
          </div>
        </div>
      )}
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

export function VideoFeed({ videos, startIndex = 0, active = true, loading, bottomInset = 12, onNeedMore, onCreator, onTag, soundOn, setSoundOn, empty }: FeedProps) {
  const [idx, setIdx] = useState(startIndex);
  const scroller = useRef<HTMLDivElement>(null);
  const [comment, setComment] = useState<TTVideo | null>(null);
  const [more, setMore] = useState<TTVideo | null>(null);
  const raf = useRef(0);

  useEffect(() => {
    const el = scroller.current;
    if (el && startIndex > 0) el.scrollTop = startIndex * el.clientHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onScroll = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el || !el.clientHeight) return;
      setIdx(Math.round(el.scrollTop / el.clientHeight));
    });
  }, []);

  useEffect(() => {
    if (onNeedMore && videos.length - idx <= 5 && !loading) onNeedMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, videos.length]);

  if (!videos.length) {
    return <div className="flex h-full items-center justify-center bg-black text-white/60">{loading ? <Loader2 className="h-8 w-8 animate-spin" /> : empty}</div>;
  }

  return (
    <div className="relative h-full w-full bg-black">
      <div ref={scroller} onScroll={onScroll} className="h-full w-full snap-y snap-mandatory overflow-y-scroll overscroll-contain">
        {videos.map((v, i) =>
          Math.abs(i - idx) <= 3 ? (
            <div key={v.id} className="h-full w-full snap-start snap-always">
              <VideoCard v={v} active={active && i === idx} near={i === idx + 1 || i === idx + 2} nextUp={i === idx + 1} soundOn={soundOn} setSoundOn={setSoundOn} bottomInset={bottomInset} onCreator={onCreator} onTag={onTag} onComment={setComment} onMore={setMore} />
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
      <MoreSheet v={more} onClose={() => setMore(null)} />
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

function MoreSheet({ v, onClose }: { v: TTVideo | null; onClose: () => void }) {
  const Item = ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button onClick={onClick} className="w-full border-b border-white/5 px-5 py-4 text-left text-[15px] active:bg-white/5">
      {label}
    </button>
  );
  return (
    <Sheet open={!!v} onClose={onClose} title="更多" height="42%" z={70}>
      {v && (
        <>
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
