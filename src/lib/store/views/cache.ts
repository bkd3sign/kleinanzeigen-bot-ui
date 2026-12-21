/** Upper bound for all cached view answers together. */
export const VIEW_CACHE_BYTES = 64 * 1024 * 1024;

/** Least-recently-used cache of serialized view answers, bounded by their size in bytes. */
export class ViewCache {
  private readonly entries = new Map<string, string>();
  private bytes = 0;

  constructor(private readonly maxBytes: number = VIEW_CACHE_BYTES) {}

  get(key: string): string | undefined {
    const hit = this.entries.get(key);
    if (hit === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit;
  }

  set(key: string, value: string): void {
    const size = value.length * 2;
    if (size > this.maxBytes) return;
    const old = this.entries.get(key);
    if (old !== undefined) this.bytes -= old.length * 2;
    this.entries.delete(key);
    this.entries.set(key, value);
    this.bytes += size;
    for (const [k, v] of this.entries) {
      if (this.bytes <= this.maxBytes) break;
      this.entries.delete(k);
      this.bytes -= v.length * 2;
    }
  }

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
  }
}
