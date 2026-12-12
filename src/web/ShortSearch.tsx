import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpLeft,
  BadgeCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Hash,
  Heart,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
  Trash2,
  User,
  WifiOff,
  X,
} from "lucide-react";
import {
  bump,
  clearWebSearchHistory,
  pushWebSearchHistory,
  removeWebSearchHistory,
  toggleWebFollow,
  usePrefs,
} from "../lib/store";
import { CATS } from "../lib/cats";
import { compact, share } from "../lib/format";
import { goBack } from "../lib/nav";
import { Avatar, Img, Sheet, Spinner } from "../components/ui";
import {
  SITE_NAME,
  tagUrl,
  type ShortSite,
  type Video,
  type WebHashtag,
  type WebSearchResult,
  type WebSearchSort,
  type WebSearchTime,
  type WebUser,
} from "./model";
import {
  formatWebDuration,
  formatWebTime,
  webHashtag,
  webHotSuggestions,
  webLiveHotWords,
  webLocalSuggest,
  webSearchGeneral,
  webSearchUsers,
  webSearchVideos,
  webSuggest,
  type HotItem,
} from "./source";

export type OpenWebFeedFn = (title: string, vs: Video[], start: number) => void;

type SearchTab = "top" | "video" | "user" | "tag";

const SORT_OPTS: { v: WebSearchSort; label: string }[] = [
  { v: "0", label: "综合排序" },
  { v: "1", label: "最多点赞" },
  { v: "3", label: "最新发布" },
];

const TIME_OPTS: { v: WebSearchTime; label: string }[] = [
  { v: "0", label: "不限时间" },
  { v: "1", label: "一天内" },
  { v: "7", label: "一周内" },
  { v: "30", label: "一月内" },
  { v: "180", label: "半年内" },
];

function nearBottom(e: React.UIEvent<HTMLElement>, cb: () => void) {
  const el = e.currentTarget;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 520) cb();
}

