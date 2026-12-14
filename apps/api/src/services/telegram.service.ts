import {
  type CreateTelegramTarget,
  CreateTelegramTargetSchema,
  type IntegrityLog,
  type MarkingReport,
  type PersistedReport,
  SOW_AI_DETECTION_DISCLAIMER,
  type TelegramConfigView,
  type TelegramTargetView,
  type UpdateTelegramTarget,
  UpdateTelegramTargetSchema,
  type UpsertTelegramConfig,
  UpsertTelegramConfigSchema
} from '@edumenai/shared';
import { decryptSecret, encryptSecret, maskSecret } from '../lib/crypto.js';
import { appCache } from '../lib/cache.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { HttpError } from './exercise.service.js';

const MAX_MESSAGE_LENGTH = 4000;
const QUOTA_ALERT_COOLDOWN_MS = 15 * 60 * 1000;
const quotaAlertCooldowns = new Map<string, number>();
const TELEGRAM_RESOLVE_CACHE_TTL_MS = 60_000;

const quotaAlertCooldownSweepTimer = setInterval(() => {
  const cutoff = Date.now() - QUOTA_ALERT_COOLDOWN_MS;
  for (const [key, ts] of quotaAlertCooldowns.entries()) {
    if (ts <= cutoff) {
      quotaAlertCooldowns.delete(key);
    }
  }
}, 5 * 60 * 1000);
quotaAlertCooldownSweepTimer.unref();

/** Strips `/bot<TOKEN>/` URL segments so bot tokens never reach logs. */
function scrubBotTokenFromText(text: string): string {
  return text.replace(/\/bot[^/\s'"]+\//g, '/bot[REDACTED]/');
}

function toSafeLoggedError(err: unknown): { name: string; message: string; code?: string } {
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: unknown }).cause;
    const causeMsg =
      cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
    const code = (err as Error & { code?: unknown }).code;
    return {
      name: err.name,
      message: scrubBotTokenFromText(
        causeMsg ? `${err.message} (cause: ${causeMsg})` : err.message
      ),
      ...(typeof code === 'string' ? { code } : {})
    };
  }
  return { name: 'Error', message: scrubBotTokenFromText(String(err)) };
}

export interface TelegramStudentInfo {
  name?: string;
  school?: string;
  className?: string;
  class?: string;
  phone?: string;
  parentPhone?: string;
  telegram?: string;
  telegramId?: string;
  parentTelegramId?: string;
  studentContactUrl?: string;
  parentContactUrl?: string;
}

export interface TelegramAssessmentMeta {
  skill?: string | null;
  isInteractive?: boolean;
  isFullPaper?: boolean;
  sectionSummary?: string | null;
}

function isWritingRubric(
  evaluation: Partial<MarkingReport>,
  meta?: TelegramAssessmentMeta
): boolean {
  if (meta?.skill) {
    return meta.skill.toUpperCase() === 'WRITING';
  }
  return (evaluation.marks?.language_max ?? 0) > 1;
}

function formatSkillTag(meta?: TelegramAssessmentMeta): string | null {
  const raw = meta?.skill?.trim().toUpperCase();
  if (!raw) return null;
  const label =
    raw === 'LISTENING'
      ? 'Listening'
      : raw === 'READING'
        ? 'Reading'
        : raw === 'SPEAKING'
          ? 'Speaking'
          : raw === 'WRITING'
            ? 'Writing'
            : raw;
  return meta?.isFullPaper ? `Full Paper · ${label}` : label;
}

function formatPercentageLabel(total: number, totalMax: number): string {
  if (totalMax <= 0) return '0%';
  return `${Math.round((total / totalMax) * 100)}%`;
}

export interface TelegramApiResult {
  ok?: boolean;
  description?: string;
  result?: { message_id?: number };
  [key: string]: unknown;
}

function escapeTelegramHtml(str: string | null | undefined): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const TELEGRAM_CHAT_LOOKUP_KNOWN_TTL_MS = 10 * 60 * 1000;
const TELEGRAM_CHAT_LOOKUP_UNKNOWN_TTL_MS = 2 * 60 * 1000;

function buildTelegramPhoneUrl(rawPhone: string | null | undefined): string | null {
  const cleaned = String(rawPhone || '')
    .trim()
    .replace(/[\s\-().]+/g, '');
  if (!cleaned) return null;
  if (/^\+\d{8,15}$/.test(cleaned)) {
    return `https://t.me/${cleaned}`;
  }
  if (/^00\d{8,15}$/.test(cleaned)) {
    return `https://t.me/+${cleaned.slice(2)}`;
  }
  if (/^01[0125]\d{8}$/.test(cleaned)) {
    return `https://t.me/+2${cleaned}`;
  }
  return null;
}

function extractDirectTelegramUrl(rawId: string | null | undefined): string | null {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return null;
  const atMatch = trimmed.match(/^@([A-Za-z0-9_]{3,64})$/);
  if (atMatch) {
    return `https://t.me/${atMatch[1]}`;
  }
  const urlMatch = trimmed.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{3,64})\/?$/i);
  if (urlMatch) {
    return `https://t.me/${urlMatch[1]}`;
  }
  return null;
}

