import crypto from 'node:crypto';
import { env } from '../config/env.js';

const PREFIX = 'enc:v1:';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function deriveKey(): Buffer {
  if (env.nodeEnv === 'production') {
    const prodKey = env.appEncryptionKey.trim();
    if (prodKey.length < 32) {
      throw new Error(
        'FATAL: APP_ENCRYPTION_KEY must be set and at least 32 characters long in production.'
      );
    }
    return crypto.createHash('sha256').update(prodKey, 'utf8').digest();
  }

  const secretMaterial =
    env.appEncryptionKey.trim() ||
    env.adminAccessKey.trim() ||
    env.databaseUrl.trim() ||
    'edumenai-local-dev-key';

  return crypto.createHash('sha256').update(secretMaterial, 'utf8').digest();
}

export function encryptSecret(plaintext: string): string {
  const key = deriveKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: AUTH_TAG_LENGTH
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(stored: string): string {
  if (!stored || !stored.startsWith(PREFIX)) {
    return stored;
  }

  const parts = stored.slice(PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format.');
  }

  const [ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(cipherB64, 'base64');

  const key = deriveKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
    authTagLength: AUTH_TAG_LENGTH
  });
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskSecret(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) return '••••';
  if (trimmed.length >= 18) return `${trimmed.slice(0, 6)}...${trimmed.slice(-6)}`;
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}
