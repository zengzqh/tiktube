import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BadgeCheck,
  Bookmark,
  Check,
  ChevronLeft,
  Compass,
  Heart,
  Home,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  User,
  WifiOff,
} from "lucide-react";
import {
  toggleWebFollow,
  usePrefs,
  type WebMini,
} from "../lib/store";
import { CATS, catById } from "../lib/cats";
import { useCleanScreen } from "../lib/useCleanScreen";
import { positionOf } from "../lib/progress";
import { Channels } from "../components/Channels";
import { compact, formatClock } from "../lib/format";
import { goBack, useLayer } from "../lib/nav";
import { Avatar, CatSheet, Img, Spinner } from "../components/ui";
import { SettingsSheet } from "../components/SettingsSheet";
import { mergeVideos, SITE_NAME, type Channel, type ShortSite, type Video, type WebUser } from "./model";
import { browse, channelsFor, webCreator, webFollowingFeed, webHotSuggestions, webSearchVideos } from "./source";
import { ShortFeed } from "./ShortFeed";
import { WebSearchPage, WebTagPage, type OpenWebFeedFn } from "./ShortSearch";

type Tab = "home" | "discover" | "saved" | "me";
type Route =
  | { t: "creator"; name: string; id?: string }
  | { t: "feed"; title: string; videos: Video[]; start: number }
  | { t: "cat"; id: string }
  | { t: "tag"; name: string }
  | { t: "search"; q?: string };

const NAV_H = 56;

function ErrorBox({ site, onRetry, onSearch }: { site: ShortSite; onRetry: () => void; onSearch?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-8 text-center">
      <WifiOff className="h-10 w-10 text-white/40" />
      <div className="text-sm text-white/70">暂时无法从{SITE_NAME[site]}电脑网页版获取内容</div>
      <div className="text-xs text-white/40">网站可能要求登录、验证，或当前网络无法访问；也可在搜索中粘贴完整视频链接。</div>
      <div className="mt-1 flex items-center gap-2.5">
        <button type="button" onClick={onRetry} className="flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-sm font-medium text-black">
          <RefreshCw className="h-4 w-4" /> 重试
        </button>
        {onSearch && (
          <button type="button" onClick={onSearch} className="flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-sm font-medium text-white">
            <Search className="h-4 w-4" /> 去搜索
          </button>
        )}
      </div>
    </div>
  );
}

const fromMini = (m: WebMini): Video => ({
  id: m.id,
  author: m.author,
  authorId: m.authorId,
  title: m.title,
  cover: m.cover,
  duration: m.duration,
  cat: m.cat,
});