async function lookupTelegramUserChat(
  numericUserId: string
): Promise<{ known: boolean; username: string | null }> {
  const cacheKey = `telegram:user-chat:${numericUserId}`;
  const cached = appCache.get<{ known: boolean; username: string | null }>(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const token = await resolveBotToken();
  if (!token) {
    return { known: false, username: null };
  }

  try {
    const res = await fetch(
      `https://api.telegram.org/bot${token}/getChat?chat_id=${encodeURIComponent(numericUserId)}`,
      { signal: AbortSignal.timeout(4000) }
    );
    const data = (await res.json()) as {
      ok?: boolean;
      result?: { username?: unknown };
    };
    if (res.ok && data.ok === true) {
      const rawUsername =
        typeof data.result?.username === 'string' ? data.result.username.trim() : '';
      const username = /^[A-Za-z0-9_]{3,64}$/.test(rawUsername) ? rawUsername : null;
      const entry = { known: true, username };
      appCache.set(cacheKey, entry, TELEGRAM_CHAT_LOOKUP_KNOWN_TTL_MS);
      return entry;
    }

    const entry = { known: false, username: null };
    appCache.set(cacheKey, entry, TELEGRAM_CHAT_LOOKUP_UNKNOWN_TTL_MS);
    return entry;
  } catch {
    return { known: false, username: null };
  }
}

export async function resolveTelegramContactUrl(params: {
  telegramId?: string | null;
  phone?: string | null;
}): Promise<string | null> {
  const direct = extractDirectTelegramUrl(params.telegramId);
  if (direct) return direct;

  const phoneUrl = buildTelegramPhoneUrl(params.phone);
  const cleanId = String(params.telegramId || '').trim();
  if (/^\d+$/.test(cleanId)) {
    const chat = await lookupTelegramUserChat(cleanId);
    if (chat.username) {
      return `https://t.me/${chat.username}`;
    }
    if (chat.known) {
      return `tg://user?id=${cleanId}`;
    }
    if (phoneUrl) {
      return phoneUrl;
    }
    return `tg://user?id=${cleanId}`;
  }

  return phoneUrl;
}

function formatTelegramUserLink(
  label: string | null | undefined,
  telegramId: string | null | undefined,
  fallbackLabel = 'Unknown',
  contactUrl?: string | null
): string {
  const safeLabel = escapeTelegramHtml((label || '').trim() || fallbackLabel);
  const cleanId = String(telegramId || '').trim();
  const href =
    (contactUrl && contactUrl.trim()) ||
    extractDirectTelegramUrl(cleanId) ||
    (/^\d+$/.test(cleanId) ? `tg://user?id=${cleanId}` : null);
  if (href) {
    return `<a href="${escapeTelegramHtml(href)}">${safeLabel}</a>`;
  }
  return safeLabel;
}

async function resolveBotToken(): Promise<string> {
  const cached = appCache.get<string>('telegram:bot-token');
  if (cached !== undefined) {
    return cached;
  }

  const envToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();

  try {
    const dbConfig = await prisma.telegramConfig.findUnique({
      where: { key: 'default' }
    });
    let resolved = envToken;
    if (dbConfig) {
      if (!dbConfig.isEnabled) {
        resolved = '';
      } else if (dbConfig.botToken.trim()) {
        const decrypted = decryptSecret(dbConfig.botToken).trim();
        if (decrypted) resolved = decrypted;
      }
    }
    appCache.set('telegram:bot-token', resolved, TELEGRAM_RESOLVE_CACHE_TTL_MS);
    return resolved;
  } catch (err) {
    // Never cache failures: fall back to .env for this call only
    logger.warn({ err }, 'Failed reading TelegramConfig from DB; falling back to .env');
    return envToken;
  }
}

export async function isTelegramDeliveryEnabled(): Promise<boolean> {
  return Boolean(await resolveBotToken());
}

async function resolveTargetChatIds(
  targetIds?: string[],
  options?: { ownerId?: string | null }
): Promise<string[]> {
  const ownerId = options?.ownerId?.trim() || null;
  const cacheKey = `telegram:chatids:${ownerId ?? 'platform'}:${
    Array.isArray(targetIds) ? [...targetIds].sort().join(',') : ''
  }`;
  const cached = appCache.get<string[]>(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const { ids, failed } = await resolveTargetChatIdsUncached(targetIds, ownerId);
  if (!failed) {
    appCache.set(cacheKey, ids, TELEGRAM_RESOLVE_CACHE_TTL_MS);
  }
  return ids;
}

export interface TelegramTargetScope {
  ownerId: string | null;
  targetIds?: string[];
}

async function resolveTargetChatIdsForOwners(
  targetIds?: string[],
  options?: {
    ownerId?: string | null;
    ownerIds?: Array<string | null>;
    targetScopes?: TelegramTargetScope[];
  }
): Promise<string[]> {
  const rawScopes = options?.targetScopes;
  if (Array.isArray(rawScopes) && rawScopes.length > 0) {
    const uniqueScopes: TelegramTargetScope[] = [];
    const seenScopes = new Set<string>();
    for (const rawScope of rawScopes) {
      const normalizedOwnerId = rawScope.ownerId?.trim() || null;
      const cleanedIds = Array.isArray(rawScope.targetIds)
        ? Array.from(new Set(rawScope.targetIds.map((id) => id.trim()).filter(Boolean)))
        : undefined;
      const normalizedIds = cleanedIds && cleanedIds.length > 0 ? cleanedIds : undefined;
      const scopeKey = `${normalizedOwnerId ?? 'platform'}:${
        normalizedIds ? [...normalizedIds].sort().join(',') : ''
      }`;
      if (seenScopes.has(scopeKey)) continue;
      seenScopes.add(scopeKey);
      uniqueScopes.push({
        ownerId: normalizedOwnerId,
        targetIds: normalizedIds
      });
    }

    const perScopeResults = await Promise.all(
      uniqueScopes.map((scope) => resolveTargetChatIds(scope.targetIds, { ownerId: scope.ownerId }))
    );

    const dedupedChatIds: string[] = [];
    const seenChatIds = new Set<string>();
    for (const chatIds of perScopeResults) {
      for (const chatId of chatIds) {
        if (!chatId || seenChatIds.has(chatId)) continue;
        seenChatIds.add(chatId);
        dedupedChatIds.push(chatId);
      }
    }
    return dedupedChatIds;
  }

  const rawOwnerIds = options?.ownerIds;
  if (Array.isArray(rawOwnerIds) && rawOwnerIds.length > 0) {
    const uniqueOwners: Array<string | null> = [];
    const seenOwners = new Set<string | null>();
    for (const rawOwnerId of rawOwnerIds) {
      const normalized = rawOwnerId?.trim() || null;
      if (seenOwners.has(normalized)) continue;
      seenOwners.add(normalized);
      uniqueOwners.push(normalized);
    }

    const perOwnerResults = await Promise.all(
      uniqueOwners.map((ownerId) => resolveTargetChatIds(targetIds, { ownerId }))
    );

    const dedupedChatIds: string[] = [];
    const seenChatIds = new Set<string>();
    for (const chatIds of perOwnerResults) {
      for (const chatId of chatIds) {
        if (!chatId || seenChatIds.has(chatId)) continue;
        seenChatIds.add(chatId);
        dedupedChatIds.push(chatId);
      }
    }
    return dedupedChatIds;
  }

  return resolveTargetChatIds(targetIds, { ownerId: options?.ownerId });
}

async function resolveTargetChatIdsUncached(
  targetIds: string[] | undefined,
  ownerId: string | null
): Promise<{ ids: string[]; failed: boolean }> {
  if (ownerId) {
    try {
      if (Array.isArray(targetIds) && targetIds.length > 0) {
        const targets = await prisma.telegramTarget.findMany({
          where: { id: { in: targetIds }, ownerId, isActive: true },
          orderBy: { createdAt: 'asc' }
        });
        const ids = targets.map((t) => t.chatId.trim()).filter(Boolean);
        return { ids: [...new Set(ids)], failed: false };
      }

      const defaultTargets = await prisma.telegramTarget.findMany({
        where: { ownerId, isActive: true, isDefault: true },
        orderBy: { createdAt: 'asc' }
      });
      const defaultIds = defaultTargets.map((t) => t.chatId.trim()).filter(Boolean);
      if (defaultIds.length > 0) return { ids: [...new Set(defaultIds)], failed: false };

      const activeTargets = await prisma.telegramTarget.findMany({
        where: { ownerId, isActive: true },
        orderBy: { createdAt: 'asc' }
      });
      const activeIds = activeTargets.map((t) => t.chatId.trim()).filter(Boolean);
      return { ids: [...new Set(activeIds)], failed: false };
    } catch (err) {
      logger.warn({ err, ownerId }, 'Failed reading instructor TelegramTarget from DB');
      return { ids: [], failed: true };
    }
  }

  const envGroup = (process.env.TELEGRAM_TEACHER_GROUP_ID || '').trim();

  try {
    if (Array.isArray(targetIds) && targetIds.length > 0) {
      const targets = await prisma.telegramTarget.findMany({
        where: { id: { in: targetIds }, ownerId: null, isActive: true },
        orderBy: { createdAt: 'asc' }
      });
      const ids = targets.map((t) => t.chatId.trim()).filter(Boolean);
      return { ids: [...new Set(ids)], failed: false };
    }

    const defaultTargets = await prisma.telegramTarget.findMany({
      where: { ownerId: null, isActive: true, isDefault: true },
      orderBy: { createdAt: 'asc' }
    });
    const defaultIds = defaultTargets.map((t) => t.chatId.trim()).filter(Boolean);
    if (defaultIds.length > 0) return { ids: [...new Set(defaultIds)], failed: false };

    const activeTargets = await prisma.telegramTarget.findMany({
      where: { ownerId: null, isActive: true },
      orderBy: { createdAt: 'asc' }
    });
    const activeIds = activeTargets.map((t) => t.chatId.trim()).filter(Boolean);
    if (activeIds.length > 0) return { ids: [...new Set(activeIds)], failed: false };

    const platformTargetCount = await prisma.telegramTarget.count({
      where: { ownerId: null }
    });
    if (platformTargetCount > 0) {
      return { ids: [], failed: false };
    }
  } catch (err) {
    logger.warn({ err }, 'Failed reading TelegramTarget from DB; falling back to .env');
    return { ids: envGroup ? [envGroup] : [], failed: true };
  }

  return { ids: envGroup ? [envGroup] : [], failed: false };
}

function toTargetView(row: {
  id: string;
  name: string;
  chatId: string;
  description: string | null;
  isDefault: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}): TelegramTargetView {
  return {
    id: row.id,
    name: row.name,
    chatId: row.chatId,
    description: row.description,
    isDefault: row.isDefault,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export async function getTelegramConfigView(): Promise<TelegramConfigView> {
  return appCache.getOrSet('telegram:config', async () => {
    const envToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();

    try {
      const dbConfig = await prisma.telegramConfig.findUnique({
        where: { key: 'default' }
      });
      if (dbConfig) {
        let plainToken = '';
        if (dbConfig.botToken.trim()) {
          try {
            plainToken = decryptSecret(dbConfig.botToken).trim();
          } catch {
            plainToken = '';
          }
        }
        const effectiveToken = plainToken || envToken;
        const source: 'database' | 'env' | 'none' = plainToken
          ? 'database'
          : dbConfig.isEnabled && envToken
            ? 'env'
            : 'none';
        return {
          hasBotToken: Boolean(effectiveToken),
          botTokenMasked: maskSecret(effectiveToken),
          isEnabled: dbConfig.isEnabled,
          source,
          updatedAt: dbConfig.updatedAt.toISOString()
        };
      }
    } catch (err) {
      logger.warn({ err }, 'Failed reading TelegramConfig view from DB');
    }

    return {
      hasBotToken: Boolean(envToken),
      botTokenMasked: maskSecret(envToken),
      isEnabled: Boolean(envToken),
      source: envToken ? 'env' : 'none',
      updatedAt: null
    };
  });
}

export async function upsertTelegramConfig(input: UpsertTelegramConfig): Promise<TelegramConfigView> {
  const parsed = UpsertTelegramConfigSchema.parse(input);
  const existing = await prisma.telegramConfig.findUnique({
    where: { key: 'default' }
  });

  const newToken = parsed.botToken !== undefined ? parsed.botToken.trim() : '';
  const encryptedToken = newToken ? encryptSecret(newToken) : (existing?.botToken ?? '');

  await prisma.telegramConfig.upsert({
    where: { key: 'default' },
    create: {
      key: 'default',
      botToken: encryptedToken,
      isEnabled: parsed.isEnabled
    },
    update: {
      botToken: encryptedToken,
      isEnabled: parsed.isEnabled
    }
  });

  appCache.delPrefix('telegram:');
  return getTelegramConfigView();
}

export async function getInstructorTelegramStatus(): Promise<{
  isEnabled: boolean;
  hasBotToken: boolean;
}> {
  const view = await getTelegramConfigView();
  return {
    isEnabled: view.isEnabled,
    hasBotToken: view.hasBotToken
  };
}

export async function listTelegramTargets(options?: {
  ownerId?: string | null;
}): Promise<TelegramTargetView[]> {
  const ownerId = options?.ownerId ?? null;
  return appCache.getOrSet(`telegram:targets:${ownerId ?? 'platform'}`, async () => {
    const rows = await prisma.telegramTarget.findMany({
      where: { ownerId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }]
    });
    return rows.map(toTargetView);
  });
}

export async function createTelegramTarget(
  input: CreateTelegramTarget,
  options?: { ownerId?: string | null }
): Promise<TelegramTargetView> {
  const parsed = CreateTelegramTargetSchema.parse(input);
  const ownerId = options?.ownerId ?? null;
  const created = await prisma.telegramTarget.create({
    data: {
      ownerId,
      name: parsed.name.trim(),
      chatId: parsed.chatId.trim(),
      description: parsed.description?.trim() || null,
      isDefault: parsed.isDefault ?? false,
      isActive: parsed.isActive ?? true
    }
  });
  appCache.delPrefix('telegram:');
  return toTargetView(created);
}

export async function updateTelegramTarget(
  id: string,
  input: UpdateTelegramTarget,
  options?: { ownerId?: string | null }
): Promise<TelegramTargetView> {
  const parsed = UpdateTelegramTargetSchema.parse(input);
  if (options?.ownerId !== undefined) {
    const existing = await prisma.telegramTarget.findUnique({
      where: { id },
      select: { id: true, ownerId: true }
    });
    if (!existing) {
      throw new HttpError(404, `Telegram target "${id}" not found.`, 'TELEGRAM_TARGET_NOT_FOUND');
    }
    if (existing.ownerId !== options.ownerId) {
      throw new HttpError(403, 'You do not own this Telegram target.', 'FORBIDDEN');
    }
  }

  const updated = await prisma.telegramTarget.update({
    where: { id },
    data: {
      ...(parsed.name !== undefined ? { name: parsed.name.trim() } : {}),
      ...(parsed.chatId !== undefined ? { chatId: parsed.chatId.trim() } : {}),
      ...(parsed.description !== undefined
        ? { description: parsed.description.trim() || null }
        : {}),
      ...(parsed.isDefault !== undefined ? { isDefault: parsed.isDefault } : {}),
      ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {})
    }
  });
  appCache.delPrefix('telegram:');
  return toTargetView(updated);
}

export async function deleteTelegramTarget(
  id: string,
  options?: { ownerId?: string | null }
): Promise<{ id: string; deleted: boolean }> {
  if (options?.ownerId !== undefined) {
    const existing = await prisma.telegramTarget.findUnique({
      where: { id },
      select: { id: true, ownerId: true }
    });
    if (!existing) {
      throw new HttpError(404, `Telegram target "${id}" not found.`, 'TELEGRAM_TARGET_NOT_FOUND');
    }
    if (existing.ownerId !== options.ownerId) {
      throw new HttpError(403, 'You do not own this Telegram target.', 'FORBIDDEN');
    }
  }

  await prisma.telegramTarget.delete({ where: { id } });
  appCache.delPrefix('telegram:');
  return { id, deleted: true };
}

export async function sendTelegramMessage(
  chatId: string,
  text: string,
  parseMode: 'HTML' | 'Markdown' = 'HTML'
): Promise<TelegramApiResult | null> {
  const token = await resolveBotToken();
  if (!chatId || !token) {
    logger.warn('[Telegram] sendTelegramMessage skipped: missing chatId or bot token.');
    return null;
  }

  const cleanChatId = String(chatId).trim();
  const url = `https://api.telegram.org/bot${token}/sendMessage`;

  async function post(targetId: string): Promise<TelegramApiResult> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: targetId,
        text: text.slice(0, MAX_MESSAGE_LENGTH),
        parse_mode: parseMode,
        disable_web_page_preview: true
      }),
      signal: AbortSignal.timeout(15000)
    });
    return (await res.json()) as TelegramApiResult;
  }

  try {
    const data = await post(cleanChatId);

    if (!data.ok && data.description && data.description.includes('chat not found')) {
      if (cleanChatId.startsWith('-') && !cleanChatId.startsWith('-100')) {
        const altId = `-100${cleanChatId.slice(1)}`;
        logger.info(`[Telegram] Retrying sendMessage with supergroup ID: ${altId}`);
        const retryData = await post(altId);
        if (retryData.ok) return retryData;
      }
    }

    if (!data.ok) {
      logger.error(`[Telegram] sendMessage to ${cleanChatId} failed: ${data.description}`);
    } else {
      logger.info(`[Telegram] sendMessage to ${cleanChatId} delivered.`);
    }

    return data;
  } catch (err) {
    logger.error({ err: toSafeLoggedError(err), chatId: cleanChatId }, '[Telegram] Send message error');
    return null;
  }
}

