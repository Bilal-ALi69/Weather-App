/**
 * A small in-memory TTL cache.
 *
 * This works precisely because the backend is one long-lived local process: the
 * map survives between requests. The clock is injectable so expiry can be tested
 * without waiting on real time.
 */
export class TtlCache<T> {
  private readonly entries = new Map<string, { value: T; expiresAt: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;

    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T): void {
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  /** Seconds until this key expires, for the response's Cache-Control header. */
  ttlSecondsFor(key: string): number {
    const entry = this.entries.get(key);
    if (!entry) return 0;
    return Math.max(0, Math.round((entry.expiresAt - this.now()) / 1000));
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

/**
 * Cache key for a coordinate pair.
 *
 * Rounded to 2dp (~1.1km) to turn near-identical lookups into hits. This costs
 * nothing in accuracy: Open-Meteo snaps requests to its own model grid anyway —
 * asking for 24.86 returns data labelled 24.850615.
 */
export function coordKey(prefix: string, latitude: number, longitude: number): string {
  return `${prefix}:${latitude.toFixed(2)}:${longitude.toFixed(2)}`;
}