export function ShortApp({ site }: { site: ShortSite }) {
  const p = usePrefs();
  const [tab, setTab] = useState<Tab>("home");
  const [homeTab, setHomeTab] = useState("推荐");
  const [live, setLive] = useState<Channel[]>([]);
  const screen = useCleanScreen();
  const [stack, setStack] = useState<Route[]>([]);
  const [soundOn, setSoundOn] = useState(p.sound);
  const [catsOpen, setCatsOpen] = useState(false);
  const [settings, setSettings] = useState(false);

  const topicChannels = useMemo(
    () => channelsFor(site, live).filter((c) => c.name !== "推荐"),
    [site, live]
  );

  // —— 推荐 / 频道流 ——
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const job = useRef({ ctl: new AbortController(), busy: false, page: 1, cursor: undefined as string | undefined, end: false });

  const loadMore = useCallback(async () => {
    if (homeTab === "follow") return;
    const task = job.current;
    if (task.busy || task.end) return;
    task.busy = true;
    setLoading(true);
    setFailed(false);
    try {
      const selected = channelsFor(site, live).find((c) => c.name === homeTab) || { name: homeTab };
      const res = await browse(site, selected, "", task.page, task.ctl.signal, task.cursor, setLive);
      if (task !== job.current || task.ctl.signal.aborted) return;
      const hidden = new Set(p.webHidden[site] || []);
      const freshBatch = res.videos.filter((v) => !hidden.has(v.id));
      setVideos((old) => {
        const merged = mergeVideos(old, freshBatch).slice(0, 200);
        if (merged.length === old.length && res.videos.length === 0) task.end = true;
        return merged;
      });
      task.page++;
      task.cursor = res.cursor;
      task.end ||= res.cursor === "no_more" || task.page > 6;
    } catch {
      if (!task.ctl.signal.aborted) setFailed(true);
    } finally {
      task.busy = false;
      if (task === job.current) setLoading(false);
    }
  }, [site, homeTab, live, p.webHidden]);

  const resetAndLoad = useCallback(() => {
    job.current.ctl.abort();
    job.current = { ctl: new AbortController(), busy: false, page: 1, cursor: undefined, end: false };
    setVideos([]);
    setFailed(false);
    void loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site, homeTab]);

  useEffect(() => {
    if (homeTab === "follow") return;
    resetAndLoad();
    return () => job.current.ctl.abort();
  }, [homeTab, resetAndLoad]);

  // —— 关注流 ——
  const [followVideos, setFollowVideos] = useState<Video[]>([]);
  const [followLoading, setFollowLoading] = useState(false);
  const follows = p.webFollows[site] || [];
  const followKey = follows.map((f) => `${f.id}:${f.name}`).join(",");
  useEffect(() => {
    if (homeTab !== "follow" || !follows.length) {
      setFollowVideos([]);
      return;
    }
    const ctl = new AbortController();
    setFollowLoading(true);
    webFollowingFeed(site, follows, (partial) => {
      if (!ctl.signal.aborted) setFollowVideos(partial);
    }, ctl.signal)
      .then((all) => {
        if (!ctl.signal.aborted) setFollowVideos(all);
      })
      .finally(() => {
        if (!ctl.signal.aborted) setFollowLoading(false);
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site, homeTab, followKey]);

  const push = (r: Route) => setStack((s) => [...s, r]);
  const pop = () => setStack((s) => s.slice(0, -1));
  const openCreator = (name: string, id?: string) => push({ t: "creator", name, id });
  const openTag = (name: string) => push({ t: "tag", name });
  const openFeed: OpenWebFeedFn = (title, vs, start) => push({ t: "feed", title, videos: vs, start });
  const covered = stack.length > 0;
  const homeVideos = homeTab === "follow" ? followVideos : videos;
  const cleanHome = screen.clean && tab === "home" && !covered && homeVideos.length > 0 && (homeTab !== "follow" || follows.length > 0);
  const isTopicSelected = homeTab !== "推荐" && homeTab !== "follow";

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-black text-white">
      <div className="relative min-h-0 flex-1">
        {/* 首页 */}
        <div className={`absolute inset-0 ${tab === "home" ? "" : "hidden"}`}>
          {homeTab === "follow" && follows.length === 0 ? (
            <Empty icon={<User className="h-12 w-12" />} title="还没有关注任何人" desc="在推荐里点头像下的 + 即可关注创作者，这里会按最新发布排列他们的视频。" />
          ) : (
            <ShortFeed
              key={`${site}:${homeTab}`}
              site={site}
              {...screen}
              videos={homeVideos}
              active={tab === "home" && !covered}
              loading={homeTab === "follow" ? followLoading : loading}
              onNeedMore={homeTab === "follow" ? undefined : loadMore}
              onCreator={openCreator}
              onTag={openTag}
              soundOn={soundOn}
              setSoundOn={setSoundOn}
              empty={
                homeTab === "follow" ? (
                  <ErrorBox site={site} onRetry={() => setHomeTab("推荐")} />
                ) : !failed ? null : (
                  <ErrorBox site={site} onRetry={resetAndLoad} onSearch={() => push({ t: "search" })} />
                )
              }
            />
          )}

          {/* 顶部栏（完全对齐 TikTok App：返回 + 关注/推荐/频道▾ + 搜索） */}
          {!cleanHome && (
            <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between px-3 pt-2">
              <button type="button" onClick={goBack} className="pointer-events-auto rounded-full bg-black/30 p-2 backdrop-blur" aria-label="返回主页">
                <ChevronLeft className="h-5 w-5" />
              </button>
              <div className="pointer-events-auto flex items-center gap-5 text-[17px] font-semibold">
                <button
                  type="button"
                  onClick={() => setHomeTab("follow")}
                  className={`relative pb-1 drop-shadow ${homeTab === "follow" ? "text-white" : "text-white/60"}`}
                >
                  关注
                  {homeTab === "follow" && <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded bg-white" />}
                </button>
                <button
                  type="button"
                  onClick={() => (homeTab === "推荐" ? resetAndLoad() : setHomeTab("推荐"))}
                  className={`relative pb-1 drop-shadow ${homeTab === "推荐" ? "text-white" : "text-white/60"}`}
                >
                  推荐
                  {homeTab === "推荐" && <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded bg-white" />}
                </button>
                <div className={`relative ${isTopicSelected ? "text-white" : "text-white/80"}`}>
                  <Channels
                    compact
                    channels={topicChannels.map((c) => ({ id: c.name, name: c.name }))}
                    value={isTopicSelected ? homeTab : ""}
                    onSelect={setHomeTab}
                  />
                  {isTopicSelected && <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded bg-white" />}
                </div>
              </div>
              <button type="button" onClick={() => push({ t: "search" })} className="pointer-events-auto rounded-full bg-black/30 p-2 backdrop-blur" aria-label="搜索">
                <Search className="h-5 w-5" />
              </button>
            </div>
          )}
        </div>

        {tab === "discover" && (
          <Discover
            site={site}
            onCat={(id) => push({ t: "cat", id })}
            onSearch={(q) => push({ t: "search", q })}
          />
        )}
        {tab === "saved" && <Saved site={site} onOpen={openFeed} />}
        {tab === "me" && (
          <Me
            site={site}
            onCreator={openCreator}
            onCats={() => setCatsOpen(true)}
            onSettings={() => setSettings(true)}
            onOpen={openFeed}
            onExit={goBack}
          />
        )}

        {/* 覆盖页 */}
        {stack.map((r, i) => (
          <Overlay key={i} onClose={pop}>
            {r.t === "creator" && <Creator site={site} name={r.name} id={r.id} onOpen={openFeed} />}
            {r.t === "feed" && (
              <FeedPage
                site={site}
                {...screen}
                active={i === stack.length - 1}
                title={r.title}
                videos={r.videos}
                start={r.start}
                onCreator={openCreator}
                onTag={openTag}
                soundOn={soundOn}
                setSoundOn={setSoundOn}
              />
            )}
            {r.t === "cat" && <CatPage site={site} id={r.id} onOpen={openFeed} onCreator={openCreator} />}
            {r.t === "tag" && <WebTagPage site={site} name={r.name} onOpen={openFeed} />}
            {r.t === "search" && (
              <WebSearchPage site={site} initialQuery={r.q} onOpen={openFeed} onCreator={openCreator} onTag={openTag} />
            )}
          </Overlay>
        ))}
      </div>

      {/* 底部导航（TikTok App 5栏构式） */}
      {!cleanHome && !covered && (
        <nav className="safe-bottom z-30 flex shrink-0 items-center border-t border-white/10 bg-black" style={{ height: `calc(${NAV_H}px + env(safe-area-inset-bottom))` }}>
          <NavBtn on={tab === "home"} onClick={() => setTab("home")} icon={<Home className="h-6 w-6" />} label="首页" />
          <NavBtn on={tab === "discover"} onClick={() => setTab("discover")} icon={<Compass className="h-6 w-6" />} label="发现" />
          <button type="button" onClick={() => setCatsOpen(true)} className="flex flex-1 justify-center" aria-label="选择喜欢的类型">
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
        </nav>
      )}

      <CatSheet open={catsOpen} onClose={() => setCatsOpen(false)} />
      <SettingsSheet open={settings} onClose={() => setSettings(false)} />
    </div>
  );
}

function NavBtn({ on, onClick, icon, label }: { on: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button type="button" onClick={onClick} className={`flex flex-1 flex-col items-center gap-0.5 text-[10px] ${on ? "text-white" : "text-white/50"}`}>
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
      <button type="button" onClick={goBack} className="rounded-full p-2 active:bg-white/10" aria-label="返回">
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

function VideoGrid({
  site,
  videos,
  onPick,
  showLikes,
}: {
  site: ShortSite;
  videos: Video[];
  onPick: (i: number) => void;
  showLikes?: boolean;
}) {
  return (
    <div className="grid grid-cols-3 gap-[2px]">
      {videos.map((v, i) => (
        <button key={v.id} type="button" onClick={() => onPick(i)} className="relative aspect-[3/4] overflow-hidden bg-zinc-900">
          <Img src={v.cover} className="h-full w-full object-cover" />
          {!v.cover && <div className="absolute inset-x-2 top-1/4 line-clamp-3 text-sm">{v.title || `@${v.author || SITE_NAME[site]}`}</div>}
          {positionOf(`${site}:${v.id}`) > 0 && (
            <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[11px]">续播 {formatClock(positionOf(`${site}:${v.id}`))}</span>
          )}
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/70 to-transparent px-1.5 pb-1 pt-4 text-[12px] font-medium">
            {showLikes ? <Heart className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-white" />}
            {v.plays !== undefined ? compact(v.plays) : v.views || ""}
          </div>
        </button>
      ))}
    </div>
  );
}

function FeedPage({
  site,
  active,
  clean,
  setClean,
  title,
  videos,
  start,
  onCreator,
  onTag,
  soundOn,
  setSoundOn,
}: {
  site: ShortSite;
  active: boolean;
  clean: boolean;
  setClean: (clean: boolean) => void;
  title: string;
  videos: Video[];
  start: number;
  onCreator: (name: string, id?: string) => void;
  onTag: (name: string) => void;
  soundOn: boolean;
  setSoundOn: (b: boolean) => void;
}) {
  return (
    <div className="relative h-full">
      <ShortFeed
        site={site}
        active={active}
        clean={clean}
        setClean={setClean}
        videos={videos}
        startIndex={start}
        bottomInset={24}
        onCreator={onCreator}
        onTag={onTag}
        soundOn={soundOn}
        setSoundOn={setSoundOn}
      />
      {!clean && (
        <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center gap-2 px-2 pt-2">
          <button type="button" onClick={goBack} className="pointer-events-auto rounded-full bg-black/30 p-2 backdrop-blur" aria-label="返回">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="truncate text-sm font-medium drop-shadow">{title}</div>
        </div>
      )}
    </div>
  );
}

function Creator({ site, name, id, onOpen }: { site: ShortSite; name: string; id?: string; onOpen: OpenWebFeedFn }) {
  const p = usePrefs();
  const [data, setData] = useState<{ user: WebUser; videos: Video[] } | null>(null);
  const [err, setErr] = useState(false);
  const [n, setN] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    setErr(false);
    setData(null);
    webCreator(site, name, id, ctl.signal)
      .then((res) => {
        if (!ctl.signal.aborted) setData(res);
      })
      .catch(() => {
        if (!ctl.signal.aborted) setErr(true);
      });
    return () => ctl.abort();
  }, [site, name, id, n]);

  const followId = data?.user.id || id || name;
  const followName = data?.user.name || name;
  const followed = (p.webFollows[site] || []).some((f) => f.id === followId || f.name === followName);

  return (
    <div className="flex h-full flex-col bg-black">
      <TopBar title={`@${followName}`} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {err && (
          <div className="py-20">
            <ErrorBox site={site} onRetry={() => setN((x) => x + 1)} />
          </div>
        )}
        {!data && !err && <Spinner className="py-20" />}
        {data && (
          <>
            <div className="flex flex-col items-center px-6 pb-4 pt-2">
              <Avatar src={data.user.avatar} name={followName} size={92} />
              <div className="mt-3 flex items-center gap-1 text-lg font-bold">
                {data.user.name}
                {data.user.verified && <BadgeCheck className="h-4.5 w-4.5 fill-sky-400 text-black" />}
              </div>
              <div className="text-sm text-white/60">
                {data.user.handle ? `@${data.user.handle}` : `${SITE_NAME[site]}创作者`}
              </div>
              <div className="mt-3 flex gap-8 text-center">
                <div>
                  <div className="text-lg font-bold">{data.user.followers !== undefined ? compact(data.user.followers) : "-"}</div>
                  <div className="text-xs text-white/50">粉丝</div>
                </div>
                <div>
                  <div className="text-lg font-bold">{data.user.likes !== undefined ? compact(data.user.likes) : "-"}</div>
                  <div className="text-xs text-white/50">获赞</div>
                </div>
                <div>
                  <div className="text-lg font-bold">{data.videos.length}</div>
                  <div className="text-xs text-white/50">作品</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleWebFollow(site, { id: followId, name: followName, avatar: data.user.avatar })}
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
            {data.videos.length === 0 ? (
              <div className="px-8 py-12 text-center text-sm text-white/45">暂未获取到该作者的公开视频列表</div>
            ) : (
              <VideoGrid site={site} videos={data.videos} onPick={(i) => onOpen(`@${followName}`, data.videos, i)} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function CatPage({
  site,
  id,
  onOpen,
  onCreator,
}: {
  site: ShortSite;
  id: string;
  onOpen: OpenWebFeedFn;
  onCreator: (name: string, id?: string) => void;
}) {
  const cat = catById(id)!;
  const [videos, setVideos] = useState<Video[] | null>(null);
  const [users, setUsers] = useState<WebUser[]>([]);

  useEffect(() => {
    const ctl = new AbortController();
    setVideos(null);
    setUsers([]);
    webSearchVideos(site, cat.zh, { page: 1, signal: ctl.signal })
      .then((res) => {
        if (ctl.signal.aborted) return;
        setVideos(res.videos.map((v) => ({ ...v, cat: cat.id })));
        setUsers(res.users.slice(0, 12));
      })
      .catch(() => {
        if (!ctl.signal.aborted) setVideos([]);
      });
    return () => ctl.abort();
  }, [site, cat]);

  return (
    <div className="flex h-full flex-col">
      <TopBar title={`${cat.emoji} ${cat.zh}`} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!videos ? (
          <Spinner className="py-20" />
        ) : videos.length === 0 ? (
          <Empty icon={<Compass className="h-12 w-12" />} title={`暂未获取到「${cat.zh}」视频`} desc="请检查网络，或通过搜索查找更多公开内容。" />
        ) : (
          <>
            {users.length > 0 && (
              <div className="flex gap-4 overflow-x-auto px-4 pb-4">
                {users.map((u) => (
                  <button key={u.id || u.name} type="button" onClick={() => onCreator(u.name, u.id)} className="flex w-16 shrink-0 flex-col items-center gap-1">
                    <Avatar src={u.avatar} name={u.name} size={56} />
                    <span className="w-full truncate text-center text-[11px] text-white/70">{u.name}</span>
                  </button>
                ))}
              </div>
            )}
            <VideoGrid site={site} videos={videos} onPick={(i) => onOpen(cat.zh, videos, i)} />
          </>
        )}
      </div>
    </div>
  );
}

function Discover({ site, onCat, onSearch }: { site: ShortSite; onCat: (id: string) => void; onSearch: (q?: string) => void }) {
  const p = usePrefs();
  const order = useMemo(() => {
    const liked = CATS.filter((c) => p.cats.includes(c.id));
    const rest = CATS.filter((c) => !p.cats.includes(c.id));
    return [...liked, ...rest];
  }, [p.cats]);
  const hot = useMemo(() => webHotSuggestions(site, p.cats).slice(0, 10), [site, p.cats]);

  return (
    <div className="flex h-full flex-col bg-black">
      <div className="safe-top px-4 pt-3">
        <button
          type="button"
          onClick={() => onSearch()}
          className="flex w-full items-center gap-2 rounded-full bg-white/10 px-4 py-2.5 text-left text-sm text-white/50"
        >
          <Search className="h-4 w-4" /> 搜索{SITE_NAME[site]}视频、用户或 #话题
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        <div className="px-4 pb-2 pt-5 text-[15px] font-semibold">热门搜索</div>
        <div className="flex flex-wrap gap-2 px-4 pb-2">
          {hot.map((h) => (
            <button
              key={h.q}
              type="button"
              onClick={() => onSearch(h.q)}
              className="flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-xs text-white/85 active:bg-white/15"
            >
              <span>{h.q}</span>
              {h.tag && (
                <span className={`rounded px-1 text-[10px] font-bold ${h.tag === "热" ? "text-[#fe2c55]" : h.tag === "新" ? "text-cyan-300" : "text-amber-300"}`}>
                  {h.tag}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="px-4 pb-2 pt-5 text-[15px] font-semibold">按类型浏览</div>
        <div className="grid grid-cols-2 gap-3 px-4">
          {order.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onCat(c.id)}
              className="relative flex h-20 items-center gap-3 overflow-hidden rounded-2xl bg-white/[0.07] px-4 text-left active:scale-[0.97]"
            >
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

function Saved({ site, onOpen }: { site: ShortSite; onOpen: OpenWebFeedFn }) {
  const p = usePrefs();
  const [t, setT] = useState<"fav" | "later" | "like">("fav");
  const labels = { fav: "收藏", later: "稍后观看", like: "喜欢" };
  const list = (
    t === "fav"
      ? p.webSaved[site].filter((v) => v.favorite)
      : t === "later"
        ? p.webSaved[site].filter((v) => v.later)
        : p.webLikes[site] || []
  ).map(fromMini);

  return (
    <div className="flex h-full flex-col bg-black">
      <div className="safe-top flex justify-center gap-10 border-b border-white/10 pt-4 text-[15px] font-semibold">
        {(["fav", "later", "like"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setT(k)} className={`relative pb-3 ${t === k ? "text-white" : "text-white/50"}`}>
            {labels[k]}
            {t === k && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-white" />}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.length === 0 ? (
          <Empty
            icon={<Bookmark className="h-12 w-12" />}
            title={`「${labels[t]}」里还没有视频`}
            desc={t === "later" ? "播放时点右侧的更多，选择「加入稍后观看」。" : "刷到喜欢的视频，点右侧的爱心或书签即可保存到这里。"}
          />
        ) : (
          <VideoGrid site={site} videos={list} showLikes={t === "like"} onPick={(i) => onOpen(labels[t], list, i)} />
        )}
      </div>
    </div>
  );
}

function Me({
  site,
  onCreator,
  onCats,
  onSettings,
  onOpen,
  onExit,
}: {
  site: ShortSite;
  onCreator: (name: string, id?: string) => void;
  onCats: () => void;
  onSettings: () => void;
  onOpen: OpenWebFeedFn;
  onExit: () => void;
}) {
  const p = usePrefs();
  const follows = p.webFollows[site] || [];
  const likes = p.webLikes[site] || [];
  const favCount = p.webSaved[site].filter((v) => v.favorite).length;

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-black">
      <div className="safe-top flex items-center justify-between px-3 pt-3">
        <button type="button" onClick={onExit} className="rounded-full p-2 active:bg-white/10" aria-label="返回主页">
          <ChevronLeft className="h-6 w-6" />
        </button>
        <div className="text-[16px] font-semibold">我的主页 · {SITE_NAME[site]}</div>
        <button type="button" onClick={onSettings} className="rounded-full p-2 active:bg-white/10" aria-label="设置">
          <Settings className="h-5 w-5" />
        </button>
      </div>
      <div className="flex flex-col items-center px-6 pb-5 pt-3">
        <div className={`flex h-24 w-24 items-center justify-center rounded-full text-4xl ${site === "kuaishou" ? "bg-gradient-to-br from-orange-400 to-rose-500" : "bg-gradient-to-br from-cyan-400 to-pink-500"}`}>
          😎
        </div>
        <div className="mt-3 text-lg font-bold">访客用户</div>
        <div className="text-xs text-white/40">无需登录 · {SITE_NAME[site]}本机记录</div>
        <div className="mt-4 flex gap-10 text-center">
          <div>
            <div className="text-lg font-bold">{follows.length}</div>
            <div className="text-xs text-white/50">关注</div>
          </div>
          <div>
            <div className="text-lg font-bold">{likes.length}</div>
            <div className="text-xs text-white/50">喜欢</div>
          </div>
          <div>
            <div className="text-lg font-bold">{favCount}</div>
            <div className="text-xs text-white/50">收藏</div>
          </div>
        </div>
      </div>

      <div className="mx-4 rounded-2xl bg-white/[0.07] p-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold">我喜欢的类型</div>
          <button type="button" onClick={onCats} className="text-xs text-rose-400">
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
      {follows.length === 0 ? (
        <div className="px-4 pb-6 text-sm text-white/40">还没有关注，去推荐里发现吧</div>
      ) : (
        <div className="flex gap-4 overflow-x-auto px-4 pb-6">
          {follows.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => onCreator(f.name, f.id !== f.name ? f.id : undefined)}
              className="flex w-16 shrink-0 flex-col items-center gap-1"
            >
              <Avatar src={f.avatar} name={f.name} size={56} />
              <span className="w-full truncate text-center text-[11px] text-white/70">{f.name}</span>
            </button>
          ))}
        </div>
      )}
      {likes.length > 0 && (
        <>
          <div className="px-4 pb-2 text-[15px] font-semibold">最近喜欢</div>
          <VideoGrid site={site} videos={likes.slice(0, 9).map(fromMini)} showLikes onPick={(i) => onOpen("我喜欢的", likes.map(fromMini), i)} />
        </>
      )}
      <div className="h-6 shrink-0" />
    </div>
  );
}
