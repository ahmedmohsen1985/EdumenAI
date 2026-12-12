import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readEnvFile(envPath, keys, target) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!keys.includes(key) || target[key]) continue;
    const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (val) target[key] = val;
  }
}

const TRACKED_WEB_KEYS = ['NEXT_PUBLIC_API_URL', 'API_INTERNAL_URL'];
const fileEnv = {};
// Load app-local env first (apps/web/.env.local -> apps/web/.env), then monorepo root .env fallback
readEnvFile(path.resolve(__dirname, '.env.local'), TRACKED_WEB_KEYS, fileEnv);
readEnvFile(path.resolve(__dirname, '.env'), TRACKED_WEB_KEYS, fileEnv);
readEnvFile(path.resolve(__dirname, '../../.env'), TRACKED_WEB_KEYS, fileEnv);

const resolvedPublicApiUrl = process.env.NEXT_PUBLIC_API_URL || fileEnv.NEXT_PUBLIC_API_URL || '';
if (!process.env.API_INTERNAL_URL && fileEnv.API_INTERNAL_URL) {
  process.env.API_INTERNAL_URL = fileEnv.API_INTERNAL_URL;
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@edumenai/blocks', '@edumenai/shared'],
  ...(resolvedPublicApiUrl ? { env: { NEXT_PUBLIC_API_URL: resolvedPublicApiUrl } } : {}),
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' }
        ]
      }
    ];
  }
};

export default nextConfig;