export async function sendTelegramDocument(
  chatId: string,
  fileBuffer: Buffer,
  fileName: string,
  caption = ''
): Promise<TelegramApiResult | null> {
  const token = await resolveBotToken();
  if (!chatId || !token || !fileBuffer) {
    logger.warn('[Telegram] sendTelegramDocument skipped: missing chatId, token, or fileBuffer.');
    return null;
  }

  const cleanChatId = String(chatId).trim();
  const url = `https://api.telegram.org/bot${token}/sendDocument`;

  async function postDoc(targetId: string): Promise<TelegramApiResult> {
    const formData = new FormData();
    formData.append('chat_id', targetId);
    formData.append(
      'document',
      new Blob([new Uint8Array(fileBuffer)], { type: 'application/pdf' }),
      fileName || 'EdumenAI_Report.pdf'
    );
    if (caption) {
      formData.append('caption', caption.slice(0, 1024));
      formData.append('parse_mode', 'HTML');
    }

    const res = await fetch(url, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(30000)
    });
    return (await res.json()) as TelegramApiResult;
  }

  try {
    const data = await postDoc(cleanChatId);

    if (!data.ok && data.description && data.description.includes('chat not found')) {
      if (cleanChatId.startsWith('-') && !cleanChatId.startsWith('-100')) {
        const altId = `-100${cleanChatId.slice(1)}`;
        logger.info(`[Telegram] Retrying sendDocument with supergroup ID: ${altId}`);
        const retryData = await postDoc(altId);
        if (retryData.ok) return retryData;
      }
    }

    if (!data.ok) {
      logger.error(`[Telegram] sendDocument to ${cleanChatId} failed: ${data.description}`);
    } else {
      logger.info(`[Telegram] sendDocument to ${cleanChatId} delivered (${fileName}).`);
    }

    return data;
  } catch (err) {
    logger.error({ err: toSafeLoggedError(err), chatId: cleanChatId }, '[Telegram] Send document error');
    return null;
  }
}