/** 标题/描述中的搜索词与 #话题 高亮 */
function HighlightCaption({ text, query, onTag }: { text: string; query: string; onTag?: (tag: string) => void }) {
  const kw = query.trim().replace(/^[@#]+/, "").trim();
  const tokens = text.split(/(#[^\s#]+)/g);

  const renderSpan = (seg: string, keyPrefix: string) => {
    if (!kw || kw.length < 1) return seg;
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = seg.split(new RegExp(`(${escaped})`, "gi"));
    if (parts.length === 1) return seg;
    return parts.map((pt, j) =>
      pt.toLowerCase() === kw.toLowerCase() ? (
        <span key={`${keyPrefix}_${j}`} className="font-medium text-[#fe2c55]">
          {pt}
        </span>
      ) : (
        <span key={`${keyPrefix}_${j}`}>{pt}</span>
      )
    );
  };

  return (
    <p className="mt-1.5 line-clamp-2 px-0.5 text-[13px] leading-[1.36] text-white/90">
      {tokens.map((tk, i) =>
        tk.startsWith("#") ? (
          <span
            key={i}
            onClick={
              onTag
                ? (e) => {
                    e.stopPropagation();
                    onTag(tk.slice(1));
                  }
                : undefined
            }
            className="mr-1 font-semibold text-white/95"
          >
            {tk}
          </span>
        ) : (
          <span key={i}>{renderSpan(tk, String(i))}</span>
        )
      )}
    </p>
  );
}

/** 搜索联想词高亮 */
function SuggestText({ text, query }: { text: string; query: string }) {
  const kw = query.trim();
  if (!kw) return <span>{text}</span>;
  const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return (
    <span className="truncate text-[15px]">
      {parts.map((pt, i) =>
        pt.toLowerCase() === kw.toLowerCase() ? (
          <span key={i} className="font-semibold text-[#fe2c55]">
            {pt}
          </span>
        ) : (
          <span key={i} className="text-white/90">
            {pt}
          </span>
        )
      )}
    </span>
  );
}

/** 双列搜索结果骨架屏 */
function SearchGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-2 px-2 pt-2">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="pb-2">
          <div className="skeleton aspect-[3/4] w-full rounded-lg" />
          <div className="mt-2 space-y-1.5 px-0.5">
            <div className="skeleton h-3.5 w-11/12 rounded" />
            <div className="skeleton h-3 w-2/3 rounded" />
            <div className="flex items-center gap-1.5 pt-0.5">
              <div className="skeleton h-4 w-4 rounded-full" />
              <div className="skeleton h-2.5 w-16 rounded" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** TikTok App 构式双列视频卡片流 */
function SearchVideoGrid({
  site,
  videos,
  query,
  onPick,
  onCreator,
  onTag,
}: {
  site: ShortSite;
  videos: Video[];
  query: string;
  onPick: (index: number) => void;
  onCreator: (name: string, id?: string) => void;
  onTag: (tag: string) => void;
}) {
  const p = usePrefs();
  const likedSet = useMemo(() => new Set((p.webLikes[site] || []).map((x) => x.id)), [p.webLikes, site]);

  return (
    <div className="grid grid-cols-2 gap-x-2 gap-y-3 px-2 pt-2">
      {videos.map((v, i) => {
        const liked = likedSet.has(v.id);
        const dur = formatWebDuration(v.duration);
        const timeStr = formatWebTime(v.createTime);
        const statCount = v.likes ?? v.plays;
        const authorName = v.author || SITE_NAME[site];

        return (
          <div key={v.id} className="flex flex-col text-left">
            <button
              type="button"
              onClick={() => onPick(i)}
              className="group relative aspect-[3/4] w-full overflow-hidden rounded-lg bg-zinc-900 active:opacity-90"
            >
              <Img src={v.cover} className="h-full w-full object-cover transition-transform duration-200 group-active:scale-[1.02]" />
              {dur && (
                <span className="absolute right-1.5 top-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white/90 backdrop-blur-xs">
                  {dur}
                </span>
              )}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 via-black/30 to-transparent px-2 pb-1.5 pt-6 text-[11px] text-white/90">
                <span className="flex items-center gap-1 font-medium">
                  <Play className="h-3 w-3 fill-white" />
                  {v.plays !== undefined ? compact(v.plays) : v.views || "播放"}
                </span>
                {timeStr && <span className="text-[10.5px] text-white/70">{timeStr}</span>}
              </div>
            </button>

            <div onClick={() => onPick(i)} className="cursor-pointer">
              <HighlightCaption text={v.title || `@${authorName} 的精彩视频`} query={query} onTag={onTag} />
            </div>

            <div className="mt-1.5 flex items-center justify-between gap-1.5 px-0.5">
              <button
                type="button"
                onClick={() => onCreator(authorName, v.authorId)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left active:opacity-70"
              >
                <Avatar src={v.avatar} name={authorName} size={18} />
                <span className="truncate text-[11.5px] text-white/60">{authorName}</span>
              </button>
              <button
                type="button"
                onClick={() => onPick(i)}
                className="flex shrink-0 items-center gap-0.5 text-[11.5px] text-white/60"
              >
                <Heart className={`h-3.5 w-3.5 ${liked ? "fill-[#fe2c55] text-[#fe2c55]" : "text-white/55"}`} />
                {statCount !== undefined && <span>{compact(statCount)}</span>}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** TikTok App 构式用户行（带一键关注） */
function UserRow({ site, u, onCreator }: { site: ShortSite; u: WebUser; onCreator: (name: string, id?: string) => void }) {
  const p = usePrefs();
  const followId = u.id || u.name;
  const followed = (p.webFollows[site] || []).some((f) => f.id === followId || f.name === u.name);

  return (
    <div
      onClick={() => onCreator(u.name, u.id)}
      className="flex cursor-pointer items-center gap-3 px-4 py-3 active:bg-white/[0.05]"
    >
      <Avatar src={u.avatar} name={u.name} size={52} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-[15px] font-semibold leading-tight">
          <span className="truncate">{u.name}</span>
          {u.verified && <BadgeCheck className="h-4 w-4 shrink-0 fill-sky-400 text-black" />}
        </div>
        <div className="mt-0.5 truncate text-xs text-white/50">
          {u.handle ? `@${u.handle}` : `@${u.name}`}
          {u.followers !== undefined && ` · ${compact(u.followers)} 粉丝`}
          {u.likes !== undefined && ` · ${compact(u.likes)} 获赞`}
        </div>
        {u.bio && <div className="mt-0.5 line-clamp-1 text-xs text-white/40">{u.bio}</div>}
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          toggleWebFollow(site, { id: followId, name: u.name, avatar: u.avatar });
        }}
        className={`flex shrink-0 items-center justify-center gap-1 rounded-md px-4 py-1.5 text-[13px] font-semibold transition ${
          followed ? "bg-white/12 text-white/85" : "bg-[#fe2c55] text-white active:bg-[#e0244a]"
        }`}
      >
        {followed ? (
          <>
            <Check className="h-3.5 w-3.5" /> 已关注
          </>
        ) : (
          "关注"
        )}
      </button>
    </div>
  );
}

/** 抖音 / 快手 TikTok App 风格完整搜索页 */
export function WebSearchPage({
  site,
  initialQuery,
  onOpen,
  onCreator,
  onTag,
}: {
  site: ShortSite;
  initialQuery?: string;
  onOpen: OpenWebFeedFn;
  onCreator: (name: string, id?: string) => void;
  onTag: (tag: string) => void;
}) {
  const p = usePrefs();
  const inputRef = useRef<HTMLInputElement>(null);

  const [q, setQ] = useState(initialQuery || "");
  const [submittedQ, setSubmittedQ] = useState(initialQuery || "");
  const [typing, setTyping] = useState(!initialQuery);
  const [tab, setTab] = useState<SearchTab>("top");
  const [sort, setSort] = useState<WebSearchSort>("0");
  const [publishTime, setPublishTime] = useState<WebSearchTime>("0");
  const [filterOpen, setFilterOpen] = useState(false);

  const [histExpanded, setHistExpanded] = useState(false);
  const [guessPage, setGuessPage] = useState(0);
  const [liveHot, setLiveHot] = useState<HotItem[]>([]);
  const [sugs, setSugs] = useState<string[]>([]);

  const [topRes, setTopRes] = useState<WebSearchResult | null>(null);
  const [topLoading, setTopLoading] = useState(false);
  const [topMoreLoading, setTopMoreLoading] = useState(false);
  const [topErr, setTopErr] = useState(false);

  const [vidRes, setVidRes] = useState<WebSearchResult | null>(null);
  const [vidLoading, setVidLoading] = useState(false);
  const [vidMoreLoading, setVidMoreLoading] = useState(false);

  const [usrRes, setUsrRes] = useState<{ users: WebUser[]; cursor?: string; hasMore?: boolean } | null>(null);
  const [usrLoading, setUsrLoading] = useState(false);
  const [usrMoreLoading, setUsrMoreLoading] = useState(false);

  const [topPage, setTopPage] = useState(1);
  const [vidPage, setVidPage] = useState(1);
  const [usrPage, setUsrPage] = useState(1);

  const reqToken = useRef(0);
  const sugTimer = useRef<number | undefined>(undefined);
  const searchCtl = useRef<AbortController | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    webLiveHotWords(site, ctl.signal).then((items) => {
      if (!ctl.signal.aborted && items.length) setLiveHot(items);
    });
    return () => ctl.abort();
  }, [site]);

  const hotPool = useMemo(() => {
    const base = webHotSuggestions(site, p.cats);
    if (!liveHot.length) return base;
    const seen = new Set(liveHot.map((h) => h.q.toLowerCase()));
    return [...liveHot, ...base.filter((b) => !seen.has(b.q.toLowerCase()))];
  }, [site, p.cats, liveHot]);

  const guessItems = useMemo(() => {
    const start = (guessPage * 6) % Math.max(1, hotPool.length);
    const doubled = [...hotPool, ...hotPool];
    return doubled.slice(start, start + 6);
  }, [hotPool, guessPage]);

  // 0ms 本地即时联想 + 90ms 防抖远端联想
  useEffect(() => {
    window.clearTimeout(sugTimer.current);
    if (!typing || !q.trim()) {
      setSugs([]);
      return;
    }
    const text = q.trim();
    setSugs(webLocalSuggest(site, text));
    const ctl = new AbortController();
    sugTimer.current = window.setTimeout(() => {
      webSuggest(
        site,
        text,
        (partial) => {
          if (!ctl.signal.aborted) setSugs(partial);
        },
        ctl.signal
      ).then((list) => {
        if (!ctl.signal.aborted) setSugs(list);
      });
    }, 90);
    return () => {
      ctl.abort();
      window.clearTimeout(sugTimer.current);
    };
  }, [site, q, typing]);

  const executeSearch = useCallback(
    async (rawText: string, nextSort = sort, nextTime = publishTime) => {
      const clean = rawText.trim().slice(0, 300);
      if (!clean) return;
      searchCtl.current?.abort();
      const ctl = new AbortController();
      searchCtl.current = ctl;
      const myReq = ++reqToken.current;

      setQ(clean);
      setSubmittedQ(clean);
      setTyping(false);
      pushWebSearchHistory(site, clean);
      inputRef.current?.blur();

      const catMatch = CATS.find((c) => c.zh === clean || c.id === clean.toLowerCase());
      if (catMatch) bump(catMatch.id, 1);

      setTopLoading(true);
      setTopErr(false);
      setTopRes(null);
      setVidRes(null);
      setUsrRes(null);
      setTopPage(1);
      setVidPage(1);
      setUsrPage(1);

      try {
        const res = await webSearchGeneral(site, clean, {
          page: 1,
          sort: nextSort,
          publishTime: nextTime,
          signal: ctl.signal,
          onPartial: (partial) => {
            if (myReq === reqToken.current) setTopRes(partial);
          },
        });
        if (myReq !== reqToken.current) return;
        setTopRes(res);
      } catch {
        if (myReq !== reqToken.current || ctl.signal.aborted) return;
        setTopErr(true);
      } finally {
        if (myReq === reqToken.current) setTopLoading(false);
      }
    },
    [site, sort, publishTime]
  );

  useEffect(() => {
    if (initialQuery) executeSearch(initialQuery);
    return () => searchCtl.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 切换到「视频」或「用户」Tab 时先复用综合结果 0ms 上屏，后台补全专属列表
  useEffect(() => {
    if (typing || !submittedQ) return;
    const ctl = new AbortController();
    if (tab === "video" && !vidRes && !vidLoading) {
      if (topRes && topRes.videos.length > 0) setVidRes(topRes);
      setVidLoading(true);
      webSearchVideos(site, submittedQ, {
        page: 1,
        sort,
        publishTime,
        signal: ctl.signal,
        onPartial: (pRes) => !ctl.signal.aborted && setVidRes(pRes),
      })
        .then((r) => !ctl.signal.aborted && setVidRes(r))
        .catch(() => !ctl.signal.aborted && setVidRes((prev) => prev || topRes || { users: [], videos: [], hashtags: [] }))
        .finally(() => !ctl.signal.aborted && setVidLoading(false));
    } else if (tab === "user" && !usrRes && !usrLoading) {
      if (topRes && topRes.users.length > 0) setUsrRes({ users: topRes.users });
      setUsrLoading(true);
      webSearchUsers(site, submittedQ, {
        page: 1,
        signal: ctl.signal,
        onPartial: (users) => !ctl.signal.aborted && setUsrRes((prev) => ({ ...prev, users })),
      })
        .then((r) => !ctl.signal.aborted && setUsrRes(r))
        .catch(() => !ctl.signal.aborted && setUsrRes((prev) => prev || { users: topRes?.users || [] }))
        .finally(() => !ctl.signal.aborted && setUsrLoading(false));
    }
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site, tab, typing, submittedQ]);

  const applyFilter = (nextSort: WebSearchSort, nextTime: WebSearchTime) => {
    setSort(nextSort);
    setPublishTime(nextTime);
    setFilterOpen(false);
    if (submittedQ) {
      if (tab === "video") {
        setTopRes(null);
        setVidRes(null);
        setVidPage(1);
        setVidLoading(true);
        webSearchVideos(site, submittedQ, { page: 1, sort: nextSort, publishTime: nextTime })
          .then(setVidRes)
          .catch(() => setVidRes({ users: [], videos: [], hashtags: [] }))
          .finally(() => setVidLoading(false));
      } else {
        executeSearch(submittedQ, nextSort, nextTime);
      }
    }
  };

  const loadMoreTop = async () => {
    if (!topRes?.hasMore || topMoreLoading || topLoading) return;
    setTopMoreLoading(true);
    const nextP = topPage + 1;
    try {
      const more = await webSearchGeneral(site, submittedQ, {
        page: nextP,
        cursor: topRes.cursor,
        sort,
        publishTime,
      });
      setTopPage(nextP);
      setTopRes((prev) => {
        if (!prev) return more;
        const seen = new Set(prev.videos.map((v) => v.id));
        const fresh = more.videos.filter((v) => !seen.has(v.id));
        return {
          ...prev,
          videos: [...prev.videos, ...fresh],
          cursor: more.cursor,
          hasMore: fresh.length > 0 && Boolean(more.hasMore),
        };
      });
    } catch {
      setTopRes((prev) => (prev ? { ...prev, hasMore: false, cursor: undefined } : prev));
    }
    setTopMoreLoading(false);
  };

  const loadMoreVideos = async () => {
    if (!vidRes?.hasMore || vidMoreLoading || vidLoading) return;
    setVidMoreLoading(true);
    const nextP = vidPage + 1;
    try {
      const more = await webSearchVideos(site, submittedQ, {
        page: nextP,
        cursor: vidRes.cursor,
        sort,
        publishTime,
      });
      setVidPage(nextP);
      setVidRes((prev) => {
        if (!prev) return more;
        const seen = new Set(prev.videos.map((v) => v.id));
        const fresh = more.videos.filter((v) => !seen.has(v.id));
        return {
          ...prev,
          videos: [...prev.videos, ...fresh],
          cursor: more.cursor,
          hasMore: fresh.length > 0 && Boolean(more.hasMore),
        };
      });
    } catch {
      setVidRes((prev) => (prev ? { ...prev, hasMore: false, cursor: undefined } : prev));
    }
    setVidMoreLoading(false);
  };

  const loadMoreUsers = async () => {
    if (!usrRes?.hasMore || usrMoreLoading || usrLoading) return;
    setUsrMoreLoading(true);
    const nextP = usrPage + 1;
    try {
      const more = await webSearchUsers(site, submittedQ, {
        page: nextP,
        cursor: usrRes.cursor,
      });
      setUsrPage(nextP);
      setUsrRes((prev) => {
        if (!prev) return more;
        const seen = new Set(prev.users.map((u) => (u.id || u.name).toLowerCase()));
        const fresh = more.users.filter((u) => !seen.has((u.id || u.name).toLowerCase()));
        return {
          users: [...prev.users, ...fresh],
          cursor: more.cursor,
          hasMore: fresh.length > 0 && Boolean(more.hasMore),
        };
      });
    } catch {
      setUsrRes((prev) => (prev ? { ...prev, hasMore: false, cursor: undefined } : prev));
    }
    setUsrMoreLoading(false);
  };

  const history = p.webSearchHistory[site] || [];
  const shownHistory = histExpanded ? history : history.slice(0, 4);
  const matchingHistory = useMemo(() => {
    const kw = q.trim().toLowerCase();
    if (!kw) return [];
    return history.filter((h) => h.toLowerCase().includes(kw)).slice(0, 3);
  }, [history, q]);

  const filterActive = sort !== "0" || publishTime !== "0";
  const allHashtags = useMemo(() => {
    const list = [...(topRes?.hashtags || [])];
    const cleanTag = submittedQ.trim().replace(/^[@#]+/, "").replace(/\s+/g, "");
    if (cleanTag && !list.some((t) => t.name.toLowerCase() === cleanTag.toLowerCase())) {
      list.unshift({ name: cleanTag });
    }
    return list;
  }, [topRes?.hashtags, submittedQ]);

  return (
    <div className="flex h-full flex-col bg-black text-white">
      {/* 顶部 TikTok App 搜索栏 */}
      <div className="safe-top flex shrink-0 items-center gap-1.5 px-2 pb-2 pt-2">
        <button type="button" onClick={goBack} className="rounded-full p-1.5 active:bg-white/10" aria-label="返回">
          <ChevronLeft className="h-6 w-6" />
        </button>
        <form
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-white/[0.12] px-3 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            executeSearch(q);
          }}
        >
          <Search className="h-4 w-4 shrink-0 text-white/55" />
          <input
            ref={inputRef}
            autoFocus={!initialQuery}
            enterKeyHint="search"
            aria-label="搜索视频或粘贴完整视频链接"
            value={q}
            onFocus={() => setTyping(true)}
            onChange={(e) => {
              setQ(e.target.value);
              setTyping(true);
            }}
            placeholder={`搜索${SITE_NAME[site]}视频、用户、#话题 或粘贴链接`}
            className="min-w-0 flex-1 bg-transparent text-[14.5px] text-white outline-none placeholder:text-white/40"
          />
          {q && (
            <button
              type="button"
              onClick={() => {
                setQ("");
                setTyping(true);
                inputRef.current?.focus();
              }}
              className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-white/25 text-black"
              aria-label="清空输入"
            >
              <X className="h-3 w-3" strokeWidth={2.8} />
            </button>
          )}
        </form>
        <button
          type="button"
          onClick={() => executeSearch(q)}
          className="shrink-0 px-2 py-1.5 text-[15px] font-semibold text-[#fe2c55] active:opacity-70"
        >
          搜索
        </button>
      </div>

      {/* 结果页顶部 Tab 导航（综合 / 视频 / 用户 / 话题 + 筛选） */}
      {!typing && submittedQ && (
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-3">
          <div className="flex items-center gap-6">
            {(
              [
                { id: "top", label: "综合" },
                { id: "video", label: "视频" },
                { id: "user", label: "用户" },
                { id: "tag", label: "话题" },
              ] as const
            ).map((t) => {
              const on = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`relative py-2.5 text-[14.5px] font-semibold transition ${on ? "text-white" : "text-white/50"}`}
                >
                  {t.label}
                  {on && <span className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-white" />}
                </button>
              );
            })}
          </div>

          {(tab === "top" || tab === "video") && (
            <button
              type="button"
              onClick={() => setFilterOpen(true)}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                filterActive ? "bg-[#fe2c55]/20 text-[#fe2c55]" : "text-white/65 active:bg-white/10"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              筛选
              {filterActive && <span className="h-1.5 w-1.5 rounded-full bg-[#fe2c55]" />}
            </button>
          )}
        </div>
      )}

      {/* 主体内容区 */}
      {typing ? (
        <div className="min-h-0 flex-1 overflow-y-auto pb-8">
          {q.trim() === "" ? (
            /* 1. 搜索落地页：历史记录 + 猜你想搜 + 热搜趋势 + 分类 */
            <div className="space-y-6 px-4 pt-2">
              {history.length > 0 && (
                <section>
                  <div className="mb-1.5 flex items-center justify-between text-xs text-white/45">
                    <span>搜索历史</span>
                    <button
                      type="button"
                      onClick={() => clearWebSearchHistory(site)}
                      className="flex items-center gap-1 py-1 text-white/45 active:text-white/80"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> 清空
                    </button>
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {shownHistory.map((item) => (
                      <div key={item} className="flex items-center gap-3 py-2.5">
                        <Clock className="h-4 w-4 shrink-0 text-white/40" />
                        <button
                          type="button"
                          onClick={() => executeSearch(item)}
                          className="min-w-0 flex-1 truncate text-left text-[14.5px] text-white/90"
                        >
                          {item}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeWebSearchHistory(site, item)}
                          className="p-1 text-white/35 active:text-white/75"
                          aria-label="删除该条历史"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                  {history.length > 4 && (
                    <button
                      type="button"
                      onClick={() => setHistExpanded((x) => !x)}
                      className="mt-1 w-full py-1.5 text-center text-xs text-white/45"
                    >
                      {histExpanded ? "收起历史记录" : `全部搜索记录（${history.length}）`}
                    </button>
                  )}
                </section>
              )}

              <section>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[14.5px] font-semibold text-white/90">猜你想搜</span>
                  <button
                    type="button"
                    onClick={() => setGuessPage((n) => n + 1)}
                    className="flex items-center gap-1 text-xs text-white/50 active:text-white/90"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> 换一换
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                  {guessItems.map((g, idx) => (
                    <button
                      key={`${g.q}_${idx}`}
                      type="button"
                      onClick={() => executeSearch(g.q)}
                      className="flex items-center gap-1.5 text-left active:opacity-70"
                    >
                      <span className="truncate text-[14px] text-white/85">{g.q}</span>
                      {g.tag && (
                        <span
                          className={`shrink-0 rounded px-1 py-[1px] text-[10px] font-semibold ${
                            g.tag === "热"
                              ? "bg-[#fe2c55]/20 text-[#fe2c55]"
                              : g.tag === "新"
                                ? "bg-cyan-400/20 text-cyan-300"
                                : "bg-amber-500/20 text-amber-300"
                          }`}
                        >
                          {g.tag}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </section>

              <section>
                <div className="mb-2.5 flex items-center gap-1.5 text-[14.5px] font-semibold">
                  <Flame className="h-4 w-4 fill-[#fe2c55] text-[#fe2c55]" />
                  <span className="bg-gradient-to-r from-[#fe2c55] to-amber-300 bg-clip-text text-transparent">
                    {SITE_NAME[site]}热搜趋势
                  </span>
                </div>
                <div className="rounded-2xl bg-white/[0.05] px-3.5 py-1.5">
                  {hotPool.slice(0, 8).map((item, idx) => (
                    <button
                      key={item.q}
                      type="button"
                      onClick={() => executeSearch(item.q)}
                      className="flex w-full items-center gap-3 py-2.5 text-left active:opacity-70"
                    >
                      <span
                        className={`w-5 text-center text-[14px] font-extrabold ${
                          idx === 0
                            ? "text-[#fe2c55]"
                            : idx === 1
                              ? "text-[#ff6b35]"
                              : idx === 2
                                ? "text-amber-400"
                                : "text-white/40"
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[14px] text-white/90">{item.q}</span>
                      {item.tag && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            item.tag === "热"
                              ? "bg-[#fe2c55] text-white"
                              : item.tag === "新"
                                ? "bg-cyan-500 text-black"
                                : "bg-amber-400 text-black"
                          }`}
                        >
                          {item.tag}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </section>

              <section>
                <div className="mb-2.5 text-xs text-white/45">按兴趣频道探索</div>
                <div className="flex flex-wrap gap-2">
                  {CATS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => executeSearch(c.zh)}
                      className="rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[13px] text-white/85 active:bg-white/15"
                    >
                      {c.emoji} {c.zh}
                    </button>
                  ))}
                </div>
              </section>
            </div>
          ) : (
            /* 2. 输入时实时搜索联想补全 */
            <div className="divide-y divide-white/[0.04]">
              {q.trim().startsWith("@") && q.trim().length > 1 && (
                <button
                  type="button"
                  onClick={() => onCreator(q.trim().replace(/^@+/, ""))}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-white/5"
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#fe2c55]/20 text-[#fe2c55]">
                    <User className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">查看创作者 {q.trim()}</div>
                    <div className="text-xs text-white/45">点击查看该作者的公开作品</div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-white/40" />
                </button>
              )}

              {q.trim().startsWith("#") && q.trim().length > 1 && (
                <button
                  type="button"
                  onClick={() => onTag(q.trim().replace(/^#+/, ""))}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-white/5"
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-cyan-400/20 text-cyan-300">
                    <Hash className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">进入话题 {q.trim()}</div>
                    <div className="text-xs text-white/45">查看该话题下的热门短视频</div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-white/40" />
                </button>
              )}

              <button
                type="button"
                onClick={() => executeSearch(q)}
                className="flex w-full items-center gap-3.5 px-4 py-3 text-left active:bg-white/5"
              >
                <Search className="h-4.5 w-4.5 shrink-0 text-[#fe2c55]" />
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-[#fe2c55]">
                  搜索 “{q.trim()}”
                </span>
              </button>

              {matchingHistory.map((h) => (
                <button
                  key={`hist_${h}`}
                  type="button"
                  onClick={() => executeSearch(h)}
                  className="flex w-full items-center gap-3.5 px-4 py-3 text-left active:bg-white/5"
                >
                  <Clock className="h-4.5 w-4.5 shrink-0 text-white/40" />
                  <div className="min-w-0 flex-1">
                    <SuggestText text={h} query={q} />
                  </div>
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      setQ(h);
                    }}
                    className="p-1 text-white/45"
                  >
                    <ArrowUpLeft className="h-4.5 w-4.5" />
                  </span>
                </button>
              ))}

              {sugs
                .filter((s) => !matchingHistory.some((h) => h.toLowerCase() === s.toLowerCase()))
                .map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => executeSearch(s)}
                    className="flex w-full items-center gap-3.5 px-4 py-3 text-left active:bg-white/5"
                  >
                    <Search className="h-4.5 w-4.5 shrink-0 text-white/45" />
                    <div className="min-w-0 flex-1">
                      <SuggestText text={s} query={q} />
                    </div>
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        setQ(s);
                      }}
                      className="p-1 text-white/45"
                    >
                      <ArrowUpLeft className="h-4.5 w-4.5" />
                    </span>
                  </button>
                ))}
            </div>
          )}
        </div>
      ) : (
        /* 3. 搜索结果展示区 */
        <>
          {tab === "top" && (
            <div className="min-h-0 flex-1 overflow-y-auto pb-8" onScroll={(e) => nearBottom(e, loadMoreTop)}>
              {topLoading && !topRes && <SearchGridSkeleton />}
              {!topLoading && topErr && !topRes && (
                <SearchError site={site} onRetry={() => executeSearch(submittedQ)} />
              )}
              {topRes && (
                <>
                  {topRes.users.length === 0 && topRes.videos.length === 0 && !topLoading ? (
                    <SearchEmpty query={submittedQ} onTryTag={() => onTag(submittedQ.replace(/^[@#]+/, "").replace(/\s+/g, ""))} />
                  ) : (
                    <>
                      {topRes.users.length > 0 && (
                        <div className="border-b border-white/[0.08] pb-1">
                          <div className="flex items-center justify-between px-4 pt-2.5 text-xs text-white/50">
                            <span>相关用户</span>
                            {topRes.users.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setTab("user")}
                                className="flex items-center gap-0.5 text-xs text-white/60 active:text-white"
                              >
                                查看更多 <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                          <UserRow site={site} u={topRes.users[0]} onCreator={onCreator} />
                        </div>
                      )}

                      {topRes.hashtags.length > 0 && (
                        <div className="flex gap-2 overflow-x-auto border-b border-white/[0.06] px-3 py-2.5">
                          {topRes.hashtags.slice(0, 10).map((tg) => (
                            <button
                              key={tg.name}
                              type="button"
                              onClick={() => onTag(tg.name)}
                              className="flex shrink-0 items-center gap-1 rounded-full bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-white/90 active:bg-white/15"
                            >
                              <Hash className="h-3.5 w-3.5 text-cyan-300" />
                              <span>{tg.name}</span>
                              {tg.views !== undefined && (
                                <span className="text-[11px] text-white/45">· {compact(tg.views)}</span>
                              )}
                            </button>
                          ))}
                        </div>
                      )}

                      {topRes.videos.length > 0 && (
                        <SearchVideoGrid
                          site={site}
                          videos={topRes.videos}
                          query={submittedQ}
                          onPick={(i) => onOpen(submittedQ, topRes.videos, i)}
                          onCreator={onCreator}
                          onTag={onTag}
                        />
                      )}

                      {topMoreLoading && <Spinner className="py-4" />}
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {tab === "video" && (
            <div className="min-h-0 flex-1 overflow-y-auto pb-8" onScroll={(e) => nearBottom(e, loadMoreVideos)}>
              <div className="flex items-center gap-2 overflow-x-auto px-3 pb-1 pt-2.5">
                {SORT_OPTS.map((s) => (
                  <button
                    key={s.v}
                    type="button"
                    onClick={() => applyFilter(s.v, publishTime)}
                    className={`shrink-0 rounded-md px-3 py-1 text-xs font-medium ${
                      sort === s.v ? "bg-white/18 text-white" : "bg-white/[0.06] text-white/60"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
                {publishTime !== "0" && (
                  <button
                    type="button"
                    onClick={() => setFilterOpen(true)}
                    className="shrink-0 rounded-md bg-[#fe2c55]/20 px-2.5 py-1 text-xs font-medium text-[#fe2c55]"
                  >
                    {TIME_OPTS.find((t) => t.v === publishTime)?.label}
                  </button>
                )}
              </div>

              {vidLoading && <SearchGridSkeleton />}
              {!vidLoading && vidRes && (
                <>
                  {vidRes.videos.length === 0 ? (
                    <SearchEmpty query={submittedQ} />
                  ) : (
                    <SearchVideoGrid
                      site={site}
                      videos={vidRes.videos}
                      query={submittedQ}
                      onPick={(i) => onOpen(`${submittedQ} · 视频`, vidRes.videos, i)}
                      onCreator={onCreator}
                      onTag={onTag}
                    />
                  )}
                  {vidMoreLoading && <Spinner className="py-4" />}
                </>
              )}
            </div>
          )}

          {tab === "user" && (
            <div className="min-h-0 flex-1 overflow-y-auto pb-8" onScroll={(e) => nearBottom(e, loadMoreUsers)}>
              {usrLoading && <Spinner className="py-16" />}
              {!usrLoading && usrRes && (
                <>
                  {usrRes.users.length === 0 ? (
                    <SearchEmpty query={submittedQ} desc="未找到匹配的用户，可尝试更换关键词或输入创作者昵称" />
                  ) : (
                    <div className="divide-y divide-white/[0.05]">
                      {usrRes.users.map((u) => (
                        <UserRow key={u.id || u.name} site={site} u={u} onCreator={onCreator} />
                      ))}
                    </div>
                  )}
                  {usrMoreLoading && <Spinner className="py-4" />}
                </>
              )}
            </div>
          )}

          {tab === "tag" && (
            <div className="min-h-0 flex-1 overflow-y-auto pb-8">
              {topLoading ? (
                <Spinner className="py-16" />
              ) : allHashtags.length === 0 ? (
                <SearchEmpty query={submittedQ} />
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {allHashtags.map((tg) => (
                    <button
                      key={tg.name}
                      type="button"
                      onClick={() => onTag(tg.name)}
                      className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left active:bg-white/[0.05]"
                    >
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.06]">
                        <Hash className="h-5 w-5 text-white/85" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[15px] font-semibold">#{tg.name}</div>
                        <div className="mt-0.5 text-xs text-white/45">
                          {tg.views !== undefined
                            ? `${compact(tg.views)} 次播放`
                            : tg.videoCount !== undefined
                              ? `${compact(tg.videoCount)} 个相关视频`
                              : "点击浏览该话题热门视频"}
                        </div>
                      </div>
                      <ChevronRight className="h-4.5 w-4.5 text-white/35" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <FilterSheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        sort={sort}
        publishTime={publishTime}
        onApply={applyFilter}
      />
    </div>
  );
}

function FilterSheet({
  open,
  onClose,
  sort,
  publishTime,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  sort: WebSearchSort;
  publishTime: WebSearchTime;
  onApply: (s: WebSearchSort, t: WebSearchTime) => void;
}) {
  const [s, setS] = useState<WebSearchSort>(sort);
  const [t, setT] = useState<WebSearchTime>(publishTime);

  useEffect(() => {
    if (open) {
      setS(sort);
      setT(publishTime);
    }
  }, [open, sort, publishTime]);

  return (
    <Sheet open={open} onClose={onClose} title="搜索筛选" height="52%" z={80}>
      <div className="flex h-full flex-col justify-between px-4 pb-5 pt-1">
        <div className="space-y-5">
          <div>
            <div className="mb-2.5 text-xs font-medium text-white/50">排序依据</div>
            <div className="grid grid-cols-3 gap-2">
              {SORT_OPTS.map((opt) => (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => setS(opt.v)}
                  className={`rounded-lg py-2.5 text-[13px] font-medium ${
                    s === opt.v ? "bg-[#fe2c55]/20 text-[#fe2c55] ring-1 ring-[#fe2c55]" : "bg-white/[0.07] text-white/80"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2.5 text-xs font-medium text-white/50">发布时间</div>
            <div className="grid grid-cols-3 gap-2">
              {TIME_OPTS.map((opt) => (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => setT(opt.v)}
                  className={`rounded-lg py-2.5 text-[13px] font-medium ${
                    t === opt.v ? "bg-[#fe2c55]/20 text-[#fe2c55] ring-1 ring-[#fe2c55]" : "bg-white/[0.07] text-white/80"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex gap-3 pt-4">
          <button
            type="button"
            onClick={() => {
              setS("0");
              setT("0");
              onApply("0", "0");
            }}
            className="flex-1 rounded-lg bg-white/10 py-3 text-sm font-semibold text-white/85"
          >
            重置
          </button>
          <button
            type="button"
            onClick={() => onApply(s, t)}
            className="flex-1 rounded-lg bg-[#fe2c55] py-3 text-sm font-semibold text-white"
          >
            确认筛选
          </button>
        </div>
      </div>
    </Sheet>
  );
}

function SearchError({ site, onRetry }: { site: ShortSite; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-8 py-20 text-center">
      <WifiOff className="h-10 w-10 text-white/40" />
      <div className="text-sm text-white/75">暂未获取到{SITE_NAME[site]}公开网页搜索结果</div>
      <div className="text-xs text-white/40">网站可能要求验证或当前网络无法访问，也可直接粘贴完整视频链接</div>
      <button
        type="button"
        onClick={onRetry}
        className="mt-1 flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-sm font-medium text-black"
      >
        <RefreshCw className="h-4 w-4" /> 重试
      </button>
    </div>
  );
}

function SearchEmpty({ query, desc, onTryTag }: { query: string; desc?: string; onTryTag?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-10 py-20 text-center text-white/50">
      <Search className="h-10 w-10 text-white/35" />
      <div className="text-[15px] font-medium text-white/80">未找到与 “{query}” 相关的内容</div>
      <div className="text-xs leading-relaxed text-white/45">
        {desc || "试试更换简短关键词、#话题标签，或粘贴完整视频链接"}
      </div>
      {onTryTag && (
        <button
          type="button"
          onClick={onTryTag}
          className="mt-1 flex items-center gap-1 rounded-full bg-white/10 px-4 py-2 text-xs text-white/85"
        >
          <Hash className="h-3.5 w-3.5 text-cyan-300" /> 尝试查看话题 #{query.replace(/^[@#]+/, "").replace(/\s+/g, "")}
        </button>
      )}
    </div>
  );
}

/** 话题页（TikTok App #话题详情页风格） */
export function WebTagPage({
  site,
  name,
  onOpen,
}: {
  site: ShortSite;
  name: string;
  onOpen: OpenWebFeedFn;
}) {
  const cleanName = name.trim().replace(/^#+/, "");
  const [info, setInfo] = useState<WebHashtag>({ name: cleanName });
  const [videos, setVideos] = useState<Video[]>([]);
  const [page, setPage] = useState(1);
  const [cursor, setCursor] = useState<string | undefined>();
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const [err, setErr] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    setErr(false);
    setPage(1);
    webHashtag(site, cleanName, 1, undefined, ctl.signal)
      .then((res) => {
        if (ctl.signal.aborted) return;
        setInfo(res.info);
        setVideos(res.videos);
        setCursor(res.cursor);
        setHasMore(Boolean(res.hasMore));
      })
      .catch(() => !ctl.signal.aborted && setErr(true))
      .finally(() => !ctl.signal.aborted && setLoading(false));
    return () => ctl.abort();
  }, [site, cleanName, retryTick]);

  const loadMore = async () => {
    if (!hasMore || moreLoading || loading) return;
    setMoreLoading(true);
    const nextP = page + 1;
    try {
      const res = await webHashtag(site, cleanName, nextP, cursor);
      setPage(nextP);
      setVideos((prev) => {
        const seen = new Set(prev.map((v) => v.id));
        return [...prev, ...res.videos.filter((v) => !seen.has(v.id))];
      });
      setCursor(res.cursor);
      setHasMore(Boolean(res.hasMore));
    } catch {
      setHasMore(false);
    }
    setMoreLoading(false);
  };

  return (
    <div className="relative flex h-full flex-col bg-black text-white">
      <div className="safe-top flex shrink-0 items-center justify-between bg-black px-2 py-2">
        <button type="button" onClick={goBack} className="rounded-full p-2 active:bg-white/10">
          <ChevronLeft className="h-6 w-6" />
        </button>
        <div className="truncate px-2 text-[16px] font-semibold">#{cleanName}</div>
        <button
          type="button"
          onClick={() => share(`#${cleanName}`, tagUrl(site, cleanName))}
          className="rounded-full p-2 active:bg-white/10"
        >
          <Share2 className="h-5 w-5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-20" onScroll={(e) => nearBottom(e, loadMore)}>
        <div className="flex gap-4 px-4 pb-5 pt-2">
          <div className="flex h-18 w-18 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400/25 via-white/10 to-[#fe2c55]/25 ring-1 ring-white/15">
            <Hash className="h-9 w-9 text-white" />
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            <h1 className="truncate text-xl font-bold">#{info.name || cleanName}</h1>
            <div className="mt-1 text-xs text-white/50">
              {info.views !== undefined && <span>{compact(info.views)} 次播放</span>}
              {info.views !== undefined && info.videoCount !== undefined && <span> · </span>}
              {info.videoCount !== undefined && <span>{compact(info.videoCount)} 个作品</span>}
              {info.views === undefined && info.videoCount === undefined && <span>{SITE_NAME[site]}热门话题</span>}
            </div>
            {info.desc && <p className="mt-2 line-clamp-2 text-xs text-white/65">{info.desc}</p>}
          </div>
        </div>

        {loading && <Spinner className="py-16" />}
        {!loading && err && <SearchError site={site} onRetry={() => setRetryTick((x) => x + 1)} />}
        {!loading && !err && videos.length === 0 && (
          <SearchEmpty query={`#${cleanName}`} desc="该话题暂无公开展示的视频，试试搜索相关关键词" />
        )}

        {videos.length > 0 && (
          <div className="grid grid-cols-3 gap-[2px]">
            {videos.map((v, i) => (
              <button
                key={v.id}
                type="button"
                onClick={() => onOpen(`#${cleanName}`, videos, i)}
                className="relative aspect-[3/4] overflow-hidden bg-zinc-900"
              >
                <Img src={v.cover} className="h-full w-full object-cover" />
                <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/75 to-transparent px-1.5 pb-1 pt-4 text-[11.5px] font-medium">
                  <Play className="h-3 w-3 fill-white" />
                  {v.plays !== undefined ? compact(v.plays) : v.likes !== undefined ? compact(v.likes) : v.views || ""}
                </div>
              </button>
            ))}
          </div>
        )}

        {moreLoading && (
          <div className="flex justify-center py-4">
            <Loader2 className="h-5 w-5 animate-spin text-white/60" />
          </div>
        )}
      </div>

      {videos.length > 0 && (
        <div className="safe-bottom pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
          <button
            type="button"
            onClick={() => onOpen(`#${cleanName}`, videos, 0)}
            className="pointer-events-auto flex items-center gap-2 rounded-full bg-[#fe2c55] px-7 py-3 text-sm font-bold text-white shadow-lg shadow-black/60 active:scale-95"
          >
            <Play className="h-4 w-4 fill-white" /> 立即连刷
          </button>
        </div>
      )}
    </div>
  );
}
