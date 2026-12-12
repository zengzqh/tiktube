import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Bookmark, Clock, Home, Search, Share2, RefreshCw, X } from "lucide-react";
import { Channels } from "../components/Channels";
import { Img, Spinner } from "../components/ui";
import { usePrefs, toggleWebMark } from "../lib/store";
import { positionOf } from "../lib/progress";
import { useResume } from "../lib/useResume";
import { useSnapIndex } from "../lib/useSnapIndex";
import { useLayer, goBack } from "../lib/nav";
import { formatClock, openExternal, share } from "../lib/format";
import { browse, channelsFor, playerUrl, resolveVideo } from "./source";
import { mergeVideos, SITE_NAME, videoUrl, type Site, type Video, type Channel } from "./model";

function Watch({ site, video, onClose, immersive = false }: { site: Site; video: Video; onClose: () => void; immersive?: boolean }) {
  useLayer(!immersive, onClose);
  const p = usePrefs();
  const ref = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [detail, setDetail] = useState<Video>();
  const [attempt, setAttempt] = useState(0);
  const [candidate, setCandidate] = useState(0);
  const [error, setError] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    setDetail(undefined); setError(false); setCandidate(0);
    resolveVideo(site, video, ctl.signal, attempt > 0).then(setDetail).catch(() => { if (!ctl.signal.aborted) setError(true); });
    return () => ctl.abort();
  }, [site, video, attempt]);
  const source = detail?.sources?.[candidate];
  const src = playerUrl(site, source?.src) || "";
  const audioSrc = playerUrl(site, source?.audio, true);
  useResume(ref, `${site}:${video.id}`, src);
  useEffect(() => {
    const v = ref.current, a = audio.current;
    if (!v || !a || !audioSrc) return;
    const sync = () => {
      if (Math.abs(a.currentTime - v.currentTime) > 0.4) a.currentTime = v.currentTime;
      a.playbackRate = v.playbackRate; a.volume = v.volume; a.muted = v.muted;
    };
    const play = () => { sync(); void a.play().catch(() => { v.pause(); setError(true); }); };
    const pause = () => a.pause();
    const tick = () => { sync(); if (!v.paused && a.paused) play(); };
    v.addEventListener("play", play); v.addEventListener("pause", pause);
    for (const event of ["seeked", "timeupdate", "ratechange", "volumechange"]) v.addEventListener(event, tick);
    return () => {
      a.pause(); v.removeEventListener("play", play); v.removeEventListener("pause", pause);
      for (const event of ["seeked", "timeupdate", "ratechange", "volumechange"]) v.removeEventListener(event, tick);
    };
  }, [audioSrc, src]);
  const saved = p.webSaved[site].find((v) => v.id === video.id);
  const fail = () => {
    if (candidate + 1 < (detail?.sources?.length || 0)) setCandidate((n) => n + 1);
    else if (attempt === 0) setAttempt(1); // refresh expired feed links once, without user intervention
    else setError(true);
  };
  const item = detail || video;
  return <div className={`absolute inset-0 flex flex-col bg-black ${immersive ? "" : "z-40 overflow-y-auto"}`}>
    {!immersive && <>
    <header className="safe-top flex shrink-0 items-center gap-3 p-3"><button aria-label="返回" onClick={goBack}><ArrowLeft /></button><span>{SITE_NAME[site]} · 播放</span></header>
    </>}
    <div className={`relative mx-auto w-full bg-black ${site === "bili" ? "aspect-video max-h-[65dvh]" : "min-h-0 flex-1"}`}>
      {src && !error && <video ref={ref} src={src} controls autoPlay playsInline muted={!p.sound} poster={item.cover} onError={fail} className="h-full w-full object-contain" />}
      {audioSrc && <audio ref={audio} src={audioSrc} preload="auto" onError={fail} />}
      {!detail && !error && <Spinner />}
      {error && <div className="flex h-full min-h-44 flex-col items-center justify-center gap-3 px-6 text-center text-sm">
        <p>暂未获取到可播放的公开网页流</p><p className="text-xs text-white/50">网站可能要求登录、验证，或当前网络无法访问。不绕过付费与访问限制。</p>
        <button onClick={() => setAttempt((n) => n + 1)} className="rounded-full bg-white/15 px-4 py-2">重新取流</button>
        <button onClick={() => openExternal(videoUrl(site, video.id))} className="text-sky-300">打开原网页</button>
      </div>}
    </div>
    <div className={immersive ? "pointer-events-none absolute inset-x-0 bottom-10 space-y-2 bg-gradient-to-t from-black/85 to-transparent p-4 pr-20" : "shrink-0 space-y-3 p-4 safe-bottom"}>
      <h2 className="line-clamp-2 font-semibold">{item.title || video.id}</h2><p className="text-xs text-white/50">{item.author}</p>
      <div className={immersive ? "pointer-events-auto absolute bottom-2 right-2 flex flex-col gap-3 text-xs" : "flex gap-2 text-sm"}>
        <button onClick={() => toggleWebMark(site, item, "favorite")} className={`flex items-center gap-1 rounded-full px-3 py-2 ${saved?.favorite ? "bg-pink-500" : "bg-white/10"}`}><Bookmark size={17} />收藏</button>
        <button onClick={() => toggleWebMark(site, item, "later")} className={`flex items-center gap-1 rounded-full px-3 py-2 ${saved?.later ? "bg-pink-500" : "bg-white/10"}`}><Clock size={17} />稍后再看</button>
        <button aria-label="分享" onClick={() => share(item.title, videoUrl(site, video.id))} className="rounded-full bg-white/10 p-2"><Share2 size={20} /></button>
      </div>
    </div>
  </div>;
}

