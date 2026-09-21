/**
 * A TTL cache that survives process restarts.
 *
 * The in-memory `TtlCache` is right for weather, which is stale in minutes.
 * It is wrong for grid geometry, which is stale in geological time: the cell a
 * model answers from for a given coordinate is a property of that model's grid,
 * not of the weather, and it does not change between restarts.
 *
 * Losing that on every `npm run dev` would mean re-spending Open-Meteo's scarce
 * burst budget to rediscover facts we already knew.
 *
 * Writes are best-effort. A cache that cannot be written is a slow cache, not a
 * broken app, so every filesystem failure here is swallowed deliberately.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface Entry<T> {
  value: T;
  expiresAt: number;
}

export class DiskCache<T> {
  private readonly entries = new Map<string, Entry<T>>();

  constructor(
    private readonly filePath: string,
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {
    this.load();
  }

  private load(): void {
    try {
      if (!existsSync(this.filePath)) return;
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Record<string, Entry<T>>;
      for (const [key, entry] of Object.entries(parsed)) {
        if (entry && typeof entry.expiresAt === 'number' && entry.expiresAt > this.now()) {
          this.entries.set(key, entry);
        }
      }
    } catch {
      // A corrupt or unreadable cache file is discarded rather than fixed.
      // Rediscovering geometry costs requests; trusting bad geometry costs
      // correctness.
    }
  }

  private persist(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      // Write-then-rename so a crash mid-write cannot leave a truncated file
      // that the next start would have to throw away.
      const temp = `${this.filePath}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(Object.fromEntries(this.entries)), 'utf8');
      renameSync(temp, this.filePath);
    } catch {
      // Best effort by design; see the class comment.
    }
  }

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
    this.persist();
  }

  /** Store several keys with one write, for a fan-out that resolves together. */
  setMany(items: readonly (readonly [string, T])[]): void {
    for (const [key, value] of items) {
      this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
    }
    this.persist();
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    this.persist();
  }
}

export const cacheFile = (name: string): string =>
  join(process.cwd(), 'backend', '.cache', name);