export async function sendTelegramTestMessage(
  chatId: string,
  customMessage?: string
): Promise<{ ok: boolean; chatId: string; messageId?: number; error?: string }> {
  const token = await resolveBotToken();
  if (!token) {
    return {
      ok: false,
      chatId,
      error: 'Telegram bot token is not configured or Telegram integration is disabled.'
    };
  }

  const text =
    (customMessage?.trim() ? escapeTelegramHtml(customMessage.trim()) : '') ||
    '✅ <b>EdumenAI Telegram Test</b>\nYour Telegram bot and target chat are configured correctly.';
  const result = await sendTelegramMessage(chatId, text);

  if (!result) {
    return { ok: false, chatId, error: 'Failed to reach Telegram API.' };
  }
  if (!result.ok) {
    return { ok: false, chatId, error: result.description || 'Telegram rejected the message.' };
  }
  return {
    ok: true,
    chatId,
    messageId: result.result?.message_id
  };
}

function clampPlainText(str: string | null | undefined, maxLen: number): string {
  const clean = String(str || '').trim();
  if (!clean || clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

export async function hasTeacherTelegramTargets(
  targetIds?: string[],
  options?: {
    ownerId?: string | null;
    ownerIds?: Array<string | null>;
    targetScopes?: TelegramTargetScope[];
  }
): Promise<boolean> {
  const resolved = await resolveTargetChatIdsForOwners(targetIds, options);
  return resolved.length > 0;
}

/**
 * Summarize browser telemetry and AI screening for Parent or Instructor Telegram messages.
 * Never call this helper for student notifications.
 */
export function buildIntegrityTelegramSummary(
  source: Pick<PersistedReport, 'integrityLog' | 'aiDetection'>,
  audience: 'parent' | 'instructor'
): string | null {
  const parts: string[] = [];

  if (source.aiDetection) {
    const ai = source.aiDetection;
    if (ai.status === 'COMPLETED') {
      const score = ai.score ?? ai.result?.overallProbability ?? 0;
      const threshold = ai.threshold ?? 65;
      const verdict =
        ai.flagged || ai.result?.verdict === 'FLAGGED_AI_ASSISTED'
          ? 'Flagged AI-Assisted'
          : ai.result?.verdict === 'MIXED_SIGNALS'
            ? 'Mixed Signals'
            : 'Likely Human';
      parts.push(
        audience === 'instructor'
          ? `AI Screening: ${score}% (threshold ${threshold}%, ${verdict})`
          : `AI Screening: ${score}% (${verdict})`
      );
    } else if (ai.status === 'SKIPPED') {
      parts.push('AI Screening: Skipped (short / disabled)');
    } else if (ai.status === 'PENDING' || ai.status === 'PROCESSING') {
      parts.push('AI Screening: In progress');
    } else if (ai.status === 'FAILED') {
      parts.push('AI Screening: Unavailable');
    }
  }

  if (source.integrityLog) {
    const log = source.integrityLog;
    const totalFlags =
      log.totalViolations ||
      log.tabSwitchCount +
        log.windowBlurCount +
        log.pasteBlockedCount +
        log.copyBlockedCount +
        log.rightClickBlockedCount;
    if (totalFlags === 0) {
      parts.push('Browser Telemetry: Clean session (0 flags)');
    } else if (audience === 'instructor') {
      parts.push(
        `Browser Telemetry: ${totalFlags} event(s) [Tab: ${log.tabSwitchCount}, Blur: ${log.windowBlurCount}, Paste/Copy: ${log.pasteBlockedCount + log.copyBlockedCount}]`
      );
    } else {
      parts.push(`Browser Telemetry: ${totalFlags} integrity event(s) logged`);
    }
  }

  if (parts.length === 0) return null;
  return `🛡️ <b>Academic Integrity:</b> ${escapeTelegramHtml(parts.join(' · '))}`;
}

export function formatStudentTelegramNotification(params: {
  studentName: string;
  studentTelegramId?: string | null;
  studentContactUrl?: string | null;
  exerciseTitle: string;
  evaluation: Partial<MarkingReport>;
  hasPdf: boolean;
  assessmentMeta?: TelegramAssessmentMeta;
}): string {
  const firstName = params.studentName ? params.studentName.trim().split(/\s+/)[0] : 'Student';
  const errorCount = Array.isArray(params.evaluation.errors) ? params.evaluation.errors.length : 0;
  const marks = params.evaluation.marks;
  const safeTitle = escapeTelegramHtml(params.exerciseTitle || 'Assessment');
  const isWriting = isWritingRubric(params.evaluation, params.assessmentMeta);
  const skillTag = formatSkillTag(params.assessmentMeta);
  const total = marks?.total ?? 0;
  const totalMax = marks?.total_max ?? (isWriting ? 23 : 40);
  const pct = formatPercentageLabel(total, totalMax);
  const isSpeaking = params.assessmentMeta?.skill?.toUpperCase() === 'SPEAKING';

  const lines = [
    `🎓 <b>EdumenAI — Student Assessment Copy</b>`,
    `👤 <b>Recipient Role:</b> Student (${formatTelegramUserLink(firstName, params.studentTelegramId, 'Student', params.studentContactUrl)})`,
    `📘 <b>Exercise:</b> ${safeTitle}${skillTag ? ` (${escapeTelegramHtml(skillTag)})` : ''}`,
    ``
  ];

  if (isWriting) {
    lines.push(
      `📊 <b>Your Scores:</b>`,
      `• Total: <b>${total} / ${totalMax}</b>`,
      `• Content &amp; Communication: <b>${marks?.content ?? 0} / ${marks?.content_max ?? 8}</b>`,
      `• Language: <b>${marks?.language ?? 0} / ${marks?.language_max ?? 15}</b>`,
      `🔍 <b>Errors Identified:</b> ${errorCount} item(s)`
    );
  } else {
    lines.push(
      `📊 <b>${isSpeaking ? 'Score' : 'Exam Mark'}:</b> <b>${total} / ${totalMax} (${pct})</b>`
    );
    if (params.assessmentMeta?.sectionSummary) {
      lines.push(
        `📋 <b>Breakdown:</b> ${escapeTelegramHtml(params.assessmentMeta.sectionSummary)}`
      );
    }
  }

  if (params.hasPdf) {
    lines.push(
      ``,
      isWriting
        ? `📎 Attached: Your personal marked PDF report with inline corrections and the model response.`
        : `📎 Attached: Your personal marked PDF report with question-by-question breakdown and official mark scheme.`
    );
  } else {
    const contentVerdict = clampPlainText(params.evaluation.justification?.content, 180);
    const languageVerdict = isWriting
      ? clampPlainText(params.evaluation.justification?.language, 180)
      : '';
    if (contentVerdict || languageVerdict) {
      lines.push(``, `💡 <b>Examiner Feedback:</b>`);
      if (contentVerdict) lines.push(escapeTelegramHtml(contentVerdict));
      if (languageVerdict) lines.push(escapeTelegramHtml(languageVerdict));
    }
    lines.push(``, `Check your detailed report on the platform for full corrections.`);
  }

  lines.push(``, `<i>EdumenAI powered by EDUMENIA</i>`);
  return lines.join('\n');
}

export function formatParentTelegramNotification(params: {
  studentName: string;
  studentTelegramId?: string | null;
  studentContactUrl?: string | null;
  parentTelegramId?: string | null;
  parentContactUrl?: string | null;
  className?: string;
  school?: string;
  exerciseTitle: string;
  evaluation: Partial<MarkingReport>;
  integritySummary?: string | null;
  hasPdf: boolean;
  assessmentMeta?: TelegramAssessmentMeta;
}): string {
  const displayName = (params.studentName || 'Student').trim();
  const groupLabel =
    [params.className, params.school].map((v) => v?.trim()).filter(Boolean).join(' · ') || 'General';
  const errorCount = Array.isArray(params.evaluation.errors) ? params.evaluation.errors.length : 0;
  const marks = params.evaluation.marks;
  const safeTitle = escapeTelegramHtml(params.exerciseTitle || 'Assessment');
  const isWriting = isWritingRubric(params.evaluation, params.assessmentMeta);
  const skillTag = formatSkillTag(params.assessmentMeta);
  const total = marks?.total ?? 0;
  const totalMax = marks?.total_max ?? (isWriting ? 23 : 40);
  const pct = formatPercentageLabel(total, totalMax);
  const isSpeaking = params.assessmentMeta?.skill?.toUpperCase() === 'SPEAKING';

  const lines = [
    `👨‍👩‍👧 <b>EdumenAI — Parent / Guardian Copy</b>`,
    `👤 <b>Recipient Role:</b> ${formatTelegramUserLink('Parent / Guardian', params.parentTelegramId, 'Parent / Guardian', params.parentContactUrl)} (Student: ${formatTelegramUserLink(displayName, params.studentTelegramId, 'Student', params.studentContactUrl)})`,
    `🏫 <b>Group / School:</b> ${escapeTelegramHtml(groupLabel)}`,
    `📘 <b>Exercise:</b> ${safeTitle}${skillTag ? ` (${escapeTelegramHtml(skillTag)})` : ''}`,
    ``
  ];

  if (isWriting) {
    lines.push(
      `📊 <b>Student Scores:</b>`,
      `• Total: <b>${total} / ${totalMax}</b>`,
      `• Content &amp; Communication: <b>${marks?.content ?? 0} / ${marks?.content_max ?? 8}</b>`,
      `• Language: <b>${marks?.language ?? 0} / ${marks?.language_max ?? 15}</b>`,
      `🔍 <b>Errors Identified:</b> ${errorCount} item(s)`
    );
  } else {
    lines.push(
      `📊 <b>Student ${isSpeaking ? 'Score' : 'Exam Mark'}:</b> <b>${total} / ${totalMax} (${pct})</b>`
    );
    if (params.assessmentMeta?.sectionSummary) {
      lines.push(
        `📋 <b>Breakdown:</b> ${escapeTelegramHtml(params.assessmentMeta.sectionSummary)}`
      );
    }
  }

  if (params.integritySummary) {
    lines.push(params.integritySummary);
  }

  if (params.hasPdf) {
    lines.push(
      ``,
      isWriting
        ? `📎 <i>Attached: Parent PDF Report (includes full feedback and the Academic Integrity audit section).</i>`
        : `📎 <i>Attached: Parent PDF Report (includes full score breakdown and the Exam Integrity audit).</i>`
    );
  } else {
    const contentVerdict = clampPlainText(params.evaluation.justification?.content, 160);
    const languageVerdict = isWriting
      ? clampPlainText(params.evaluation.justification?.language, 160)
      : '';
    if (contentVerdict || languageVerdict) {
      lines.push(``, `💡 <b>Examiner Summary:</b>`);
      if (contentVerdict) lines.push(escapeTelegramHtml(contentVerdict));
      if (languageVerdict) lines.push(escapeTelegramHtml(languageVerdict));
    }
  }

  lines.push(``, `<i>EdumenAI powered by EDUMENIA</i>`);
  return lines.join('\n');
}

export function formatInstructorTelegramNotification(params: {
  studentInfo: TelegramStudentInfo;
  exerciseTitle: string;
  evaluation: Partial<MarkingReport>;
  integritySummary?: string | null;
  submissionSnippet?: string;
  hasPdf: boolean;
  assessmentMeta?: TelegramAssessmentMeta;
}): string {
  const { studentInfo } = params;
  const classLabel = studentInfo.className || studentInfo.class || 'General';
  const schoolLabel = studentInfo.school || 'General';
  const studentTelegramId = studentInfo.telegramId || studentInfo.telegram;
  const parentTelegramId = studentInfo.parentTelegramId ? String(studentInfo.parentTelegramId).trim() : '';
  const parentHref =
    (studentInfo.parentContactUrl && studentInfo.parentContactUrl.trim()) ||
    extractDirectTelegramUrl(parentTelegramId) ||
    (/^\d+$/.test(parentTelegramId)
      ? `tg://user?id=${parentTelegramId}`
      : buildTelegramPhoneUrl(studentInfo.parentPhone));
  const errorCount = Array.isArray(params.evaluation.errors) ? params.evaluation.errors.length : 0;
  const marks = params.evaluation.marks;
  const safeTitle = escapeTelegramHtml(params.exerciseTitle || 'Assessment');
  const isWriting = isWritingRubric(params.evaluation, params.assessmentMeta);
  const skillTag = formatSkillTag(params.assessmentMeta);
  const total = marks?.total ?? 0;
  const totalMax = marks?.total_max ?? (isWriting ? 23 : 40);
  const pct = formatPercentageLabel(total, totalMax);
  const isSpeaking = params.assessmentMeta?.skill?.toUpperCase() === 'SPEAKING';

  const lines = [
    `🧑‍🏫 <b>EdumenAI — Instructor Audit Copy</b>`,
    `👤 <b>Recipient Role:</b> Instructor`,
    `🎓 <b>Student:</b> ${formatTelegramUserLink(studentInfo.name, studentTelegramId, 'Unknown', studentInfo.studentContactUrl)} (${escapeTelegramHtml(classLabel)} · ${escapeTelegramHtml(schoolLabel)})`,
    ...(parentHref
      ? [
          `👨‍👩‍👧 <b>Parent / Guardian:</b> ${formatTelegramUserLink('Parent / Guardian', parentTelegramId, 'Parent / Guardian', parentHref)}`
        ]
      : []),
    `📘 <b>Exercise:</b> ${safeTitle}${skillTag ? ` (${escapeTelegramHtml(skillTag)})` : ''}`
  ];

  if (isWriting) {
    lines.push(
      `📊 <b>Marks:</b> <b>${total} / ${totalMax}</b> (Content: ${marks?.content ?? 0}/${marks?.content_max ?? 8}, Language: ${marks?.language ?? 0}/${marks?.language_max ?? 15})`,
      `🔍 <b>Errors Flagged:</b> ${errorCount} item(s)`
    );
  } else {
    lines.push(
      `📊 <b>${isSpeaking ? 'Score' : 'Exam Mark'}:</b> <b>${total} / ${totalMax} (${pct})</b>`
    );
    if (params.assessmentMeta?.sectionSummary) {
      lines.push(
        `📋 <b>Breakdown:</b> ${escapeTelegramHtml(params.assessmentMeta.sectionSummary)}`
      );
    }
  }

  if (params.integritySummary) {
    lines.push(params.integritySummary);
  }

  if (params.hasPdf) {
    lines.push(
      ``,
      isWriting
        ? `📎 <i>Attached: Instructor Audit PDF Report (includes full grading breakdown and the Academic Integrity audit).</i>`
        : `📎 <i>Attached: Instructor Audit PDF Report (includes full question breakdown and the Exam Integrity audit).</i>`
    );
  } else if (params.submissionSnippet?.trim()) {
    lines.push(
      ``,
      `📝 <b>Student Submission:</b>`,
      `<code>${escapeTelegramHtml(clampPlainText(params.submissionSnippet, 1400))}</code>`
    );
  }

  lines.push(``, `<i>EdumenAI powered by EDUMENIA</i>`);
  return lines.join('\n');
}

export async function notifyStudent(
  telegramId: string,
  studentName: string,
  evaluation: Partial<MarkingReport>,
  exerciseTitle = 'Assessment'
): Promise<TelegramApiResult | null> {
  if (!telegramId) return null;

  const studentContactUrl = await resolveTelegramContactUrl({ telegramId });
  const msg = formatStudentTelegramNotification({
    studentName,
    studentTelegramId: telegramId,
    studentContactUrl,
    exerciseTitle,
    evaluation,
    hasPdf: false
  });

  return sendTelegramMessage(telegramId, msg);
}

export async function notifyParent(
  parentTelegramId: string,
  studentName: string,
  evaluation: Partial<MarkingReport>,
  exerciseTitle = 'Assessment',
  options?: {
    studentTelegramId?: string | null;
    className?: string;
    school?: string;
    integrityLog?: IntegrityLog | null;
  }
): Promise<TelegramApiResult | null> {
  const cleanId = String(parentTelegramId || '').trim();
  if (!cleanId || !/^-?\d+$/.test(cleanId)) {
    return null;
  }

  const integritySummary = options?.integrityLog
    ? buildIntegrityTelegramSummary(
        { integrityLog: options.integrityLog, aiDetection: null },
        'parent'
      )
    : null;

  const [studentContactUrl, parentContactUrl] = await Promise.all([
    options?.studentTelegramId
      ? resolveTelegramContactUrl({ telegramId: options.studentTelegramId })
      : Promise.resolve(null),
    resolveTelegramContactUrl({ telegramId: cleanId })
  ]);

  const msg = formatParentTelegramNotification({
    studentName,
    studentTelegramId: options?.studentTelegramId,
    studentContactUrl,
    parentTelegramId: cleanId,
    parentContactUrl,
    className: options?.className,
    school: options?.school,
    exerciseTitle,
    evaluation,
    integritySummary,
    hasPdf: false
  });

  return sendTelegramMessage(cleanId, msg);
}

export async function sendTeacherAudit(
  studentInfo: TelegramStudentInfo,
  textOrRaw: string | undefined,
  finalOrEval?: string | Partial<MarkingReport>,
  maybeEval?: Partial<MarkingReport>,
  targetIds?: string[],
  exerciseTitle = 'Assessment',
  ownerId?: string | null,
  integrityLog?: IntegrityLog | null
): Promise<Array<{ chatId: string; result: TelegramApiResult | null }>> {
  const resolvedTargets = await resolveTargetChatIds(targetIds, { ownerId });
  if (resolvedTargets.length === 0) {
    logger.warn('[Telegram] sendTeacherAudit skipped: no Telegram targets configured.');
    return [];
  }

  const evaluation: Partial<MarkingReport> =
    maybeEval ||
    (typeof finalOrEval === 'object' && finalOrEval !== null ? finalOrEval : {}) ||
    {};
  const studentText =
    typeof textOrRaw === 'string'
      ? maybeEval && typeof finalOrEval === 'string'
        ? finalOrEval || textOrRaw
        : textOrRaw
      : typeof finalOrEval === 'string'
        ? finalOrEval
        : '';

  const integritySummary = integrityLog
    ? buildIntegrityTelegramSummary({ integrityLog, aiDetection: null }, 'instructor')
    : null;

  const [studentContactUrl, parentContactUrl] = await Promise.all([
    resolveTelegramContactUrl({
      telegramId: studentInfo.telegramId || studentInfo.telegram,
      phone: studentInfo.phone
    }),
    resolveTelegramContactUrl({
      telegramId: studentInfo.parentTelegramId,
      phone: studentInfo.parentPhone
    })
  ]);

  const auditMsg = formatInstructorTelegramNotification({
    studentInfo: {
      ...studentInfo,
      ...(studentContactUrl ? { studentContactUrl } : {}),
      ...(parentContactUrl ? { parentContactUrl } : {})
    },
    exerciseTitle,
    evaluation,
    integritySummary,
    submissionSnippet: studentText,
    hasPdf: false
  });

  const results: Array<{ chatId: string; result: TelegramApiResult | null }> = [];
  for (const chatId of resolvedTargets) {
    const result = await sendTelegramMessage(chatId, auditMsg);
    results.push({ chatId, result });
  }
  return results;
}

export async function dispatchStudentTelegramReport(params: {
  studentInfo: TelegramStudentInfo;
  evaluation: Partial<MarkingReport>;
  pdfBuffer?: Buffer;
  fileName?: string;
  exerciseTitle?: string;
  assessmentMeta?: TelegramAssessmentMeta;
}): Promise<TelegramApiResult | null> {
  const rawStudentTelegram = params.studentInfo.telegramId || params.studentInfo.telegram;
  const cleanedStudentTelegram = rawStudentTelegram ? String(rawStudentTelegram).trim() : '';
  if (!cleanedStudentTelegram || !/^-?\d+$/.test(cleanedStudentTelegram)) {
    return null;
  }

  const studentContactUrl = await resolveTelegramContactUrl({
    telegramId: cleanedStudentTelegram
  });

  const studentCaption = formatStudentTelegramNotification({
    studentName: params.studentInfo.name || 'Student',
    studentTelegramId: cleanedStudentTelegram,
    studentContactUrl,
    exerciseTitle: params.exerciseTitle || 'Assessment',
    evaluation: params.evaluation,
    hasPdf: Boolean(params.pdfBuffer),
    assessmentMeta: params.assessmentMeta
  });

  return params.pdfBuffer
    ? sendTelegramDocument(
        cleanedStudentTelegram,
        params.pdfBuffer,
        params.fileName || 'EdumenAI_Report.pdf',
        studentCaption
      )
    : sendTelegramMessage(cleanedStudentTelegram, studentCaption);
}

export async function dispatchGuardianAndInstructorTelegramReports(params: {
  studentInfo: TelegramStudentInfo;
  evaluation: Partial<MarkingReport>;
  parentPdfBuffer?: Buffer;
  parentFileName?: string;
  instructorPdfBuffer?: Buffer;
  instructorFileName?: string;
  integrityReport?: Pick<PersistedReport, 'integrityLog' | 'aiDetection'> | null;
  targetIds?: string[];
  exerciseTitle?: string;
  ownerId?: string | null;
  ownerIds?: Array<string | null>;
  targetScopes?: TelegramTargetScope[];
  allowSameParentAndStudentId?: boolean;
  assessmentMeta?: TelegramAssessmentMeta;
}): Promise<{
  targets: Array<{ chatId: string; ok: boolean; error?: string }>;
  parent: TelegramApiResult | null;
}> {
  const targets: Array<{ chatId: string; ok: boolean; error?: string }> = [];
  let parent: TelegramApiResult | null = null;
  const exerciseTitle = params.exerciseTitle || 'Assessment';

  const resolvedTargets = await resolveTargetChatIdsForOwners(params.targetIds, {
    ownerId: params.ownerId,
    ownerIds: params.ownerIds,
    targetScopes: params.targetScopes
  });

  const rawStudentTelegram = params.studentInfo.telegramId || params.studentInfo.telegram;
  const cleanedStudentTelegram = rawStudentTelegram ? String(rawStudentTelegram).trim() : '';
  const cleanedParentTelegram = params.studentInfo.parentTelegramId
    ? String(params.studentInfo.parentTelegramId).trim()
    : '';

  const [studentContactUrl, parentContactUrl] = await Promise.all([
    resolveTelegramContactUrl({
      telegramId: cleanedStudentTelegram || null,
      phone: params.studentInfo.phone
    }),
    resolveTelegramContactUrl({
      telegramId: cleanedParentTelegram || null,
      phone: params.studentInfo.parentPhone
    })
  ]);

  if (resolvedTargets.length > 0) {
    const instructorIntegritySummary = params.integrityReport
      ? buildIntegrityTelegramSummary(params.integrityReport, 'instructor')
      : null;
    const teacherCaption = formatInstructorTelegramNotification({
      studentInfo: {
        ...params.studentInfo,
        ...(studentContactUrl ? { studentContactUrl } : {}),
        ...(parentContactUrl ? { parentContactUrl } : {})
      },
      exerciseTitle,
      evaluation: params.evaluation,
      integritySummary: instructorIntegritySummary,
      hasPdf: Boolean(params.instructorPdfBuffer),
      assessmentMeta: params.assessmentMeta
    });

    for (const chatId of resolvedTargets) {
      const res = params.instructorPdfBuffer
        ? await sendTelegramDocument(
            chatId,
            params.instructorPdfBuffer,
            params.instructorFileName || 'EdumenAI_Instructor_Integrity.pdf',
            teacherCaption
          )
        : await sendTelegramMessage(chatId, teacherCaption);

      targets.push({
        chatId,
        ok: Boolean(res?.ok),
        ...(res?.ok ? {} : { error: res?.description || 'Delivery failed' })
      });
    }
  } else {
    logger.warn(
      '[Telegram] dispatchGuardianAndInstructorTelegramReports: no teacher targets configured.'
    );
  }

  if (
    cleanedParentTelegram &&
    /^-?\d+$/.test(cleanedParentTelegram) &&
    (params.allowSameParentAndStudentId || cleanedParentTelegram !== cleanedStudentTelegram)
  ) {
    const parentIntegritySummary = params.integrityReport
      ? buildIntegrityTelegramSummary(params.integrityReport, 'parent')
      : null;
    const parentCaption = formatParentTelegramNotification({
      studentName: params.studentInfo.name || 'Student',
      studentTelegramId: cleanedStudentTelegram || null,
      studentContactUrl,
      parentTelegramId: cleanedParentTelegram,
      parentContactUrl,
      className: params.studentInfo.className || params.studentInfo.class,
      school: params.studentInfo.school,
      exerciseTitle,
      evaluation: params.evaluation,
      integritySummary: parentIntegritySummary,
      hasPdf: Boolean(params.parentPdfBuffer),
      assessmentMeta: params.assessmentMeta
    });

    parent = params.parentPdfBuffer
      ? await sendTelegramDocument(
          cleanedParentTelegram,
          params.parentPdfBuffer,
          params.parentFileName || 'EdumenAI_Parent_Integrity.pdf',
          parentCaption
        )
      : await sendTelegramMessage(cleanedParentTelegram, parentCaption);
  }

  return { targets, parent };
}

export async function dispatchFullReportWithPdf({
  studentInfo,
  evaluation,
  pdfBuffer,
  fileName,
  studentPdfBuffer,
  studentFileName,
  parentPdfBuffer,
  parentFileName,
  instructorPdfBuffer,
  instructorFileName,
  integrityReport,
  targetIds,
  exerciseTitle = 'Assessment',
  ownerId,
  ownerIds,
  allowSameParentAndStudentId,
  assessmentMeta
}: {
  studentInfo: TelegramStudentInfo;
  evaluation: Partial<MarkingReport>;
  rawText?: string;
  finalText?: string;
  pdfBuffer?: Buffer;
  fileName?: string;
  studentPdfBuffer?: Buffer;
  studentFileName?: string;
  parentPdfBuffer?: Buffer;
  parentFileName?: string;
  instructorPdfBuffer?: Buffer;
  instructorFileName?: string;
  integrityReport?: Pick<PersistedReport, 'integrityLog' | 'aiDetection'> | null;
  targetIds?: string[];
  exerciseTitle?: string;
  ownerId?: string | null;
  ownerIds?: Array<string | null>;
  allowSameParentAndStudentId?: boolean;
  assessmentMeta?: TelegramAssessmentMeta;
}): Promise<{
  targets: Array<{ chatId: string; ok: boolean; error?: string }>;
  student: TelegramApiResult | null;
  parent: TelegramApiResult | null;
}> {
  const [student, staffAndGuardian] = await Promise.all([
    dispatchStudentTelegramReport({
      studentInfo,
      evaluation,
      pdfBuffer: studentPdfBuffer ?? pdfBuffer,
      fileName: studentFileName ?? fileName,
      exerciseTitle,
      assessmentMeta
    }),
    dispatchGuardianAndInstructorTelegramReports({
      studentInfo,
      evaluation,
      parentPdfBuffer: parentPdfBuffer ?? pdfBuffer,
      parentFileName: parentFileName ?? fileName,
      instructorPdfBuffer: instructorPdfBuffer ?? pdfBuffer,
      instructorFileName: instructorFileName ?? fileName,
      integrityReport,
      targetIds,
      exerciseTitle,
      ownerId,
      ownerIds,
      allowSameParentAndStudentId,
      assessmentMeta
    })
  ]);

  return {
    targets: staffAndGuardian.targets,
    student,
    parent: staffAndGuardian.parent
  };
}

export async function sendTeacherQuotaAlert({
  provider = 'unknown',
  model = 'unknown',
  operation = 'AI Operation',
  retryAfter = null,
  studentInfo = null
}: {
  provider?: string;
  model?: string;
  operation?: string;
  retryAfter?: string | null;
  studentInfo?: TelegramStudentInfo | null;
}): Promise<TelegramApiResult[] | null> {
  const resolvedTargets = await resolveTargetChatIds();
  if (resolvedTargets.length === 0) {
    return null;
  }

  const key = `${provider}_${model}`;
  const lastAlert = quotaAlertCooldowns.get(key) || 0;
  if (Date.now() - lastAlert < QUOTA_ALERT_COOLDOWN_MS) {
    logger.info(`[Telegram] Quota alert for ${key} suppressed (cooldown active).`);
    return null;
  }
  quotaAlertCooldowns.set(key, Date.now());

  const retryLine = retryAfter
    ? `\n⏳ <b>Provider Retry Hint:</b> ${escapeTelegramHtml(retryAfter)}`
    : '';
  const studentLine = studentInfo?.name
    ? `\n👤 <b>Affected Student:</b> ${escapeTelegramHtml(studentInfo.name)} (${escapeTelegramHtml(studentInfo.className || studentInfo.school || 'General')})`
    : '';

  const msg = `🚨 <b>تنبيه إداري: نفاد رصيد أو حصة الذكاء الاصطناعي (Quota Exhausted)</b>

🔌 <b>المزود (Provider):</b> <code>${escapeTelegramHtml(provider)}</code>
🤖 <b>النموذج (Model):</b> <code>${escapeTelegramHtml(model)}</code>
⚙️ <b>العملية المتأثرة:</b> ${escapeTelegramHtml(operation)}${retryLine}${studentLine}

🛑 <i>تم إيقاف التصحيح التلقائي مؤقتاً للحفاظ على نفس الجودة وعدم الانتقال لنماذج أضعف.</i>
💳 <b>الإجراء المطلوب:</b> يرجى شحن رصيد الحساب أو تفعيل خطة الدفع حسب الاستخدام (<b>Pay-as-you-go</b>) لدى المزود المذكور لاستئناف العمل فوراً.`;

  const results: TelegramApiResult[] = [];
  for (const chatId of resolvedTargets) {
    const res = await sendTelegramMessage(chatId, msg);
    if (res) results.push(res);
  }
  return results;
}

export async function sendTeacherError(
  studentInfo: TelegramStudentInfo | null | undefined,
  errorMessage: string,
  exerciseTitle = 'Assessment'
): Promise<TelegramApiResult[] | null> {
  const resolvedTargets = await resolveTargetChatIds();
  if (resolvedTargets.length === 0) {
    return null;
  }

  const safeTitle = escapeTelegramHtml(exerciseTitle || 'Assessment');
  const studentTelegramId = studentInfo?.telegramId || studentInfo?.telegram;
  const parentTelegramId = studentInfo?.parentTelegramId
    ? String(studentInfo.parentTelegramId).trim()
    : '';
  const [studentContactUrl, parentContactUrl] = await Promise.all([
    resolveTelegramContactUrl({
      telegramId: studentTelegramId,
      phone: studentInfo?.phone
    }),
    resolveTelegramContactUrl({
      telegramId: parentTelegramId,
      phone: studentInfo?.parentPhone
    })
  ]);
  const parentLine = parentContactUrl
    ? `\n👨‍👩‍👧 <b>Parent / Guardian:</b> ${formatTelegramUserLink('Parent / Guardian', parentTelegramId, 'Parent / Guardian', parentContactUrl)}`
    : '';
  const msg = `
⚠️ <b>EdumenAI Error - ${safeTitle}</b>
👤 <b>Recipient Role:</b> Instructor / Admin
🎓 <b>Student:</b> ${formatTelegramUserLink(studentInfo?.name, studentTelegramId, 'Unknown', studentContactUrl)} (${escapeTelegramHtml(studentInfo?.school || 'General')})${parentLine}
📱 <b>Telegram:</b> ${escapeTelegramHtml(studentTelegramId || 'N/A')}

❌ <b>Error:</b> ${escapeTelegramHtml(errorMessage)}
`;

  const results: TelegramApiResult[] = [];
  for (const chatId of resolvedTargets) {
    const res = await sendTelegramMessage(chatId, msg);
    if (res) results.push(res);
  }
  return results;
}

export async function sendTeacherAiIntegrityAlert(params: {
  studentName: string;
  studentTelegramId?: string | null;
  studentPhone?: string | null;
  parentTelegramId?: string | null;
  parentPhone?: string | null;
  exerciseTitle: string;
  score: number;
  threshold: number;
  summary: string;
  reportId: string;
  ownerId?: string | null;
}): Promise<TelegramApiResult[] | null> {
  const resolvedTargets = await resolveTargetChatIds(undefined, { ownerId: params.ownerId });
  if (resolvedTargets.length === 0) {
    logger.warn('[Telegram] sendTeacherAiIntegrityAlert skipped: no teacher targets configured.');
    return null;
  }

  const [studentContactUrl, parentContactUrl] = await Promise.all([
    resolveTelegramContactUrl({
      telegramId: params.studentTelegramId,
      phone: params.studentPhone
    }),
    resolveTelegramContactUrl({
      telegramId: params.parentTelegramId,
      phone: params.parentPhone
    })
  ]);

  const safeTitle = escapeTelegramHtml(params.exerciseTitle || 'Assessment');
  const studentLink = formatTelegramUserLink(
    params.studentName,
    params.studentTelegramId,
    'Unknown',
    studentContactUrl
  );
  const parentLine = parentContactUrl
    ? `\n👨‍👩‍👧 <b>Parent / Guardian:</b> ${formatTelegramUserLink('Parent / Guardian', params.parentTelegramId, 'Parent / Guardian', parentContactUrl)}`
    : '';
  const safeSummary = escapeTelegramHtml(params.summary || '');
  const safeDisclaimer = escapeTelegramHtml(SOW_AI_DETECTION_DISCLAIMER);

  const msg = `
⚠️ <b>EdumenAI Academic Integrity Alert — ${safeTitle}</b>
👤 <b>Recipient Role:</b> Instructor
🎓 <b>Student:</b> ${studentLink}${parentLine}
🧪 <b>Estimated AI Signal:</b> <b>${params.score}%</b> (Alert threshold: ${params.threshold}%)
🆔 <b>Report ID:</b> <code>${escapeTelegramHtml(params.reportId)}</code>

📝 <b>Screening Note:</b>
${safeSummary}

<i>${safeDisclaimer}</i>
`;

  const results: TelegramApiResult[] = [];
  for (const chatId of resolvedTargets) {
    const res = await sendTelegramMessage(chatId, msg);
    if (res) results.push(res);
  }
  return results;
}

export async function sendLowCreditTelegramAlert(params: {
  telegramId: string;
  userName: string;
  role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN';
  balanceAfter: number;
  lowCreditThreshold: number;
  sponsorStudentCredits?: boolean;
}): Promise<TelegramApiResult | null> {
  const cleanId = String(params.telegramId || '').trim();
  if (!cleanId || !/^-?\d+$/.test(cleanId)) {
    return null;
  }

  const isDepleted = params.balanceAfter <= 0;
  const header = isDepleted
    ? '🚨 <b>EdumenAI — Credit Balance Depleted</b>'
    : '⚠️ <b>EdumenAI — Low Credit Balance Alert</b>';
  const roleLabel =
    params.role === 'INSTRUCTOR' ? 'Instructor' : params.role === 'ADMIN' ? 'Administrator' : 'Student';

  const actionLine =
    params.role === 'INSTRUCTOR'
      ? params.sponsorStudentCredits
        ? 'Sponsored student AI grading relies on this balance. Please contact a platform administrator to top up your credits.'
        : 'Please contact a platform administrator to top up your credits to avoid interruptions.'
      : 'Please contact your instructor or platform administrator to top up your credits to avoid interruptions.';

  const userContactUrl = await resolveTelegramContactUrl({ telegramId: cleanId });

  const msg = `
${header}
👤 <b>Recipient Role:</b> ${roleLabel} (${formatTelegramUserLink(params.userName, cleanId, 'User', userContactUrl)})
💳 <b>Remaining Credits:</b> <b>${params.balanceAfter}</b> (alert threshold: ${params.lowCreditThreshold})

${actionLine}

<i>EdumenAI powered by EDUMENIA</i>
`;

  return sendTelegramMessage(cleanId, msg);
}
