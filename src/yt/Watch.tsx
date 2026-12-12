import { useEffect, useState } from "react";
import { ChevronLeft, ThumbsUp, ThumbsDown, Share2, Clock, ExternalLink, ChevronDown, MessageSquare, Check, Gauge, ListPlus } from "lucide-react";
import { YTVideo, YTWatch, ytWatch } from "../lib/youtube";
import { usePrefs, toggleItem, pushHistory, bump, addToSet, removeFromSet } from "../lib/store";
import { Player } from "./Player";
import { PlaylistSheet } from "./Playlists";
import { SpeedSheet, formatSpeed } from "../components/SpeedSheet";
import { Avatar, Spinner } from "../components/ui";
import { goBack } from "../lib/nav";
import { share, openExternal } from "../lib/format";
import { CommentsSheet, VideoCard, toMini, ytUrl, type Handlers } from "./parts";

export function Watch({ video, active, onOpen, onChannel }: { video: YTVideo; active: boolean } & Pick<Handlers, "onOpen" | "onChannel">) {
  const p = usePrefs();
  const [info, setInfo] = useState<YTWatch | null>(null);
  const [err, setErr] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [comments, setComments] = useState(false);
  const [speed, setSpeed] = useState(false);
  const [lists, setLists] = useState(false);
  const [n, setN] = useState(0);

  useEffect(() => {
    pushHistory(toMini(video));
    bump(video.cat, 0.5);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video.id]);

  useEffect(() => {
    setErr(false);
    setInfo(null);
    ytWatch(video.id)
      .then(setInfo)
      .catch(() => setErr(true));
  }, [video.id, n]);

  const liked = p.ytLikes.some((x) => x.id === video.id);
  const saved = p.ytSaved.some((x) => x.id === video.id);
  const disliked = p.ytDislikes.includes(video.id);
  const ch = info?.channel;
  const chName = ch?.name || video.channel;
  const chRef = ch?.handle || video.handle;
  const subscribed = !!chRef && p.ytSubs.some((s) => s.id === chRef);
  const title = info?.title || video.title;

  const Pill = ({ on, onClick, children }: { on?: boolean; onClick: () => void; children: React.ReactNode }) => (
    <button onClick={onClick} className={`flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-medium active:opacity-70 ${on ? "bg-white text-black" : "bg-white/10"}`}>
      {children}
    </button>
  );

  return (
    <div className="flex h-full flex-col bg-[#0f0f0f]">
      <div className="safe-top relative shrink-0 bg-black">
        <div className="relative mx-auto aspect-video max-h-[65dvh] w-full">
          {active && <Player key={video.id} video={video} muted={!p.sound} />}
        </div>
        <button onClick={goBack} className="absolute left-1 top-[calc(env(safe-area-inset-top)+4px)] z-10 rounded-full bg-black/50 p-1.5 backdrop-blur" aria-label="返回">
          <ChevronLeft className="h-5 w-5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-3 pt-3">
          <h1 className="text-[17px] font-semibold leading-snug">{title}</h1>
          <button onClick={() => setExpanded((e) => !e)} className="mt-1 flex items-center gap-1 text-xs text-white/55">
            {[info?.views || video.views, info?.published || video.published].filter(Boolean).join("  ")}
            <span className="font-medium text-white/80">{expanded ? "收起" : "...更多"}</span>
          </button>
          {expanded && <div className="mt-2 whitespace-pre-wrap break-words rounded-xl bg-white/[0.07] p-3 text-[13px] leading-relaxed text-white/85">{info?.description || "暂无简介"}</div>}
        </div>

        <div className="flex items-center gap-3 px-3 py-3">
          <button onClick={() => chRef && onChannel(chRef)}>
            <Avatar src={ch?.avatar || video.avatar} name={chName || "?"} size={40} />
          </button>
          <button onClick={() => chRef && onChannel(chRef)} className="min-w-0 flex-1 text-left">
            <div className="truncate text-[14px] font-semibold">{chName}</div>
            <div className="text-xs text-white/50">{ch?.subs}</div>
          </button>
          <button
            onClick={() => {
              if (!chRef) return;
              toggleItem("ytSubs", { id: chRef, name: chName, avatar: ch?.avatar || video.avatar });
              if (!subscribed) bump(video.cat, 3);
            }}
            className={`flex items-center gap-1 rounded-full px-4 py-2 text-[13px] font-semibold ${subscribed ? "bg-white/10" : "bg-white text-black"}`}
          >
            {subscribed ? (
              <>
                <Check className="h-4 w-4" /> 已订阅
              </>
            ) : (
              "订阅"
            )}
          </button>
        </div>

        <div className="flex gap-2 overflow-x-auto px-3 pb-3">
          <Pill on={p.ytSpeed !== 1} onClick={() => setSpeed(true)}>
            <Gauge className="h-4 w-4" /> 倍速 {formatSpeed(p.ytSpeed)}
          </Pill>
          <Pill on={p.ytLists.some((l) => l.ids.includes(video.id))} onClick={() => setLists(true)}>
            <ListPlus className="h-4 w-4" /> 播放列表
          </Pill>
          <Pill on={saved} onClick={() => toggleItem("ytSaved", toMini(video))}>
            <Clock className="h-4 w-4" /> {saved ? "已加入稍后观看" : "稍后观看"}
          </Pill>
          <Pill
            on={liked}
            onClick={() => {
              toggleItem("ytLikes", toMini(video));
              if (!liked) {
                bump(video.cat, 2);
                removeFromSet("ytDislikes", video.id);
              }
            }}
          >
            <ThumbsUp className={`h-4 w-4 ${liked ? "fill-black" : ""}`} /> {liked ? "已赞" : "赞"}
          </Pill>
          <Pill
            on={disliked}
            onClick={() => {
              if (disliked) removeFromSet("ytDislikes", video.id);
              else {
                addToSet("ytDislikes", video.id);
                bump(video.cat, -2);
              }
            }}
          >
            <ThumbsDown className="h-4 w-4" /> 踩
          </Pill>
          <Pill onClick={() => share(title, ytUrl(video.id))}>
            <Share2 className="h-4 w-4" /> 分享
          </Pill>
          <Pill onClick={() => openExternal(ytUrl(video.id))}>
            <ExternalLink className="h-4 w-4" /> 网页打开
          </Pill>
        </div>

        <button onClick={() => setComments(true)} className="mx-3 mb-4 flex w-[calc(100%-1.5rem)] items-center gap-3 rounded-xl bg-white/[0.07] px-3 py-3 text-left active:bg-white/10">
          <MessageSquare className="h-5 w-5 text-white/70" />
          <div className="flex-1 text-[13px]">
            <span className="font-semibold">评论</span> <span className="text-white/55">{info?.commentCount}</span>
          </div>
          <ChevronDown className="h-4 w-4 text-white/50" />
        </button>

        {!info && !err && <Spinner />}
        {err && (
          <div className="py-8 text-center text-sm text-white/50">
            相关内容加载失败
            <div>
              <button onClick={() => setN((x) => x + 1)} className="mt-3 rounded-full bg-white/10 px-4 py-2">
                重试
              </button>
            </div>
          </div>
        )}
        <div className="space-y-5 pb-10">
          {info?.related
            .filter((r) => !p.ytDislikes.includes(r.id))
            .map((r) => (
              <VideoCard key={r.id} v={{ ...r, cat: video.cat }} onOpen={onOpen} onChannel={onChannel} />
            ))}
        </div>
      </div>

      <SpeedSheet site="yt" open={speed} onClose={() => setSpeed(false)} />
      <PlaylistSheet video={toMini(video)} open={lists} onClose={() => setLists(false)} />
      <CommentsSheet open={comments} onClose={() => setComments(false)} videoId={video.id} token={info?.commentToken} count={info?.commentCount} />
    </div>
  );
}
