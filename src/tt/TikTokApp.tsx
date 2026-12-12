import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Home, Compass, Plus, Bookmark, User, Search, Heart, Play, Settings, Check, RefreshCw, BadgeCheck, WifiOff } from "lucide-react";
import { TTFeed, TTVideo, TTUser, ttCreator, ttFollowingFeed, ttHashtag, ttSearchVideos, warmTikTok } from "../lib/tiktok";
import { usePrefs, toggleItem, bump, type TTMini } from "../lib/store";
import { CATS, catById } from "../lib/cats";
import { useCleanScreen } from "../lib/useCleanScreen";
import { positionOf } from "../lib/progress";
import { Channels } from "../components/Channels";
import { compact, formatClock } from "../lib/format";
import { isNative } from "../lib/http";
import { DEMO_TT } from "../lib/demo";
import { goBack, useLayer } from "../lib/nav";
import { Avatar, Img, Spinner, CatSheet } from "../components/ui";
import { SettingsSheet } from "../components/SettingsSheet";
import { VideoFeed } from "./Feed";
import { SearchPage, TagPage } from "./Search";

type Tab = "home" | "discover" | "saved" | "me";
type Route =
  | { t: "creator"; id: string }
  | { t: "feed"; title: string; videos: TTVideo[]; start: number }
  | { t: "cat"; id: string }
  | { t: "tag"; name: string }
  | { t: "search"; q?: string };

const NAV_H = 56;

function ErrorBox({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-8 text-center">
      <WifiOff className="h-10 w-10 text-white/40" />
      <div className="text-sm text-white/70">暂时无法从 TikTok 网页版获取内容</div>
      <div className="text-xs text-white/40">请检查网络（该站点可能需要可访问国际网络的环境）</div>
      <button onClick={onRetry} className="mt-1 flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-sm font-medium text-black">
        <RefreshCw className="h-4 w-4" /> 重试
      </button>
    </div>
  );
}

/** 将 TTMini（收藏/喜欢的精简条目）还原为 TTVideo，播放时再现场取播放地址 */
const fromMini = (m: TTMini): TTVideo => ({ id: m.id, author: m.author, desc: m.desc, cover: m.cover, cat: m.cat });

const topics = [
  ...CATS.map((c) => ({ id: c.id, name: c.zh })),
  { id: "fashion", name: "时尚" }, { id: "art", name: "艺术" }, { id: "vlog", name: "生活" },
  { id: "outdoors", name: "户外" }, { id: "entertainment", name: "娱乐" }, { id: "nature", name: "自然" },
];
const tags: Record<string, string> = { game: "gaming", car: "cars", edu: "learnontiktok", movie: "movies" };

/** Topic feed comes from the desktop hashtag page, not from the preference picker. */
function useTopic(id: string) {
  const [videos, setVideos] = useState<TTVideo[]>([]);
  const [loading, setLoading] = useState(false);
  const request = useRef({ busy: false, cursor: "0" });
  const more = useCallback(async () => {
    const job = request.current;
    if (!job.cursor || job.busy || !topics.some((c) => c.id === id)) return;
    job.busy = true;
    setLoading(true);
    const append = (batch: { videos: TTVideo[] }) => {
      if (job !== request.current) return;
      setVideos((old) => {
        const seen = new Set(old.map((v) => v.id));
        return [...old, ...batch.videos.filter((v) => !seen.has(v.id)).map((v) => ({ ...v, cat: id }))];
      });
    };
    const tag = tags[id] || id;
    try {
      const page = await ttHashtag(tag, job.cursor, append);
      if (job !== request.current) return;
      if (!page.videos.length && job.cursor === "0") append(await ttSearchVideos(tag));
      else append(page);
      job.cursor = page.hasMore && page.cursor && page.cursor !== job.cursor ? page.cursor : "";
    } catch { /* the empty state offers retry */ }
    finally {
      job.busy = false;
      if (job === request.current) setLoading(false);
    }
  }, [id]);
  const retry = () => {
    request.current = { busy: false, cursor: "0" };
    setVideos([]);
    setLoading(false);
    void more();
  };
  useEffect(() => {
    retry();
    return () => { request.current = { busy: false, cursor: "" }; };
  }, [id]);
  return { videos, loading, more, retry };
}

