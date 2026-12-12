interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

const cacheStore = new Map<string, CacheEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();
let cacheEpoch = 0;

export function getCached<T>(key: string): T | null {
  const entry = cacheStore.get(key);
  if (!entry) return null;
  return entry.data as T;
}

export function isCacheFresh(key: string, ttlMs: number): boolean {
  const entry = cacheStore.get(key);
  if (!entry) return false;
  return Date.now() - entry.fetchedAt < ttlMs;
}

export function setCached<T>(key: string, data: T): void {
  cacheStore.set(key, {
    data,
    fetchedAt: Date.now()
  });
}

export function invalidateCache(keyOrPrefix: string): void {
  for (const key of cacheStore.keys()) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      cacheStore.delete(key);
    }
  }
  for (const key of inFlightRequests.keys()) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      inFlightRequests.delete(key);
    }
  }
}

export function clearAllClientCache(): void {
  cacheEpoch += 1;
  cacheStore.clear();
  inFlightRequests.clear();
}

export async function fetchWithCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: { ttlMs?: number; force?: boolean } = {}
): Promise<T> {
  const ttlMs = options.ttlMs ?? 30_000;
  const force = Boolean(options.force);

  if (!force && isCacheFresh(key, ttlMs)) {
    const cached = getCached<T>(key);
    if (cached !== null) {
      return cached;
    }
  }

  if (!force) {
    const existing = inFlightRequests.get(key);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const startEpoch = cacheEpoch;
  const request = fetcher()
    .then((data) => {
      if (cacheEpoch === startEpoch) {
        setCached(key, data);
      }
      return data;
    })
    .finally(() => {
      if (inFlightRequests.get(key) === request) {
        inFlightRequests.delete(key);
      }
    });

  inFlightRequests.set(key, request);
  return request;
}
