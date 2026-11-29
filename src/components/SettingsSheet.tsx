import { useEffect, useState } from "react";
import { Sheet } from "./ui";
import { usePrefs, setPrefs, resetAll, storageBytes } from "../lib/store";
import { REGIONS } from "../lib/cats";
import { clearMemoryCache, lang } from "../lib/http";
import {
  getProxyPrefs,
  setProxyPrefs,
  proxySupported,
  connect,
  disconnect,
  getStatus,
  type ProxyStatus,
} from "../lib/proxy";

export function applyRegion(code: string) {
  lang.gl = code;
}

function ProxySection() {
  const [sub, setSub] = useState("");
  const [auto, setAuto] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<ProxyStatus>({ supported: proxySupported(), running: false, servers: 0 });
  const supported = proxySupported();

  useEffect(() => {
    const prefs = getProxyPrefs();
    setSub(prefs.subscription);
    setAuto(prefs.autoConnect);
    if (!supported) return;
    let cancelled = false;
    const refresh = () => getStatus().then(value => { if (!cancelled) setStatus(value); }).catch(() => {});
    void refresh();
    const timer = setInterval(refresh, 3000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [supported]);

  const save = (next: { subscription?: string; autoConnect?: boolean }) => {
    const cur = getProxyPrefs();
    const merged = { ...cur, ...next };
    setProxyPrefs(merged);
    return merged;
  };

  const onConnect = async () => {
    setBusy(true);
    setStatus((s) => ({ ...s, error: undefined }));
    try {
      save({ subscription: sub, autoConnect: auto });
      const st = await connect();
      setStatus(st);
      if (!st.running && st.error) setStatus((s) => ({ ...s, error: st.error }));
    } catch (e) {
      setStatus((s) => ({ ...s, running: false, error: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const onDisconnect = async () => {
    setBusy(true);
    try {
      await disconnect();
      setStatus((s) => ({ ...s, running: false }));
    } catch (error) {
      setStatus(s => ({ ...s, error: (error as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl bg-white/5 p-4">
      <div className="mb-1 flex items-center gap-2 font-medium">
        🛡️ 网络代理（VLESS）
      </div>
      <div className="text-xs text-white/40">自备可用订阅或节点，支持 VLESS（Reality / TLS）、VMess、Trojan、SS；仅代理本应用。</div>

      {!supported && (
        <div className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
          当前是浏览器预览，内置代理仅在 APK / 电脑版中生效。请在安装后的应用内填写订阅。
        </div>
      )}

      <label htmlFor="proxy-subscription" className="mt-3 block text-xs text-white/50">订阅链接（单条 vless://… 或订阅地址）</label>
      <textarea
        id="proxy-subscription"
        spellCheck={false}
        value={sub}
        onChange={(e) => setSub(e.target.value)}
        onBlur={() => save({ subscription: sub })}
        placeholder="vless://uuid@host:port?security=reality&... 或 https://sub.example.com/xxxx"
        className="mt-1 h-16 w-full resize-none rounded-lg bg-black/40 p-2 text-xs text-white outline-none ring-1 ring-white/10 focus:ring-rose-400"
      />

      <div className="mt-3 flex items-center justify-between">
        <div className="text-sm">打开应用自动连接</div>
        <button
          role="switch"
          aria-checked={auto}
          aria-label="打开应用自动连接代理"
          onClick={() => {
            const v = !auto;
            setAuto(v);
            save({ autoConnect: v });
          }}
          className={`h-7 w-12 rounded-full p-0.5 transition ${auto ? "bg-rose-500" : "bg-white/20"}`}
        >
          <div className={`h-6 w-6 rounded-full bg-white transition ${auto ? "translate-x-5" : ""}`} />
        </button>
      </div>

      <div className="mt-3 flex items-center gap-3">
        {status.running ? (
          <button
            disabled={busy}
            onClick={onDisconnect}
            className="rounded-full bg-white/10 px-4 py-2 text-sm active:bg-white/20 disabled:opacity-50"
          >
            断开连接
          </button>
        ) : (
          <button
            disabled={busy || !supported || !sub.trim()}
            onClick={onConnect}
            className="rounded-full bg-rose-500 px-4 py-2 text-sm font-medium active:bg-rose-600 disabled:opacity-50"
          >
            连接
          </button>
        )}
        <span className="text-xs text-white/60">
          {busy ? "连接中…" : status.running ? `内核已启动 · ${status.servers} 个节点` : "未连接"}
        </span>
      </div>

      {status.error && <div className="mt-2 text-xs text-rose-400">⚠ {status.error}</div>}
      <div className="mt-2 text-[11px] leading-relaxed text-white/35">
        提示：订阅被墙时可能拉取失败，可改为直接粘贴单条 vless:// 节点链接。节点信息仅保存在本机，不要在截图或日志中分享。当前使用第一个有效节点；内核启动不代表节点一定能访问外网。
      </div>
    </section>
  );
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
        <ProxySection />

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
            内容偏好数据：<b className="text-white">{kb} KB</b>（喜欢类型、点赞/收藏/关注；不含内核和订阅配置）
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
          LiteView 不需要登录。内容来自 YouTube / TikTok 电脑网页版公开页面，仅在设备上实时解析并播放；所有版权归原平台及创作者所有。点赞 / 关注 / 订阅 / 收藏均为本机记录，不会同步到官方账号。
        </section>
      </div>
    </Sheet>
  );
}