export function TikTokApp() {
  const p = usePrefs();
  const [tab, setTab] = useState<Tab>("home");
  const [homeTab, setHomeTab] = useState("foryou");
  const topic = useTopic(homeTab);
  const screen = useCleanScreen();
  const [stack, setStack] = useState<Route[]>([]);
  const [soundOn, setSoundOn] = useState(p.sound);
  const [catsOpen, setCatsOpen] = useState(false);
  const [settings, setSettings] = useState(false);

  // —— 推荐流 ——
  const feedRef = useRef<TTFeed | null>(null);
  const [videos, setVideos] = useState<TTVideo[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);

  const loadMore = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    let deliveredCount = 0;
    try {
      if (!feedRef.current) feedRef.current = new TTFeed(p.ttHidden);
      const pushBatch = (batch: TTVideo[]) => {
        if (!batch.length) return;
        deliveredCount += batch.length;
        setFailed(false);
        setVideos((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          const fresh = batch.filter((x) => !seen.has(x.id));
          return fresh.length ? [...prev, ...fresh] : prev;
        });
      };
      const rest = await feedRef.current.more(4, pushBatch);
      pushBatch(rest);
      if (deliveredCount === 0 && videos.length === 0) {
        const retryRest = await feedRef.current.more(4, pushBatch);
        pushBatch(retryRest);
      }
      if (deliveredCount === 0 && videos.length === 0) {
        if (!isNative) setVideos(DEMO_TT);
        else setFailed(true);
      }
    } catch {
      if (!isNative && videos.length === 0 && deliveredCount === 0) setVideos(DEMO_TT);
      else if (videos.length === 0 && deliveredCount === 0) setFailed(true);
    } finally {
      busy.current = false;
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videos.length]);

  useEffect(() => {
    warmTikTok();
    loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = () => {
    feedRef.current = new TTFeed(p.ttHidden);
    setVideos([]);
    setFailed(false);
    busy.current = false;
    setTimeout(loadMore, 0);
  };

  // —— 关注流 ——
  const [follow, setFollow] = useState<TTVideo[]>([]);
  const [followLoading, setFollowLoading] = useState(false);
  const followKey = p.ttFollows.map((f) => f.id).join(",");
  useEffect(() => {
    if (homeTab !== "follow" || !p.ttFollows.length) return;
    let cancelled = false;
    setFollowLoading(true);
    ttFollowingFeed(p.ttFollows.map((f) => f.id).slice(0, 12), (partial) => {
      if (!cancelled) setFollow(partial);
    })
      .then((all) => !cancelled && setFollow(all))
      .finally(() => !cancelled && setFollowLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeTab, followKey]);

  const push = (r: Route) => setStack((s) => [...s, r]);
  const pop = () => setStack((s) => s.slice(0, -1));
  const openCreator = (id: string) => push({ t: "creator", id });
  const openTag = (name: string) => push({ t: "tag", name });
  const openFeed = (title: string, vs: TTVideo[], start: number) => push({ t: "feed", title, videos: vs, start });
  const covered = stack.length > 0;
  const homeVideos = homeTab === "foryou" ? videos : homeTab === "follow" ? follow : topic.videos;
  const cleanHome = screen.clean && tab === "home" && !covered && homeVideos.length > 0 && (homeTab !== "follow" || p.ttFollows.length > 0);

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-black text-white">
      <div className="relative min-h-0 flex-1">
        {/* 首页 */}
        <div className={`absolute inset-0 ${tab === "home" ? "" : "hidden"}`}>
          {homeTab === "follow" && p.ttFollows.length === 0 ? (
            <Empty icon={<User className="h-12 w-12" />} title="还没有关注任何人" desc="在推荐里点头像下的 + 即可关注创作者，这里会按最新发布排列他们的视频。" />
          ) : (
            <VideoFeed key={homeTab} {...screen} videos={homeVideos} active={tab === "home" && !covered}
              loading={homeTab === "foryou" ? loading : homeTab === "follow" ? followLoading : topic.loading}
              onNeedMore={homeTab === "foryou" ? loadMore : homeTab === "follow" ? undefined : topic.more}
              onCreator={openCreator} onTag={openTag} soundOn={soundOn} setSoundOn={setSoundOn}
              empty={homeTab === "foryou" && !failed ? null : <ErrorBox onRetry={homeTab === "foryou" ? refresh : homeTab === "follow" ? () => setHomeTab("foryou") : topic.retry} />} />
          )}
          {/* 顶部栏 */}
          {!cleanHome && <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between px-3 pt-2">
            <button onClick={goBack} className="pointer-events-auto rounded-full bg-black/30 p-2 backdrop-blur" aria-label="返回主页">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <div className="pointer-events-auto flex items-center gap-5 text-[17px] font-semibold">
              {(["follow", "foryou"] as const).map((t) => (
                <button key={t} onClick={() => (t === homeTab && t === "foryou" ? refresh() : setHomeTab(t))} className={`relative pb-1 drop-shadow ${homeTab === t ? "text-white" : "text-white/60"}`}>
                  {t === "follow" ? "关注" : "推荐"}
                  {homeTab === t && <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded bg-white" />}
                </button>
              ))}
              <Channels compact channels={topics} value={homeTab} onSelect={setHomeTab} />
            </div>
            <button onClick={() => push({ t: "search" })} className="pointer-events-auto rounded-full bg-black/30 p-2 backdrop-blur" aria-label="搜索">
              <Search className="h-5 w-5" />
            </button>
          </div>}
        </div>

        {tab === "discover" && <Discover onCat={(id) => push({ t: "cat", id })} onSearch={() => push({ t: "search" })} onCreator={openCreator} />}
        {tab === "saved" && <Saved onOpen={openFeed} />}
        {tab === "me" && <Me onCreator={openCreator} onCats={() => setCatsOpen(true)} onSettings={() => setSettings(true)} onOpen={openFeed} onExit={goBack} />}

        {/* 覆盖页 */}
        {stack.map((r, i) => (
          <Overlay key={i} onClose={pop}>
            {r.t === "creator" && <Creator id={r.id} onOpen={openFeed} />}
            {r.t === "feed" && <FeedPage {...screen} active={i === stack.length - 1} title={r.title} videos={r.videos} start={r.start} onCreator={openCreator} onTag={openTag} soundOn={soundOn} setSoundOn={setSoundOn} />}
            {r.t === "cat" && <CatPage id={r.id} onOpen={openFeed} onCreator={openCreator} />}
            {r.t === "tag" && <TagPage name={r.name} onOpen={openFeed} />}
            {r.t === "search" && <SearchPage initialQuery={r.q} onOpen={openFeed} onCreator={openCreator} onTag={openTag} />}
          </Overlay>
        ))}
      </div>

      {/* 底部导航 */}
      {!cleanHome && !covered && <nav className="safe-bottom z-30 flex shrink-0 items-center border-t border-white/10 bg-black" style={{ height: `calc(${NAV_H}px + env(safe-area-inset-bottom))` }}>
        <NavBtn on={tab === "home"} onClick={() => setTab("home")} icon={<Home className="h-6 w-6" />} label="首页" />
        <NavBtn on={tab === "discover"} onClick={() => setTab("discover")} icon={<Compass className="h-6 w-6" />} label="发现" />
        <button onClick={() => setCatsOpen(true)} className="flex flex-1 justify-center" aria-label="选择喜欢的类型">
          <div className="relative h-8 w-12">
            <div className="absolute inset-y-0 left-0 w-10 rounded-lg bg-cyan-400" />
            <div className="absolute inset-y-0 right-0 w-10 rounded-lg bg-pink-500" />
            <div className="absolute inset-0 mx-[3px] flex items-center justify-center rounded-lg bg-white text-black">
              <Plus className="h-5 w-5" strokeWidth={3} />
            </div>
          </div>
        </button>
        <NavBtn on={tab === "saved"} onClick={() => setTab("saved")} icon={<Bookmark className="h-6 w-6" />} label="收藏" />
        <NavBtn on={tab === "me"} onClick={() => setTab("me")} icon={<User className="h-6 w-6" />} label="我" />
      </nav>}

      <CatSheet open={catsOpen} onClose={() => setCatsOpen(false)} />
      <SettingsSheet open={settings} onClose={() => setSettings(false)} />
    </div>
  );
}

function NavBtn({ on, onClick, icon, label }: { on: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button onClick={onClick} className={`flex flex-1 flex-col items-center gap-0.5 text-[10px] ${on ? "text-white" : "text-white/50"}`}>
      {icon}
      {label}
    </button>
  );
}

function Overlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useLayer(true, onClose);
  return <div className="absolute inset-0 z-30 bg-black">{children}</div>;
}

function TopBar({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <div className="safe-top relative z-20 flex shrink-0 items-center justify-between bg-black px-2 py-2">
      <button onClick={goBack} className="rounded-full p-2 active:bg-white/10">
        <ChevronLeft className="h-6 w-6" />
      </button>
      <div className="truncate px-2 text-[16px] font-semibold">{title}</div>
      <div className="flex w-10 justify-end">{right}</div>
    </div>
  );
}

function Empty({ icon, title, desc }: { icon: React.ReactNode; title: string; desc: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-10 text-center text-white/50">
      {icon}
      <div className="text-base font-medium text-white/80">{title}</div>
      <div className="text-sm">{desc}</div>
    </div>
  );
}

type OpenFn = (title: string, vs: TTVideo[], start: number) => void;

function VideoGrid({ videos, onPick, showLikes }: { videos: TTVideo[]; onPick: (i: number) => void; showLikes?: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-[2px]">
      {videos.map((v, i) => (
        <button key={v.id} onClick={() => onPick(i)} className="relative aspect-[3/4] overflow-hidden bg-zinc-900">
          <Img src={v.cover} className="h-full w-full object-cover" />
          {!v.cover && <div className="absolute inset-x-2 top-1/4 line-clamp-3 text-sm">{v.desc || `@${v.author}`}</div>}
          {positionOf(`tt:${v.id}`) > 0 && <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[11px]">续播 {formatClock(positionOf(`tt:${v.id}`))}</span>}
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/70 to-transparent px-1.5 pb-1 pt-4 text-[12px] font-medium">
            {showLikes ? <Heart className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-white" />}
            {v.plays !== undefined ? compact(v.plays) : ""}
          </div>
        </button>
      ))}
    </div>
  );
}

function FeedPage({
  active, clean, setClean,
  title,
  videos,
  start,
  onCreator,
  onTag,
  soundOn,
  setSoundOn,
}: {
  active: boolean;
  clean: boolean;
  setClean: (clean: boolean) => void;
  title: string;
  videos: TTVideo[];
  start: number;
  onCreator: (id: string) => void;
  onTag: (name: string) => void;
  soundOn: boolean;
  setSoundOn: (b: boolean) => void;
}) {
  return (
    <div className="relative h-full">
      <VideoFeed active={active} clean={clean} setClean={setClean} videos={videos} startIndex={start} bottomInset={24} onCreator={onCreator} onTag={onTag} soundOn={soundOn} setSoundOn={setSoundOn} />
      {!clean && <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center gap-2 px-2 pt-2">
        <button onClick={goBack} className="pointer-events-auto rounded-full bg-black/30 p-2 backdrop-blur">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="truncate text-sm font-medium drop-shadow">{title}</div>
      </div>}
    </div>
  );
}

function Creator({ id, onOpen }: { id: string; onOpen: OpenFn }) {
  const p = usePrefs();
  const [data, setData] = useState<{ user: TTUser; videos: TTVideo[] } | null>(null);
  const [err, setErr] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    setErr(false);
    ttCreator(id)
      .then(setData)
      .catch(() => setErr(true));
  }, [id, n]);
  const followed = p.ttFollows.some((f) => f.id === id);
  return (
    <div className="flex h-full flex-col bg-black">
      <TopBar title={`@${id}`} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {err && (
          <div className="py-20">
            <ErrorBox onRetry={() => setN((x) => x + 1)} />
          </div>
        )}
        {!data && !err && <Spinner className="py-20" />}
        {data && (
          <>
            <div className="flex flex-col items-center px-6 pb-4 pt-2">
              <Avatar src={data.user.avatar} name={data.user.id} size={92} />
              <div className="mt-3 flex items-center gap-1 text-lg font-bold">
                @{data.user.id}
                {data.user.verified && <BadgeCheck className="h-4.5 w-4.5 fill-sky-400 text-black" />}
              </div>
              <div className="text-sm text-white/60">{data.user.nick}</div>
              <div className="mt-3 flex gap-8 text-center">
                <div>
                  <div className="text-lg font-bold">{compact(data.user.followers)}</div>
                  <div className="text-xs text-white/50">粉丝</div>
                </div>
                <div>
                  <div className="text-lg font-bold">{compact(data.user.hearts)}</div>
                  <div className="text-xs text-white/50">获赞</div>
                </div>
                <div>
                  <div className="text-lg font-bold">{data.videos.length}</div>
                  <div className="text-xs text-white/50">作品</div>
                </div>
              </div>
              <button
                onClick={() => {
                  toggleItem("ttFollows", { id: data.user.id, name: data.user.nick, avatar: data.user.avatar });
                  if (!followed) bump(data.videos[0]?.cat, 3);
                }}
                className={`mt-4 flex w-44 items-center justify-center gap-1.5 rounded-md py-2.5 text-[15px] font-semibold ${followed ? "bg-white/15" : "bg-rose-500"}`}
              >
                {followed ? (
                  <>
                    <Check className="h-4 w-4" /> 已关注
                  </>
                ) : (
                  "关注"
                )}
              </button>
              {data.user.bio && <p className="mt-3 max-w-xs whitespace-pre-line text-center text-sm text-white/70">{data.user.bio}</p>}
            </div>
            <VideoGrid videos={data.videos} onPick={(i) => onOpen(`@${data.user.id}`, data.videos, i)} />
          </>
        )}
      </div>
    </div>
  );
}

function CatPage({ id, onOpen, onCreator }: { id: string; onOpen: OpenFn; onCreator: (id: string) => void }) {
  const cat = catById(id)!;
  const [videos, setVideos] = useState<TTVideo[] | null>(null);
  const [users, setUsers] = useState<TTUser[]>([]);
  useEffect(() => {
    let cancelled = false;
    setVideos(null);
    setUsers([]);
    const accUsers: TTUser[] = [];
    const accVideos: TTVideo[] = [];
    const seenV = new Set<string>();
    Promise.all(
      cat.tt.map((u) =>
        ttCreator(u, cat.id)
          .then((r) => {
            if (cancelled) return;
            accUsers.push(r.user);
            for (const v of r.videos.slice(0, 6)) {
              if (!seenV.has(v.id)) {
                seenV.add(v.id);
                accVideos.push(v);
              }
            }
            setUsers([...accUsers]);
            setVideos([...accVideos]);
          })
          .catch(() => {})
      )
    ).finally(() => {
      if (!cancelled && accVideos.length === 0) setVideos([]);
    });
    return () => {
      cancelled = true;
    };
  }, [cat]);
  return (
    <div className="flex h-full flex-col">
      <TopBar title={`${cat.emoji} ${cat.zh}`} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!videos ? (
          <Spinner className="py-20" />
        ) : (
          <>
            <div className="flex gap-4 overflow-x-auto px-4 pb-4">
              {users.map((u) => (
                <button key={u.id} onClick={() => onCreator(u.id)} className="flex w-16 shrink-0 flex-col items-center gap-1">
                  <Avatar src={u.avatar} name={u.id} size={56} />
                  <span className="w-full truncate text-center text-[11px] text-white/70">{u.nick}</span>
                </button>
              ))}
            </div>
            <VideoGrid videos={videos} onPick={(i) => onOpen(cat.zh, videos, i)} />
          </>
        )}
      </div>
    </div>
  );
}

