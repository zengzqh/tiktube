/** Bounded, memory-only result cache. Never persist pages or temporary playback URLs. */
export class BriefCache<T> {
  private entries = new Map<string, { until: number; value: T }>();
  constructor(private limit = 16, private ttl = 45_000) {}
  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    if (entry.until <= Date.now()) { this.entries.delete(key); return; }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  set(key: string, value: T) {
    this.entries.delete(key);
    while (this.entries.size >= this.limit) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { until: Date.now() + this.ttl, value });
  }
  clear() { this.entries.clear(); }
}
