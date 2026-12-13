import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  ChevronLeft,
  Feather,
  MonitorSmartphone,
  Play,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Tv,
} from "lucide-react";
import { CatSheet, Img, Spinner } from "../components/ui";
import { SettingsSheet } from "../components/SettingsSheet";
import { catById } from "../lib/cats";
import { compact, formatClock } from "../lib/format";
import { setRootBackHandler } from "../lib/nav";
import { positionOf } from "../lib/progress";
import { usePrefs, type TTMini, type WebMini, type YTMini } from "../lib/store";
import { prefetchVideoStreams, TTFeed, warmTikTok, type TTVideo } from "../lib/tiktok";
import { applyVlessToNative } from "../lib/vless";
import {
  ytMore,
  ytSearch,
  ytThumb,
  ytTopic,
  ytTopics,
  type YTTopic,
  type YTVideo,
} from "../lib/youtube";
import { mergeVideos, SITE_NAME, type Channel, type Site, type Video } from "../web/model";
import { browse, channelsFor, formatWebDuration, prefetchWebStreams } from "../web/source";
import { focusElement, focusFirstInScope, useTvKeys, useTvNavigation } from "./focus";
import { TvBiliPlayer, TvShortPlayer, TvYtPlayer, type TvShortEntry } from "./TvPlayers";
import { TvProxyModal } from "./TvProxyModal";
import { TvSearch, type TvPlatform } from "./TvSearch";

type TvNav = TvPlatform | "search" | "library";

const NAV_ITEMS: { id: TvNav; label: string; sub: string; accent: string }[] = [
  { id: "yt", label: "YouTube", sub: "长视频精选", accent: "text-red-400" },
  { id: "tt", label: "TikTok", sub: "全球短视频", accent: "text-cyan-300" },
  { id: "douyin", label: "抖音", sub: "热门短视频", accent: "text-cyan-300" },
  { id: "kuaishou", label: "快手", sub: "精选短视频", accent: "text-orange-400" },
  { id: "bili", label: "bilibili", sub: "长视频 / 番剧", accent: "text-pink-400" },
  { id: "search", label: "全网搜索", sub: "五平台直搜", accent: "text-rose-400" },
  { id: "library", label: "我的片库", sub: "点赞 · 收藏 · 续播", accent: "text-emerald-300" },
];

