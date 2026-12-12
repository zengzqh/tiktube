import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X, Loader2 } from "lucide-react";
import { useLayer, goBack } from "../lib/nav";
import { CATS } from "../lib/cats";
import { usePrefs, setCats } from "../lib/store";

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <div className={`flex justify-center py-6 ${className}`}>
      <Loader2 className="h-6 w-6 animate-spin text-white/60" />
    </div>
  );
}

/** 底部弹层；返回键会先关闭弹层 */
export function Sheet({ open, onClose, title, children, height = "70%", z = 60 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; height?: string; z?: number }) {
  useLayer(open, onClose);
  if (!open) return null;
  // Card menus may live inside a clipped, scrolling or transformed feed.
  return createPortal(
    <div className="fixed inset-0 mx-auto flex max-w-[1100px] flex-col justify-end" style={{ zIndex: z }} role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/60" onClick={goBack} />
      <div className="animate-sheet-up relative flex flex-col rounded-t-2xl bg-[#212121] text-white" style={{ height }}>
        <div className="flex items-center justify-between px-4 py-3">
          <div className="text-[15px] font-semibold">{title}</div>
          <button onClick={goBack} aria-label="关闭" className="rounded-full p-1 active:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>, document.body
  );
}

export function Img({ src, className = "", alt = "" }: { src?: string; className?: string; alt?: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  if (!src || bad) return <div className={`bg-[#2a2a2a] ${className}`} />;
  return <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} className={className} />;
}

export function Avatar({ src, name, size = 36 }: { src?: string; name: string; size?: number }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  const colors = ["#e11d48", "#7c3aed", "#0891b2", "#16a34a", "#ea580c", "#2563eb"];
  const c = colors[(name.charCodeAt(0) || 0) % colors.length];
  if (!src || bad)
    return (
      <div className="flex shrink-0 items-center justify-center rounded-full font-semibold text-white" style={{ width: size, height: size, background: c, fontSize: size * 0.42 }}>
        {(name || "?").replace("@", "").slice(0, 1).toUpperCase()}
      </div>
    );
  return <img src={src} referrerPolicy="no-referrer" onError={() => setBad(true)} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} alt="" />;
}

/** 选择喜欢的类型（首次使用 & 随时修改） */
export function CatGrid({ selected, onToggle }: { selected: string[]; onToggle: (id: string) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2.5 p-4">
      {CATS.map((c) => {
        const on = selected.includes(c.id);
        return (
          <button key={c.id} onClick={() => onToggle(c.id)} className={`flex flex-col items-center gap-1 rounded-2xl border py-3 text-sm transition active:scale-95 ${on ? "border-rose-500 bg-rose-500/20 text-white" : "border-white/10 bg-white/5 text-white/80"}`}>
            <span className="text-2xl">{c.emoji}</span>
            {c.zh}
          </button>
        );
      })}
    </div>
  );
}

export function CatSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = usePrefs();
  const toggle = (id: string) => setCats(p.cats.includes(id) ? p.cats.filter((x) => x !== id) : [...p.cats, id]);
  return (
    <Sheet open={open} onClose={onClose} title="我喜欢的类型（会优先推荐）" height="78%">
      <CatGrid selected={p.cats} onToggle={toggle} />
      <div className="px-4 pb-6 text-center text-xs text-white/40">你点赞、收藏、订阅的内容也会让推荐越来越懂你。{p.cats.length === 0 && " 不选则随机推荐全部类型。"}</div>
    </Sheet>
  );
}
