import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Home, PlaySquare, Library, Search, Settings, Zap, Check, History, Clock, ThumbsUp, Users, SlidersHorizontal, WifiOff, RefreshCw, X, ArrowUpLeft, Play, Plus, Bookmark, ListVideo, Pencil, Trash2 } from "lucide-react";
import { YTVideo, YTPage, ytSearch, ytMore, ytSuggest, ytChannel, YTChannel, ytTopics, ytTopic, type YTTopic } from "../lib/youtube";
import { usePrefs, toggleItem, bump, pickCategory, deleteYTList, toggleYTList } from "../lib/store";
import { CATS, catById } from "../lib/cats";
import { pick, shuffle } from "../lib/format";
import { isNative } from "../lib/http";
import { DEMO_YT } from "../lib/demo";
import { goBack, useLayer } from "../lib/nav";
import { Avatar, Spinner, CatSheet } from "../components/ui";
import { Channels } from "../components/Channels";
import { EditListSheet } from "./Playlists";
import { SettingsSheet } from "../components/SettingsSheet";
import { VideoCard, ShortsShelf, SkeletonList, fromMini, type Handlers } from "./parts";
import { Watch } from "./Watch";
import { ShortsFeed } from "./Shorts";

type Tab = "home" | "shorts" | "subs" | "library";
type Route = { t: "watch"; v: YTVideo } | { t: "channel"; ref: string } | { t: "search"; q?: string } | { t: "shorts"; list: YTVideo[]; start: number } | { t: "list"; id: string };

const SUFFIX = ["", " best", " new", " top", " compilation", " popular", " amazing"];

/** 拿到一批搜索结果：按"喜欢类型"权重选类别 + 随机关键词 */
function useRecommender(kind: "video" | "short", chip: string, topic?: YTTopic) {
  const [videos, setVideos] = useState<YTVideo[]>([]);
  const [shorts, setShorts] = useState<YTVideo[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const st = useRef({ gen: 0, browse: false, seen: new Set<string>(), used: new Set<string>(), token: undefined as string | undefined, count: 0 });
  const busy = useRef(false);

  const nextQuery = (catId: string) => {
    const c = catById(catId)!;
    for (let i = 0; i < 12; i++) {
      const q = pick(c.yt) + pick(SUFFIX) + (kind === "short" ? " #shorts" : "");
      if (!st.current.used.has(q)) {
        st.current.used.add(q);
        return q;
      }
    }
    return pick(c.yt) + " " + Math.floor(Math.random() * 1000) + (kind === "short" ? " #shorts" : "");
  };

  const more = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const gen = st.current.gen;
    setLoading(true);
    try {
      const jobs: Promise<YTPage>[] = [];
      const ids = CATS.map((c) => c.id);
      if (chip !== "all" && st.current.token && kind === "video") {
        jobs.push(ytMore(st.current.token, st.current.browse));
      } else if (topic && kind === "video") {
        const batch = st.current;
        const search = () => {
          batch.browse = false;
          const cat = catById(chip);
          return ytSearch(cat ? nextQuery(chip) : topic.name);
        };
        if (!batch.count) {
          jobs.push(ytTopic(topic).then((pg) => {
            if (!pg.videos.length) return search();
            batch.browse = true;
            return pg;
          }, search));
        } else jobs.push(search());
      } else {
        // First paint must not wait for several unrelated searches to settle.
        const n = 1;
        const picked = new Set<string>();
        for (let i = 0; i < n; i++) {
          let c = chip === "all" ? pickCategory(ids) : chip;
          if (chip === "all") for (let k = 0; k < 5 && picked.has(c); k++) c = pickCategory(ids);
          picked.add(c);
          const q = nextQuery(c);
          jobs.push(
            ytSearch(q).then((pg) => ({
              ...pg,
              videos: pg.videos.map((v) => ({ ...v, cat: c })),
              shorts: pg.shorts.map((v) => ({ ...v, cat: c })),
            }))
          );
        }
      }
      const res = await Promise.allSettled(jobs);
      if (gen !== st.current.gen) return;
      const vs: YTVideo[] = [];
      const ss: YTVideo[] = [];
      for (const r of res) {
        if (r.status !== "fulfilled") continue;
        if (chip !== "all") st.current.token = r.value.token;
        const cat = catById(chip)?.id;
        for (const v of r.value.videos) if (!st.current.seen.has(v.id)) (st.current.seen.add(v.id), vs.push({ ...v, cat: v.cat || cat }));
        for (const v of r.value.shorts) if (!st.current.seen.has(v.id)) (st.current.seen.add(v.id), ss.push({ ...v, cat: v.cat || cat }));
      }
      st.current.count++;
      const pool = kind === "short" ? [...ss, ...vs.filter((v) => v.short)] : vs.filter((v) => !v.short);
      if (!pool.length && kind === "video") pool.push(...vs, ...ss);
      const shortsPool = kind === "short" ? [] : ss;
      const anyOk = pool.length > 0;
      if (!anyOk && st.current.count === 1) {
        if (!isNative) {
          const demo = DEMO_YT.map((v) => ({ ...v, short: kind === "short" }));
          setVideos(demo);
        } else setFailed(true);
      } else {
        setVideos((o) => [...o, ...shuffle(pool).map((v) => (kind === "short" ? { ...v, short: true } : v))]);
        setShorts((o) => [...o, ...shortsPool]);
      }
    } finally {
      if (gen === st.current.gen) {
        busy.current = false;
        setLoading(false);
      }
    }
  }, [chip, kind, topic]);

  const reset = useCallback(() => {
    st.current = { gen: st.current.gen + 1, browse: false, seen: new Set(), used: new Set(), token: undefined, count: 0 };
    busy.current = false;
    setVideos([]);
    setShorts([]);
    setFailed(false);
    setLoading(false);
  }, []);

  return { videos, shorts, loading, failed, more, reset };
}

