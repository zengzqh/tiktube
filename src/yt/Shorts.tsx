import { useCallback, useEffect, useRef, useState } from "react";
import { ThumbsUp, ThumbsDown, MessageSquare, Share2, Volume2, VolumeX, Loader2, Clock } from "lucide-react";
import { YTVideo, ytEmbedUrl, ytThumb } from "../lib/youtube";
import { usePrefs, toggleItem, addToSet, removeFromSet, bump } from "../lib/store";
import { share } from "../lib/format";
import { CommentsSheet, toMini } from "./parts";

function ShortCard({ v, active, soundOn, setSoundOn, bottomInset }: { v: YTVideo; active: boolean; soundOn: boolean; setSoundOn: (b: boolean) => void; bottomInset: number }) {
  const p = usePrefs();
  const liked = p.ytLikes.some((x) => x.id === v.id);
  const disliked = p.ytDislikes.includes(v.id);
  const saved = p.ytSaved.some((x) => x.id === v.id);
  const frame = useRef<HTMLIFrameElement>(null);
  const [paused, setPaused] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [comments, setComments] = useState(false);

  const cmd = (func: string) => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args: [] }), "*");

  useEffect(() => {
    setPaused(false);
    setLoaded(false);
  }, [active]);

  useEffect(() => {
    if (active && loaded) cmd(soundOn ? "unMute" : "mute");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soundOn, loaded]);

  const Btn = ({ onClick, label, children }: { onClick: () => void; label: string; children: React.ReactNode }) => (
    <button onClick={onClick} className="flex flex-col items-center gap-1 active:scale-90">
      <div className="rounded-full bg-black/40 p-3 backdrop-blur">{children}</div>
      <span className="text-[11px] font-medium drop-shadow">{label}</span>
    </button>
  );

  return (
    <div className="relative h-full w-full snap-start snap-always overflow-hidden bg-black">
      <img src={ytThumb(v.id)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-60 blur-sm" />
      {active && <iframe ref={frame} src={ytEmbedUrl(v.id, { short: true, muted: !soundOn })} onLoad={() => setLoaded(true)} title={v.title} allow="autoplay; encrypted-media; fullscreen" referrerPolicy="strict-origin-when-cross-origin" className="pointer-events-none absolute inset-0 h-full w-full border-0 bg-black" />}
      <div
        className="absolute inset-0"
        onClick={() => {
          setPaused((pz) => {
            cmd(pz ? "playVideo" : "pauseVideo");
            return !pz;
          });
        }}
      >
        {active && !loaded && (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <Loader2 className="h-9 w-9 animate-spin text-white/70" />
          </div>
        )}
        {paused && <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/40 p-5 text-4xl">⏸</div>}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/80 to-transparent" />

      <div className="absolute right-2 flex flex-col items-center gap-3.5" style={{ bottom: bottomInset + 14 }}>
        <Btn
          onClick={() => {
            toggleItem("ytLikes", toMini({ ...v, short: true }));
            if (!liked) {
              bump(v.cat, 2);
              removeFromSet("ytDislikes", v.id);
            }
          }}
          label={liked ? "已赞" : "赞"}
        >
          <ThumbsUp className={`h-6 w-6 ${liked ? "fill-white" : ""}`} />
        </Btn>
        <Btn
          onClick={() => {
            if (disliked) removeFromSet("ytDislikes", v.id);
            else addToSet("ytDislikes", v.id);
          }}
          label="踩"
        >
          <ThumbsDown className={`h-6 w-6 ${disliked ? "fill-white" : ""}`} />
        </Btn>
        <Btn onClick={() => setComments(true)} label="评论">
          <MessageSquare className="h-6 w-6" />
        </Btn>
        <Btn onClick={() => toggleItem("ytSaved", toMini({ ...v, short: true }))} label={saved ? "已存" : "稍后看"}>
          <Clock className={`h-6 w-6 ${saved ? "text-amber-400" : ""}`} />
        </Btn>
        <Btn onClick={() => share(v.title, `https://www.youtube.com/shorts/${v.id}`)} label="分享">
          <Share2 className="h-6 w-6" />
        </Btn>
      </div>

      <div className="pointer-events-none absolute left-3 right-20" style={{ bottom: bottomInset + 14 }}>
        {v.channel && <div className="mb-1 text-[15px] font-semibold drop-shadow">{v.channel}</div>}
        <div className="line-clamp-3 text-[14px] leading-snug drop-shadow">{v.title}</div>
        {v.views && <div className="mt-1 text-xs text-white/70">{v.views}</div>}
      </div>

      <button onClick={() => setSoundOn(!soundOn)} className="absolute right-3 top-3 rounded-full bg-black/40 p-2 backdrop-blur">
        {soundOn ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
      </button>

      <CommentsSheet open={comments} onClose={() => setComments(false)} videoId={v.id} />
    </div>
  );
}

export function ShortsFeed({ list, start = 0, active = true, loading, onNeedMore, bottomInset = 12, soundOn, setSoundOn, empty }: { list: YTVideo[]; start?: number; active?: boolean; loading?: boolean; onNeedMore?: () => void; bottomInset?: number; soundOn: boolean; setSoundOn: (b: boolean) => void; empty?: React.ReactNode }) {
  const [idx, setIdx] = useState(start);
  const scroller = useRef<HTMLDivElement>(null);
  const raf = useRef(0);

  useEffect(() => {
    const el = scroller.current;
    if (el && start > 0) el.scrollTop = start * el.clientHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onScroll = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (el?.clientHeight) setIdx(Math.round(el.scrollTop / el.clientHeight));
    });
  }, []);

  useEffect(() => {
    if (onNeedMore && list.length - idx <= 3 && !loading) onNeedMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, list.length]);

  if (!list.length) return <div className="flex h-full items-center justify-center bg-black text-white/60">{loading ? <Loader2 className="h-8 w-8 animate-spin" /> : empty}</div>;

  return (
    <div ref={scroller} onScroll={onScroll} className="h-full w-full snap-y snap-mandatory overflow-y-scroll overscroll-contain bg-black">
      {list.map((v, i) =>
        Math.abs(i - idx) <= 2 ? (
          <div key={v.id} className="h-full w-full snap-start snap-always">
            <ShortCard v={v} active={active && i === idx} soundOn={soundOn} setSoundOn={setSoundOn} bottomInset={bottomInset} />
          </div>
        ) : (
          <div key={v.id} className="h-full w-full snap-start snap-always bg-black" />
        )
      )}
      {loading && (
        <div className="flex h-20 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-white/60" />
        </div>
      )}
    </div>
  );
}
