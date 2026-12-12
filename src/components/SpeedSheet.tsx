import { useEffect, useState } from "react";
import { Minus, Plus, X } from "lucide-react";
import { PRESET_SPEEDS, clampSpeed, setSpeed, usePrefs, type SpeedSite } from "../lib/store";
import { Sheet } from "./ui";

export function formatSpeed(rate: number): string {
  const r = clampSpeed(rate);
  return Number.isInteger(r) ? `${r.toFixed(1)}x` : `${Number(r.toFixed(2))}x`;
}

export function SpeedSheet({ site, open, onClose }: { site: SpeedSite; open: boolean; onClose: () => void }) {
  const p = usePrefs();
  const current = clampSpeed(p[`${site}Speed`] || 1);
  const customList = p[`${site}CustomSpeeds`];
  const [inputVal, setInputVal] = useState(() => String(current));
  const [hint, setHint] = useState("");

  useEffect(() => {
    if (open) {
      setInputVal(String(current));
      setHint("");
    }
  }, [open, current]);

  const selectRate = (r: number) => {
    const next = clampSpeed(r);
    setSpeed(site, next);
    setInputVal(String(next));
    setHint("");
  };

  const stepRate = (delta: number) => {
    const next = clampSpeed(current + delta);
    selectRate(next);
  };

  const applyCustomInput = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseFloat(inputVal.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setHint("请输入 0.25 ~ 4.0 之间的数字");
      return;
    }
    const clamped = clampSpeed(parsed);
    setSpeed(site, clamped, "save");
    setInputVal(String(clamped));
    setHint(Math.abs(clamped - parsed) > 0.005 ? `已自动限制为 ${formatSpeed(clamped)}（支持范围 0.25x ~ 4.0x）` : `已应用 ${formatSpeed(clamped)}`);
  };

  return (
    <Sheet open={open} onClose={onClose} title={`播放倍速 · 当前 ${formatSpeed(current)}`} height="min(88%, 530px)" z={95}>
      <div className="flex h-full flex-col gap-4 overflow-y-auto px-4 pb-6 pt-1">
        {/* 常用倍速快捷挡位 */}
        <div>
          <div className="mb-2 flex items-center justify-between text-xs text-white/55">
            <span>常用倍速</span>
            {Math.abs(current - 1) > 0.005 && (
              <button
                type="button"
                onClick={() => selectRate(1)}
                className="font-medium text-rose-400 active:opacity-75"
              >
                恢复 1.0x 正常速度
              </button>
            )}
          </div>
          <div className="grid grid-cols-5 gap-2">
            {PRESET_SPEEDS.map((s) => {
              const active = Math.abs(current - s) < 0.005;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => selectRate(s)}
                  className={`rounded-xl py-2.5 text-[13px] font-semibold tabular-nums transition active:scale-95 ${
                    active ? "bg-rose-500 text-white shadow" : "bg-white/10 text-white/85 active:bg-white/15"
                  }`}
                >
                  {formatSpeed(s)}
                </button>
              );
            })}
          </div>
        </div>

        {/* 用户保存的自定义倍速 */}
        {customList.length > 0 && (
          <div>
            <div className="mb-2 text-xs text-white/55">我的自定义倍速</div>
            <div className="flex flex-wrap gap-2">
              {customList.map((s) => {
                const active = Math.abs(current - s) < 0.005;
                return (
                  <div
                    key={s}
                    className={`flex items-center rounded-xl text-[13px] font-semibold tabular-nums ${
                      active ? "bg-rose-500 text-white" : "bg-white/10 text-white/85"
                    }`}
                  >
                    <button type="button" onClick={() => selectRate(s)} className=" py-1.5 pl-3 pr-1.5">
                      {formatSpeed(s)}
                    </button>
                    <button
                      type="button"
                      aria-label={`删除 ${formatSpeed(s)}`}
                      onClick={() => setSpeed(site, s, "remove")}
                      className="py-1.5 pl-1 pr-2.5 text-white/60 active:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 自定义任意倍速：无级滑块 + 精确数字输入 */}
        <div className="rounded-2xl bg-white/[0.06] p-3.5">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[13px] font-medium text-white">自定义倍速（0.25x ~ 4.0x）</span>
            <span className="rounded-full bg-rose-500/20 px-2.5 py-0.5 text-[12px] font-bold tabular-nums text-rose-400">
              {formatSpeed(current)}
            </span>
          </div>

          {/* 滑块与微调按钮 */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => stepRate(-0.05)}
              aria-label="减速 0.05x"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white active:bg-white/20"
            >
              <Minus className="h-4 w-4" />
            </button>
            <input
              aria-label="倍速滑块"
              type="range"
              min={0.25}
              max={4}
              step={0.05}
              value={current}
              onChange={(e) => selectRate(Number(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer accent-rose-500"
            />
            <button
              type="button"
              onClick={() => stepRate(0.05)}
              aria-label="加速 0.05x"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white active:bg-white/20"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          {/* 精确数值输入与保存 */}
          <form onSubmit={applyCustomInput} className="mt-3 flex items-center gap-2">
            <div className="relative flex-1">
              <input
                aria-label="自定义倍速"
                type="number"
                inputMode="decimal"
                min={0.25}
                max={4}
                step={0.01}
                value={inputVal}
                onChange={(e) => setInputVal(e.target.value)}
                placeholder="输入任意倍速，如 1.35"
                className="w-full rounded-xl bg-black/40 py-2 pl-3 pr-8 text-[14px] tabular-nums text-white outline-none ring-1 ring-white/15 focus:ring-rose-500"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-white/45">x</span>
            </div>
            <button
              type="submit"
              className="shrink-0 rounded-xl bg-rose-500 px-4 py-2 text-[13px] font-semibold text-white active:opacity-85"
            >
              保存并应用
            </button>
          </form>
          {hint && <div className="mt-2 text-xs text-rose-300">{hint}</div>}
          <div className="mt-2 text-[11px] text-white/45">
            {site === "tt" ? "长按画面临时快进，松手恢复。" : "长视频与 Shorts 共用倍速。部分嵌入播放器可能仅支持指定档位。"}
          </div>
        </div>
      </div>
    </Sheet>
  );
}
