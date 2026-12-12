import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';
import { API_ROOT_DIR, MONOREPO_ROOT_DIR } from '../lib/paths.js';

// Load apps/api/.env first, then monorepo root .env (earlier values take precedence in dotenv)
dotenv.config({ path: path.join(API_ROOT_DIR, '.env') });
dotenv.config({ path: path.join(MONOREPO_ROOT_DIR, '.env') });

const EnvSchema = z.object({
  port: z.coerce.number().int().positive().default(4000),
  nodeEnv: z.enum(['development', 'production', 'test']).default('development'),
  databaseUrl: z.string().default(''),
  aiTimeoutMs: z.coerce.number().int().positive().default(120000),
  adminAccessKey: z.string().default(''),
  appEncryptionKey: z.string().default(''),
  corsOrigin: z.string().default('*'),
  trustProxyHops: z.coerce.number().int().min(0).max(10).default(1),
  cacheTtlSeconds: z.coerce.number().int().nonnegative().default(86400),
  appBaseUrl: z.string().default('http://localhost:3000'),
  mailProvider: z.enum(['console', 'resend', 'smtp']).default('console'),
  mailFrom: z.string().default('EdumenAI <no-reply@edumenai.local>'),
  resendApiKey: z.string().default(''),
  smtpHost: z.string().default(''),
  smtpPort: z.coerce.number().int().positive().default(587),
  smtpSecure: z.boolean().default(false),
  smtpUser: z.string().default(''),
  smtpPass: z.string().default(''),
  twoFactorIssuer: z.string().default('EdumenAI'),
  cookieSameSite: z.enum(['lax', 'none', 'strict']).default('lax'),
  cookieDomain: z.string().default(''),
  adminBootstrapEmail: z.string().default(''),
  adminBootstrapPassword: z.string().default(''),
  adminBootstrapName: z.string().default('Platform Admin')
});

export type AppEnv = z.infer<typeof EnvSchema>;

const rawTrustProxyHops =
  process.env.TRUST_PROXY_HOPS !== undefined && process.env.TRUST_PROXY_HOPS.trim() !== ''
    ? process.env.TRUST_PROXY_HOPS.trim()
    : 1;

export const env: AppEnv = EnvSchema.parse({
  port: process.env.PORT || process.env.API_PORT || 4000,
  nodeEnv: process.env.NODE_ENV || 'development',
  databaseUrl: process.env.DATABASE_URL || '',
  aiTimeoutMs: process.env.AI_TIMEOUT_MS || 120000,
  adminAccessKey: process.env.ADMIN_ACCESS_KEY || '',
  appEncryptionKey: process.env.APP_ENCRYPTION_KEY || '',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  trustProxyHops: rawTrustProxyHops,
  cacheTtlSeconds: process.env.CACHE_TTL_SECONDS || 86400,
  appBaseUrl: process.env.APP_BASE_URL || 'http://localhost:3000',
  mailProvider: process.env.MAIL_PROVIDER || 'console',
  mailFrom: process.env.MAIL_FROM || 'EdumenAI <no-reply@edumenai.local>',
  resendApiKey: process.env.RESEND_API_KEY || '',
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: process.env.SMTP_PORT || 587,
  smtpSecure: (process.env.SMTP_SECURE || '').trim().toLowerCase() === 'true',
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  twoFactorIssuer: process.env.TWO_FACTOR_ISSUER || 'EdumenAI',
  cookieSameSite: process.env.COOKIE_SAME_SITE || 'lax',
  cookieDomain: process.env.COOKIE_DOMAIN || '',
  adminBootstrapEmail: process.env.ADMIN_BOOTSTRAP_EMAIL || '',
  adminBootstrapPassword: process.env.ADMIN_BOOTSTRAP_PASSWORD || '',
  adminBootstrapName: process.env.ADMIN_BOOTSTRAP_NAME || 'Platform Admin'
});

export function resolveExplicitCorsOrigins(): {
  origins: string[];
  derivedFromAppBaseUrl: boolean;
} {
  const configured = env.corsOrigin
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0 && o !== '*');

  if (configured.length > 0) {
    return { origins: configured, derivedFromAppBaseUrl: false };
  }

  const baseUrl = env.appBaseUrl.trim();
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        parsed.origin &&
        parsed.origin !== 'null'
      ) {
        return { origins: [parsed.origin], derivedFromAppBaseUrl: true };
      }
    } catch {
      // Invalid APP_BASE_URL
    }
  }

  return { origins: [], derivedFromAppBaseUrl: false };
}

export function assertProductionEnv(): void {
  if (env.nodeEnv !== 'production') {
    return;
  }

  if (!env.databaseUrl.trim()) {
    throw new Error('FATAL: DATABASE_URL must be configured in production.');
  }

  if (env.appEncryptionKey.trim().length < 32) {
    throw new Error(
      'FATAL: APP_ENCRYPTION_KEY must be set and at least 32 characters long in production.'
    );
  }

  const { origins } = resolveExplicitCorsOrigins();
  if (origins.length === 0) {
    throw new Error(
      'FATAL: CORS_ORIGIN must be an explicit non-wildcard origin (or APP_BASE_URL must be a valid http/https origin) in production.'
    );
  }

  if (env.mailProvider === 'console') {
    console.error(
      '[CRITICAL] MAIL_PROVIDER is set to "console" in production. Verification OTP and password reset emails will NOT be delivered to users. Configure MAIL_PROVIDER=resend or smtp.'
    );
  }
}

assertProductionEnv();
