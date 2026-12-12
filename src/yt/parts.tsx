import { useEffect, useState } from "react";
import { MoreVertical, ThumbsDown, Clock, Share2, Loader2, ListPlus } from "lucide-react";
import { YTVideo, ytThumb, ytWatch, ytComments, type YTComment } from "../lib/youtube";
import { usePrefs, toggleItem, addToSet, bump, type YTMini } from "../lib/store";
import { Avatar, Img, Sheet } from "../components/ui";
import { PlaylistChoices } from "./Playlists";
import { positionOf } from "../lib/progress";
import { share, formatClock } from "../lib/format";

export const toMini = (v: YTVideo): YTMini => ({ id: v.id, title: v.title.slice(0, 120), channel: v.channel.slice(0, 48), handle: v.handle?.slice(0, 100), avatar: v.avatar && v.avatar.length < 280 ? v.avatar : undefined, dur: v.dur?.slice(0, 16), views: v.views?.slice(0, 32), short: v.short, cat: v.cat });
export const fromMini = (m: YTMini): YTVideo => ({ ...m });
export const ytUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

export interface Handlers {
  onOpen: (v: YTVideo) => void;
  onChannel: (ref: string) => void;
  onShorts?: (list: YTVideo[], i: number) => void;
}

export function VideoCard({ v, onOpen, onChannel, compact: small }: { v: YTVideo; compact?: boolean } & Pick<Handlers, "onOpen" | "onChannel">) {
  const p = usePrefs();
  const [menu, setMenu] = useState<"more" | "lists" | null>(null);
  const progress = positionOf(`yt:${v.id}`);
  const saved = p.ytSaved.some((x) => x.id === v.id);
  const meta = [v.channel, v.views, v.published].filter(Boolean).join(" · ");

  if (small) {
    return (
      <div className="flex gap-2.5 px-3">
        <button onClick={() => onOpen(v)} className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
          <Img src={ytThumb(v.id, "mq")} className="h-full w-full object-cover" />
          {v.dur && <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[11px] font-medium">{v.dur}</span>}
        </button>
        <button onClick={() => onOpen(v)} className="min-w-0 flex-1 text-left">
          <div className="line-clamp-2 text-[13.5px] font-medium leading-snug">{v.title}</div>
          <div className="mt-1 line-clamp-2 text-xs text-white/55">{meta}</div>
          {progress > 0 && <div className="mt-1 text-xs text-sky-300">续播 {formatClock(progress)}</div>}
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <button onClick={() => onOpen(v)} className="relative block aspect-video w-full overflow-hidden bg-zinc-800 sm:rounded-xl">
        <Img src={ytThumb(v.id)} className="h-full w-full object-cover" />
        {progress > 0 && <span className="absolute bottom-2 left-2 rounded bg-black/75 px-1.5 py-0.5 text-xs">续播 {formatClock(progress)}</span>}
        {v.dur && <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 text-xs font-medium">{v.dur}</span>}
      </button>
      <div className="flex gap-3 px-3 pb-1 pt-3">
        <button onClick={() => v.handle && onChannel(v.handle)}>
          <Avatar src={v.avatar} name={v.channel || "?"} size={36} />
        </button>
        <button onClick={() => onOpen(v)} className="min-w-0 flex-1 text-left">
          <div className="line-clamp-2 text-[15px] font-medium leading-snug">{v.title}</div>
          <div className="mt-0.5 line-clamp-1 text-xs text-white/55">{meta}</div>
        </button>
        <button aria-label="更多操作" onClick={() => setMenu("more")} className="-mr-1 h-8 w-8 shrink-0 rounded-full p-1.5 active:bg-white/10">
          <MoreVertical className="h-5 w-5" />
        </button>
      </div>
      <Sheet open={!!menu} onClose={() => setMenu(null)} title={menu === "lists" ? "保存到播放列表" : "更多"} height={menu === "lists" ? "min(82%, 530px)" : "min(90%, 320px)"} z={80}>
        {menu === "lists" ? <PlaylistChoices video={toMini(v)} /> : <>
        <MenuItem icon={<ListPlus className="h-5 w-5" />} label="保存到播放列表" onClick={() => setMenu("lists")} />
        <MenuItem
          icon={<Clock className="h-5 w-5" />}
          label={saved ? "从「稍后观看」移除" : "保存到「稍后观看」"}
          onClick={() => {
            toggleItem("ytSaved", toMini(v));
            if (!saved) bump(v.cat, 1);
            history.back();
          }}
        />
        <MenuItem
          icon={<ThumbsDown className="h-5 w-5" />}
          label="不感兴趣"
          onClick={() => {
            addToSet("ytDislikes", v.id);
            bump(v.cat, -2);
            history.back();
          }}
        />
        <MenuItem icon={<Share2 className="h-5 w-5" />} label="分享" onClick={() => share(v.title, ytUrl(v.id))} />
        </>}
      </Sheet>
    </div>
  );
}

function MenuItem({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-4 px-5 py-4 text-left text-[15px] active:bg-white/5">
      {icon}
      {label}
    </button>
  );
}

/** 首页 / 搜索结果中的 Shorts 横向货架 */
export function ShortsShelf({ list, onShorts }: { list: YTVideo[]; onShorts: (list: YTVideo[], i: number) => void }) {
  if (list.length < 3) return null;
  return (
    <div className="border-y border-white/10 py-3">
      <div className="flex items-center gap-2 px-3 pb-2.5 text-[17px] font-bold">
        <span className="flex h-5 w-4 items-center justify-center rounded-[4px] bg-red-600 text-[10px]">▶</span> Shorts
      </div>
      <div className="flex gap-2 overflow-x-auto px-3">
        {list.slice(0, 10).map((s, i) => (
          <button key={s.id} onClick={() => onShorts(list, i)} className="relative aspect-[9/16] w-[38vw] max-w-[190px] shrink-0 overflow-hidden rounded-xl bg-zinc-800 text-left">
            <Img src={ytThumb(s.id)} className="h-full w-full object-cover" />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2 pt-8">
              <div className="line-clamp-2 text-[13px] font-medium leading-tight">{s.title}</div>
              {s.views && <div className="mt-0.5 text-[11px] text-white/70">{s.views}</div>}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function SkeletonList() {
  return (
    <div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="mb-5">
          <div className="skeleton aspect-video w-full" />
          <div className="flex gap-3 px-3 pt-3">
            <div className="skeleton h-9 w-9 rounded-full" />
            <div className="flex-1 space-y-2">
              <div className="skeleton h-3.5 w-11/12 rounded" />
              <div className="skeleton h-3 w-1/2 rounded" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** 评论弹层：通过观看页的 next 接口抓取评论 */
export function CommentsSheet({ open, onClose, videoId, token: initialToken, count }: { open: boolean; onClose: () => void; videoId: string; token?: string; count?: string }) {
  const [list, setList] = useState<YTComment[]>([]);
  const [token, setToken] = useState<string | undefined>(initialToken);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(false);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    setList([]);
    setToken(initialToken);
    setStarted(false);
    setErr(false);
  }, [videoId, initialToken]);

  const load = async (t?: string) => {
    setLoading(true);
    setErr(false);
    try {
      let tk = t;
      if (!tk) {
        // Shorts 等没有预先拿到 token 的场景：现场取一次
        const w = await ytWatch(videoId);
        tk = w.commentToken;
        if (!tk) throw new Error("no comments");
      }
      const r = await ytComments(tk);
      setList((l) => [...l, ...r.comments.filter((c) => !l.some((x) => x.id === c.id))]);
      setToken(r.token);
    } catch {
      setErr(true);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (open && !started) {
      setStarted(true);
      load(initialToken);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, started]);

  return (
    <Sheet open={open} onClose={onClose} title={count ? `评论 · ${count}` : "评论"} height="72%" z={80}>
      <div className="space-y-5 px-4 pb-6">
        {list.map((c) => (
          <div key={c.id} className="flex gap-3">
            <Avatar src={c.avatar} name={c.author} size={32} />
            <div className="min-w-0 flex-1">
              <div className="text-xs text-white/55">
                <span className="font-medium text-white/80">{c.author}</span> · {c.time}
              </div>
              <div className="mt-0.5 whitespace-pre-wrap break-words text-[14px] leading-snug">{c.text}</div>
              <div className="mt-1 flex gap-4 text-xs text-white/50">
                {c.likes && <span>👍 {c.likes}</span>}
                {c.replies && <span>💬 {c.replies}</span>}
              </div>
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-center py-4">
            <Loader2 className="h-6 w-6 animate-spin text-white/60" />
          </div>
        )}
        {err && !loading && (
          <div className="py-6 text-center text-sm text-white/50">
            评论暂时无法加载（可能该视频关闭了评论）
            <div>
              <button onClick={() => load(token)} className="mt-3 rounded-full bg-white/10 px-4 py-2">
                重试
              </button>
            </div>
          </div>
        )}
        {token && !loading && !err && (
          <button onClick={() => load(token)} className="w-full rounded-full bg-white/10 py-2.5 text-sm">
            加载更多评论
          </button>
        )}
      </div>
    </Sheet>
  );
}
