import { useState } from "react";
import { CatGrid, Sheet } from "./ui";
import { usePrefs, setPrefs, setCats, resetAll, storageBytes } from "../lib/store";
import { REGIONS } from "../lib/cats";
import { clearMemoryCache, lang } from "../lib/http";

export function applyRegion(code: string) {
  lang.gl = code;
}

export function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = usePrefs();
  const [msg, setMsg] = useState("");
  const kb = (storageBytes() / 1024).toFixed(1);

  const clearCache = async () => {
    clearMemoryCache();
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      sessionStorage.clear();
    } catch {
      /* ignore */
    }
    setMsg("已清理内存缓存");
    setTimeout(() => setMsg(""), 1800);
  };

  return (
    <Sheet open={open} onClose={onClose} title="设置" height="82%">
      <div className="space-y-5 px-4 pb-8 text-sm">
        <section>
          <div className="mb-1 font-medium">我喜欢的类型</div>
          <p className="text-xs text-white/45">可选，不选择则推荐全部类型，随时修改。</p>
          <CatGrid selected={p.cats} onToggle={(id) => setCats(p.cats.includes(id) ? p.cats.filter((c) => c !== id) : [...p.cats, id])} />
        </section>
        <section>
          <div className="mb-2 text-white/50">内容地区</div>
          <div className="flex flex-wrap gap-2">
            {REGIONS.map((r) => (
              <button
                key={r.code}
                onClick={() => {
                  applyRegion(r.code);
                  setPrefs({ region: r.code });
                }}
                className={`rounded-full px-3.5 py-1.5 ${p.region === r.code ? "bg-white text-black" : "bg-white/10 text-white/80"}`}
              >
                {r.zh}
              </button>
            ))}
          </div>
          <div className="mt-1.5 text-xs text-white/40">决定抓取哪个地区的网页版内容（需要对应网络环境可访问）。</div>
        </section>

        <section className="flex items-center justify-between">
          <div>
            <div>默认开启声音</div>
            <div className="text-xs text-white/40">关闭后视频默认静音，可在播放时点击开启</div>
          </div>
          <button onClick={() => setPrefs({ sound: !p.sound })} className={`h-7 w-12 rounded-full p-0.5 transition ${p.sound ? "bg-rose-500" : "bg-white/20"}`}>
            <div className={`h-6 w-6 rounded-full bg-white transition ${p.sound ? "translate-x-5" : ""}`} />
          </button>
        </section>

        <section className="rounded-2xl bg-white/5 p-4">
          <div className="mb-1 font-medium">🪶 存储占用</div>
          <div className="text-white/70">
            本应用数据：<b className="text-white">{kb} KB</b>（仅保存有上限的精简列表、偏好与续播秒数）
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-white/50">
            <li>不下载、不保存任何视频和图片，全部在线流式播放</li>
            <li>网页内容只放在内存里，退出即释放</li>
            <li>安卓 WebView 已设置为"禁用磁盘缓存"，退出应用时自动清空</li>
            <li>各列表都有数量上限，不会无限增长</li>
          </ul>
          <button onClick={clearCache} className="mt-3 rounded-full bg-white/10 px-4 py-2 active:bg-white/20">
            立即清理缓存
          </button>
          {msg && <span className="ml-3 text-emerald-400">{msg}</span>}
        </section>

        <section>
          <button
            onClick={() => {
              if (confirm("确定清除所有喜欢类型、点赞、收藏、关注和历史吗？")) resetAll();
            }}
            className="w-full rounded-xl border border-rose-500/50 py-3 text-rose-400 active:bg-rose-500/10"
          >
            清除全部本地数据
          </button>
        </section>

        <section className="text-xs leading-relaxed text-white/40">
          LiteView 不需要登录。内容来自 YouTube / TikTok / 抖音 / bilibili / 快手电脑网页版公开页面，仅在设备上实时解析并播放；所有版权归原平台及创作者所有。点赞 / 关注 / 订阅 / 收藏均为本机记录，不会同步到官方账号。
        </section>
      </div>
    </Sheet>
  );
}
