import { ChevronDown, LayoutGrid } from "lucide-react";
import { useState } from "react";
import { goBack } from "../lib/nav";
import { Sheet } from "./ui";

export interface ChannelOption { id: string; name: string }
interface Props {
  channels: ChannelOption[];
  value: string;
  onSelect: (id: string) => void;
  compact?: boolean;
}

/** Switching the current channel is separate from editing recommendation preferences. */
export function Channels({ channels, value, onSelect, compact }: Props) {
  const [open, setOpen] = useState(false);
  const current = channels.find((c) => c.id === value);
  return (
    <>
      {compact ? (
        <button aria-label="选择频道" onClick={() => setOpen(true)} className="flex items-center gap-0.5 pb-1 text-white drop-shadow">
          <span className="max-w-20 truncate">{current?.name || "频道"}</span><ChevronDown className="h-4 w-4" />
        </button>
      ) : (
        <div className="flex shrink-0 items-center gap-1 py-2 pl-3 pr-1">
          <div className="flex flex-1 gap-2 overflow-x-auto">
            {channels.map((c) => (
              <button key={c.id} aria-pressed={value === c.id} onClick={(e) => {
                onSelect(c.id);
                e.currentTarget.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
              }} className={`shrink-0 rounded-lg px-3.5 py-1.5 text-sm font-medium ${value === c.id ? "bg-white text-black" : "bg-white/10 text-white/80"}`}>{c.name}</button>
            ))}
          </div>
          <button aria-label="全部频道" onClick={() => setOpen(true)} className="p-2"><LayoutGrid className="h-5 w-5" /></button>
        </div>
      )}
      <Sheet open={open} title="切换频道" onClose={() => setOpen(false)} height="min(74%, 510px)">
        <div className="grid grid-cols-3 gap-2.5 px-4 pb-6 pt-1 sm:grid-cols-5">
          {channels.map((c) => (
            <button key={c.id} aria-pressed={c.id === value} className={`truncate rounded-xl px-2 py-3 text-sm font-medium ${c.id === value ? "bg-white text-black" : "bg-white/10"}`}
              onClick={() => { onSelect(c.id); goBack(); }}>{c.name}</button>
          ))}
        </div>
      </Sheet>
    </>
  );
}
