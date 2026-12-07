import path from 'node:path';
import type { Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { transcribeAudio, type AiUsageMetrics } from '../ai-gateway/index.js';
import { checkCreditEligibility, deductCreditsForAiUsage } from './credits.service.js';
import { HttpError } from './exercise.service.js';

export const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20 MB

export const DEFAULT_LISTENING_TRANSCRIPTION_PROMPT =
  'Transcribe this Cambridge/Oxford AQA IGCSE Listening recording accurately verbatim. Label speakers clearly when identifiable and separate natural extract breaks into clear paragraphs.';

const EXTENSION_TO_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm'
};

const MIME_ALIASES: Record<string, string> = {
  'audio/mpeg': 'audio/mpeg',
  'audio/mp3': 'audio/mpeg',
  'audio/wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/mp4': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/aac': 'audio/mp4',
  'audio/ogg': 'audio/ogg',
  'application/ogg': 'audio/ogg',
  'audio/webm': 'audio/webm'
};

export interface SavedAudioAssetMeta {
  assetId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface TranscribedAudioAssetResult {
  assetId: string;
  transcript: string;
  provider: string;
  model: string;
  usage: AiUsageMetrics;
}

export function isAllowedAudioUpload(
  file: { mimetype?: string; originalname?: string } | undefined
): boolean {
  if (!file) return false;
  const rawMime = (file.mimetype || '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (rawMime in MIME_ALIASES) {
    return true;
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  return ext in EXTENSION_TO_MIME;
}

export function normalizeAudioMimeType(rawMimeType?: string, fileName?: string): string {
  const cleanMime = (rawMimeType || '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleanMime in MIME_ALIASES) {
    return MIME_ALIASES[cleanMime]!;
  }
  const ext = path.extname(fileName || '').toLowerCase();
  if (ext in EXTENSION_TO_MIME) {
    return EXTENSION_TO_MIME[ext]!;
  }
  throw new HttpError(
    400,
    'Unsupported audio format. Allowed formats: MP3, WAV, M4A, OGG, WEBM.',
    'UNSUPPORTED_AUDIO_TYPE'
  );
}

function sanitizeDownloadFilename(name: string): string {
  const cleaned = path.basename(name || 'audio.mp3').replace(/[^\w.\- ]+/g, '_').trim();
  return cleaned || 'audio.mp3';
}

export async function saveAudioAsset(params: {
  buffer: Buffer;
  fileName: string;
  mimeType?: string;
  createdById?: string | null;
}): Promise<SavedAudioAssetMeta> {
  if (!Buffer.isBuffer(params.buffer) || params.buffer.length === 0) {
    throw new HttpError(400, 'Audio file is empty.', 'EMPTY_AUDIO_FILE');
  }
  if (params.buffer.length > MAX_AUDIO_BYTES) {
    throw new HttpError(
      413,
      'Audio file exceeds the 20 MB maximum size limit.',
      'AUDIO_TOO_LARGE'
    );
  }

  const normalizedMime = normalizeAudioMimeType(params.mimeType, params.fileName);
  const safeName = sanitizeDownloadFilename(params.fileName);

  const created = await prisma.exerciseAudioAsset.create({
    data: {
      fileName: safeName,
      mimeType: normalizedMime,
      sizeBytes: params.buffer.length,
      audioBytes: new Uint8Array(params.buffer),
      createdById: params.createdById?.trim() || null
    },
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true
    }
  });

  return {
    assetId: created.id,
    fileName: created.fileName,
    mimeType: created.mimeType,
    sizeBytes: created.sizeBytes
  };
}

export async function getAudioAssetById(assetId: string) {
  const id = assetId.trim();
  if (!id) {
    throw new HttpError(400, 'Audio asset ID is required.', 'INVALID_AUDIO_ASSET_ID');
  }
  const asset = await prisma.exerciseAudioAsset.findUnique({
    where: { id }
  });
  if (!asset) {
    throw new HttpError(404, `Audio asset "${id}" not found.`, 'AUDIO_ASSET_NOT_FOUND');
  }
  return asset;
}

export function parseByteRange(
  rangeHeader: string,
  totalBytes: number
): { start: number; end: number } | null {
  if (totalBytes <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;

  const rawStart = match[1] ?? '';
  const rawEnd = match[2] ?? '';

  if (rawStart === '' && rawEnd === '') {
    return null;
  }

  if (rawStart === '') {
    const suffixLength = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return null;
    const start = Math.max(0, totalBytes - suffixLength);
    return { start, end: totalBytes - 1 };
  }

  const start = Number.parseInt(rawStart, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalBytes) {
    return null;
  }

  const end = rawEnd === '' ? totalBytes - 1 : Number.parseInt(rawEnd, 10);
  if (!Number.isFinite(end) || end < start) {
    return null;
  }

  return {
    start,
    end: Math.min(end, totalBytes - 1)
  };
}

export async function streamAudioAsset(
  assetId: string,
  rangeHeader: string | undefined,
  res: Response
): Promise<void> {
  const asset = await getAudioAssetById(assetId);
  const buffer = Buffer.from(asset.audioBytes);
  const total = buffer.length;
  const safeName = sanitizeDownloadFilename(asset.fileName);

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', asset.mimeType || 'audio/mpeg');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');

  if (!rangeHeader) {
    res.setHeader('Content-Length', String(total));
    res.status(200).send(buffer);
    return;
  }

  const parsedRange = parseByteRange(rangeHeader, total);
  if (!parsedRange) {
    res.setHeader('Content-Range', `bytes */${total}`);
    res.status(416).end();
    return;
  }

  const { start, end } = parsedRange;
  const chunk = buffer.subarray(start, end + 1);
  res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
  res.setHeader('Content-Length', String(chunk.length));
  res.status(206).send(chunk);
}

export async function transcribeAudioAsset(
  assetId: string,
  userId?: string | null,
  options?: { prompt?: string; language?: string }
): Promise<TranscribedAudioAssetResult> {
  const asset = await getAudioAssetById(assetId);

  const user = userId?.trim()
    ? await prisma.user.findUnique({ where: { id: userId.trim() } })
    : null;

  if (user) {
    await checkCreditEligibility(user, null);
  }

  const prompt = options?.prompt?.trim() || DEFAULT_LISTENING_TRANSCRIPTION_PROMPT;
  const result = await transcribeAudio({
    fileBuffer: Buffer.from(asset.audioBytes),
    mimeType: asset.mimeType || 'audio/mpeg',
    filename: asset.fileName || 'audio.mp3',
    ...(options?.language?.trim() ? { language: options.language.trim() } : {}),
    prompt
  });

  if (user) {
    try {
      await deductCreditsForAiUsage({
        studentUser: user,
        provider: result.provider,
        model: result.model,
        promptTokens: result.usage?.promptTokens ?? null,
        completionTokens: result.usage?.completionTokens ?? null,
        tokensUsed: result.usage?.totalTokens ?? 0,
        operation: 'ocr'
      });
    } catch (billingErr: unknown) {
      logger.warn({ err: billingErr, assetId, userId }, 'Failed to deduct audio transcription credits');
    }
  }

  return {
    assetId: asset.id,
    transcript: result.text,
    provider: result.provider,
    model: result.model,
    usage: result.usage
  };
}
