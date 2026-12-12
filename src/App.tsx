import { useEffect, useState } from "react";
import { Settings, Sparkles, Play, Feather } from "lucide-react";
import { usePrefs, setCats } from "./lib/store";
import { CatGrid } from "./components/ui";
import { SettingsSheet, applyRegion } from "./components/SettingsSheet";
import { CatSheet } from "./components/ui";
import { useLayer } from "./lib/nav";
import { YouTubeApp } from "./yt/YouTubeApp";
import { TikTokApp } from "./tt/TikTokApp";
import { warmTikTok } from "./lib/tiktok";
import { catById } from "./lib/cats";
import { DesktopApp } from "./web/DesktopApp";
import { SITE_NAME, type Site } from "./web/model";

type Mode = "launcher" | "yt" | "tt" | Site;

function Onboarding() {
  const p = usePrefs();
  const [sel, setSel] = useState<string[]>(p.cats);
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  return (
    <div className="absolute inset-0 z-50 flex flex-col bg-[#0f0f0f]">
      <div className="safe-top px-6 pt-10">
        <div className="mb-2 flex items-center gap-2 text-rose-400">
          <Sparkles className="h-5 w-5" />
          <span className="text-sm">只需一步，无需登录</span>
        </div>
        <h1 className="text-2xl font-bold">选择你喜欢的类型</h1>
        <p className="mt-1 text-sm text-white/50">我们会记住它，优先为你推荐。可多选，之后随时修改。</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <CatGrid selected={sel} onToggle={toggle} />
      </div>
      <div className="safe-bottom border-t border-white/10 p-4">
        <button onClick={() => setCats(sel)} className="w-full rounded-full bg-rose-500 py-3.5 font-semibold active:bg-rose-600">
          {sel.length ? `开始使用（已选 ${sel.length} 个）` : "跳过，随机推荐"}
        </button>
      </div>
    </div>
  );
}

