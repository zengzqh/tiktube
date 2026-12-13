import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, Trash2, Play, Flame, History, Keyboard } from "lucide-react";
import { Img, Spinner } from "../components/ui";
import { compact } from "../lib/format";
import {
  clearWebSearchHistory,
  clearTTSearchHistory,
  pushTTSearchHistory,
  pushWebSearchHistory,
  usePrefs,
} from "../lib/store";
import {
  prefetchVideoStreams,
  ttHotSuggestions,
  ttSearchVideos,
  ttSuggest,
  type TTSearchPublishTime,
  type TTSearchSort,
  type TTVideo,
} from "../lib/tiktok";
import { ytMore, ytSearch, ytSuggest, ytThumb, type YTVideo } from "../lib/youtube";
import { mergeVideos, SITE_NAME, type Video } from "../web/model";
import {
  browse,
  formatWebDuration,
  prefetchWebStreams,
  webHotSuggestions,
  webSearchVideos,
  webSuggest,
} from "../web/source";
import type { TvShortEntry } from "./TvPlayers";

export type TvPlatform = "tt" | "yt" | "douyin" | "kuaishou" | "bili";

const PLATFORM_LABELS: Record<TvPlatform, string> = {
  yt: "YouTube 长视频",
  tt: "TikTok 短视频",
  douyin: "抖音",
  kuaishou: "快手",
  bili: "bilibili",
};

const TV_KEYS = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
  ["A", "S", "D", "F", "G", "H", "J", "K", "L", "⌫"],
  ["Z", "X", "C", "V", "B", "N", "M", "空格", "清空", "搜索"],
];

const SORT_OPTS: { id: TTSearchSort; label: string }[] = [
  { id: "0", label: "综合排序" },
  { id: "1", label: "最多点赞" },
  { id: "3", label: "最新发布" },
];

const TIME_OPTS: { id: TTSearchPublishTime; label: string }[] = [
  { id: "0", label: "不限时间" },
  { id: "1", label: "1天内" },
  { id: "7", label: "7天内" },
  { id: "30", label: "30天内" },
];

interface Props {
  initialPlatform: TvPlatform;
  onPlayYt: (v: YTVideo) => void;
  onPlayBili: (v: Video) => void;
  onPlayShort: (entries: TvShortEntry[], index: number) => void;
}

