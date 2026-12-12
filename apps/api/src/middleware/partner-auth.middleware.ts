import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { PartnerApiKey, User } from '@prisma/client';
import type { PartnerApiScope } from '@edumenai/shared';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';

const RATE_WINDOW_MS = 60_000;
const LAST_USED_TOUCH_INTERVAL_MS = 60_000;
const rateBuckets = new Map<string, number[]>();

const rateBucketsSweepTimer = setInterval(() => {
  const cutoff = Date.now() - RATE_WINDOW_MS;
  for (const [keyId, timestamps] of rateBuckets.entries()) {
    const fresh = timestamps.filter((ts) => ts > cutoff);
    if (fresh.length === 0) {
      rateBuckets.delete(keyId);
    } else if (fresh.length !== timestamps.length) {
      rateBuckets.set(keyId, fresh);
    }
  }
}, 2 * 60_000);
rateBucketsSweepTimer.unref();

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function hasForbiddenQueryToken(req: Request): boolean {
  const q = req.query;
  return 'api_key' in q || 'token' in q || 'key' in q;
}

function extractPartnerBearerOrHeaderToken(req: Request): string {
  const xApiKey = req.header('x-api-key');
  if (xApiKey && xApiKey.trim()) {
    return xApiKey.trim();
  }

  const authHeader = req.header('authorization');
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }

  return '';
}

function pruneSlidingWindow(keyId: string, now: number): number[] {
  const existing = rateBuckets.get(keyId) ?? [];
  const cutoff = now - RATE_WINDOW_MS;
  const fresh = existing.filter((ts) => ts > cutoff);
  if (fresh.length === 0) {
    rateBuckets.delete(keyId);
  } else {
    rateBuckets.set(keyId, fresh);
  }
  return fresh;
}

export interface PartnerAuthLocals {
  partnerKey: PartnerApiKey;
  partnerOwner: User;
}

export function requirePartnerApiKey(requiredScope: PartnerApiScope) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (hasForbiddenQueryToken(req)) {
        res.status(400).json({
          success: false,
          code: 'TOKEN_IN_QUERY_FORBIDDEN',
          error:
            'API keys must not be passed in URL query parameters. Pass your key in the Authorization: Bearer <token> or X-API-Key header.'
        });
        return;
      }

      const rawToken = extractPartnerBearerOrHeaderToken(req);
      if (!rawToken) {
        res.status(401).json({
          success: false,
          code: 'MISSING_PARTNER_API_KEY',
          error:
            'Partner API key is required. Pass Authorization: Bearer <token> or X-API-Key header.'
        });
        return;
      }

      if (!rawToken.startsWith('edai_live_') || rawToken.length < 24) {
        res.status(401).json({
          success: false,
          code: 'INVALID_PARTNER_API_KEY',
          error: 'Invalid or unrecognized partner API key.'
        });
        return;
      }

      const keyHash = sha256Hex(rawToken);
      const keyRow = await prisma.partnerApiKey.findUnique({
        where: { keyHash },
        include: { owner: true }
      });

      if (!keyRow || !keyRow.isActive) {
        res.status(401).json({
          success: false,
          code: 'INVALID_PARTNER_API_KEY',
          error: 'Partner API key is invalid or has been deactivated.'
        });
        return;
      }

      const now = Date.now();
      if (keyRow.expiresAt && keyRow.expiresAt.getTime() <= now) {
        res.status(401).json({
          success: false,
          code: 'PARTNER_API_KEY_EXPIRED',
          error: 'This partner API key has expired.'
        });
        return;
      }

      if (
        !keyRow.owner ||
        keyRow.owner.accountStatus !== 'ACTIVE' ||
        (keyRow.owner.role !== 'ADMIN' && keyRow.owner.role !== 'INSTRUCTOR')
      ) {
        res.status(403).json({
          success: false,
          code: 'PARTNER_OWNER_INACTIVE',
          error: 'The owner account for this API key is not active.'
        });
        return;
      }

      if (!keyRow.scopes.includes(requiredScope)) {
        res.status(403).json({
          success: false,
          code: 'INSUFFICIENT_SCOPE',
          error: `This API key lacks the required "${requiredScope}" scope.`
        });
        return;
      }

      const limit = Math.min(Math.max(keyRow.rateLimitPerMin || 30, 1), 300);
      const bucket = pruneSlidingWindow(keyRow.id, now);
      res.setHeader('X-RateLimit-Limit', String(limit));

      if (bucket.length >= limit) {
        const oldest = bucket[0] ?? now;
        const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000));
        res.setHeader('X-RateLimit-Remaining', '0');
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          success: false,
          code: 'RATE_LIMIT_EXCEEDED',
          error: `Rate limit exceeded (${limit} requests/minute). Retry in ${retryAfterSec}s.`
        });
        return;
      }

      bucket.push(now);
      rateBuckets.set(keyRow.id, bucket);
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - bucket.length)));

      if (
        !keyRow.lastUsedAt ||
        now - keyRow.lastUsedAt.getTime() >= LAST_USED_TOUCH_INTERVAL_MS
      ) {
        void prisma.partnerApiKey
          .update({
            where: { id: keyRow.id },
            data: { lastUsedAt: new Date(now) }
          })
          .catch((touchErr: unknown) => {
            logger.warn({ err: touchErr, keyId: keyRow.id }, 'Failed updating PartnerApiKey lastUsedAt');
          });
      }

      res.locals.partnerKey = keyRow;
      res.locals.partnerOwner = keyRow.owner;
      next();
    } catch (err) {
      next(err);
    }
  };
}