function Launcher({ onOpen }: { onOpen: (m: Exclude<Mode, "launcher">) => void }) {
  const p = usePrefs();
  const [settings, setSettings] = useState(false);
  const [cats, setCatsOpen] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => warmTikTok(), 300);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div className="absolute inset-0 overflow-y-auto bg-gradient-to-b from-[#1a1a1f] via-[#0f0f0f] to-[#0f0f0f]">
      <div className="safe-top mx-auto flex min-h-full max-w-md flex-col px-5 pb-8 pt-8">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-orange-400">
              <Feather className="h-5 w-5" />
            </div>
            <div>
              <div className="text-lg font-bold leading-tight">轻看 LiteView</div>
              <div className="text-[11px] text-white/40">免登录 · 不占空间 · 流式播放</div>
            </div>
          </div>
          <button onClick={() => setSettings(true)} className="rounded-full bg-white/10 p-2.5 active:bg-white/20">
            <Settings className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-8 space-y-4">
          <button onClick={() => onOpen("tt")} className="group relative flex h-44 w-full overflow-hidden rounded-3xl bg-black text-left ring-1 ring-white/10 active:scale-[0.98]">
            <div className="absolute -right-8 -top-8 h-44 w-44 rounded-full bg-cyan-400/30 blur-2xl" />
            <div className="absolute -bottom-10 right-10 h-40 w-40 rounded-full bg-pink-500/40 blur-2xl" />
            <div className="relative z-10 flex flex-1 flex-col justify-between p-5">
              <div>
                <div className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px]">竖屏沉浸 · 上下滑动</div>
                <div className="mt-3 text-2xl font-extrabold tracking-tight">
                  <span className="text-cyan-300">短</span>
                  <span className="text-white">视</span>
                  <span className="text-pink-400">频</span>
                  <span className="ml-2 text-base font-semibold text-white/70">TikTok 风格</span>
                </div>
                <div className="mt-1 text-xs text-white/50">推荐 / 关注 / 发现 / 搜索 / 主页 / 点赞收藏</div>
              </div>
              <div className="flex items-center gap-1 text-sm font-medium text-white/90">
                进入 <Play className="h-4 w-4 fill-white" />
              </div>
            </div>
            <div className="relative z-10 my-4 mr-4 hidden aspect-[9/16] h-[calc(100%-2rem)] rounded-2xl bg-gradient-to-b from-zinc-800 to-zinc-900 ring-1 ring-white/10 min-[360px]:block" style={{ transform: "rotate(5deg)" }}>
              <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 flex-col gap-1.5">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-3 w-3 rounded-full bg-white/70" />
                ))}
              </div>
            </div>
          </button>

          <button onClick={() => onOpen("yt")} className="group relative flex h-44 w-full overflow-hidden rounded-3xl bg-[#181818] text-left ring-1 ring-white/10 active:scale-[0.98]">
            <div className="absolute -left-10 -top-10 h-40 w-40 rounded-full bg-red-600/30 blur-2xl" />
            <div className="relative z-10 flex flex-1 flex-col justify-between p-5">
              <div>
                <div className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px]">首页 · Shorts · 订阅 · 媒体库</div>
                <div className="mt-3 flex items-center gap-2 text-2xl font-extrabold tracking-tight">
                  <span className="flex h-7 w-10 items-center justify-center rounded-lg bg-red-600">
                    <Play className="h-4 w-4 fill-white" />
                  </span>
                  长视频
                  <span className="text-base font-semibold text-white/70">YouTube 风格</span>
                </div>
                <div className="mt-1 text-xs text-white/50">搜索建议 / 评论 / 相关推荐 / 订阅 / 稍后观看</div>
              </div>
              <div className="flex items-center gap-1 text-sm font-medium text-white/90">
                进入 <Play className="h-4 w-4 fill-white" />
              </div>
            </div>
            <div className="relative z-10 flex w-28 flex-col justify-center gap-2 pr-4">
              {[0, 1].map((i) => (
                <div key={i} className="aspect-video rounded-lg bg-gradient-to-br from-zinc-700 to-zinc-800 ring-1 ring-white/10" style={{ transform: `translateX(${i * 8}px)` }} />
              ))}
            </div>
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3">
          {(["douyin", "bili", "kuaishou"] as const).map((site) => <button key={site} onClick={() => onOpen(site)} className="rounded-2xl bg-white/10 px-2 py-5 text-center ring-1 ring-white/10 active:bg-white/20">
            <span className={`block text-lg font-bold ${site === "bili" ? "text-pink-400" : site === "kuaishou" ? "text-orange-400" : "text-cyan-300"}`}>{SITE_NAME[site]}</span>
            <span className="mt-2 block text-[10px] text-white/45">电脑网页 · 手机体验</span>
          </button>)}
        </div>
        <div className="mt-6 rounded-2xl bg-white/5 p-4">
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium">我喜欢的类型</div>
            <button onClick={() => setCatsOpen(true)} className="text-xs text-rose-400">
              修改
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {p.cats.length === 0 && <span className="text-xs text-white/40">未选择，将随机推荐全部类型</span>}
            {p.cats.map((id) => (
              <span key={id} className="rounded-full bg-white/10 px-3 py-1 text-xs">
                {catById(id)?.emoji} {catById(id)?.zh}
              </span>
            ))}
          </div>
        </div>

        <div className="mt-auto pt-8 text-center text-[11px] leading-relaxed text-white/30">
          内容来自五个平台电脑网页 · 本机仅存有上限的精简列表与续播秒数
          <br />
          点赞、关注、订阅均只保存在本机

        </div>
      </div>
      <SettingsSheet open={settings} onClose={() => setSettings(false)} />
      <CatSheet open={cats} onClose={() => setCatsOpen(false)} />
    </div>
  );
}

function Shell({ mode, onExit, children }: { mode: Mode; onExit: () => void; children: React.ReactNode }) {
  useLayer(mode !== "launcher", onExit);
  return <>{children}</>;
}

export default function App() {
  const p = usePrefs();
  const [mode, setMode] = useState<Mode>("launcher");

  useEffect(() => {
    applyRegion(p.region);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.region]);

  return (
    <div className="relative mx-auto h-full w-full max-w-[1100px] overflow-hidden bg-[#0f0f0f] text-white">
      <Launcher onOpen={setMode} />
      {!p.onboarded && <Onboarding />}
      <Shell mode={mode} onExit={() => setMode("launcher")}>
        {mode === "tt" && <TikTokApp />}
        {mode === "yt" && <YouTubeApp />}
        {(mode === "douyin" || mode === "bili" || mode === "kuaishou") && <DesktopApp key={mode} site={mode} />}
      </Shell>
    </div>
  );
}