export function TvSearch({ initialPlatform, onPlayYt, onPlayBili, onPlayShort }: Props) {
  const p = usePrefs();
  const [platform, setPlatform] = useState<TvPlatform>(initialPlatform);
  const [input, setInput] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [suggests, setSuggests] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [sort, setSort] = useState<TTSearchSort>("0");
  const [publishTime, setPublishTime] = useState<TTSearchPublishTime>("0");

  const [ytResults, setYtResults] = useState<YTVideo[]>([]);
  const [ytToken, setYtToken] = useState<string | undefined>();

  const [ttResults, setTtResults] = useState<TTVideo[]>([]);
  const [ttCursor, setTtCursor] = useState<{ offset?: string; searchId?: string; hasMore: boolean }>({ hasMore: false });

  const [webResults, setWebResults] = useState<Video[]>([]);
  const [webPaging, setWebPaging] = useState<{ page: number; cursor?: string; hasMore: boolean }>({
    page: 1,
    hasMore: false,
  });

  const ctlRef = useRef<AbortController | null>(null);
  const focusPrefetchTimer = useRef<number | undefined>(undefined);

  const hotList = useMemo(() => {
    if (platform === "tt" || platform === "yt") {
      return ttHotSuggestions(p.cats).slice(0, 12).map((x) => x.q);
    }
    if (platform === "bili") {
      return ["科技测评", "纪录片", "音乐现场", "美食探店", "游戏攻略", "影视解说", "科普", "动画", "4K风景", "数码开箱"];
    }
    return webHotSuggestions(platform, p.cats).slice(0, 12).map((x) => x.q);
  }, [platform, p.cats]);

  const historyList = useMemo(() => {
    if (platform === "tt") return p.ttSearchHistory;
    if (platform === "douyin" || platform === "kuaishou") return p.webSearchHistory[platform];
    return [];
  }, [platform, p.ttSearchHistory, p.webSearchHistory]);

  useEffect(() => {
    const q = input.trim();
    if (!q) {
      setSuggests([]);
      return;
    }
    const t = window.setTimeout(() => {
      if (platform === "yt") {
        ytSuggest(q).then((l) => setSuggests(l.slice(0, 10))).catch(() => {});
      } else if (platform === "tt") {
        ttSuggest(q, (l) => setSuggests(l.slice(0, 10))).then((l) => setSuggests(l.slice(0, 10))).catch(() => {});
      } else if (platform === "douyin" || platform === "kuaishou") {
        webSuggest(platform, q, (l) => setSuggests(l.slice(0, 10))).then((l) => setSuggests(l.slice(0, 10))).catch(() => {});
      } else {
        setSuggests([]);
      }
    }, 220);
    return () => window.clearTimeout(t);
  }, [input, platform]);

  const runSearch = useCallback(
    async (
      raw: string,
      targetPlatform: TvPlatform = platform,
      nextSort: TTSearchSort = sort,
      nextTime: TTSearchPublishTime = publishTime
    ) => {
      const q = raw.trim();
      if (!q) return;
      setInput(q);
      setSubmitted(q);
      setShowKeyboard(false);
      setLoading(true);
      setLoadingMore(false);
      setError(false);
      setYtResults([]);
      setYtToken(undefined);
      setTtResults([]);
      setTtCursor({ hasMore: false });
      setWebResults([]);
      setWebPaging({ page: 1, hasMore: false });
      ctlRef.current?.abort();
      const ctl = new AbortController();
      ctlRef.current = ctl;

      if (targetPlatform === "tt") pushTTSearchHistory(q);
      else if (targetPlatform === "douyin" || targetPlatform === "kuaishou") pushWebSearchHistory(targetPlatform, q);

      try {
        if (targetPlatform === "yt") {
          const res = await ytSearch(q);
          if (!ctl.signal.aborted) {
            setYtResults(res.videos);
            setYtToken(res.token);
          }
        } else if (targetPlatform === "tt") {
          const res = await ttSearchVideos(q, {
            offset: "0",
            sort: nextSort,
            publishTime: nextTime,
            onPartial: (part) => {
              if (!ctl.signal.aborted && part.videos.length) setTtResults(part.videos);
            },
          });
          if (!ctl.signal.aborted) {
            setTtResults(res.videos);
            setTtCursor({
              offset: res.cursor,
              searchId: res.searchId,
              hasMore: Boolean(res.hasMore && res.cursor),
            });
            prefetchVideoStreams(res.videos, 3);
          }
        } else if (targetPlatform === "bili") {
          const page = await browse("bili", { name: "推荐" }, q, 1, ctl.signal);
          if (!ctl.signal.aborted) {
            setWebResults(page.videos);
            setWebPaging({ page: 1, hasMore: page.videos.length >= 8 });
            prefetchWebStreams("bili", page.videos, 2);
          }
        } else {
          const res = await webSearchVideos(targetPlatform, q, {
            page: 1,
            sort: nextSort === "3" ? "3" : nextSort === "1" ? "1" : "0",
            publishTime: nextTime === "1" || nextTime === "7" || nextTime === "30" ? nextTime : "0",
            signal: ctl.signal,
            onPartial: (part) => {
              if (!ctl.signal.aborted && part.videos.length) setWebResults(part.videos);
            },
          });
          if (!ctl.signal.aborted) {
            setWebResults(res.videos);
            setWebPaging({
              page: 1,
              cursor: res.cursor,
              hasMore: Boolean(res.hasMore || res.videos.length >= 8),
            });
            prefetchWebStreams(targetPlatform, res.videos, 2);
          }
        }
      } catch {
        if (!ctl.signal.aborted) setError(true);
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    },
    [platform, sort, publishTime]
  );

  const loadMoreResults = useCallback(async () => {
    if (!submitted || loading || loadingMore) return;
    setLoadingMore(true);
    const ctl = ctlRef.current ?? new AbortController();
    try {
      if (platform === "yt") {
        if (!ytToken) return;
        const more = await ytMore(ytToken);
        if (!ctl.signal.aborted) {
          setYtResults((old) => {
            const seen = new Set(old.map((v) => v.id));
            return [...old, ...more.videos.filter((v) => !seen.has(v.id))];
          });
          setYtToken(more.token);
        }
      } else if (platform === "tt") {
        if (!ttCursor.hasMore || !ttCursor.offset) return;
        const res = await ttSearchVideos(submitted, {
          offset: ttCursor.offset,
          searchId: ttCursor.searchId,
          sort,
          publishTime,
        });
        if (!ctl.signal.aborted) {
          setTtResults((old) => {
            const seen = new Set(old.map((v) => v.id));
            const next = res.videos.filter((v) => !seen.has(v.id));
            return [...old, ...next];
          });
          setTtCursor({
            offset: res.cursor,
            searchId: res.searchId || ttCursor.searchId,
            hasMore: Boolean(res.hasMore && res.cursor && res.videos.length > 0),
          });
          prefetchVideoStreams(res.videos, 2);
        }
      } else if (platform === "bili") {
        const nextPage = webPaging.page + 1;
        const page = await browse("bili", { name: "推荐" }, submitted, nextPage, ctl.signal);
        if (!ctl.signal.aborted) {
          let added = 0;
          setWebResults((old) => {
            const merged = mergeVideos(old, page.videos);
            added = merged.length - old.length;
            return merged;
          });
          setWebPaging({ page: nextPage, hasMore: added > 0 && page.videos.length >= 6 });
        }
      } else {
        const nextPage = webPaging.page + 1;
        const res = await webSearchVideos(platform, submitted, {
          page: nextPage,
          cursor: webPaging.cursor,
          sort: sort === "3" ? "3" : sort === "1" ? "1" : "0",
          publishTime: publishTime === "1" || publishTime === "7" || publishTime === "30" ? publishTime : "0",
          signal: ctl.signal,
        });
        if (!ctl.signal.aborted) {
          let added = 0;
          setWebResults((old) => {
            const merged = mergeVideos(old, res.videos);
            added = merged.length - old.length;
            return merged;
          });
          setWebPaging({
            page: nextPage,
            cursor: res.cursor,
            hasMore: added > 0 && Boolean(res.hasMore || res.cursor),
          });
          prefetchWebStreams(platform, res.videos, 2);
        }
      }
    } catch {
      // keep existing results intact
    } finally {
      setLoadingMore(false);
    }
  }, [submitted, loading, loadingMore, platform, ytToken, ttCursor, sort, publishTime, webPaging]);

  const scheduleFocusPrefetch = (task: () => void) => {
    if (focusPrefetchTimer.current) window.clearTimeout(focusPrefetchTimer.current);
    focusPrefetchTimer.current = window.setTimeout(task, 140);
  };

  useEffect(() => {
    return () => {
      if (focusPrefetchTimer.current) window.clearTimeout(focusPrefetchTimer.current);
      ctlRef.current?.abort();
    };
  }, []);

  const pressKey = (k: string) => {
    if (k === "⌫") setInput((s) => s.slice(0, -1));
    else if (k === "空格") setInput((s) => s + " ");
    else if (k === "清空") setInput("");
    else if (k === "搜索") void runSearch(input);
    else setInput((s) => s + k.toLowerCase());
  };

  const resultCount = platform === "yt" ? ytResults.length : platform === "tt" ? ttResults.length : webResults.length;
  const canLoadMore =
    platform === "yt"
      ? Boolean(ytToken)
      : platform === "tt"
        ? ttCursor.hasMore
        : webPaging.hasMore;

  return (
    <div className="space-y-6 pb-12">
      {/* Platform selector pills */}
      <div className="flex flex-wrap items-center gap-3">
        {(["yt", "tt", "douyin", "kuaishou", "bili"] as TvPlatform[]).map((pl) => (
          <button
            key={pl}
            onClick={() => {
              setPlatform(pl);
              if (submitted) void runSearch(submitted, pl);
            }}
            className={`rounded-2xl px-5 py-2.5 text-base font-semibold transition ${
              platform === pl ? "bg-white text-black" : "bg-white/10 text-white/75 hover:bg-white/20"
            }`}
          >
            {PLATFORM_LABELS[pl]}
          </button>
        ))}
      </div>

      {/* Search bar */}
      <div className="flex items-center gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(input);
          }}
          className="flex flex-1 items-center gap-3 rounded-2xl bg-white/10 px-5 py-3.5 ring-1 ring-white/15"
        >
          <Search className="h-6 w-6 shrink-0 text-white/60" />
          <input
            aria-label="TV 搜索框"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`在 ${PLATFORM_LABELS[platform]} 中搜索（支持关键词 / 粘贴视频链接）`}
            className="min-w-0 flex-1 bg-transparent text-lg text-white placeholder-white/40 outline-none"
          />
          <button type="submit" className="rounded-xl bg-rose-500 px-5 py-2 text-base font-bold text-white">
            搜索
          </button>
        </form>
        <button
          onClick={() => setShowKeyboard((v) => !v)}
          className={`flex items-center gap-2 rounded-2xl px-5 py-4 text-base font-medium ${
            showKeyboard ? "bg-cyan-400 text-black" : "bg-white/10 text-white"
          }`}
        >
          <Keyboard className="h-5 w-5" /> {showKeyboard ? "收起键盘" : "遥控键盘"}
        </button>
      </div>

      {/* Optional Remote On-Screen Keyboard */}
      {showKeyboard && (
        <div className="rounded-3xl bg-white/[0.06] p-5 ring-1 ring-white/10">
          <div className="space-y-2.5">
            {TV_KEYS.map((row, rIdx) => (
              <div key={rIdx} className="grid grid-cols-10 gap-2">
                {row.map((k) => (
                  <button
                    key={k}
                    onClick={() => pressKey(k)}
                    className={`rounded-xl py-3 text-base font-semibold ${
                      k === "搜索"
                        ? "bg-rose-500 text-white"
                        : k === "清空" || k === "⌫"
                          ? "bg-white/20 text-amber-300"
                          : "bg-white/10 text-white hover:bg-white/20"
                    }`}
                  >
                    {k}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sort & Time filters for short-video platforms */}
      {(platform === "tt" || platform === "douyin" || platform === "kuaishou") && (
        <div className="flex flex-wrap items-center gap-2">
          {SORT_OPTS.map((opt) => (
            <button
              key={opt.id}
              onClick={() => {
                setSort(opt.id);
                if (submitted) void runSearch(submitted, platform, opt.id, publishTime);
              }}
              className={`rounded-full px-4 py-1.5 text-sm font-medium ${
                sort === opt.id ? "bg-white text-black" : "bg-white/10 text-white/75"
              }`}
            >
              {opt.label}
            </button>
          ))}
          <span className="mx-1 text-white/25">|</span>
          {TIME_OPTS.map((opt) => (
            <button
              key={opt.id}
              onClick={() => {
                setPublishTime(opt.id);
                if (submitted) void runSearch(submitted, platform, sort, opt.id);
              }}
              className={`rounded-full px-4 py-1.5 text-sm font-medium ${
                publishTime === opt.id ? "bg-cyan-400 text-black" : "bg-white/10 text-white/75"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {/* Live suggestions */}
      {suggests.length > 0 && (
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-sm text-white/50">猜你想搜：</span>
          {suggests.map((s) => (
            <button
              key={s}
              onClick={() => void runSearch(s)}
              className="rounded-full bg-white/10 px-4 py-2 text-sm text-white hover:bg-white/20"
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {/* Hot tags & Search history */}
      {!submitted && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-3xl bg-white/[0.05] p-6 ring-1 ring-white/10">
            <div className="mb-4 flex items-center gap-2 text-lg font-bold">
              <Flame className="h-5 w-5 text-rose-400" /> 热门搜索（一键直达）
            </div>
            <div className="flex flex-wrap gap-3">
              {hotList.map((tag) => (
                <button
                  key={tag}
                  onClick={() => void runSearch(tag)}
                  className="rounded-2xl bg-white/10 px-4 py-2.5 text-base font-medium hover:bg-white/20"
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-3xl bg-white/[0.05] p-6 ring-1 ring-white/10">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2 text-lg font-bold">
                <History className="h-5 w-5 text-cyan-300" /> 最近搜索
              </div>
              {historyList.length > 0 && (
                <button
                  onClick={() => {
                    if (platform === "tt") clearTTSearchHistory();
                    else if (platform === "douyin" || platform === "kuaishou") clearWebSearchHistory(platform);
                  }}
                  className="flex items-center gap-1 rounded-xl bg-white/10 px-3 py-1.5 text-sm text-white/70"
                >
                  <Trash2 className="h-4 w-4" /> 清空
                </button>
              )}
            </div>
            {historyList.length === 0 ? (
              <div className="text-sm text-white/40">暂无本机搜索记录（点击左侧热门词或使用上方搜索框）</div>
            ) : (
              <div className="flex flex-wrap gap-3">
                {historyList.map((h) => (
                  <button
                    key={h}
                    onClick={() => void runSearch(h)}
                    className="rounded-2xl bg-white/10 px-4 py-2.5 text-base hover:bg-white/20"
                  >
                    {h}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Results */}
      {submitted && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-lg font-bold">
              “{submitted}” 在 {PLATFORM_LABELS[platform]} 的搜索结果
              {resultCount > 0 && <span className="ml-2 text-sm font-normal text-white/50">({resultCount} 条)</span>}
            </div>
            <button
              onClick={() => { setSubmitted(""); setYtResults([]); setTtResults([]); setWebResults([]); }}
              className="rounded-xl bg-white/10 px-4 py-2 text-sm text-white/80"
            >
              返回热搜词
            </button>
          </div>

          {loading && resultCount === 0 && (
            <div className="flex h-48 items-center justify-center"><Spinner /></div>
          )}

          {!loading && error && resultCount === 0 && (
            <div className="rounded-3xl bg-white/5 p-8 text-center">
              <p className="text-base text-white/75">搜索请求失败或网络不可达</p>
              <button onClick={() => void runSearch(submitted)} className="mt-4 rounded-2xl bg-rose-500 px-6 py-2.5 text-base font-semibold">
                重试
              </button>
            </div>
          )}

          {!loading && !error && resultCount === 0 && (
            <div className="rounded-3xl bg-white/5 p-8 text-center text-white/60">
              暂未找到相关视频，请尝试更换关键词或切换平台
            </div>
          )}

          {platform === "yt" && ytResults.length > 0 && (
            <div className="grid grid-cols-2 gap-5 lg:grid-cols-3 xl:grid-cols-4">
              {ytResults.map((v) => (
                <button
                  key={v.id}
                  data-tv-card=""
                  onClick={() => onPlayYt(v)}
                  className="overflow-hidden rounded-2xl bg-white/[0.06] text-left ring-1 ring-white/10"
                >
                  <div className="relative aspect-video bg-zinc-900">
                    <Img src={ytThumb(v.id)} className="h-full w-full object-cover" />
                    {v.dur && <span className="absolute bottom-2 right-2 rounded bg-black/80 px-2 py-0.5 text-xs">{v.dur}</span>}
                  </div>
                  <div className="p-3.5">
                    <div className="line-clamp-2 text-base font-semibold leading-snug">{v.title}</div>
                    <div className="mt-2 truncate text-sm text-white/55">{v.channel} {v.views ? `· ${v.views}` : ""}</div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {platform === "tt" && ttResults.length > 0 && (
            <div className="grid grid-cols-3 gap-5 lg:grid-cols-4 xl:grid-cols-5">
              {ttResults.map((v, i) => (
                <button
                  key={v.id}
                  data-tv-card=""
                  onFocus={() => scheduleFocusPrefetch(() => prefetchVideoStreams([v], 1))}
                  onClick={() => onPlayShort(ttResults.map((item) => ({ site: "tt" as const, video: item })), i)}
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
          )}

          {(platform === "douyin" || platform === "kuaishou" || platform === "bili") && webResults.length > 0 && (
            <div className={`grid gap-5 ${platform === "bili" ? "grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" : "grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"}`}>
              {webResults.map((v, i) => (
                <button
                  key={v.id}
                  data-tv-card=""
                  onFocus={() => scheduleFocusPrefetch(() => prefetchWebStreams(platform, [v], 1))}
                  onClick={() => {
                    if (platform === "bili") onPlayBili(v);
                    else onPlayShort(webResults.map((item) => ({ site: platform, video: item })), i);
                  }}
                  className="overflow-hidden rounded-2xl bg-white/[0.06] text-left ring-1 ring-white/10"
                >
                  <div className={`relative bg-zinc-900 ${platform === "bili" ? "aspect-video" : "aspect-[9/14]"}`}>
                    <Img src={v.cover} className="h-full w-full object-cover" />
                    <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-xs">
                      <Play className="h-3 w-3 fill-white" /> {formatWebDuration(v.duration) || SITE_NAME[platform]}
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="line-clamp-2 text-sm font-medium">{v.title || v.id}</div>
                    <div className="mt-1 truncate text-xs text-white/55">{v.author || SITE_NAME[platform]}</div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {canLoadMore && resultCount > 0 && (
            <div className="flex justify-center pt-4">
              <button
                onClick={() => void loadMoreResults()}
                disabled={loadingMore}
                className="rounded-2xl bg-white/15 px-8 py-3 text-base font-semibold disabled:opacity-50"
              >
                {loadingMore ? "加载更多中..." : "加载更多搜索结果"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
