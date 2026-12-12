import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { User } from '@prisma/client';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  name: string;
  windowMs: number;
  max: number;
  keyBy?: 'ip' | 'userOrIp';
  methods?: string[];
  maxEntries?: number;
  message?: string;
  keyGenerator?: (req: Request, res: Response) => string;
}

function getClientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const buckets = new Map<string, RateLimitBucket>();
  const windowMs = Math.max(1_000, options.windowMs);
  const max = Math.max(1, options.max);
  const maxEntries = Math.max(100, options.maxEntries ?? 10_000);
  const allowedMethods = options.methods
    ? new Set(options.methods.map((m) => m.toUpperCase()))
    : null;

  const sweepIntervalMs = Math.max(30_000, Math.min(windowMs, 5 * 60_000));
  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (now >= bucket.resetAt) {
        buckets.delete(key);
      }
    }
  }, sweepIntervalMs);
  sweepTimer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (allowedMethods && !allowedMethods.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const now = Date.now();
    let identity: string;
    if (options.keyGenerator) {
      identity = options.keyGenerator(req, res);
    } else if (options.keyBy === 'userOrIp') {
      const authUser = res.locals.authUser as User | undefined;
      identity = authUser?.id ? `user:${authUser.id}` : `ip:${getClientIp(req)}`;
    } else {
      identity = `ip:${getClientIp(req)}`;
    }

    const key = `${options.name}:${identity}`;
    let bucket = buckets.get(key);

    if (!bucket || now >= bucket.resetAt) {
      if (!bucket && buckets.size >= maxEntries) {
        for (const [k, b] of buckets.entries()) {
          if (now >= b.resetAt) {
            buckets.delete(k);
          }
        }
        while (buckets.size >= maxEntries) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey === undefined) break;
          buckets.delete(oldestKey);
        }
      }
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));

    if (bucket.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        success: false,
        code: 'RATE_LIMIT_EXCEEDED',
        error:
          options.message ??
          `Too many requests. Please try again in ${retryAfterSec} second${retryAfterSec === 1 ? '' : 's'}.`
      });
      return;
    }

    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    next();
  };
}