function ShortFeed({ site, videos, onMore, loading }: { site: Site; videos: Video[]; onMore: () => void; loading: boolean }) {
  const { scroller, idx } = useSnapIndex(0, videos.length);
  useEffect(() => {
    if (videos.length && videos.length - idx <= 2 && !loading) onMore();
  }, [idx, videos.length, loading, onMore]);
  return <div ref={scroller} aria-label="上下滑动视频流" className="h-full snap-y snap-mandatory overflow-y-auto overscroll-contain bg-black">
    {videos.map((video, i) => <section key={video.id} className="relative h-full snap-start snap-always overflow-hidden">
      {i === idx ? <Watch key={video.id} site={site} video={video} immersive onClose={() => {}} /> : Math.abs(i - idx) === 1 ? <>
        <Img src={video.cover} className="absolute inset-0 h-full w-full object-contain" />
        {/* Warm only the next available stream's metadata; never resolve a neighbour in the foreground renderer slot. */}
        {i === idx + 1 && video.sources?.[0] && <video src={playerUrl(site, video.sources[0].src)} preload="metadata" muted playsInline className="hidden" />}
      </> : null}
    </section>)}
  </div>;
}

export function DesktopApp({ site }: { site: Site }) {
  const p = usePrefs();
  const [tab, setTab] = useState<"home" | "favorite" | "later">("home");
  const [channel, setChannel] = useState("推荐");
  const [live, setLive] = useState<Channel[]>([]);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [videos, setVideos] = useState<Video[]>([]);
  const [watch, setWatch] = useState<Video>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const job = useRef({ ctl: new AbortController(), busy: false, page: 1, cursor: undefined as string | undefined, end: false });
  const options = channelsFor(site, live);
  const more = useCallback(async () => {
    const task = job.current;
    if (task.busy || task.end) return;
    task.busy = true; setLoading(true); setFailed(false);
    try {
      const selected = channelsFor(site, live).find((c) => c.name === channel) || { name: channel };
      const page = await browse(site, selected, query, task.page, task.ctl.signal, task.cursor, setLive);
      if (task !== job.current || task.ctl.signal.aborted) return;
      setVideos((old) => {
        const merged = mergeVideos(old, page.videos).slice(0, 200);
        if (merged.length === old.length) task.end = true;
        return merged;
      });
      task.page++; task.cursor = page.cursor; task.end ||= page.cursor === "no_more" || task.page > 6;
    } catch { if (!task.ctl.signal.aborted) setFailed(true); }
    finally { task.busy = false; if (task === job.current) setLoading(false); }
  }, [site, channel, query, live]);
  useEffect(() => {
    job.current.ctl.abort();
    job.current = { ctl: new AbortController(), busy: false, page: 1, cursor: undefined, end: false };
    setVideos([]); void more();
    return () => job.current.ctl.abort();
  }, [site, channel, query]);
  const shortHome = site !== "bili" && tab === "home" && !query;
  const items = tab === "home" ? videos : p.webSaved[site].filter((v) => v[tab]);
  return <div className="absolute inset-0 z-40 flex flex-col bg-[#101014]">
    <header className="safe-top flex shrink-0 items-center gap-3 px-3 py-3">
      <button aria-label="返回主页" onClick={goBack}><ArrowLeft size={22} /></button>
      <h1 className={`font-bold ${site === "bili" ? "text-pink-400" : site === "kuaishou" ? "text-orange-400" : "text-white"}`}>{SITE_NAME[site]}</h1>
      <form className="flex min-w-0 flex-1 items-center rounded-full bg-white/10 px-3" onSubmit={(e) => { e.preventDefault(); setTab("home"); setQuery(input.trim().slice(0, 300)); }}>
        <input aria-label="搜索视频或粘贴完整视频链接" placeholder="搜索 / 完整视频链接" value={input} onChange={(e) => setInput(e.target.value)} className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none" />
        <button aria-label="搜索" type="submit"><Search size={18} /></button>
      </form>
    </header>
    {tab === "home" && <Channels channels={options.map((c) => ({ id: c.name, name: c.name }))} value={channel} onSelect={(id) => { setChannel(id); setQuery(""); setInput(""); }} />}
    {query && tab === "home" && <button className="px-4 py-2 text-left text-xs text-white/60" onClick={() => { setQuery(""); setInput(""); }}>搜索：{query} × 清除</button>}
    {shortHome && videos.length > 0 ? <main className="relative min-h-0 flex-1">
      <ShortFeed key={`${site}:${channel}`} site={site} videos={videos} onMore={more} loading={loading} />
      <div className="pointer-events-none absolute left-3 top-2 rounded-full bg-black/40 px-3 py-1 text-xs text-white/70">上下滑动切换视频</div>
    </main> : <main className="min-h-0 flex-1 overflow-y-auto" onScroll={(e) => { const el = e.currentTarget; if (tab === "home" && el.scrollHeight - el.scrollTop - el.clientHeight < 500) void more(); }}>
      <div className="grid grid-cols-2 gap-3 px-3 pb-4 md:grid-cols-3">
        {items.map((v) => <article key={v.id} className="relative min-w-0 overflow-hidden rounded-xl bg-white/5">
          <button className="w-full text-left" onClick={() => setWatch(v)}>
            <div className={`relative ${site === "bili" ? "aspect-video" : "aspect-[3/4]"}`}><Img src={v.cover} className="h-full w-full object-cover" />
              {positionOf(`${site}:${v.id}`) > 0 && <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1 text-xs">续播 {formatClock(positionOf(`${site}:${v.id}`))}</span>}
            </div>
            <h2 className="line-clamp-2 px-2 pt-2 text-sm">{v.title || v.id}</h2><p className="truncate px-2 py-2 text-xs text-white/45">{v.author || SITE_NAME[site]}</p>
          </button>
          {tab !== "home" && <button aria-label="移出列表" onClick={() => toggleWebMark(site, v, tab)} className="absolute right-1 top-1 rounded-full bg-black/70 p-1"><X size={16} /></button>}
        </article>)}
      </div>
      {loading && tab === "home" && <Spinner />}
      {!loading && !items.length && <div className="px-8 py-14 text-center text-sm text-white/50">{tab !== "home" ? "列表还是空的，在播放页添加收藏或稍后再看。" : "未获取到公开网页内容。请检查网络，或搜索并粘贴完整视频链接。"}</div>}
      {tab === "home" && <button onClick={() => void more()} className="mx-auto mb-6 flex items-center gap-2 rounded-full bg-white/10 px-5 py-2 text-sm" disabled={loading}><RefreshCw size={15} />{failed ? "重试" : "加载更多"}</button>}
    </main>}
    <nav className="safe-bottom flex shrink-0 border-t border-white/10">
      {(["home", "favorite", "later"] as const).map((t) => { const Icon = t === "home" ? Home : t === "favorite" ? Bookmark : Clock; return <button key={t} onClick={() => setTab(t)} className={`flex flex-1 flex-col items-center gap-1 py-3 text-xs ${tab === t ? "text-pink-400" : "text-white/50"}`}><Icon size={21} />{t === "home" ? "首页" : t === "favorite" ? "收藏" : "稍后再看"}</button>; })}
    </nav>
    {watch && <Watch site={site} video={watch} onClose={() => setWatch(undefined)} />}
  </div>;
}