function ErrorBox({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-8 py-20 text-center">
      <WifiOff className="h-10 w-10 text-white/40" />
      <div className="text-sm text-white/70">暂时无法从 YouTube 网页版获取内容</div>
      <div className="text-xs text-white/40">请检查网络（该站点可能需要可访问国际网络的环境）</div>
      <button onClick={onRetry} className="mt-1 flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-sm font-medium text-black">
        <RefreshCw className="h-4 w-4" /> 重试
      </button>
    </div>
  );
}

function nearEnd(e: React.UIEvent<HTMLElement>, cb: () => void) {
  const el = e.currentTarget;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 700) cb();
}

export function YouTubeApp() {
  const p = usePrefs();
  const [tab, setTab] = useState<Tab>("home");
  const [stack, setStack] = useState<Route[]>([]);
  const [soundOn, setSoundOn] = useState(p.sound);
  const [catsOpen, setCatsOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [chip, setChip] = useState("all");

  const [topics, setTopics] = useState<YTTopic[]>([]);
  useEffect(() => {
    let stale = false;
    ytTopics().then((items) => { if (!stale) setTopics(items); }).catch(() => {});
    return () => { stale = true; };
  }, [p.region]);
  const chips = useMemo(() => {
    const ordered = [...CATS].sort((a, b) => Number(p.cats.includes(b.id)) - Number(p.cats.includes(a.id)));
    const options = ordered.map((c) => ({ id: c.id, name: c.zh }));
    for (const topic of topics) {
      if (!options.some((c) => c.name === topic.name)) options.push({ id: `web:${topic.name}`, name: topic.name });
    }
    return [{ id: "all", name: "全部" }, ...options];
  }, [p.cats, topics]);
  const selected = chips.find((c) => c.id === chip);
  const topic = chip === "all" || !selected ? undefined : topics.find((t) => t.name === selected.name) || selected;
  const home = useRecommender("video", chip, topic);
  const sh = useRecommender("short", "all");

  useEffect(() => {
    home.reset();
    void home.more();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chip, p.region]);

  const shortsStarted = useRef(false);
  useEffect(() => {
    if (tab === "shorts" && !shortsStarted.current) {
      shortsStarted.current = true;
      sh.more();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const push = (r: Route) => setStack((s) => [...s, r]);
  const pop = () => setStack((s) => s.slice(0, -1));
  const h: Handlers = {
    onOpen: (v) => push({ t: "watch", v }),
    onChannel: (ref) => push({ t: "channel", ref }),
    onShorts: (list, start) => push({ t: "shorts", list, start }),
  };
  const covered = stack.length > 0;

  const shown = home.videos.filter((v) => !p.ytDislikes.includes(v.id));

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#0f0f0f] text-white">
      {!covered && tab !== "shorts" && (
        <header className="safe-top z-20 flex shrink-0 items-center justify-between bg-[#0f0f0f] px-3 py-2">
          <button onClick={goBack} className="flex items-center gap-1.5" aria-label="返回主页">
            <ChevronLeft className="h-5 w-5 text-white/60" />
            <span className="flex h-6 w-8 items-center justify-center rounded-md bg-red-600">
              <Play className="h-3.5 w-3.5 fill-white" />
            </span>
            <span className="text-[19px] font-bold tracking-tight">YouTube</span>
          </button>
          <div className="flex items-center gap-1">
            <button onClick={() => push({ t: "search" })} className="rounded-full p-2 active:bg-white/10" aria-label="搜索">
              <Search className="h-5 w-5" />
            </button>
            <button onClick={() => setCatsOpen(true)} className="rounded-full p-2 active:bg-white/10" aria-label="喜欢的类型">
              <SlidersHorizontal className="h-5 w-5" />
            </button>
            <button onClick={() => setSettings(true)} className="rounded-full p-2 active:bg-white/10" aria-label="设置">
              <Settings className="h-5 w-5" />
            </button>
          </div>
        </header>
      )}

      <main className="relative min-h-0 flex-1">
        {/* 首页 */}
        <div className={`absolute inset-0 flex flex-col ${tab === "home" ? "" : "hidden"}`}>
          <Channels channels={chips} value={chip} onSelect={setChip} />
          <div key={chip} className="min-h-0 flex-1 overflow-y-auto" onScroll={(e) => nearEnd(e, () => !home.loading && home.videos.length > 0 && home.more())}>
            {home.failed && shown.length === 0 && <ErrorBox onRetry={() => (home.reset(), setTimeout(home.more, 0))} />}
            {shown.length === 0 && !home.failed && <SkeletonList />}
            <div className="space-y-5 pb-6">
              {shown.map((v, i) => (
                <div key={v.id}>
                  <VideoCard v={v} onOpen={h.onOpen} onChannel={h.onChannel} />
                  {i === 3 && <div className="mt-5"><ShortsShelf list={home.shorts.length >= 3 ? home.shorts : []} onShorts={h.onShorts!} /></div>}
                </div>
              ))}
            </div>
            {home.loading && shown.length > 0 && <Spinner />}
          </div>
        </div>

        {/* Shorts */}
        {tab === "shorts" && (
          <div className="absolute inset-0">
            <ShortsFeed list={sh.videos.filter((v) => !p.ytDislikes.includes(v.id))} active={tab === "shorts" && !covered} loading={sh.loading} onNeedMore={sh.more} bottomInset={12} soundOn={soundOn} setSoundOn={setSoundOn} empty={sh.failed ? <ErrorBox onRetry={() => (sh.reset(), setTimeout(sh.more, 0))} /> : null} />
            <div className="safe-top pointer-events-none absolute left-0 top-0 z-20 p-2">
              <div className="pointer-events-auto flex items-center gap-2 text-lg font-bold drop-shadow">
                <button onClick={() => setTab("home")} className="rounded-full bg-black/40 p-2 backdrop-blur">
                  <ChevronLeft className="h-5 w-5" />
                </button>
                Shorts
              </div>
            </div>
          </div>
        )}

        {tab === "subs" && <Subs h={h} />}
        {tab === "library" && <LibraryTab h={h} onList={(id) => push({ t: "list", id })} onCats={() => setCatsOpen(true)} />}

        {stack.map((r, i) => (
          <Overlay key={i} onClose={pop}>
            {r.t === "watch" && <Watch key={r.v.id} active={i === stack.length - 1} video={r.v} onOpen={h.onOpen} onChannel={h.onChannel} />}
            {r.t === "channel" && <ChannelPage ref_={r.ref} h={h} />}
            {r.t === "search" && <SearchPage initial={r.q} h={h} />}
            {r.t === "shorts" && (
              <div className="relative h-full">
                <ShortsFeed active={i === stack.length - 1} list={r.list} start={r.start} bottomInset={12} soundOn={soundOn} setSoundOn={setSoundOn} />
                <button onClick={goBack} className="safe-top absolute left-2 top-2 z-20 rounded-full bg-black/40 p-2 backdrop-blur">
                  <ChevronLeft className="h-5 w-5" />
                </button>
              </div>
            )}
            {r.t === "list" && <ListPage id={r.id} h={h} />}
          </Overlay>
        ))}
      </main>

      {!covered && <nav className="safe-bottom z-30 flex shrink-0 items-center border-t border-white/10 bg-[#0f0f0f]" style={{ minHeight: 52 }}>
        <NavBtn on={tab === "home"} onClick={() => setTab("home")} icon={<Home className="h-6 w-6" />} label="首页" />
        <NavBtn on={tab === "shorts"} onClick={() => setTab("shorts")} icon={<Zap className="h-6 w-6" />} label="Shorts" />
        <NavBtn on={tab === "subs"} onClick={() => setTab("subs")} icon={<PlaySquare className="h-6 w-6" />} label="订阅" />
        <NavBtn on={tab === "library"} onClick={() => setTab("library")} icon={<Library className="h-6 w-6" />} label="媒体库" />
      </nav>}

      <CatSheet open={catsOpen} onClose={() => setCatsOpen(false)} />
      <SettingsSheet open={settings} onClose={() => setSettings(false)} />
    </div>
  );
}

function NavBtn({ on, onClick, icon, label }: { on: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button onClick={onClick} className={`flex flex-1 flex-col items-center gap-0.5 py-1.5 text-[10px] ${on ? "text-white" : "text-white/55"}`}>
      {icon}
      {label}
    </button>
  );
}

function Overlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useLayer(true, onClose);
  return <div className="absolute inset-0 z-30 bg-[#0f0f0f]">{children}</div>;
}

function PageBar({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <div className="safe-top flex shrink-0 items-center gap-1 px-1 py-2">
      <button onClick={goBack} className="rounded-full p-2 active:bg-white/10">
        <ChevronLeft className="h-6 w-6" />
      </button>
      <div className="min-w-0 flex-1 truncate text-[17px] font-semibold">{title}</div>
      {right}
    </div>
  );
}

function ListPage({ id, h }: { id: string; h: Handlers }) {
  const p = usePrefs();
  const [editing, setEditing] = useState(false);
  const list = p.ytLists.find((l) => l.id === id);
  const custom = list && id !== "favorites";
  const title = list?.name || (id === "history" ? "观看记录" : id === "likes" ? "赞过的视频" : "稍后观看");
  const items = list ? list.ids.map((key) => p.ytListVideos[key]).filter(Boolean)
    : id === "history" ? p.ytHistory : id === "likes" ? p.ytLikes : p.ytSaved;
  return (
    <div className="flex h-full flex-col">
      <PageBar title={title} right={custom && <>
        <button aria-label="重命名列表" onClick={() => setEditing(true)} className="p-3"><Pencil className="h-5 w-5" /></button>
        <button aria-label="删除列表" onClick={() => {
          if (confirm(`删除列表「${title}」？其他列表不受影响。`)) { deleteYTList(id); goBack(); }
        }} className="p-3 text-red-400"><Trash2 className="h-5 w-5" /></button>
      </>} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-8">
        {items.length === 0 && <div className="px-5 py-20 text-center text-sm text-white/50">这里还是空的{list && "，在视频下方点「播放列表」即可添加"}</div>}
        {items.map((v) => (
          <div key={v.id} className="flex items-center">
            <div className="min-w-0 flex-1">
              <VideoCard v={v} compact onOpen={h.onOpen} onChannel={h.onChannel} />
            </div>
            {(list || id === "later") && <button aria-label={`从${title}移除`} onClick={() => list ? toggleYTList(id, v) : toggleItem("ytSaved", v)} className="shrink-0 p-3 text-white/55"><X className="h-4 w-4" /></button>}
          </div>
        ))}
      </div>
      <EditListSheet list={list} open={editing} onClose={() => setEditing(false)} />
    </div>
  );
}

function Subs({ h }: { h: Handlers }) {
  const p = usePrefs();
  const [feed, setFeed] = useState<YTVideo[]>([]);
  const [loading, setLoading] = useState(false);
  const key = p.ytSubs.map((s) => s.id).join("|");
  const [n, setN] = useState(0);

  useEffect(() => {
    if (!p.ytSubs.length) {
      setFeed([]);
      return;
    }
    let dead = false;
    setLoading(true);
    Promise.all(
      p.ytSubs.slice(0, 6).map((s) =>
        ytChannel(s.id)
          .then((c) => c.videos.slice(0, 6))
          .catch(() => [] as YTVideo[])
      )
    ).then((lists) => {
      if (dead) return;
      const out: YTVideo[] = [];
      for (let i = 0; i < 6; i++) for (const l of lists) if (l[i]) out.push(l[i]);
      setFeed(out);
      setLoading(false);
    });
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, n]);

  return (
    <div className="absolute inset-0 flex flex-col">
      {p.ytSubs.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-10 text-center text-white/50">
          <PlaySquare className="h-14 w-14" />
          <div className="text-base font-medium text-white/80">还没有订阅</div>
          <div className="text-sm">在视频页点「订阅」，无需登录，订阅保存在本机，这里会汇总他们的最新视频。</div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex gap-4 overflow-x-auto px-3 pb-3 pt-1">
            {p.ytSubs.map((s) => (
              <button key={s.id} onClick={() => h.onChannel(s.id)} className="flex w-16 shrink-0 flex-col items-center gap-1">
                <Avatar src={s.avatar} name={s.name} size={52} />
                <span className="w-full truncate text-center text-[11px] text-white/70">{s.name}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between px-3 pb-2">
            <div className="text-[15px] font-semibold">最新视频</div>
            <button onClick={() => setN((x) => x + 1)} className="flex items-center gap-1 text-xs text-sky-400">
              <RefreshCw className="h-3.5 w-3.5" /> 刷新
            </button>
          </div>
          {loading && feed.length === 0 && <SkeletonList />}
          <div className="space-y-5 pb-6">
            {feed.map((v) => (
              <VideoCard key={v.id} v={v} onOpen={h.onOpen} onChannel={h.onChannel} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function LibraryTab({ h, onList, onCats }: { h: Handlers; onList: (id: string) => void; onCats: () => void }) {
  const p = usePrefs();
  const [creating, setCreating] = useState(false);
  const Row = ({ icon, label, count, onClick }: { icon: React.ReactNode; label: string; count: number; onClick: () => void }) => (
    <button onClick={onClick} className="flex w-full items-center gap-4 px-4 py-3.5 text-left active:bg-white/5">
      {icon}
      <span className="min-w-0 flex-1 truncate text-[15px]">{label}</span>
      <span className="text-sm text-white/45">{count}</span>
    </button>
  );
  return (
    <div className="absolute inset-0 overflow-y-auto pb-6">
      <div className="px-3 pb-2 pt-1">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[16px] font-semibold">
            <History className="h-5 w-5" /> 最近观看
          </div>
          {p.ytHistory.length > 0 && (
            <button onClick={() => onList("history")} className="text-xs text-sky-400">
              查看全部
            </button>
          )}
        </div>
        {p.ytHistory.length === 0 ? (
          <div className="py-4 text-sm text-white/40">看过的视频会出现在这里（最多保留 40 条）</div>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-2">
            {p.ytHistory.slice(0, 10).map((m) => (
              <button key={m.id} onClick={() => h.onOpen(fromMini(m))} className="w-40 shrink-0 text-left">
                <div className="relative aspect-video overflow-hidden rounded-lg bg-zinc-800">
                  <img src={`https://i.ytimg.com/vi/${m.id}/mqdefault.jpg`} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                  {m.dur && <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[11px]">{m.dur}</span>}
                </div>
                <div className="mt-1.5 line-clamp-2 text-[12.5px] leading-snug">{m.title}</div>
                <div className="line-clamp-1 text-[11px] text-white/50">{m.channel}</div>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="my-1 border-t border-white/10" />
      <Row icon={<History className="h-5 w-5" />} label="观看记录" count={p.ytHistory.length} onClick={() => onList("history")} />
      <div className="flex items-center justify-between px-4 py-2">
        <h2 className="font-semibold">播放列表</h2>
        <button onClick={() => setCreating(true)} className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-2 text-sm">
          <Plus className="h-4 w-4" /> 新建列表
        </button>
      </div>
      <EditListSheet open={creating} onClose={() => setCreating(false)} />
      {p.ytLists.map((l) => (
        <Row key={l.id} icon={l.id === "favorites" ? <Bookmark className="h-5 w-5" /> : <ListVideo className="h-5 w-5" />}
          label={l.name} count={l.ids.length} onClick={() => onList(l.id)} />
      ))}
      <Row icon={<Clock className="h-5 w-5" />} label="稍后观看" count={p.ytSaved.length} onClick={() => onList("later")} />
      <Row icon={<ThumbsUp className="h-5 w-5" />} label="赞过的视频" count={p.ytLikes.length} onClick={() => onList("likes")} />
      <div className="my-1 border-t border-white/10" />
      <div className="flex items-center justify-between px-4 pb-1 pt-3">
        <div className="flex items-center gap-2 text-[15px] font-semibold">
          <Users className="h-5 w-5" /> 我的订阅
        </div>
      </div>
      {p.ytSubs.length === 0 ? (
        <div className="px-4 pb-3 text-sm text-white/40">还没有订阅任何频道</div>
      ) : (
        p.ytSubs.map((s) => (
          <button key={s.id} onClick={() => h.onChannel(s.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-white/5">
            <Avatar src={s.avatar} name={s.name} size={36} />
            <span className="flex-1 truncate text-[14px]">{s.name}</span>
          </button>
        ))
      )}
      <div className="my-1 border-t border-white/10" />
      <div className="px-4 pb-2 pt-3">
        <div className="flex items-center justify-between">
          <div className="text-[15px] font-semibold">我喜欢的类型</div>
          <button onClick={onCats} className="text-xs text-sky-400">
            修改
          </button>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {p.cats.length === 0 && <span className="text-xs text-white/40">未选择，随机推荐全部类型</span>}
          {p.cats.map((id) => (
            <span key={id} className="rounded-full bg-white/10 px-3 py-1 text-xs">
              {catById(id)?.emoji} {catById(id)?.zh}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function ChannelPage({ ref_, h }: { ref_: string; h: Handlers }) {
  const p = usePrefs();
  const [ch, setCh] = useState<YTChannel | null>(null);
  const [err, setErr] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    setErr(false);
    ytChannel(ref_)
      .then(setCh)
      .catch(() => setErr(true));
  }, [ref_, n]);
  const subscribed = p.ytSubs.some((s) => s.id === ref_);
  return (
    <div className="flex h-full flex-col">
      <PageBar title={ch?.name || ref_} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-8">
        {err && <ErrorBox onRetry={() => setN((x) => x + 1)} />}
        {!ch && !err && <SkeletonList />}
        {ch && (
          <>
            <div className="flex flex-col items-center px-6 pb-4 pt-2">
              <Avatar src={ch.avatar} name={ch.name} size={80} />
              <div className="mt-3 text-xl font-bold">{ch.name}</div>
              <div className="text-xs text-white/50">{ref_.startsWith("@") ? decodeURIComponent(ref_) : ""}</div>
              {ch.description && <p className="mt-2 line-clamp-2 max-w-sm text-center text-xs text-white/55">{ch.description}</p>}
              <button
                onClick={() => {
                  toggleItem("ytSubs", { id: ref_, name: ch.name, avatar: ch.avatar });
                  if (!subscribed) bump(ch.videos[0]?.cat, 3);
                }}
                className={`mt-3 flex items-center gap-1 rounded-full px-6 py-2 text-sm font-semibold ${subscribed ? "bg-white/10" : "bg-white text-black"}`}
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
            <div className="border-t border-white/10 px-3 py-3 text-[15px] font-semibold">视频</div>
            <div className="space-y-5">
              {ch.videos.map((v) => (
                <VideoCard key={v.id} v={v} onOpen={h.onOpen} onChannel={h.onChannel} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function SearchPage({ initial, h }: { initial?: string; h: Handlers }) {
  const [q, setQ] = useState(initial || "");
  const [sugs, setSugs] = useState<string[]>([]);
  const [typing, setTyping] = useState(!initial);
  const [page, setPage] = useState<{ videos: YTVideo[]; shorts: YTVideo[] } | null>(null);
  const [token, setToken] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(false);
  const tm = useRef<number | undefined>(undefined);
  const busy = useRef(false);

  const run = async (text: string) => {
    if (!text.trim()) return;
    setQ(text);
    setTyping(false);
    setLoading(true);
    setErr(false);
    setPage(null);
    try {
      const r = await ytSearch(text);
      setPage({ videos: r.videos, shorts: r.shorts });
      setToken(r.token);
      const c = CATS.find((c) => c.zh === text.trim());
      if (c) bump(c.id, 1);
    } catch {
      if (!isNative) setPage({ videos: DEMO_YT, shorts: [] });
      else setErr(true);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (initial) run(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    window.clearTimeout(tm.current);
    if (!typing) return;
    tm.current = window.setTimeout(() => ytSuggest(q).then(setSugs), 220);
    return () => window.clearTimeout(tm.current);
  }, [q, typing]);

  const loadMore = async () => {
    if (!token || busy.current) return;
    busy.current = true;
    try {
      const r = await ytMore(token);
      setPage((o) => (o ? { videos: [...o.videos, ...r.videos.filter((v) => !o.videos.some((x) => x.id === v.id))], shorts: o.shorts } : o));
      setToken(r.token);
    } catch {
      setToken(undefined);
    }
    busy.current = false;
  };

  return (
    <div className="flex h-full flex-col">
      <div className="safe-top flex shrink-0 items-center gap-1 px-1 py-2">
        <button onClick={goBack} className="rounded-full p-2 active:bg-white/10">
          <ChevronLeft className="h-6 w-6" />
        </button>
        <form
          className="flex min-w-0 flex-1 items-center rounded-full bg-white/10 pl-4 pr-1"
          onSubmit={(e) => {
            e.preventDefault();
            run(q);
          }}
        >
          <input autoFocus={!initial} value={q} onFocus={() => setTyping(true)} onChange={(e) => (setQ(e.target.value), setTyping(true))} placeholder="搜索 YouTube" className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] outline-none placeholder:text-white/40" />
          {q && (
            <button type="button" onClick={() => (setQ(""), setTyping(true))} className="p-2">
              <X className="h-4 w-4 text-white/60" />
            </button>
          )}
        </form>
        <button onClick={() => run(q)} className="px-3 py-2 text-sm font-semibold text-sky-400">
          搜索
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto" onScroll={(e) => nearEnd(e, loadMore)}>
        {typing ? (
          <div>
            {q.trim() === "" && (
              <div className="px-4 pt-2">
                <div className="mb-2 text-sm text-white/50">按类型搜索</div>
                <div className="flex flex-wrap gap-2">
                  {CATS.map((c) => (
                    <button key={c.id} onClick={() => run(c.yt[0])} className="rounded-full bg-white/10 px-3.5 py-1.5 text-sm">
                      {c.emoji} {c.zh}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {sugs.map((s) => (
              <button key={s} onClick={() => run(s)} className="flex w-full items-center gap-4 px-4 py-3 text-left active:bg-white/5">
                <Search className="h-4.5 w-4.5 text-white/50" />
                <span className="flex-1 text-[15px]">{s}</span>
                <span
                  onClick={(e) => {
                    e.stopPropagation();
                    setQ(s);
                  }}
                  className="p-1"
                >
                  <ArrowUpLeft className="h-4.5 w-4.5 text-white/50" />
                </span>
              </button>
            ))}
          </div>
        ) : (
          <>
            {loading && <SkeletonList />}
            {err && <ErrorBox onRetry={() => run(q)} />}
            {page && (
              <div className="space-y-5 pb-8">
                {page.videos.map((v, i) => (
                  <div key={v.id}>
                    <VideoCard v={v} onOpen={h.onOpen} onChannel={h.onChannel} />
                    {i === 2 && page.shorts.length >= 3 && (
                      <div className="mt-5">
                        <ShortsShelf list={page.shorts} onShorts={h.onShorts!} />
                      </div>
                    )}
                  </div>
                ))}
                {token && <Spinner />}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