export function TvApp({
  onExitTv,
  showExit = true,
}: {
  onExitTv?: () => void;
  showExit?: boolean;
}) {
  useTvNavigation(true);
  const p = usePrefs();

  const [nav, setNav] = useState<TvNav>("yt");
  const [navCollapsed, setNavCollapsed] = useState(false);
  const asideRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [lastPlatform, setLastPlatform] = useState<TvPlatform>("yt");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [catsOpen, setCatsOpen] = useState(false);
  const [proxyOpen, setProxyOpen] = useState(false);

  const revealNav = useCallback(() => {
    setNavCollapsed(false);
    window.setTimeout(() => {
      const target = asideRef.current?.querySelector<HTMLElement>("[data-tv-nav-active]") ||
        asideRef.current?.querySelector<HTMLElement>("button");
      if (target) focusElement(target);
      else focusFirstInScope();
    }, 30);
  }, []);

  const activeVlessNode = useMemo(
    () => p.vlessNodes.find((n) => n.id === p.vlessActiveId),
    [p.vlessNodes, p.vlessActiveId]
  );

  useEffect(() => {
    applyVlessToNative(p.vlessEnabled, activeVlessNode);
  }, [p.vlessEnabled, activeVlessNode]);

  // Active players
  const [playingYt, setPlayingYt] = useState<YTVideo | null>(null);
  const [playingBili, setPlayingBili] = useState<Video | null>(null);
  const [playingShort, setPlayingShort] = useState<{ entries: TvShortEntry[]; index: number } | null>(null);

  const hasOverlayOpen = Boolean(playingYt || playingBili || playingShort || settingsOpen || catsOpen || proxyOpen);
  const [exitHint, setExitHint] = useState(false);
  const lastBackAt = useRef(0);
  const cardPrefetchTimer = useRef<number | undefined>(undefined);

  const scheduleCardPrefetch = useCallback((task: () => void) => {
    if (cardPrefetchTimer.current) window.clearTimeout(cardPrefetchTimer.current);
    cardPrefetchTimer.current = window.setTimeout(task, 140);
  }, []);

  useEffect(() => {
    return () => {
      if (cardPrefetchTimer.current) window.clearTimeout(cardPrefetchTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!exitHint) return;
    const t = window.setTimeout(() => setExitHint(false), 2200);
    return () => window.clearTimeout(t);
  }, [exitHint]);

  useEffect(() => {
    setRootBackHandler(() => {
      if (hasOverlayOpen) return false;
      if (nav === "search" || nav === "library") {
        setNav(lastPlatform);
        revealNav();
        return true;
      }
      if (navCollapsed) {
        revealNav();
        return true;
      }
      const now = Date.now();
      if (now - lastBackAt.current < 2200) {
        return false;
      }
      lastBackAt.current = now;
      setExitHint(true);
      return true;
    });
    return () => setRootBackHandler(null);
  }, [hasOverlayOpen, nav, lastPlatform, navCollapsed, revealNav]);

  useEffect(() => {
    const onLeftEdge = () => {
      if (hasOverlayOpen) return;
      revealNav();
    };
    window.addEventListener("lite-tv-left-edge", onLeftEdge);
    return () => window.removeEventListener("lite-tv-left-edge", onLeftEdge);
  }, [hasOverlayOpen, revealNav]);

  useTvKeys((act) => {
    if (act !== "menu" || hasOverlayOpen) return;
    if (navCollapsed) {
      revealNav();
    } else {
      setNavCollapsed(true);
      window.setTimeout(() => {
        const firstMain = mainRef.current?.querySelector<HTMLElement>("button:not([disabled]),a[href],input:not([disabled])");
        if (firstMain) focusElement(firstMain);
      }, 30);
    }
  });

  // YouTube TV home feed
  const [ytTopicList, setYtTopicList] = useState<YTTopic[]>([]);
  const [ytActiveTopic, setYtActiveTopic] = useState<string>("推荐");
  const [ytVideos, setYtVideos] = useState<YTVideo[]>([]);
  const [ytToken, setYtToken] = useState<string | undefined>();
  const [ytLoading, setYtLoading] = useState(false);

  // TikTok TV home feed
  const ttFeedRef = useRef<TTFeed | null>(null);
  const [ttVideos, setTtVideos] = useState<TTVideo[]>([]);
  const [ttLoading, setTtLoading] = useState(false);

  // Web platforms (douyin / kuaishou / bili)
  const [webChannel, setWebChannel] = useState<Record<Site, string>>({
    douyin: "推荐",
    kuaishou: "推荐",
    bili: "推荐",
  });
  const [webLiveChannels, setWebLiveChannels] = useState<Record<Site, Channel[]>>({
    douyin: [],
    kuaishou: [],
    bili: [],
  });
  const [webVideos, setWebVideos] = useState<Record<Site, Video[]>>({
    douyin: [],
    kuaishou: [],
    bili: [],
  });
  const [webLoading, setWebLoading] = useState<Record<Site, boolean>>({
    douyin: false,
    kuaishou: false,
    bili: false,
  });
  const webPageRef = useRef<Record<Site, { page: number; cursor?: string; end: boolean }>>({
    douyin: { page: 1, end: false },
    kuaishou: { page: 1, end: false },
    bili: { page: 1, end: false },
  });

  // Library filter
  const [libTab, setLibTab] = useState<"yt" | "tt" | "douyin" | "kuaishou" | "bili">("yt");

  useEffect(() => {
    warmTikTok();
  }, []);

  const loadYt = useCallback(async (topicName: string, topicObj?: YTTopic) => {
    setYtLoading(true);
    setYtActiveTopic(topicName);
    setYtVideos([]);
    setYtToken(undefined);
    try {
      if (topicObj) {
        const res = await ytTopic(topicObj);
        setYtVideos(res.videos);
        setYtToken(res.token);
      } else {
        const preferredCat = p.cats[0] ? catById(p.cats[0])?.yt[0] : undefined;
        const q = preferredCat || "4K 纪录片 音乐 风景";
        const [topics, page] = await Promise.all([
          ytTopics().catch(() => [] as YTTopic[]),
          ytSearch(q),
        ]);
        if (topics.length) setYtTopicList(topics.slice(0, 12));
        setYtVideos(page.videos);
        setYtToken(page.token);
      }
    } catch {
      // keep clean empty/retry state
    } finally {
      setYtLoading(false);
    }
  }, [p.cats]);

  const loadMoreYt = async () => {
    if (!ytToken || ytLoading) return;
    setYtLoading(true);
    try {
      const more = await ytMore(ytToken, ytActiveTopic !== "推荐");
      setYtVideos((old) => {
        const seen = new Set(old.map((x) => x.id));
        return [...old, ...more.videos.filter((x) => !seen.has(x.id))];
      });
      setYtToken(more.token);
    } catch {
      // ignore
    } finally {
      setYtLoading(false);
    }
  };

  const loadTt = useCallback(async (reset = false) => {
    if (!ttFeedRef.current || reset) {
      ttFeedRef.current = new TTFeed(p.ttHidden);
      if (reset) setTtVideos([]);
    }
    setTtLoading(true);
    try {
      const more = await ttFeedRef.current.more(4, (fast) => {
        prefetchVideoStreams(fast, 3);
        setTtVideos((old) => {
          const seen = new Set(old.map((v) => v.id));
          return [...old, ...fast.filter((v) => !seen.has(v.id))];
        });
      });
      prefetchVideoStreams(more, 3);
      setTtVideos((old) => {
        const seen = new Set(old.map((v) => v.id));
        return [...old, ...more.filter((v) => !seen.has(v.id))];
      });
    } catch {
      // ignore
    } finally {
      setTtLoading(false);
    }
  }, [p.ttHidden]);

  const loadWeb = useCallback(async (site: Site, channelName: string, reset = false) => {
    const state = webPageRef.current[site];
    if (reset) {
      state.page = 1;
      state.cursor = undefined;
      state.end = false;
      setWebVideos((prev) => ({ ...prev, [site]: [] }));
    }
    if (state.end) return;
    setWebLoading((prev) => ({ ...prev, [site]: true }));
    const ctl = new AbortController();
    try {
      const opts = channelsFor(site, webLiveChannels[site]);
      const chosen = opts.find((c) => c.name === channelName) || { name: channelName };
      const page = await browse(site, chosen, "", state.page, ctl.signal, state.cursor, (live) => {
        setWebLiveChannels((prev) => ({ ...prev, [site]: live }));
      });
      setWebVideos((prev) => ({
        ...prev,
        [site]: mergeVideos(prev[site], page.videos).slice(0, 120),
      }));
      prefetchWebStreams(site, page.videos, 2);
      state.page += 1;
      state.cursor = page.cursor;
      if (page.cursor === "no_more" || !page.videos.length) state.end = true;
    } catch {
      // ignore
    } finally {
      setWebLoading((prev) => ({ ...prev, [site]: false }));
    }
  }, [webLiveChannels]);

  // Lazy load active platform on tab switch
  useEffect(() => {
    if (nav === "yt" && ytVideos.length === 0 && !ytLoading) {
      void loadYt("推荐");
    } else if (nav === "tt" && ttVideos.length === 0 && !ttLoading) {
      void loadTt(false);
    } else if ((nav === "douyin" || nav === "kuaishou" || nav === "bili") && webVideos[nav].length === 0 && !webLoading[nav]) {
      void loadWeb(nav, webChannel[nav], false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav]);

  const selectNav = (id: TvNav) => {
    setNav(id);
    if (id !== "search" && id !== "library") setLastPlatform(id);
  };

  const currentWebSite: Site | null =
    nav === "douyin" || nav === "kuaishou" || nav === "bili" ? nav : null;

  const webOptions = useMemo(() => {
    if (!currentWebSite) return [];
    return channelsFor(currentWebSite, webLiveChannels[currentWebSite]);
  }, [currentWebSite, webLiveChannels]);

  return (
    <div className="fixed inset-0 flex overflow-hidden bg-[#0a0b0e] text-white" data-tv-scope="root">
      {/* Left TV Navigation Rail (auto-hides when focus moves right into content) */}
      <aside
        ref={asideRef}
        className={
          navCollapsed
            ? "hidden"
            : "flex w-60 shrink-0 flex-col border-r border-white/10 bg-[#11131a] p-5"
        }
      >
        <div className="flex items-center gap-3 px-2 pb-6">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-orange-400 shadow-lg">
            <Feather className="h-6 w-6 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-lg font-extrabold tracking-tight">
              轻看 TV
              <Tv className="h-4 w-4 text-rose-400" />
            </div>
            <div className="text-xs text-white/45">遥控器大屏版</div>
          </div>
        </div>

        <nav className="flex-1 space-y-2 overflow-y-auto pr-1 no-scrollbar">
          {NAV_ITEMS.map((item, idx) => {
            const active = nav === item.id;
            return (
              <button
                key={item.id}
                data-tv-autofocus={idx === 0 ? "" : undefined}
                data-tv-nav-active={active ? "" : undefined}
                onClick={() => selectNav(item.id)}
                className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-left transition ${
                  active ? "bg-white text-black shadow-lg" : "bg-white/[0.04] text-white/80 hover:bg-white/10"
                }`}
              >
                <div>
                  <div className={`text-base font-bold ${active ? "text-black" : item.accent}`}>{item.label}</div>
                  <div className={`text-xs ${active ? "text-black/65" : "text-white/45"}`}>{item.sub}</div>
                </div>
                {item.id === "search" && <Search className="h-5 w-5" />}
                {item.id === "library" && <Bookmark className="h-5 w-5" />}
              </button>
            );
          })}
        </nav>

        <div className="mt-4 space-y-2 border-t border-white/10 pt-4">
          <button
            onClick={() => setProxyOpen(true)}
            className={`flex w-full items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-sm font-medium ${
              p.vlessEnabled && activeVlessNode
                ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40"
                : "bg-white/[0.06] text-white/85"
            }`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Shield className="h-4 w-4 shrink-0 text-cyan-300" />
              <span className="truncate">
                {p.vlessEnabled && activeVlessNode ? activeVlessNode.name : "VLESS 代理"}
              </span>
            </span>
            <QrCode className="h-4 w-4 shrink-0 opacity-75" />
          </button>
          <button
            onClick={() => setCatsOpen(true)}
            className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-2.5 text-sm font-medium text-white/85"
          >
            <Sparkles className="h-4 w-4 text-rose-400" />
            偏好类型 ({p.cats.length || "全部"})
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-2.5 text-sm font-medium text-white/85"
          >
            <Settings className="h-4 w-4 text-white/70" />
            系统设置
          </button>
          {showExit && onExitTv && (
            <button
              onClick={onExitTv}
              className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-2.5 text-sm font-medium text-cyan-300"
            >
              <MonitorSmartphone className="h-4 w-4" />
              切回手机版
            </button>
          )}
        </div>
      </aside>

      {/* Main 10-foot Stage */}
      <main
        ref={mainRef}
        onFocusCapture={(e) => {
          if (!(e.target as HTMLElement)?.hasAttribute?.("data-tv-nav-reveal")) {
            setNavCollapsed(true);
          }
        }}
        className="min-w-0 flex-1 overflow-y-auto px-8 py-6"
      >
        {/* Top bar */}
        <header className="mb-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {navCollapsed && (
              <button
                data-tv-nav-reveal=""
                onClick={revealNav}
                className="flex items-center gap-1 rounded-2xl bg-white/10 px-3.5 py-2.5 text-sm font-semibold text-white/90"
              >
                <ChevronLeft className="h-4 w-4" /> 导航
              </button>
            )}
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight">
                {NAV_ITEMS.find((x) => x.id === nav)?.label}
              </h1>
              <p className="mt-0.5 text-sm text-white/50">
                {navCollapsed ? "按左键返回左侧导航 · OK 播放/确认 · 返回键退出" : "向右移动进入内容并自动隐藏左侧栏 · OK 确认"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setProxyOpen(true)}
              className={`flex items-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-semibold ${
                p.vlessEnabled && activeVlessNode
                  ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40"
                  : "bg-white/10 text-white"
              }`}
            >
              <QrCode className="h-4 w-4" />
              {p.vlessEnabled && activeVlessNode ? `代理: ${activeVlessNode.name}` : "扫码推订阅 / VLESS"}
            </button>
            {nav !== "search" && (
              <button
                onClick={() => setNav("search")}
                className="flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 text-sm font-semibold"
              >
                <Search className="h-4 w-4" /> 搜索
              </button>
            )}
            {nav === "yt" && (
              <button
                onClick={() => void loadYt(ytActiveTopic)}
                className="flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 text-sm font-semibold"
              >
                <RefreshCw className="h-4 w-4" /> 刷新
              </button>
            )}
            {nav === "tt" && (
              <button
                onClick={() => void loadTt(true)}
                className="flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 text-sm font-semibold"
              >
                <RefreshCw className="h-4 w-4" /> 换一批
              </button>
            )}
            {currentWebSite && (
              <button
                onClick={() => void loadWeb(currentWebSite, webChannel[currentWebSite], true)}
                className="flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 text-sm font-semibold"
              >
                <RefreshCw className="h-4 w-4" /> 刷新
              </button>
            )}
          </div>
        </header>

        {/* YouTube Feed */}
        {nav === "yt" && (
          <div className="space-y-6 pb-10">
            <div className="flex flex-wrap gap-2.5">
              <button
                onClick={() => void loadYt("推荐")}
                className={`rounded-full px-5 py-2 text-sm font-semibold ${
                  ytActiveTopic === "推荐" ? "bg-white text-black" : "bg-white/10 text-white/80"
                }`}
              >
                推荐精选
              </button>
              {ytTopicList.map((t) => (
                <button
                  key={t.name}
                  onClick={() => void loadYt(t.name, t)}
                  className={`rounded-full px-5 py-2 text-sm font-semibold ${
                    ytActiveTopic === t.name ? "bg-white text-black" : "bg-white/10 text-white/80"
                  }`}
                >
                  {t.name}
                </button>
              ))}
            </div>

            {ytLoading && ytVideos.length === 0 ? (
              <div className="flex h-64 items-center justify-center"><Spinner /></div>
            ) : ytVideos.length === 0 ? (
              <div className="rounded-3xl bg-white/5 p-10 text-center">
                <p className="text-lg text-white/75">暂未加载到 YouTube 公开视频</p>
                <button onClick={() => void loadYt("推荐")} className="mt-4 rounded-2xl bg-rose-500 px-6 py-3 font-semibold">
                  重新加载
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-5 lg:grid-cols-3 xl:grid-cols-4">
                  {ytVideos.map((v) => {
                    const pos = positionOf(`yt:${v.id}`);
                    return (
                      <button
                        key={v.id}
                        data-tv-card=""
                        onClick={() => setPlayingYt(v)}
                        className="overflow-hidden rounded-2xl bg-white/[0.06] text-left ring-1 ring-white/10"
                      >
                        <div className="relative aspect-video bg-zinc-900">
                          <Img src={ytThumb(v.id)} className="h-full w-full object-cover" />
                          {v.dur && (
                            <span className="absolute bottom-2 right-2 rounded bg-black/80 px-2 py-0.5 text-xs font-medium">
                              {v.dur}
                            </span>
                          )}
                          {pos > 0 && (
                            <span className="absolute bottom-2 left-2 rounded bg-rose-600/90 px-2 py-0.5 text-xs">
                              续播 {formatClock(pos)}
                            </span>
                          )}
                        </div>
                        <div className="p-3.5">
                          <div className="line-clamp-2 text-base font-semibold leading-snug">{v.title}</div>
                          <div className="mt-2 truncate text-sm text-white/55">
                            {v.channel} {v.views ? `· ${v.views}` : ""}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {ytToken && (
                  <div className="flex justify-center pt-2">
                    <button
                      onClick={() => void loadMoreYt()}
                      disabled={ytLoading}
                      className="rounded-2xl bg-white/15 px-8 py-3 text-base font-semibold disabled:opacity-50"
                    >
                      {ytLoading ? "加载中..." : "加载更多视频"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TikTok Feed */}
        {nav === "tt" && (
          <div className="space-y-6 pb-10">
            {ttLoading && ttVideos.length === 0 ? (
              <div className="flex h-64 items-center justify-center"><Spinner /></div>
            ) : ttVideos.length === 0 ? (
              <div className="rounded-3xl bg-white/5 p-10 text-center">
                <p className="text-lg text-white/75">暂未拉取到 TikTok 短视频</p>
                <button onClick={() => void loadTt(true)} className="mt-4 rounded-2xl bg-rose-500 px-6 py-3 font-semibold">
                  重新加载
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-5 lg:grid-cols-4 xl:grid-cols-5">
                  {ttVideos.map((v, i) => (
                    <button
                      key={v.id}
                      data-tv-card=""
                      onFocus={() => scheduleCardPrefetch(() => prefetchVideoStreams([v], 1))}
                      onClick={() =>
                        setPlayingShort({
                          entries: ttVideos.map((item) => ({ site: "tt" as const, video: item })),
                          index: i,
                        })
                      }
                      className="overflow-hidden rounded-2xl bg-white/[0.06] text-left ring-1 ring-white/10"
                    >
                      <div className="relative aspect-[9/14] bg-zinc-900">
                        <Img src={v.cover} className="h-full w-full object-cover" />
                        <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-xs">
                          <Play className="h-3 w-3 fill-white" /> {compact(v.likes || v.plays || 0)}
                        </div>
                      </div>
                      <div className="p-3">
                        <div className="line-clamp-2 text-sm font-medium">{v.desc || v.id}</div>
                        <div className="mt-1 truncate text-xs text-white/55">@{v.author}</div>
                      </div>
                    </button>
                  ))}
                </div>
                <div className="flex justify-center pt-2">
                  <button
                    onClick={() => void loadTt(false)}
                    disabled={ttLoading}
                    className="rounded-2xl bg-white/15 px-8 py-3 text-base font-semibold disabled:opacity-50"
                  >
                    {ttLoading ? "加载中..." : "加载更多短视频"}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Douyin / Kuaishou / Bilibili */}
        {currentWebSite && (
          <div className="space-y-6 pb-10">
            <div className="flex flex-wrap gap-2.5">
              {webOptions.map((c) => (
                <button
                  key={c.name}
                  onClick={() => {
                    setWebChannel((prev) => ({ ...prev, [currentWebSite]: c.name }));
                    void loadWeb(currentWebSite, c.name, true);
                  }}
                  className={`rounded-full px-5 py-2 text-sm font-semibold ${
                    webChannel[currentWebSite] === c.name ? "bg-white text-black" : "bg-white/10 text-white/80"
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>

            {webLoading[currentWebSite] && webVideos[currentWebSite].length === 0 ? (
              <div className="flex h-64 items-center justify-center"><Spinner /></div>
            ) : webVideos[currentWebSite].length === 0 ? (
              <div className="rounded-3xl bg-white/5 p-10 text-center">
                <p className="text-lg text-white/75">暂未拉取到 {SITE_NAME[currentWebSite]} 视频</p>
                <button
                  onClick={() => void loadWeb(currentWebSite, webChannel[currentWebSite], true)}
                  className="mt-4 rounded-2xl bg-rose-500 px-6 py-3 font-semibold"
                >
                  重新加载
                </button>
              </div>
            ) : (
              <>
                <div
                  className={`grid gap-5 ${
                    currentWebSite === "bili"
                      ? "grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
                      : "grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
                  }`}
                >
                  {webVideos[currentWebSite].map((v, i) => {
                    const pos = positionOf(`${currentWebSite}:${v.id}`);
                    return (
                      <button
                        key={v.id}
                        data-tv-card=""
                        onFocus={() => scheduleCardPrefetch(() => prefetchWebStreams(currentWebSite, [v], 1))}
                        onClick={() => {
                          if (currentWebSite === "bili") setPlayingBili(v);
                          else {
                            setPlayingShort({
                              entries: webVideos[currentWebSite].map((item) => ({ site: currentWebSite, video: item })),
                              index: i,
                            });
                          }
                        }}
                        className="overflow-hidden rounded-2xl bg-white/[0.06] text-left ring-1 ring-white/10"
                      >
                        <div className={`relative bg-zinc-900 ${currentWebSite === "bili" ? "aspect-video" : "aspect-[9/14]"}`}>
                          <Img src={v.cover} className="h-full w-full object-cover" />
                          {v.duration && v.duration > 0 && (
                            <span className="absolute bottom-2 right-2 rounded bg-black/80 px-2 py-0.5 text-xs">
                              {formatWebDuration(v.duration)}
                            </span>
                          )}
                          {pos > 0 && (
                            <span className="absolute bottom-2 left-2 rounded bg-rose-600/90 px-2 py-0.5 text-xs">
                              续播 {formatClock(pos)}
                            </span>
                          )}
                        </div>
                        <div className="p-3">
                          <div className="line-clamp-2 text-sm font-medium">{v.title || v.id}</div>
                          <div className="mt-1 truncate text-xs text-white/55">{v.author || SITE_NAME[currentWebSite]}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {!webPageRef.current[currentWebSite].end && (
                  <div className="flex justify-center pt-2">
                    <button
                      onClick={() => void loadWeb(currentWebSite, webChannel[currentWebSite], false)}
                      disabled={webLoading[currentWebSite]}
                      className="rounded-2xl bg-white/15 px-8 py-3 text-base font-semibold disabled:opacity-50"
                    >
                      {webLoading[currentWebSite] ? "加载中..." : "加载更多"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Unified TV Search */}
        {nav === "search" && (
          <TvSearch
            initialPlatform={lastPlatform}
            onPlayYt={(v) => setPlayingYt(v)}
            onPlayBili={(v) => setPlayingBili(v)}
            onPlayShort={(entries, index) => setPlayingShort({ entries, index })}
          />
        )}

        {/* Unified TV Library */}
        {nav === "library" && (
          <div className="space-y-6 pb-10">
            <div className="flex flex-wrap gap-3">
              {(["yt", "tt", "douyin", "kuaishou", "bili"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setLibTab(t)}
                  className={`rounded-2xl px-5 py-2.5 text-base font-semibold ${
                    libTab === t ? "bg-white text-black" : "bg-white/10 text-white/75"
                  }`}
                >
                  {t === "yt" ? "YouTube 收藏/历史" : t === "tt" ? "TikTok 收藏/点赞" : `${SITE_NAME[t]} 收藏/稍后`}
                </button>
              ))}
            </div>

            {libTab === "yt" && (
              <TvYtLibrary
                likes={p.ytLikes}
                later={p.ytSaved}
                history={p.ytHistory}
                onPlay={setPlayingYt}
              />
            )}
            {libTab === "tt" && (
              <TvTtLibrary
                favs={p.ttFavs}
                likes={p.ttLikes}
                onPlay={(entries, index) => setPlayingShort({ entries, index })}
              />
            )}
            {(libTab === "douyin" || libTab === "kuaishou" || libTab === "bili") && (
              <TvWebLibrary
                site={libTab}
                saved={p.webSaved[libTab]}
                liked={libTab === "bili" ? [] : p.webLikes[libTab]}
                onPlay={(v, all, idx) => {
                  if (libTab === "bili") setPlayingBili(v);
                  else setPlayingShort({ entries: all.map((x) => ({ site: libTab, video: x })), index: idx });
                }}
              />
            )}
          </div>
        )}
      </main>

      {/* Modals & Players */}
      {playingYt && <TvYtPlayer initialVideo={playingYt} onClose={() => setPlayingYt(null)} />}
      {playingBili && <TvBiliPlayer video={playingBili} onClose={() => setPlayingBili(null)} />}
      {playingShort && (
        <TvShortPlayer
          entries={playingShort.entries}
          initialIndex={playingShort.index}
          onClose={() => setPlayingShort(null)}
        />
      )}
      {proxyOpen && <TvProxyModal onClose={() => setProxyOpen(false)} />}
      <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <CatSheet open={catsOpen} onClose={() => setCatsOpen(false)} />
      {exitHint && (
        <div className="pointer-events-none fixed bottom-8 left-1/2 z-[120] -translate-x-1/2 rounded-full bg-black/85 px-6 py-3 text-base font-medium text-white shadow-xl ring-1 ring-white/20">
          再按一次返回键退出轻看 TV
        </div>
      )}
    </div>
  );
}

function TvYtLibrary({
  likes,
  later,
  history,
  onPlay,
}: {
  likes: YTMini[];
  later: YTMini[];
  history: YTMini[];
  onPlay: (v: YTVideo) => void;
}) {
  const merged = useMemo(() => {
    const map = new Map<string, YTMini>();
    for (const v of [...later, ...likes, ...history]) {
      if (!map.has(v.id)) map.set(v.id, v);
    }
    return [...map.values()];
  }, [likes, later, history]);

  if (!merged.length) {
    return <div className="rounded-3xl bg-white/5 p-10 text-center text-white/50">暂无 YouTube 收藏、稍后观看或观看记录</div>;
  }
  return (
    <div className="grid grid-cols-2 gap-5 lg:grid-cols-3 xl:grid-cols-4">
      {merged.map((v) => (
        <button
          key={v.id}
          data-tv-card=""
          onClick={() => onPlay(v)}
          className="overflow-hidden rounded-2xl bg-white/[0.06] text-left ring-1 ring-white/10"
        >
          <div className="relative aspect-video bg-zinc-900">
            <Img src={ytThumb(v.id)} className="h-full w-full object-cover" />
            {v.dur && <span className="absolute bottom-2 right-2 rounded bg-black/80 px-2 py-0.5 text-xs">{v.dur}</span>}
          </div>
          <div className="p-3.5">
            <div className="line-clamp-2 text-base font-semibold">{v.title}</div>
            <div className="mt-1 truncate text-sm text-white/55">{v.channel}</div>
          </div>
        </button>
      ))}
    </div>
  );
}

function TvTtLibrary({
  favs,
  likes,
  onPlay,
}: {
  favs: TTMini[];
  likes: TTMini[];
  onPlay: (entries: TvShortEntry[], index: number) => void;
}) {
  const items = useMemo(() => {
    const map = new Map<string, TTMini>();
    for (const v of [...favs, ...likes]) {
      if (!map.has(v.id)) map.set(v.id, v);
    }
    return [...map.values()];
  }, [favs, likes]);

  if (!items.length) {
    return <div className="rounded-3xl bg-white/5 p-10 text-center text-white/50">暂无 TikTok 收藏或点赞视频</div>;
  }
  const entries: TvShortEntry[] = items.map((m) => ({
    site: "tt",
    video: { id: m.id, author: m.author, desc: m.desc, cover: m.cover, cat: m.cat },
  }));
  return (
    <div className="grid grid-cols-3 gap-5 lg:grid-cols-4 xl:grid-cols-5">
      {items.map((m, i) => (
        <button
          key={m.id}
          data-tv-card=""
          onClick={() => onPlay(entries, i)}
          className="overflow-hidden rounded-2xl bg-white/[0.06] text-left ring-1 ring-white/10"
        >
          <div className="relative aspect-[9/14] bg-zinc-900">
            <Img src={m.cover} className="h-full w-full object-cover" />
          </div>
          <div className="p-3">
            <div className="line-clamp-2 text-sm font-medium">{m.desc || m.id}</div>
            <div className="mt-1 truncate text-xs text-white/55">@{m.author}</div>
          </div>
        </button>
      ))}
    </div>
  );
}

function TvWebLibrary({
  site,
  saved,
  liked,
  onPlay,
}: {
  site: Site;
  saved: (WebMini & { favorite?: boolean; later?: boolean })[];
  liked: WebMini[];
  onPlay: (v: Video, all: Video[], idx: number) => void;
}) {
  const list = useMemo(() => {
    const map = new Map<string, Video>();
    for (const v of [...saved.filter((x) => x.favorite || x.later), ...liked]) {
      if (!map.has(v.id)) map.set(v.id, v);
    }
    return [...map.values()];
  }, [saved, liked]);
  if (!list.length) {
    return <div className="rounded-3xl bg-white/5 p-10 text-center text-white/50">暂无 {SITE_NAME[site]} 收藏、点赞或稍后观看</div>;
  }
  return (
    <div className={`grid gap-5 ${site === "bili" ? "grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" : "grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"}`}>
      {list.map((v, i) => (
        <button
          key={v.id}
          data-tv-card=""
          onClick={() => onPlay(v, list, i)}
          className="overflow-hidden rounded-2xl bg-white/[0.06] text-left ring-1 ring-white/10"
        >
          <div className={`relative bg-zinc-900 ${site === "bili" ? "aspect-video" : "aspect-[9/14]"}`}>
            <Img src={v.cover} className="h-full w-full object-cover" />
          </div>
          <div className="p-3">
            <div className="line-clamp-2 text-sm font-medium">{v.title || v.id}</div>
            <div className="mt-1 truncate text-xs text-white/55">{v.author || SITE_NAME[site]}</div>
          </div>
        </button>
      ))}
    </div>
  );
}
