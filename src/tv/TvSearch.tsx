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
import { ttHotSuggestions, ttSearchVideos, ttSuggest, type TTVideo } from "../lib/tiktok";
import { ytSearch, ytSuggest, ytThumb, type YTVideo } from "../lib/youtube";
import { SITE_NAME, type Video } from "../web/model";
import { browse, formatWebDuration, webHotSuggestions, webSearchVideos, webSuggest } from "../web/source";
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
  const [error, setError] = useState(false);

  const [ytResults, setYtResults] = useState<YTVideo[]>([]);
  const [ttResults, setTtResults] = useState<TTVideo[]>([]);
  const [webResults, setWebResults] = useState<Video[]>([]);

  const ctlRef = useRef<AbortController | null>(null);

  const hotList = useMemo(() => {
    if (platform === "tt" || platform === "yt") {
      return ttHotSuggestions(p.cats).slice(0, 10).map((x) => x.q);
    }
    if (platform === "bili") {
      return ["科技测评", "纪录片", "音乐现场", "美食探店", "游戏攻略", "影视解说", "科普", "动画"];
    }
    return webHotSuggestions(platform, p.cats).slice(0, 10).map((x) => x.q);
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
        ytSuggest(q).then((l) => setSuggests(l.slice(0, 8))).catch(() => {});
      } else if (platform === "tt") {
        ttSuggest(q, (l) => setSuggests(l.slice(0, 8))).then((l) => setSuggests(l.slice(0, 8))).catch(() => {});
      } else if (platform === "douyin" || platform === "kuaishou") {
        webSuggest(platform, q, (l) => setSuggests(l.slice(0, 8))).then((l) => setSuggests(l.slice(0, 8))).catch(() => {});
      } else {
        setSuggests([]);
      }
    }, 220);
    return () => window.clearTimeout(t);
  }, [input, platform]);

  const runSearch = useCallback(async (raw: string, targetPlatform: TvPlatform = platform) => {
    const q = raw.trim();
    if (!q) return;
    setInput(q);
    setSubmitted(q);
    setShowKeyboard(false);
    setLoading(true);
    setError(false);
    setYtResults([]);
    setTtResults([]);
    setWebResults([]);
    ctlRef.current?.abort();
    const ctl = new AbortController();
    ctlRef.current = ctl;

    if (targetPlatform === "tt") pushTTSearchHistory(q);
    else if (targetPlatform === "douyin" || targetPlatform === "kuaishou") pushWebSearchHistory(targetPlatform, q);

    try {
      if (targetPlatform === "yt") {
        const res = await ytSearch(q);
        if (!ctl.signal.aborted) setYtResults(res.videos);
      } else if (targetPlatform === "tt") {
        const res = await ttSearchVideos(q, {
          onPartial: (part) => {
            if (!ctl.signal.aborted && part.videos.length) setTtResults(part.videos);
          },
        });
        if (!ctl.signal.aborted) setTtResults(res.videos);
      } else if (targetPlatform === "bili") {
        const page = await browse("bili", { name: "推荐" }, q, 1, ctl.signal);
        if (!ctl.signal.aborted) setWebResults(page.videos);
      } else {
        const res = await webSearchVideos(targetPlatform, q, {
          signal: ctl.signal,
          onPartial: (part) => {
            if (!ctl.signal.aborted && part.videos.length) setWebResults(part.videos);
          },
        });
        if (!ctl.signal.aborted) setWebResults(res.videos);
      }
    } catch {
      if (!ctl.signal.aborted) setError(true);
    } finally {
      if (!ctl.signal.aborted) setLoading(false);
    }
  }, [platform]);

  const pressKey = (k: string) => {
    if (k === "⌫") setInput((s) => s.slice(0, -1));
    else if (k === "空格") setInput((s) => s + " ");
    else if (k === "清空") setInput("");
    else if (k === "搜索") void runSearch(input);
    else setInput((s) => s + k.toLowerCase());
  };

  const resultCount = platform === "yt" ? ytResults.length : platform === "tt" ? ttResults.length : webResults.length;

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
            placeholder={`在 ${PLATFORM_LABELS[platform]} 中搜索（支持语音/键盘/下方遥控小键盘）`}
            className="min-w-0 flex-1 bg-transparent text-lg text-white placeholder-white/40 outline-none"
          />
          <button
            type="submit"
            className="rounded-xl bg-rose-500 px-5 py-2 text-base font-bold text-white"
          >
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

      {/* Hot tags & Search history when not showing results or before search */}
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
              {resultCount > 0 && <span className="ml-2 text-sm font-normal text-white/50">({resultCount})</span>}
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
        </div>
      )}
    </div>
  );
}
