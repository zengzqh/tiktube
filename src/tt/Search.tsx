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
  TTHashtag,
  TTSearchPublishTime,
  TTSearchResult,
  TTSearchSort,
  TTUser,
  TTVideo,
  formatTTDuration,
  formatTTTime,
  ttHashtag,
  ttHotSuggestions,
  ttLocalSuggest,
  ttSearchGeneral,
  ttSearchUsers,
  ttSearchVideos,
  ttSuggest,
  warmTikTok,
} from "../lib/tiktok";
import {
  bump,
  clearTTSearchHistory,
  pushTTSearchHistory,
  removeTTSearchHistory,
  toggleItem,
  usePrefs,
} from "../lib/store";
import { CATS } from "../lib/cats";
import { compact, share } from "../lib/format";
import { goBack } from "../lib/nav";
import { Avatar, Img, Sheet, Spinner } from "../components/ui";

export type OpenFeedFn = (title: string, vs: TTVideo[], start: number) => void;

type SearchTab = "top" | "video" | "user" | "tag";

const SORT_OPTS: { v: TTSearchSort; label: string }[] = [
  { v: "0", label: "综合排序" },
  { v: "1", label: "最多点赞" },
  { v: "3", label: "最新发布" },
];

const TIME_OPTS: { v: TTSearchPublishTime; label: string }[] = [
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

/** 标题/描述中的搜索词与 #话题 高亮（TikTok App 搜索卡片风格） */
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

/** TikTok App 双列搜索结果骨架屏 */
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
  videos,
  query,
  onPick,
  onCreator,
  onTag,
}: {
  videos: TTVideo[];
  query: string;
  onPick: (index: number) => void;
  onCreator: (id: string) => void;
  onTag: (tag: string) => void;
}) {
  const p = usePrefs();
  const likedSet = useMemo(() => new Set(p.ttLikes.map((x) => x.id)), [p.ttLikes]);

  return (
    <div className="grid grid-cols-2 gap-x-2 gap-y-3 px-2 pt-2">
      {videos.map((v, i) => {
        const liked = likedSet.has(v.id);
        const dur = formatTTDuration(v.duration);
        const timeStr = formatTTTime(v.createTime);
        const statCount = v.likes ?? v.plays;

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
                  {v.plays !== undefined ? compact(v.plays) : "播放"}
                </span>
                {timeStr && <span className="text-[10.5px] text-white/70">{timeStr}</span>}
              </div>
            </button>

            <div onClick={() => onPick(i)} className="cursor-pointer">
              <HighlightCaption text={v.desc || `@${v.author} 的精彩视频`} query={query} onTag={onTag} />
            </div>

            <div className="mt-1.5 flex items-center justify-between gap-1.5 px-0.5">
              <button
                type="button"
                onClick={() => onCreator(v.author)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left active:opacity-70"
              >
                <Avatar src={v.avatar} name={v.author} size={18} />
                <span className="truncate text-[11.5px] text-white/60">{v.nick || v.author}</span>
                {v.verified && <BadgeCheck className="h-3.5 w-3.5 shrink-0 fill-sky-400 text-black" />}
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
function UserRow({ u, onCreator }: { u: TTUser; onCreator: (id: string) => void }) {
  const p = usePrefs();
  const followed = p.ttFollows.some((f) => f.id === u.id);

  return (
    <div
      onClick={() => onCreator(u.id)}
      className="flex cursor-pointer items-center gap-3 px-4 py-3 active:bg-white/[0.05]"
    >
      <Avatar src={u.avatar} name={u.id} size={52} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-[15px] font-semibold leading-tight">
          <span className="truncate">{u.nick || u.id}</span>
          {u.verified && <BadgeCheck className="h-4 w-4 shrink-0 fill-sky-400 text-black" />}
        </div>
        <div className="mt-0.5 truncate text-xs text-white/50">
          @{u.id}
          {u.followers !== undefined && ` · ${compact(u.followers)} 粉丝`}
          {u.hearts !== undefined && ` · ${compact(u.hearts)} 获赞`}
        </div>
        {u.bio && <div className="mt-0.5 line-clamp-1 text-xs text-white/40">{u.bio}</div>}
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          toggleItem("ttFollows", { id: u.id, name: u.nick || u.id, avatar: u.avatar });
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

/** TikTok App 搜索主页面 */
export function SearchPage({
  initialQuery,
  onOpen,
  onCreator,
  onTag,
}: {
  initialQuery?: string;
  onOpen: OpenFeedFn;
  onCreator: (id: string) => void;
  onTag: (tag: string) => void;
}) {
  const p = usePrefs();
  const inputRef = useRef<HTMLInputElement>(null);

  const [q, setQ] = useState(initialQuery || "");
  const [submittedQ, setSubmittedQ] = useState(initialQuery || "");
  const [typing, setTyping] = useState(!initialQuery);
  const [tab, setTab] = useState<SearchTab>("top");
  const [sort, setSort] = useState<TTSearchSort>("0");
  const [publishTime, setPublishTime] = useState<TTSearchPublishTime>("0");
  const [filterOpen, setFilterOpen] = useState(false);

  // 搜索历史与猜你想搜
  const [histExpanded, setHistExpanded] = useState(false);
  const [guessPage, setGuessPage] = useState(0);
  const [sugs, setSugs] = useState<string[]>([]);

  // 综合 / 视频 / 用户 结果状态
  const [topRes, setTopRes] = useState<TTSearchResult | null>(null);
  const [topLoading, setTopLoading] = useState(false);
  const [topMoreLoading, setTopMoreLoading] = useState(false);
  const [topErr, setTopErr] = useState(false);

  const [vidRes, setVidRes] = useState<TTSearchResult | null>(null);
  const [vidLoading, setVidLoading] = useState(false);
  const [vidMoreLoading, setVidMoreLoading] = useState(false);

  const [usrRes, setUsrRes] = useState<{ users: TTUser[]; cursor?: string; searchId?: string; hasMore?: boolean } | null>(null);
  const [usrLoading, setUsrLoading] = useState(false);
  const [usrMoreLoading, setUsrMoreLoading] = useState(false);

  const reqToken = useRef(0);
  const sugTimer = useRef<number | undefined>(undefined);

  const hotPool = useMemo(() => ttHotSuggestions(p.cats), [p.cats]);
  const guessItems = useMemo(() => {
    const start = (guessPage * 6) % Math.max(1, hotPool.length);
    const doubled = [...hotPool, ...hotPool];
    return doubled.slice(start, start + 6);
  }, [hotPool, guessPage]);

  // 打开搜索页立即确保后台连接与 WebView 处于预热态
  useEffect(() => {
    warmTikTok();
  }, []);

  // 0ms 本地即时联想 + 90ms 防抖流式拉取远端联想
  useEffect(() => {
    window.clearTimeout(sugTimer.current);
    if (!typing || !q.trim()) {
      setSugs([]);
      return;
    }
    const text = q.trim();
    setSugs(ttLocalSuggest(text));
    let cancelled = false;
    sugTimer.current = window.setTimeout(() => {
      ttSuggest(text, (partial) => {
        if (!cancelled) setSugs(partial);
      }).then((list) => {
        if (!cancelled) setSugs(list);
      });
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(sugTimer.current);
    };
  }, [q, typing]);

  const executeSearch = useCallback(
    async (rawText: string, nextSort = sort, nextTime = publishTime) => {
      const clean = rawText.trim();
      if (!clean) return;
      const myReq = ++reqToken.current;

      setQ(clean);
      setSubmittedQ(clean);
      setTyping(false);
      pushTTSearchHistory(clean);
      inputRef.current?.blur();

      const catMatch = CATS.find((c) => c.zh === clean || c.id === clean.toLowerCase());
      if (catMatch) bump(catMatch.id, 1);

      setTopLoading(true);
      setTopErr(false);
      setTopRes(null);
      setVidRes(null);
      setUsrRes(null);

      try {
        const res = await ttSearchGeneral(clean, {
          sort: nextSort,
          publishTime: nextTime,
          onPartial: (partial) => {
            if (myReq === reqToken.current) setTopRes(partial);
          },
        });
        if (myReq !== reqToken.current) return;
        setTopRes(res);
      } catch {
        if (myReq !== reqToken.current) return;
        setTopErr(true);
      } finally {
        if (myReq === reqToken.current) setTopLoading(false);
      }
    },
    [sort, publishTime]
  );

  useEffect(() => {
    if (initialQuery) executeSearch(initialQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 切换到「视频」或「用户」Tab 时先复用已有结果 0ms 上屏，后台并发补全专属列表
  useEffect(() => {
    if (typing || !submittedQ) return;
    let cancelled = false;
    if (tab === "video" && !vidRes && !vidLoading) {
      if (topRes && topRes.videos.length > 0) setVidRes(topRes);
      setVidLoading(true);
      ttSearchVideos(submittedQ, {
        sort,
        publishTime,
        onPartial: (pRes) => !cancelled && setVidRes(pRes),
      })
        .then((r) => !cancelled && setVidRes(r))
        .catch(() => !cancelled && setVidRes((prev) => prev || topRes || { users: [], videos: [], hashtags: [] }))
        .finally(() => !cancelled && setVidLoading(false));
    } else if (tab === "user" && !usrRes && !usrLoading) {
      if (topRes && topRes.users.length > 0) setUsrRes({ users: topRes.users });
      setUsrLoading(true);
      ttSearchUsers(submittedQ, {
        onPartial: (users) => !cancelled && setUsrRes((prev) => ({ ...prev, users })),
      })
        .then((r) => !cancelled && setUsrRes(r))
        .catch(() => !cancelled && setUsrRes((prev) => prev || { users: topRes?.users || [] }))
        .finally(() => !cancelled && setUsrLoading(false));
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, typing, submittedQ]);

  const applyFilter = (nextSort: TTSearchSort, nextTime: TTSearchPublishTime) => {
    setSort(nextSort);
    setPublishTime(nextTime);
    setFilterOpen(false);
    if (submittedQ) {
      if (tab === "video") {
        setTopRes(null);
        setVidRes(null);
        setVidLoading(true);
        ttSearchVideos(submittedQ, { sort: nextSort, publishTime: nextTime })
          .then(setVidRes)
          .finally(() => setVidLoading(false));
      } else {
        executeSearch(submittedQ, nextSort, nextTime);
      }
    }
  };

  // 分页加载更多（综合）
  const loadMoreTop = async () => {
    if (!topRes?.cursor || !topRes.hasMore || topMoreLoading || topLoading) return;
    setTopMoreLoading(true);
    try {
      const more = await ttSearchGeneral(submittedQ, {
        offset: topRes.cursor,
        searchId: topRes.searchId,
        sort,
        publishTime,
      });
      setTopRes((prev) => {
        if (!prev) return more;
        const seen = new Set(prev.videos.map((v) => v.id));
        return {
          ...prev,
          videos: [...prev.videos, ...more.videos.filter((v) => !seen.has(v.id))],
          cursor: more.cursor,
          hasMore: more.hasMore,
        };
      });
    } catch {
      setTopRes((prev) => (prev ? { ...prev, hasMore: false, cursor: undefined } : prev));
    }
    setTopMoreLoading(false);
  };

  // 分页加载更多（视频）
  const loadMoreVideos = async () => {
    if (!vidRes?.cursor || !vidRes.hasMore || vidMoreLoading || vidLoading) return;
    setVidMoreLoading(true);
    try {
      const more = await ttSearchVideos(submittedQ, {
        offset: vidRes.cursor,
        searchId: vidRes.searchId,
        sort,
        publishTime,
      });
      setVidRes((prev) => {
        if (!prev) return more;
        const seen = new Set(prev.videos.map((v) => v.id));
        return {
          ...prev,
          videos: [...prev.videos, ...more.videos.filter((v) => !seen.has(v.id))],
          cursor: more.cursor,
          hasMore: more.hasMore,
        };
      });
    } catch {
      setVidRes((prev) => (prev ? { ...prev, hasMore: false, cursor: undefined } : prev));
    }
    setVidMoreLoading(false);
  };

  // 分页加载更多（用户）
  const loadMoreUsers = async () => {
    if (!usrRes?.cursor || !usrRes.hasMore || usrMoreLoading || usrLoading) return;
    setUsrMoreLoading(true);
    try {
      const more = await ttSearchUsers(submittedQ, {
        cursor: usrRes.cursor,
        searchId: usrRes.searchId,
      });
      setUsrRes((prev) => {
        if (!prev) return more;
        const seen = new Set(prev.users.map((u) => u.id.toLowerCase()));
        return {
          users: [...prev.users, ...more.users.filter((u) => !seen.has(u.id.toLowerCase()))],
          cursor: more.cursor,
          searchId: prev.searchId || more.searchId,
          hasMore: more.hasMore,
        };
      });
    } catch {
      setUsrRes((prev) => (prev ? { ...prev, hasMore: false, cursor: undefined } : prev));
    }
    setUsrMoreLoading(false);
  };

  const history = p.ttSearchHistory || [];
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
        <button onClick={goBack} className="rounded-full p-1.5 active:bg-white/10" aria-label="返回">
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
            value={q}
            onFocus={() => setTyping(true)}
            onChange={(e) => {
              setQ(e.target.value);
              setTyping(true);
            }}
            placeholder="搜索视频、用户、#话题 或粘贴链接"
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
            /* 1. 搜索落地页：历史记录 + 猜你想搜 + TikTok 热榜 + 分类 */
            <div className="space-y-6 px-4 pt-2">
              {history.length > 0 && (
                <section>
                  <div className="mb-1.5 flex items-center justify-between text-xs text-white/45">
                    <span>搜索历史</span>
                    <button
                      type="button"
                      onClick={clearTTSearchHistory}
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
                          onClick={() => removeTTSearchHistory(item)}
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

              {/* 猜你想搜 */}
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

              {/* TikTok 热搜榜 */}
              <section>
                <div className="mb-2.5 flex items-center gap-1.5 text-[14.5px] font-semibold">
                  <Flame className="h-4 w-4 fill-[#fe2c55] text-[#fe2c55]" />
                  <span className="bg-gradient-to-r from-[#fe2c55] to-amber-300 bg-clip-text text-transparent">
                    TikTok 热搜趋势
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

              {/* 兴趣分类快捷入口 */}
              <section>
                <div className="mb-2.5 text-xs text-white/45">按兴趣频道探索</div>
                <div className="flex flex-wrap gap-2">
                  {CATS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => executeSearch(c.yt[0] || c.zh)}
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
              {/* 直达快捷项 */}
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
                    <div className="truncate text-sm font-medium">直达创作者主页 {q.trim()}</div>
                    <div className="text-xs text-white/45">点击直接查看该账号作品</div>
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

              {/* 搜索当前词本身 */}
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

              {/* 命中的历史搜索 */}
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

              {/* 实时联想建议 */}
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
        /* 3. 搜索结果展示区（TikTok App 构式） */
        <>
          {/* ── 综合 Tab ── */}
          {tab === "top" && (
            <div className="min-h-0 flex-1 overflow-y-auto pb-8" onScroll={(e) => nearBottom(e, loadMoreTop)}>
              {topLoading && !topRes && <SearchGridSkeleton />}
              {!topLoading && topErr && !topRes && (
                <SearchError onRetry={() => executeSearch(submittedQ)} />
              )}
              {topRes && (
                <>
                  {topRes.users.length === 0 && topRes.videos.length === 0 && !topLoading ? (
                    <SearchEmpty query={submittedQ} onTryTag={() => onTag(submittedQ.replace(/^[@#]+/, "").replace(/\s+/g, ""))} />
                  ) : (
                    <>
                      {/* 顶部匹配用户卡片（TikTok App 综合页置顶用户区） */}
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
                          <UserRow u={topRes.users[0]} onCreator={onCreator} />
                        </div>
                      )}

                      {/* 相关 #话题 横向胶囊条 */}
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

                      {/* TikTok App 双列短视频流 */}
                      {topRes.videos.length > 0 && (
                        <SearchVideoGrid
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

          {/* ── 视频 Tab ── */}
          {tab === "video" && (
            <div className="min-h-0 flex-1 overflow-y-auto pb-8" onScroll={(e) => nearBottom(e, loadMoreVideos)}>
              {/* 快捷排序胶囊 */}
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

          {/* ── 用户 Tab ── */}
          {tab === "user" && (
            <div className="min-h-0 flex-1 overflow-y-auto pb-8" onScroll={(e) => nearBottom(e, loadMoreUsers)}>
              {usrLoading && <Spinner className="py-16" />}
              {!usrLoading && usrRes && (
                <>
                  {usrRes.users.length === 0 ? (
                    <SearchEmpty query={submittedQ} desc="未找到匹配的用户，可尝试输入准确的 @用户名" />
                  ) : (
                    <div className="divide-y divide-white/[0.05]">
                      {usrRes.users.map((u) => (
                        <UserRow key={u.id} u={u} onCreator={onCreator} />
                      ))}
                    </div>
                  )}
                  {usrMoreLoading && <Spinner className="py-4" />}
                </>
              )}
            </div>
          )}

          {/* ── 话题 Tab ── */}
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
                              ? `${compact(tg.videoCount)} 个视频`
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

      {/* TikTok App 筛选底部弹层 */}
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
  sort: TTSearchSort;
  publishTime: TTSearchPublishTime;
  onApply: (s: TTSearchSort, t: TTSearchPublishTime) => void;
}) {
  const [s, setS] = useState<TTSearchSort>(sort);
  const [t, setT] = useState<TTSearchPublishTime>(publishTime);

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

function SearchError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-8 py-20 text-center">
      <WifiOff className="h-10 w-10 text-white/40" />
      <div className="text-sm text-white/75">无法连接 TikTok 电脑网页版搜索服务</div>
      <div className="text-xs text-white/40">请确认设备已处于国际网络/代理环境后重试</div>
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
        {desc || "试试更换英文/简短关键词、@创作者用户名 或 #话题标签"}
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

/** TikTok App 构式 #话题挑战详情页 */
export function TagPage({
  name,
  onOpen,
}: {
  name: string;
  onOpen: OpenFeedFn;
}) {
  const cleanName = name.trim().replace(/^#+/, "");
  const [info, setInfo] = useState<TTHashtag>({ name: cleanName });
  const [videos, setVideos] = useState<TTVideo[]>([]);
  const [cursor, setCursor] = useState<string | undefined>();
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const [err, setErr] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let dead = false;
    setLoading(true);
    setErr(false);
    ttHashtag(cleanName, "0", (partial) => {
      if (dead) return;
      setInfo(partial.info);
      setVideos(partial.videos);
    })
      .then((res) => {
        if (dead) return;
        setInfo(res.info);
        setVideos(res.videos);
        setCursor(res.cursor);
        setHasMore(Boolean(res.hasMore));
      })
      .catch(() => !dead && setErr(true))
      .finally(() => !dead && setLoading(false));
    return () => {
      dead = true;
    };
  }, [cleanName, retryTick]);

  const loadMore = async () => {
    if (!cursor || !hasMore || moreLoading || loading) return;
    setMoreLoading(true);
    try {
      const res = await ttHashtag(cleanName, cursor);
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
        <button onClick={goBack} className="rounded-full p-2 active:bg-white/10">
          <ChevronLeft className="h-6 w-6" />
        </button>
        <div className="truncate px-2 text-[16px] font-semibold">#{cleanName}</div>
        <button
          onClick={() => share(`#${cleanName}`, `https://www.tiktok.com/tag/${encodeURIComponent(cleanName)}`)}
          className="rounded-full p-2 active:bg-white/10"
        >
          <Share2 className="h-5 w-5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-20" onScroll={(e) => nearBottom(e, loadMore)}>
        {/* 顶部话题头部卡片 */}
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
              {info.views === undefined && info.videoCount === undefined && <span>TikTok 热门话题</span>}
            </div>
            {info.desc && <p className="mt-2 line-clamp-2 text-xs text-white/65">{info.desc}</p>}
          </div>
        </div>

        {loading && <Spinner className="py-16" />}
        {!loading && err && <SearchError onRetry={() => setRetryTick((x) => x + 1)} />}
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
                  {v.plays !== undefined ? compact(v.plays) : v.likes !== undefined ? compact(v.likes) : ""}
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

      {/* 底部悬浮连刷按钮（TikTok App 话题页底部悬浮栏风格） */}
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
