import { useState } from "react";
import { Bookmark, Check, Clock, ListVideo, Plus } from "lucide-react";
import { editYTList, toggleItem, toggleYTList, usePrefs, type YTList, type YTMini } from "../lib/store";
import { Sheet } from "../components/ui";
import { goBack } from "../lib/nav";

function ListForm({ list, video, onDone }: { list?: YTList; video?: YTMini; onDone: () => void }) {
  const [name, setName] = useState(list?.name || "");
  const [error, setError] = useState("");
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      const message = editYTList(name, list?.id, video);
      setError(message);
      if (!message) onDone();
    }} className="py-3">
      <div className="flex gap-2">
        <input autoFocus maxLength={28} aria-label="列表名称" placeholder="列表名称" value={name}
          onChange={(e) => { setName(e.target.value); setError(""); }}
          className="min-w-0 flex-1 rounded-xl bg-black/30 px-3 py-2.5 text-sm outline-none ring-1 ring-white/15 focus:ring-sky-400" />
        <button className="rounded-xl bg-white px-4 text-sm font-semibold text-black disabled:opacity-50" disabled={!name.trim()}>
          {list ? "保存" : video ? "创建并添加" : "创建"}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
    </form>
  );
}

export function EditListSheet({ open, onClose, list }: { open: boolean; onClose: () => void; list?: YTList }) {
  return (
    <Sheet open={open} title={list ? "重命名列表" : "新建播放列表"} onClose={onClose} height="min(75%, 215px)" z={90}>
      <div className="px-4">
        <ListForm list={list} onDone={goBack} />
        <p className="text-xs text-white/55">仅在本机保存。最多 12 个自建列表，每个列表保留最近 80 条。</p>
      </div>
    </Sheet>
  );
}

export function PlaylistChoices({ video }: { video: YTMini }) {
  const p = usePrefs();
  const [creating, setCreating] = useState(false);
  const choices = [
    { id: "later", name: "稍后观看", ids: p.ytSaved.map((v) => v.id) }, ...p.ytLists,
  ];
  return (
    <div className="px-4 pb-6">
      {creating ? <ListForm video={video} onDone={() => setCreating(false)} /> : (
        <button onClick={() => setCreating(true)} className="flex w-full items-center gap-3 rounded-xl bg-white/10 px-3 py-3 text-sm font-semibold">
          <Plus className="h-5 w-5" /> 新建播放列表
        </button>
      )}
      {choices.map((l) => {
        const on = l.ids.includes(video.id);
        const Icon = l.id === "favorites" ? Bookmark : l.id === "later" ? Clock : ListVideo;
        return (
          <button key={l.id} role="checkbox" aria-checked={on} className="flex w-full items-center gap-3 border-b border-white/5 px-2 py-3.5 text-left text-[15px]"
            onClick={() => l.id === "later" ? toggleItem("ytSaved", video) : toggleYTList(l.id, video)}>
            <Icon className="h-5 w-5" />
            <span className="min-w-0 flex-1 truncate">{l.name}</span>
            <span className="text-xs text-white/50">{l.ids.length}</span>
            <span className={`flex h-5 w-5 items-center justify-center rounded border ${on ? "border-white bg-white text-black" : "border-white/50"}`}>
              {on && <Check className="h-4 w-4" strokeWidth={3} />}
            </span>
          </button>
        );
      })}
      <button onClick={goBack} className="mt-5 w-full rounded-full bg-white py-2.5 text-sm font-semibold text-black">完成</button>
    </div>
  );
}

export function PlaylistSheet({ video, open, onClose }: { video: YTMini; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} title="保存到播放列表" onClose={onClose} height="min(82%, 530px)" z={90}>
      <PlaylistChoices video={video} />
    </Sheet>
  );
}
