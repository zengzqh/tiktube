import { useEffect, useState } from "react";
import { ThumbsUp, ThumbsDown, MessageSquare, Share2, Volume2, VolumeX, Loader2, Clock, ListPlus, Gauge } from "lucide-react";
import { YTVideo, ytThumb } from "../lib/youtube";
import { usePrefs, toggleItem, addToSet, removeFromSet, bump } from "../lib/store";
import { Player } from "./Player";
import { useSnapIndex } from "../lib/useSnapIndex";
import { PlaylistSheet } from "./Playlists";
import { SpeedSheet, formatSpeed } from "../components/SpeedSheet";
import { share } from "../lib/format";
import { CommentsSheet, toMini } from "./parts";

function ShortCard({ v, active, soundOn, setSoundOn, bottomInset }: { v: YTVideo; active: boolean; soundOn: boolean; setSoundOn: (b: boolean) => void; bottomInset: number }) {
  const p = usePrefs();
  const liked = p.ytLikes.some((x) => x.id === v.id);
  const disliked = p.ytDislikes.includes(v.id);
  const saved = p.ytSaved.some((x) => x.id === v.id);
  const [speed, setSpeed] = useState(false);
  const [lists, setLists] = useState(false);
  const [paused, setPaused] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [comments, setComments] = useState(false);

  useEffect(() => {
    setPaused(false);
    setLoaded(false);
  }, [active]);

  const Btn = ({ onClick, label, children }: { onClick: () => void; label: string; children: React.ReactNode }) => (
    <button onClick={onClick} className="flex flex-col items-center gap-1 active:scale-90">
      <div className="rounded-full bg-black/40 p-3 backdrop-blur">{children}</div>
      <span className="text-[11px] font-medium drop-shadow">{label}</span>
    </button>
  );

  return (
    <div className="relative h-full w-full snap-start snap-always overflow-hidden bg-black">
      <img src={ytThumb(v.id)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-60 blur-sm" />
      {active && <Player video={v} short paused={paused} muted={!soundOn} onLoad={() => setLoaded(true)} />}
      <div className="absolute inset-0" onClick={() => setPaused((p) => !p)}>
        {active && !loaded && (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <Loader2 className="h-9 w-9 animate-spin text-white/70" />
          </div>
        )}
        {paused && <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/40 p-5 text-4xl">⏸</div>}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/80 to-transparent" />

      <div className="absolute right-2 flex max-h-[calc(100%-6rem)] flex-col items-center gap-3 overflow-y-auto" style={{ bottom: bottomInset + 14 }}>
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
        <Btn onClick={() => setLists(true)} label="列表">
          <ListPlus className="h-6 w-6" />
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

      <button onClick={() => setSpeed(true)} aria-label="播放倍速" className="absolute right-16 top-3 flex items-center gap-1 rounded-full bg-black/40 px-3 py-2 text-sm backdrop-blur">
        <Gauge className="h-4 w-4" />{formatSpeed(p.ytSpeed)}
      </button>
      <button onClick={() => setSoundOn(!soundOn)} className="absolute right-3 top-3 rounded-full bg-black/40 p-2 backdrop-blur">
        {soundOn ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
      </button>

      <SpeedSheet site="yt" open={speed} onClose={() => setSpeed(false)} />
      <PlaylistSheet video={toMini({ ...v, short: true })} open={lists} onClose={() => setLists(false)} />
      <CommentsSheet open={comments} onClose={() => setComments(false)} videoId={v.id} />
    </div>
  );
}

export function ShortsFeed({ list, start = 0, active = true, loading, onNeedMore, bottomInset = 12, soundOn, setSoundOn, empty }: { list: YTVideo[]; start?: number; active?: boolean; loading?: boolean; onNeedMore?: () => void; bottomInset?: number; soundOn: boolean; setSoundOn: (b: boolean) => void; empty?: React.ReactNode }) {
  const { scroller, idx } = useSnapIndex(start, list.length);

  useEffect(() => {
    if (onNeedMore && list.length - idx <= 3 && !loading) onNeedMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, list.length]);

  if (!list.length) return <div className="flex h-full items-center justify-center bg-black text-white/60">{loading ? <Loader2 className="h-8 w-8 animate-spin" /> : empty}</div>;

  return (
    <div ref={scroller} className="h-full w-full snap-y snap-mandatory overflow-y-scroll overscroll-contain bg-black">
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
