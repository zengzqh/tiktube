export function compact(n?: number): string {
  if (n === undefined || n === null || isNaN(n)) return "";
  if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, "") + "亿";
  if (n >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, "") + "万";
  return String(n);
}

export function shuffle<T>(a: T[]): T[] {
  const r = a.slice();
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

export function pick<T>(a: T[]): T {
  return a[Math.floor(Math.random() * a.length)];
}

export async function share(title: string, url: string) {
  try {
    if (navigator.share) {
      await navigator.share({ title, url });
      return;
    }
  } catch {
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    alert("链接已复制");
  } catch {
    prompt("复制链接", url);
  }
}

export function openExternal(url: string) {
  window.open(url, "_blank", "noopener");
}
