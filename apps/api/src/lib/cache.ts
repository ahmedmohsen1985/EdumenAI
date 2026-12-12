interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

export interface TtlCacheOptions {
  maxEntries?: number;
  sweepIntervalMs?: number;
}

export class TtlCache {
  private readonly store = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;
  private readonly sweepTimer: ReturnType<typeof setInterval>;

  constructor(options: TtlCacheOptions = {}) {
    this.maxEntries = Math.max(10, options.maxEntries ?? 500);
    const sweepIntervalMs = Math.max(10_000, options.sweepIntervalMs ?? 60_000);
    this.sweepTimer = setInterval(() => {
      this.sweepExpired();
    }, sweepIntervalMs);
    this.sweepTimer.unref();
  }

  private sweepExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (now >= entry.expiresAt) {
        this.store.delete(key);
      }
    }
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency for LRU ordering
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs = 60_000): void {
    if (ttlMs <= 0) {
      this.store.delete(key);
      return;
    }
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      this.sweepExpired();
      while (this.store.size >= this.maxEntries) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey === undefined) break;
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs
    });
  }

  async getOrSet<T>(
    key: string,
    factory: () => Promise<T>,
    ttlMs = 60_000
  ): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) {
      return cached;
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      return pending as Promise<T>;
    }

    const promise = factory()
      .then((result) => {
        this.set(key, result, ttlMs);
        return result;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  del(key: string): void {
    this.store.delete(key);
  }

  delPrefix(prefix: string): void {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }

  clear(): void {
    this.store.clear();
  }

  destroy(): void {
    clearInterval(this.sweepTimer);
    this.store.clear();
    this.inFlight.clear();
  }
}

export const appCache = new TtlCache({ maxEntries: 500, sweepIntervalMs: 60_000 });