function Discover({ onCat, onSearch, onCreator }: { onCat: (id: string) => void; onSearch: () => void; onCreator: (id: string) => void }) {
  const p = usePrefs();
  const order = useMemo(() => {
    const liked = CATS.filter((c) => p.cats.includes(c.id));
    const rest = CATS.filter((c) => !p.cats.includes(c.id));
    return [...liked, ...rest];
  }, [p.cats]);
  const featured = useMemo(() => order.slice(0, 4).flatMap((c) => c.tt.slice(0, 2)), [order]);
  return (
    <div className="flex h-full flex-col bg-black">
      <div className="safe-top px-4 pt-3">
        <button onClick={onSearch} className="flex w-full items-center gap-2 rounded-full bg-white/10 px-4 py-2.5 text-left text-sm text-white/50">
          <Search className="h-4 w-4" /> 搜索视频、用户或 #话题
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        <div className="px-4 pb-2 pt-5 text-[15px] font-semibold">推荐创作者</div>
        <div className="flex gap-4 overflow-x-auto px-4 pb-2">
          {featured.map((u) => (
            <button key={u} onClick={() => onCreator(u)} className="flex w-[72px] shrink-0 flex-col items-center gap-1.5">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400 to-pink-500 text-xl font-bold">{u.slice(0, 1).toUpperCase()}</div>
              <span className="w-full truncate text-center text-[11px] text-white/70">@{u}</span>
            </button>
          ))}
        </div>
        <div className="px-4 pb-2 pt-5 text-[15px] font-semibold">按类型浏览</div>
        <div className="grid grid-cols-2 gap-3 px-4">
          {order.map((c) => (
            <button key={c.id} onClick={() => onCat(c.id)} className="relative flex h-20 items-center gap-3 overflow-hidden rounded-2xl bg-white/[0.07] px-4 text-left active:scale-[0.97]">
              <span className="text-3xl">{c.emoji}</span>
              <div>
                <div className="font-semibold">{c.zh}</div>
                {p.cats.includes(c.id) && <div className="text-[11px] text-rose-400">我喜欢</div>}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Saved({ onOpen }: { onOpen: OpenFn }) {
  const p = usePrefs();
  const [t, setT] = useState<"fav" | "like" | "later">("fav");
  const labels = { fav: "收藏", later: "稍后观看", like: "喜欢" };
  const list = (t === "fav" ? p.ttFavs : t === "later" ? p.ttLater : p.ttLikes).map(fromMini);
  return (
    <div className="flex h-full flex-col bg-black">
      <div className="safe-top flex justify-center gap-10 border-b border-white/10 pt-4 text-[15px] font-semibold">
        {(["fav", "later", "like"] as const).map((k) => (
          <button key={k} onClick={() => setT(k)} className={`relative pb-3 ${t === k ? "text-white" : "text-white/50"}`}>
            {labels[k]}
            {t === k && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-white" />}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.length === 0 ? <Empty icon={<Bookmark className="h-12 w-12" />} title={`「${labels[t]}」里还没有视频`} desc={t === "later" ? "播放时点右侧的更多，选择「加入稍后观看」。" : "刷到喜欢的视频，点右侧的爱心或书签即可保存到这里。"} /> : <VideoGrid videos={list} showLikes={t === "like"} onPick={(i) => onOpen(labels[t], list, i)} />}
      </div>
    </div>
  );
}

function Me({ onCreator, onCats, onSettings, onOpen, onExit }: { onCreator: (id: string) => void; onCats: () => void; onSettings: () => void; onOpen: OpenFn; onExit: () => void }) {
  const p = usePrefs();
  return (
    <div className="flex h-full flex-col overflow-y-auto bg-black">
      <div className="safe-top flex items-center justify-between px-3 pt-3">
        <button onClick={onExit} className="rounded-full p-2 active:bg-white/10">
          <ChevronLeft className="h-6 w-6" />
        </button>
        <div className="text-[16px] font-semibold">我的主页</div>
        <button onClick={onSettings} className="rounded-full p-2 active:bg-white/10">
          <Settings className="h-5 w-5" />
        </button>
      </div>
      <div className="flex flex-col items-center px-6 pb-5 pt-3">
        <div className="flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400 to-pink-500 text-4xl">😎</div>
        <div className="mt-3 text-lg font-bold">访客用户</div>
        <div className="text-xs text-white/40">无需登录 · 数据仅保存在本机</div>
        <div className="mt-4 flex gap-10 text-center">
          <div>
            <div className="text-lg font-bold">{p.ttFollows.length}</div>
            <div className="text-xs text-white/50">关注</div>
          </div>
          <div>
            <div className="text-lg font-bold">{p.ttLikes.length}</div>
            <div className="text-xs text-white/50">喜欢</div>
          </div>
          <div>
            <div className="text-lg font-bold">{p.ttFavs.length}</div>
            <div className="text-xs text-white/50">收藏</div>
          </div>
        </div>
      </div>

      <div className="mx-4 rounded-2xl bg-white/[0.07] p-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold">我喜欢的类型</div>
          <button onClick={onCats} className="text-xs text-rose-400">
            修改
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {p.cats.length === 0 && <span className="text-xs text-white/40">未选择，推荐全部类型</span>}
          {p.cats.map((id) => (
            <span key={id} className="rounded-full bg-white/10 px-3 py-1 text-xs">
              {catById(id)?.emoji} {catById(id)?.zh}
            </span>
          ))}
        </div>
      </div>

      <div className="px-4 pb-2 pt-5 text-[15px] font-semibold">我关注的创作者</div>
      {p.ttFollows.length === 0 ? (
        <div className="px-4 pb-6 text-sm text-white/40">还没有关注，去推荐里发现吧</div>
      ) : (
        <div className="flex gap-4 overflow-x-auto px-4 pb-6">
          {p.ttFollows.map((f) => (
            <button key={f.id} onClick={() => onCreator(f.id)} className="flex w-16 shrink-0 flex-col items-center gap-1">
              <Avatar src={f.avatar} name={f.id} size={56} />
              <span className="w-full truncate text-center text-[11px] text-white/70">{f.name}</span>
            </button>
          ))}
        </div>
      )}
      {p.ttLikes.length > 0 && (
        <>
          <div className="px-4 pb-2 text-[15px] font-semibold">最近喜欢</div>
          <VideoGrid videos={p.ttLikes.slice(0, 9).map(fromMini)} showLikes onPick={(i) => onOpen("我喜欢的", p.ttLikes.map(fromMini), i)} />
        </>
      )}
      <div className="h-6 shrink-0" />
    </div>
  );
}
