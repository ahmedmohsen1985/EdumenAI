import crypto from 'node:crypto';
import { type User } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import {
  comparePaperSessionToMarkScheme,
  extractPaperSkillFromCode,
  normalizePaperCode,
  parsePaperSession,
  type AiDetectionReportView,
  type ErrorItem,
  type MarkingReport,
  type PaperQuestionResult,
  type PaperRevisionFocusItem,
  type PartnerUsageSummary,
  type PersistedReport,
  type ReadingMarkSchemeSection,
  type ReadingMarkSchemeView,
  type UniversalPaperGradingResult,
  type UniversalPaperSkill,
  type UniversalPromptExerciseView
} from '@edumenai/shared';
import { extractAndParseJson } from '../ai-gateway/evaluation.pipeline.js';
import {
  AiServiceError,
  invokeAiModel,
  isLengthTruncated,
  type InvokeAiModelParams,
  type InvokeAiModelResult
} from '../ai-gateway/index.js';
import { appCache } from '../lib/cache.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import {
  buildSkippedStatelessAiDetection,
  runStatelessAiDetection,
  triggerBackgroundAiScreening
} from './ai-detector.service.js';
import { checkCreditEligibility, deductCreditsForAiUsage } from './credits.service.js';
import { HttpError } from './exercise.service.js';
import { resolveInstructorModelOverride } from './instructor-ai.service.js';
import { dispatchReportToTelegramById } from './report-telegram-dispatch.service.js';
import {
  createEvaluatedSubmission,
  recordReportCreditCharge
} from './submission.service.js';
import {
  ensureUniversalPaperSeeded,
  getReadingMarkSchemeById,
  listReadingMarkSchemes,
  listUniversalPromptExercises,
  markSchemeMatchesSkill,
  resolveCustomMarkSchemeForGrading,
  resolveOptedInWritingPaperInstructorId
} from './universal-paper.service.js';

const MAX_PAPER_PDF_BYTES = 20 * 1024 * 1024;
const MAX_PAPER_PAGES = 40;
const OCR_CHUNK_THRESHOLD = 8;
const OCR_CHUNK_SIZE = 6;
const AI_CONCURRENCY = 3;
const MAX_CONCURRENT_PAPER_PIPELINES = 3;
const MAX_QUEUED_PAPER_PIPELINES = 12;
const PREFLIGHT_CACHE_TTL_MS = 15 * 60 * 1000;

let activePaperPipelines = 0;
const paperPipelineWaitQueue: Array<() => void> = [];

async function withPaperPipelineSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activePaperPipelines >= MAX_CONCURRENT_PAPER_PIPELINES) {
    if (paperPipelineWaitQueue.length >= MAX_QUEUED_PAPER_PIPELINES) {
      throw new HttpError(
        503,
        'The Full Paper Grader is currently at capacity. Please retry in a few moments.',
        'PAPER_GRADER_BUSY'
      );
    }
    await new Promise<void>((resolve) => {
      paperPipelineWaitQueue.push(resolve);
    });
  }
  activePaperPipelines += 1;
  try {
    return await fn();
  } finally {
    activePaperPipelines = Math.max(0, activePaperPipelines - 1);
    const next = paperPipelineWaitQueue.shift();
    if (next) next();
  }
}

const PAPER_PREFLIGHT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['detectedPaperCode', 'detectedSkill'],
  properties: {
    detectedPaperCode: {
      type: 'string',
      description:
        'Full Oxford AQA paper/session code like "Jun26/9280/R", "Jun22/9280/R", "Nov24/9280/L", or empty string "" if no session code is legible.'
    },
    detectedSkill: {
      type: 'string',
      enum: ['WRITING', 'READING', 'LISTENING', 'UNKNOWN']
    }
  }
};

export type PaperPreflightStatus =
  | 'matched'
  | 'auto_switched'
  | 'mismatch_no_scheme'
  | 'wrong_skill'
  | 'no_mark_schemes'
  | 'unreadable';

export interface PaperPreflightOutput {
  status: PaperPreflightStatus;
  skill: UniversalPaperSkill;
  detectedPaperCode: string | null;
  detectedSkill: UniversalPaperSkill | 'UNKNOWN';
  pageCount: number;
  matchedMarkSchemeId: string | null;
  matchedMarkSchemeTitle: string | null;
  matchedMarkSchemePaperCode: string | null;
  requiresConfirmation: boolean;
  message: string;
  fromCache: boolean;
  credits?: {
    creditsDeducted: number;
    balanceAfter: number;
    isLowCredit: boolean;
  };
}

interface CachedPaperPreflight {
  detectedPaperCode: string | null;
  detectedSkill: UniversalPaperSkill | 'UNKNOWN';
}

interface OcrExtractedQuestion {
  exerciseCode: string;
  qNum: string;
  pageNumber: number;
  pageNumbers: number[];
  yPercent: number;
  printedPrompt: string;
  printedPassage: string;
  studentAnswer: string;
}

interface TokenAccumulator {
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  hasUsage: boolean;
}

function createAccumulator(): TokenAccumulator {
  return {
    provider: '',
    model: '',
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    latencyMs: 0,
    hasUsage: false
  };
}

function hasBillableTokens(acc: TokenAccumulator): boolean {
  return acc.totalTokens > 0 || acc.promptTokens > 0 || acc.completionTokens > 0;
}

function addUsage(
  acc: TokenAccumulator,
  provider: string,
  model: string,
  usage: {
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
    latencyMs: number | null;
  }
): void {
  if (!acc.provider) acc.provider = provider;
  if (!acc.model) acc.model = model;
  if (usage.promptTokens !== null) {
    acc.promptTokens += usage.promptTokens;
    acc.hasUsage = true;
  }
  if (usage.completionTokens !== null) {
    acc.completionTokens += usage.completionTokens;
    acc.hasUsage = true;
  }
  if (usage.totalTokens !== null) {
    acc.totalTokens += usage.totalTokens;
    acc.hasUsage = true;
  }
  if (usage.latencyMs !== null) {
    acc.latencyMs += usage.latencyMs;
  }
}

async function invokePaperGraderJson(
  params: InvokeAiModelParams,
  usageAcc: TokenAccumulator
): Promise<{ parsed: Record<string, unknown>; res: InvokeAiModelResult }> {
  let lastFinishReason: string | undefined;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const isRetry = attempt > 0;
    const retryMaxTokens =
      isRetry && isLengthTruncated(lastFinishReason)
        ? Math.min(16384, Math.max((params.maxOutputTokens ?? 4096) * 2, 4096))
        : params.maxOutputTokens;
    const effectiveParams: InvokeAiModelParams = isRetry
      ? {
          ...params,
          maxOutputTokens: retryMaxTokens,
          temperature: 0,
          userPrompt: params.userPrompt
            ? `${params.userPrompt}\n\nCRITICAL: Return ONLY one valid RFC-8259 JSON object with all newlines and quotes inside strings properly escaped, and no markdown code fences.`
            : params.userPrompt
        }
      : params;

    const res = await invokeAiModel(effectiveParams);
    lastFinishReason = res.finishReason;
    addUsage(usageAcc, res.provider, res.model, res.usage);

    try {
      const parsed = extractAndParseJson(res.text, res.provider, res.model);
      return { parsed, res };
    } catch (err: unknown) {
      const isRetryableJson =
        err instanceof AiServiceError &&
        (err.code === 'INVALID_AI_JSON' || err.code === 'EMPTY_AI_RESPONSE');
      if (!isRetryableJson || attempt === 1) {
        throw err;
      }
      logger.warn(
        {
          operationName: params.operationName,
          provider: res.provider,
          model: res.model,
          finishReason: res.finishReason
        },
        '[PaperGrader] Invalid/empty AI JSON on first attempt; retrying once with strict JSON reminder'
      );
    }
  }
  throw new Error('Unreachable invokePaperGraderJson retry exit');
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runLane(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx]!, idx);
    }
  }

  const laneCount = Math.min(limit, Math.max(1, items.length));
  await Promise.all(Array.from({ length: laneCount }, () => runLane()));
  return results;
}

async function slicePdfPages(
  srcDoc: PDFDocument,
  oneBasedPageNumbers: number[]
): Promise<Buffer> {
  const totalPages = srcDoc.getPageCount();
  const validIndices = [
    ...new Set(
      oneBasedPageNumbers
        .map((n) => Math.trunc(n) - 1)
        .filter((idx) => idx >= 0 && idx < totalPages)
    )
  ].sort((a, b) => a - b);

  if (validIndices.length === 0) {
    throw new HttpError(400, 'No valid PDF pages were selected for processing.', 'EMPTY_PDF_SLICE');
  }

  const subDoc = await PDFDocument.create();
  const copied = await subDoc.copyPages(srcDoc, validIndices);
  for (const page of copied) {
    subDoc.addPage(page);
  }
  const bytes = await subDoc.save();
  return Buffer.from(bytes);
}

function formatSkillLabel(skill: UniversalPaperSkill): string {
  if (skill === 'WRITING') return 'Writing (9280/W)';
  if (skill === 'LISTENING') return 'Listening (9280/L)';
  return 'Reading (9280/R)';
}

function normalizeDetectedPaperCode(
  rawCode: string | null | undefined
): { detectedPaperCode: string | null; inferredSkill: UniversalPaperSkill | null } {
  const trimmed = typeof rawCode === 'string' ? rawCode.trim() : '';
  if (!trimmed) {
    return { detectedPaperCode: null, inferredSkill: null };
  }
  const inferredSkill = extractPaperSkillFromCode(trimmed);
  const norm = normalizePaperCode(trimmed);
  const hasSession = parsePaperSession(trimmed) !== null;
  if (!hasSession && (norm === '9280W' || norm === '9280R' || norm === '9280L')) {
    return { detectedPaperCode: null, inferredSkill };
  }
  return { detectedPaperCode: trimmed, inferredSkill };
}

function getMonthMatchingSchemes(
  detectedPaperCode: string,
  availableSchemes: ReadingMarkSchemeView[]
): { detectedMonth: string | null; matches: ReadingMarkSchemeView[] } {
  const detParsed = parsePaperSession(detectedPaperCode);
  const detectedMonth = detParsed && detParsed.kind !== 'specimen' ? detParsed.month : null;
  const matches = availableSchemes.filter((ms) => {
    const cmp = comparePaperSessionToMarkScheme(detectedPaperCode, ms);
    if (cmp !== 'month_only_match' && cmp !== 'exact_match') return false;
    if (!detectedMonth) return true;
    const msParsed = parsePaperSession(ms.paperCode, ms.examSession, ms.title);
    return Boolean(msParsed && msParsed.kind !== 'specimen' && msParsed.month === detectedMonth);
  });
  return { detectedMonth, matches };
}

async function validatePaperForGrading(params: {
  detectedPaperCode: string | null | undefined;
  detectedSkill?: UniversalPaperSkill | 'UNKNOWN' | null;
  markScheme: ReadingMarkSchemeView | null;
  skill: UniversalPaperSkill;
  isCustomMarkScheme: boolean;
  confirmUnreadablePaperCode: boolean;
  viewerUser: User;
  isAdminOverride?: boolean;
  resolvedInstructorIds: string[];
}): Promise<{ paperMismatchWarning: string | null }> {
  const {
    detectedPaperCode,
    detectedSkill,
    markScheme,
    skill,
    isCustomMarkScheme,
    confirmUnreadablePaperCode
  } = params;

  const codeSkill = extractPaperSkillFromCode(detectedPaperCode);
  const effectiveSkill =
    codeSkill ?? (detectedSkill && detectedSkill !== 'UNKNOWN' ? detectedSkill : null);

  if (effectiveSkill && effectiveSkill !== skill) {
    const codePart = detectedPaperCode ? ` (${detectedPaperCode})` : '';
    throw new HttpError(
      400,
      `Uploaded PDF${codePart} appears to be a ${formatSkillLabel(effectiveSkill)} paper rather than ${formatSkillLabel(skill)}. Please upload this PDF under the ${effectiveSkill.charAt(0) + effectiveSkill.slice(1).toLowerCase()} Paper Grader.`,
      'WRONG_PAPER_SKILL'
    );
  }

  if (skill === 'WRITING') {
    return { paperMismatchWarning: null };
  }

  if (!markScheme) {
    throw new HttpError(
      400,
      `A matching ${formatSkillLabel(skill)} Mark Scheme is required to grade this paper.`,
      'PAPER_MARK_SCHEME_MISMATCH'
    );
  }

  if (!markSchemeMatchesSkill(markScheme, skill)) {
    throw new HttpError(
      400,
      `Selected Mark Scheme "${markScheme.title}" (${markScheme.paperCode}) does not match ${formatSkillLabel(skill)}.`,
      isCustomMarkScheme ? 'MARK_SCHEME_SKILL_MISMATCH' : 'PAPER_MARK_SCHEME_MISMATCH'
    );
  }

  if (isCustomMarkScheme) {
    if (!detectedPaperCode) {
      if (!confirmUnreadablePaperCode) {
        throw new HttpError(
          400,
          'Could not read an exam session code from pages 1–2. Please verify that your PDF matches your custom Mark Scheme and confirm before grading.',
          'UNREADABLE_PAPER_CODE_CONFIRMATION_REQUIRED'
        );
      }
      return { paperMismatchWarning: null };
    }

    const matchResult = comparePaperSessionToMarkScheme(detectedPaperCode, markScheme);
    if (matchResult === 'exact_match' || matchResult === 'month_only_match') {
      return { paperMismatchWarning: null };
    }

    if (!confirmUnreadablePaperCode) {
      throw new HttpError(
        400,
        matchResult === 'mismatch'
          ? `Uploaded exam booklet (${detectedPaperCode}) differs from your custom Mark Scheme "${markScheme.title}" (${markScheme.paperCode}). Please confirm before grading.`
          : 'Could not clearly match the exam session code on pages 1–2 to your custom Mark Scheme. Please confirm before grading.',
        'UNREADABLE_PAPER_CODE_CONFIRMATION_REQUIRED'
      );
    }

    return {
      paperMismatchWarning:
        matchResult === 'mismatch'
          ? `Detected paper code (${detectedPaperCode}) differed from custom Mark Scheme "${markScheme.title}" (${markScheme.paperCode}); graded with confirmation.`
          : null
    };
  }

  if (!detectedPaperCode) {
    if (!confirmUnreadablePaperCode) {
      throw new HttpError(
        400,
        'Could not read an exam session code from pages 1–2. Please verify that your PDF matches the selected Mark Scheme and confirm before grading.',
        'UNREADABLE_PAPER_CODE_CONFIRMATION_REQUIRED'
      );
    }
    return { paperMismatchWarning: null };
  }

  const matchResult = comparePaperSessionToMarkScheme(detectedPaperCode, markScheme);
  if (matchResult === 'exact_match') {
    return { paperMismatchWarning: null };
  }

  if (matchResult === 'mismatch') {
    const detParsed = parsePaperSession(detectedPaperCode);
    const sessionText = detParsed
      ? detParsed.kind === 'exact'
        ? `session "${detParsed.token}"`
        : detParsed.kind === 'month_only'
          ? `month "${detParsed.month}"`
          : 'Specimen paper'
      : `code "${detectedPaperCode}"`;
    throw new HttpError(
      400,
      `Uploaded exam booklet (${detectedPaperCode}) indicates ${sessionText}, which does not match selected Mark Scheme "${markScheme.title}" (${markScheme.paperCode}). Please select or upload the matching ${formatSkillLabel(skill)} Mark Scheme before grading.`,
      'PAPER_MARK_SCHEME_MISMATCH'
    );
  }

  if (matchResult === 'month_only_match') {
    const allSchemes = await listReadingMarkSchemes({
      viewerUser: params.viewerUser,
      isAdmin: Boolean(params.isAdminOverride || params.viewerUser.role === 'ADMIN'),
      instructorIds: params.resolvedInstructorIds,
      onlyActive: true,
      includeSections: false
    });
    const availableSchemes = allSchemes.filter((ms) => markSchemeMatchesSkill(ms, skill));
    const { detectedMonth, matches } = getMonthMatchingSchemes(detectedPaperCode, availableSchemes);

    if (matches.length <= 1) {
      return { paperMismatchWarning: null };
    }

    if (!confirmUnreadablePaperCode) {
      throw new HttpError(
        400,
        `Detected month "${detectedMonth ?? detectedPaperCode}" on the PDF, and multiple ${formatSkillLabel(skill)} Mark Schemes exist for this month. Please confirm that "${markScheme.title}" (${markScheme.paperCode}) is the correct Mark Scheme before grading.`,
        'UNREADABLE_PAPER_CODE_CONFIRMATION_REQUIRED'
      );
    }
    return { paperMismatchWarning: null };
  }

  // unreadable
  if (!confirmUnreadablePaperCode) {
    throw new HttpError(
      400,
      'Could not read an exam session code from pages 1–2. Please verify that your PDF matches the selected Mark Scheme and confirm before grading.',
      'UNREADABLE_PAPER_CODE_CONFIRMATION_REQUIRED'
    );
  }
  return { paperMismatchWarning: null };
}

function computePerformanceBand(percentage: number): string {
  if (percentage >= 85) return 'Outstanding';
  if (percentage >= 70) return 'Strong Performance';
  if (percentage >= 55) return 'Satisfactory';
  if (percentage >= 40) return 'Developing';
  return 'Needs Focused Revision';
}

function clampInt(raw: unknown, min: number, max: number): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function normalizeQNum(raw: unknown, fallback = '1'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/^Q/i, '')
    .trim();
  return cleaned || fallback;
}

function canonicalizeQNumKey(raw: string): string {
  const cleaned = normalizeQNum(raw, '').toLowerCase();
  if (!cleaned) return '';
  return cleaned
    .replace(/\s+/g, '')
    .replace(/\d+/g, (digits) => String(parseInt(digits, 10)));
}

type QNumToken = { isNum: true; num: number } | { isNum: false; str: string };

function parseQNumTokens(raw: string): QNumToken[] {
  const cleaned = normalizeQNum(raw, '').toLowerCase();
  const matches = cleaned.match(/\d+|[a-z]+/g);
  if (!matches) return [];
  return matches.map((part) =>
    /^\d+$/.test(part)
      ? { isNum: true as const, num: parseInt(part, 10) }
      : { isNum: false as const, str: part }
  );
}

function compareQNums(a: string, b: string): number {
  const tokA = parseQNumTokens(a);
  const tokB = parseQNumTokens(b);
  const len = Math.min(tokA.length, tokB.length);
  if (len > 0) {
    for (let i = 0; i < len; i += 1) {
      const ta = tokA[i]!;
      const tb = tokB[i]!;
      if (ta.isNum && tb.isNum) {
        if (ta.num !== tb.num) return ta.num - tb.num;
      } else if (ta.isNum !== tb.isNum) {
        return ta.isNum ? -1 : 1;
      } else if (!ta.isNum && !tb.isNum) {
        const cmp = ta.str.localeCompare(tb.str);
        if (cmp !== 0) return cmp;
      }
    }
    if (tokA.length !== tokB.length) return tokA.length - tokB.length;
    return 0;
  }
  return a.localeCompare(b);
}

function findMarkSchemeSection(
  sections: ReadingMarkSchemeSection[] | undefined,
  exerciseCode: string
): ReadingMarkSchemeSection | undefined {
  if (!sections || sections.length === 0) return undefined;
  const target = exerciseCode.trim().toLowerCase();
  const exact = sections.find((s) => s.exerciseCode.trim().toLowerCase() === target);
  if (exact) return exact;

  // Match by trailing section/task number (e.g. task1 <-> ex1 / "Task 1")
  const targetNum = target.match(/(\d+)$/)?.[1];
  if (!targetNum) return undefined;
  return sections.find((s) => {
    const codeNorm = s.exerciseCode.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const codeNum = codeNorm.match(/(\d+)$/)?.[1];
    if (codeNum === targetNum) return true;
    const titleNum = s.title.toLowerCase().match(/(?:task|text|section|ex(?:ercise)?)\s*(\d+)/)?.[1];
    return titleNum === targetNum;
  });
}

const GENERIC_TOPIC_WRAPPER_RE =
  /^(?:extended\s+structured\s+writing|structured\s+writing|transactional\s+writing|descriptive\s+writing|functional\s+writing|creative\s+writing|short\s+writing|writing\s+task|writing|reading\s+comprehension|reading\s+task|reading|listening\s+comprehension|listening\s+task|listening|exercise\s*\d+|ex\s*\d+|task\s*\d+)$/i;

function normalizeConciseTopic(raw: unknown, fallback: string): string {
  const cleanCandidate = (text: string): string => {
    let cleaned = text
      .trim()
      .replace(/^(?:writing|reading|listening)?\s*(?:exercise|ex|task)\s*\d+\s*[:—–-]\s*/i, '')
      .trim();

    const parenMatch = cleaned.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    if (parenMatch) {
      const outer = (parenMatch[1] ?? '').trim();
      const innerRaw = (parenMatch[2] ?? '').trim();
      const innerCore = (innerRaw.split(/[:—–]/)[0] ?? innerRaw)
        .replace(
          /\s+(?:to\s+a\s+friend|to\s+the\s+editor|about\s+.+|on\s+.+|regarding\s+.+)$/i,
          ''
        )
        .trim();
      cleaned = GENERIC_TOPIC_WRAPPER_RE.test(outer) && innerCore ? innerCore : outer;
    }

    if (cleaned.includes(':')) {
      const [head, tail] = cleaned.split(':').map((s) => s.trim());
      if (head && tail && GENERIC_TOPIC_WRAPPER_RE.test(head)) {
        cleaned = tail;
      } else if (head) {
        cleaned = head;
      }
    }

    cleaned = cleaned.replace(/\s+/g, ' ').replace(/[.,;:\-]+$/, '').trim();
    if (cleaned.length > 32) {
      const words = cleaned.split(' ');
      let clipped = '';
      for (const word of words) {
        const next = clipped ? `${clipped} ${word}` : word;
        if (next.length > 32) break;
        clipped = next;
      }
      cleaned = clipped || cleaned.slice(0, 32).trim();
    }
    return cleaned;
  };

  const primary = typeof raw === 'string' ? cleanCandidate(raw) : '';
  if (primary) return primary;

  const secondary = cleanCandidate(fallback);
  return secondary || 'General';
}

export interface GradeUniversalPaperParams {
  user: User;
  skill: UniversalPaperSkill;
  selectedExerciseCodes: string[];
  pdfBuffer: Buffer;
  fileName: string;
  instructorId?: string | null;
  instructorIds?: string[];
  markSchemeId?: string | null;
  customMarkSchemeToken?: string | null;
  customMarkSchemePdfBuffer?: Buffer | null;
  customMarkSchemeFileName?: string | null;
  confirmUnreadablePaperCode?: boolean;
  isAdminOverride?: boolean;
  ephemeral?: boolean;
  includeIntegrity?: boolean;
}

export interface GradeUniversalPaperOutput {
  reportId: string;
  submissionId: string;
  report: PersistedReport;
  credits?: {
    creditsDeducted: number;
    balanceAfter: number;
    isLowCredit: boolean;
  };
}

export interface GradeUniversalPaperStatelessOutput {
  paperGradingResult: UniversalPaperGradingResult;
  evaluationReport: MarkingReport;
  aiDetection?: AiDetectionReportView | null;
  credits?: {
    creditsDeducted: number;
    balanceAfter: number;
    isLowCredit: boolean;
  };
  usage: PartnerUsageSummary;
}

type InternalPaperPipelineResult =
  | { kind: 'persisted'; output: GradeUniversalPaperOutput }
  | { kind: 'ephemeral'; output: GradeUniversalPaperStatelessOutput };

export async function gradeUniversalPaperSubmission(
  params: GradeUniversalPaperParams
): Promise<GradeUniversalPaperOutput> {
  const result = await withPaperPipelineSlot(() =>
    runPaperGradingPipeline({ ...params, ephemeral: false })
  );
  if (result.kind !== 'persisted') {
    throw new HttpError(500, 'Expected persisted paper grading output.', 'INTERNAL_ERROR');
  }
  return result.output;
}

export async function gradeUniversalPaperStateless(
  params: Omit<GradeUniversalPaperParams, 'ephemeral'>
): Promise<GradeUniversalPaperStatelessOutput> {
  const result = await withPaperPipelineSlot(() =>
    runPaperGradingPipeline({ ...params, ephemeral: true })
  );
  if (result.kind !== 'ephemeral') {
    throw new HttpError(500, 'Expected stateless paper grading output.', 'INTERNAL_ERROR');
  }
  return result.output;
}

async function loadValidatedPdfDoc(
  pdfBuffer: Buffer
): Promise<{ srcDoc: PDFDocument; pageCount: number }> {
  if (!pdfBuffer || pdfBuffer.byteLength === 0) {
    throw new HttpError(400, 'Please upload a non-empty PDF exam script.', 'EMPTY_PDF');
  }
  if (pdfBuffer.byteLength > MAX_PAPER_PDF_BYTES) {
    throw new HttpError(400, 'Uploaded PDF exceeds the 20 MB size limit.', 'PDF_TOO_LARGE');
  }

  let srcDoc: PDFDocument;
  try {
    srcDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  } catch {
    throw new HttpError(
      400,
      'Unable to read uploaded PDF. Ensure the file is a valid PDF document.',
      'INVALID_PDF'
    );
  }

  if (srcDoc.isEncrypted) {
    throw new HttpError(
      400,
      'Uploaded PDF is password-protected or encrypted. Please upload an unlocked PDF copy.',
      'ENCRYPTED_PDF'
    );
  }

  const pageCount = srcDoc.getPageCount();
  if (pageCount < 1 || pageCount > MAX_PAPER_PAGES) {
    throw new HttpError(
      400,
      `Uploaded PDF has ${pageCount} pages. Supported range is 1 to ${MAX_PAPER_PAGES} pages.`,
      'INVALID_PAGE_COUNT'
    );
  }

  return { srcDoc, pageCount };
}

async function resolvePaperInstructorIds(params: {
  user: User;
  skill?: UniversalPaperSkill;
  instructorId?: string | null;
  instructorIds?: string[];
  isAdminOverride?: boolean;
}): Promise<string[]> {
  const rawCandidates = [
    ...(params.instructorIds ?? []),
    ...(params.instructorId ? [params.instructorId] : [])
  ];
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawCandidates) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      candidates.push(trimmed);
    }
  }
  if (candidates.length === 0) {
    return [];
  }
  if (params.user.role === 'ADMIN' || params.isAdminOverride) {
    return candidates;
  }
  if (params.user.role === 'INSTRUCTOR') {
    const hasOther = candidates.some((id) => id !== params.user.id);
    if (hasOther) {
      throw new HttpError(
        403,
        'Instructors can only submit under their own account.',
        'FORBIDDEN'
      );
    }
    return candidates;
  }

  const enrollments = await prisma.studentInstructor.findMany({
    where: {
      studentId: params.user.id,
      instructorId: { in: candidates },
      status: 'APPROVED',
      instructor: {
        role: 'INSTRUCTOR',
        accountStatus: 'ACTIVE'
      }
    },
    select: { instructorId: true }
  });
  const approvedSet = new Set(enrollments.map((e) => e.instructorId));
  const unauthorized = candidates.filter((id) => !approvedSet.has(id));
  if (unauthorized.length > 0) {
    throw new HttpError(
      403,
      'You can only submit to instructors whose roster you are approved in.',
      'FORBIDDEN'
    );
  }

  if (params.skill) {
    const [hiddenSettings, assignments] = await Promise.all([
      prisma.paperGraderInstructorSetting.findMany({
        where: {
          instructorId: { in: candidates },
          skill: params.skill,
          isVisible: false
        },
        select: { instructorId: true }
      }),
      prisma.paperGraderAssignment.findMany({
        where: {
          studentId: params.user.id,
          instructorId: { in: candidates },
          skill: params.skill
        },
        select: { instructorId: true }
      })
    ]);
    const assignedSet = new Set(assignments.map((a) => a.instructorId));
    const blockedByInstructor = hiddenSettings.some((s) => !assignedSet.has(s.instructorId));
    if (blockedByInstructor) {
      throw new HttpError(
        403,
        'One or more selected instructors have hidden this Full Paper Grader skill.',
        'PAPER_GRADER_HIDDEN'
      );
    }
  }

  return candidates;
}

function parseDetectedSkillValue(raw: unknown): UniversalPaperSkill | 'UNKNOWN' {
  const upper = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (upper === 'WRITING' || upper === 'READING' || upper === 'LISTENING') {
    return upper;
  }
  return 'UNKNOWN';
}

async function inspectPaperIdentity(params: {
  user: User;
  skill: UniversalPaperSkill;
  pdfBuffer: Buffer;
  srcDoc: PDFDocument;
  pageCount: number;
  fileName: string;
  resolvedInstructorId: string | null;
  resolvedInstructorIds: string[];
  visionOverride: Awaited<ReturnType<typeof resolveInstructorModelOverride>>;
  isEphemeral: boolean;
}): Promise<{
  detectedPaperCode: string | null;
  detectedSkill: UniversalPaperSkill | 'UNKNOWN';
  fromCache: boolean;
  credits?: {
    creditsDeducted: number;
    balanceAfter: number;
    isLowCredit: boolean;
  };
}> {
  const pdfHash = crypto.createHash('sha256').update(params.pdfBuffer).digest('hex');
  const cacheKey = `paper:preflight:${params.user.id}:${params.skill}:${pdfHash}`;
  const cached = appCache.get<CachedPaperPreflight>(cacheKey);
  if (cached) {
    return {
      detectedPaperCode: cached.detectedPaperCode,
      detectedSkill: cached.detectedSkill,
      fromCache: true
    };
  }

  const pagesToInspect = params.pageCount >= 2 ? [1, 2] : [1];
  const sampleBuffer =
    params.pageCount <= 2
      ? params.pdfBuffer
      : await slicePdfPages(params.srcDoc, pagesToInspect);

  const preflightAcc = createAccumulator();
  const { parsed } = await invokePaperGraderJson(
    {
      taskType: 'vision',
      operationName: `Paper Grader Preflight (${params.skill})`,
      systemPrompt:
        'You inspect the first 1-2 pages of an Oxford AQA IGCSE ESL (9280) exam script PDF ONLY to identify its exam paper code and skill. Return STRICT JSON ONLY.',
      userPrompt: [
        'Inspect these opening pages (cover sheet, headers, and footers) and identify:',
        '1. "detectedPaperCode": The full Oxford AQA paper/session code AND session date from the cover sheet, header, or footer barcode (for example "Jun26/9280/R", "Jun22/9280/R", "Nov24/9280/L", "Jun25/9280/W", or "June 2026"; convert "IB/M/Jun22/9280/R" -> "Jun22/9280/R"). Check the cover sheet exam session line (full month + 4-digit year like "June 2026") as well as footer barcodes. If NO month/year session code is clearly legible, set "detectedPaperCode" to "" (empty string).',
        '2. "detectedSkill": "WRITING" (9280/W or Writing tasks), "READING" (9280/R or Reading comprehension passages/questions), "LISTENING" (9280/L or Listening tasks), or "UNKNOWN" if completely unclear.',
        '',
        'Return STRICT JSON ONLY:',
        '{ "detectedPaperCode": "", "detectedSkill": "WRITING" | "READING" | "LISTENING" | "UNKNOWN" }'
      ].join('\n'),
      files: [
        {
          base64: sampleBuffer.toString('base64'),
          mimeType: 'application/pdf',
          filename: params.fileName || 'exam-preflight.pdf'
        }
      ],
      jsonSchema: PAPER_PREFLIGHT_JSON_SCHEMA,
      schemaName: 'paper_preflight',
      temperature: 0,
      maxOutputTokens: 2048,
      routeOverride: params.visionOverride
    },
    preflightAcc
  );

  const rawCode =
    typeof parsed.detectedPaperCode === 'string' && parsed.detectedPaperCode.trim()
      ? parsed.detectedPaperCode.trim()
      : null;
  const { detectedPaperCode, inferredSkill } = normalizeDetectedPaperCode(rawCode);
  const rawSkill = parseDetectedSkillValue(parsed.detectedSkill);
  const detectedSkill: UniversalPaperSkill | 'UNKNOWN' =
    inferredSkill ?? rawSkill;

  let creditsSummary:
    | { creditsDeducted: number; balanceAfter: number; isLowCredit: boolean }
    | undefined;

  if (preflightAcc.hasUsage || preflightAcc.totalTokens > 0) {
    try {
      const bill = await deductCreditsForAiUsage({
        studentUser: params.user,
        instructorId: params.isEphemeral ? null : params.resolvedInstructorId,
        ...(params.isEphemeral ? {} : { instructorIds: params.resolvedInstructorIds }),
        ...(params.isEphemeral ? { directBilledUserId: params.user.id } : {}),
        submissionId: null,
        provider: preflightAcc.provider,
        model: preflightAcc.model,
        promptTokens: preflightAcc.hasUsage ? preflightAcc.promptTokens : null,
        completionTokens: preflightAcc.hasUsage ? preflightAcc.completionTokens : null,
        tokensUsed: preflightAcc.totalTokens,
        operation: params.isEphemeral ? 'partner_api:paper_preflight' : 'paper_preflight'
      });
      creditsSummary = {
        creditsDeducted: bill.creditsDeducted,
        balanceAfter: bill.balanceAfter,
        isLowCredit: bill.isLowCredit
      };
    } catch (billingErr: unknown) {
      logger.warn(
        { err: billingErr, userId: params.user.id, skill: params.skill },
        '[PaperGrader] Preflight credit deduction failed'
      );
    }
  }

  appCache.set(
    cacheKey,
    { detectedPaperCode, detectedSkill } satisfies CachedPaperPreflight,
    PREFLIGHT_CACHE_TTL_MS
  );

  return {
    detectedPaperCode,
    detectedSkill,
    fromCache: false,
    ...(creditsSummary ? { credits: creditsSummary } : {})
  };
}

export async function preflightUniversalPaper(params: {
  user: User;
  skill: UniversalPaperSkill;
  pdfBuffer: Buffer;
  fileName: string;
  instructorId?: string | null;
  instructorIds?: string[];
  markSchemeId?: string | null;
  customMarkSchemeToken?: string | null;
  customMarkSchemePdfBuffer?: Buffer | null;
  customMarkSchemeFileName?: string | null;
  isAdminOverride?: boolean;
}): Promise<PaperPreflightOutput> {
  const { user, skill, pdfBuffer, fileName } = params;
  const loadedPdf = await loadValidatedPdfDoc(pdfBuffer);
  let srcDoc: PDFDocument | null = loadedPdf.srcDoc;
  const { pageCount } = loadedPdf;
  const resolvedInstructorIds = await resolvePaperInstructorIds({
    user,
    skill,
    instructorId: params.instructorId,
    instructorIds: params.instructorIds,
    isAdminOverride: params.isAdminOverride
  });
  const primaryInstructorId = resolvedInstructorIds[0] ?? null;

  await checkCreditEligibility(user, primaryInstructorId, resolvedInstructorIds);

  const overrideInstructorId =
    primaryInstructorId ?? (user.role === 'INSTRUCTOR' ? user.id : null);
  const visionOverride = await resolveInstructorModelOverride(overrideInstructorId, 'vision');

  const identity = await inspectPaperIdentity({
    user,
    skill,
    pdfBuffer,
    srcDoc,
    pageCount,
    fileName,
    resolvedInstructorId: primaryInstructorId,
    resolvedInstructorIds,
    visionOverride,
    isEphemeral: false
  });
  srcDoc = null;

  const { detectedPaperCode, detectedSkill } = identity;
  const effectiveSkill =
    extractPaperSkillFromCode(detectedPaperCode) ??
    (detectedSkill !== 'UNKNOWN' ? detectedSkill : null);

  if (effectiveSkill && effectiveSkill !== skill) {
    const codePart = detectedPaperCode ? ` (${detectedPaperCode})` : '';
    return {
      status: 'wrong_skill',
      skill,
      detectedPaperCode,
      detectedSkill,
      pageCount,
      matchedMarkSchemeId: null,
      matchedMarkSchemeTitle: null,
      matchedMarkSchemePaperCode: null,
      requiresConfirmation: false,
      message: `Uploaded PDF${codePart} is a ${formatSkillLabel(effectiveSkill)} exam paper, not ${formatSkillLabel(skill)}. Please open the ${effectiveSkill.charAt(0) + effectiveSkill.slice(1).toLowerCase()} Paper Grader to submit it.`,
      fromCache: identity.fromCache,
      ...(identity.credits ? { credits: identity.credits } : {})
    };
  }

  if (skill === 'WRITING') {
    return {
      status: 'matched',
      skill,
      detectedPaperCode,
      detectedSkill,
      pageCount,
      matchedMarkSchemeId: null,
      matchedMarkSchemeTitle: null,
      matchedMarkSchemePaperCode: null,
      requiresConfirmation: false,
      message: detectedPaperCode
        ? `Verified Writing paper (${detectedPaperCode}) — ${pageCount} pages ready for grading.`
        : `Writing PDF verified (${pageCount} pages) — ready for grading.`,
      fromCache: identity.fromCache,
      ...(identity.credits ? { credits: identity.credits } : {})
    };
  }

  const hasCustomMarkScheme = Boolean(
    params.customMarkSchemeToken?.trim() ||
      (params.customMarkSchemePdfBuffer && params.customMarkSchemePdfBuffer.byteLength > 0)
  );

  if (hasCustomMarkScheme) {
    const customScheme = await resolveCustomMarkSchemeForGrading({
      actorUser: user,
      skill,
      customMarkSchemeToken: params.customMarkSchemeToken,
      customMarkSchemePdfBuffer: params.customMarkSchemePdfBuffer,
      customMarkSchemeFileName: params.customMarkSchemeFileName
    });

    if (detectedPaperCode) {
      const cmp = comparePaperSessionToMarkScheme(detectedPaperCode, customScheme);
      if (cmp === 'exact_match' || cmp === 'month_only_match') {
        return {
          status: 'matched',
          skill,
          detectedPaperCode,
          detectedSkill,
          pageCount,
          matchedMarkSchemeId: null,
          matchedMarkSchemeTitle: customScheme.title,
          matchedMarkSchemePaperCode: customScheme.paperCode,
          requiresConfirmation: false,
          message: `Paper code ${detectedPaperCode} matches custom Mark Scheme "${customScheme.title}" (${customScheme.paperCode}).`,
          fromCache: identity.fromCache,
          ...(identity.credits ? { credits: identity.credits } : {})
        };
      }

      return {
        status: 'unreadable',
        skill,
        detectedPaperCode,
        detectedSkill,
        pageCount,
        matchedMarkSchemeId: null,
        matchedMarkSchemeTitle: customScheme.title,
        matchedMarkSchemePaperCode: customScheme.paperCode,
        requiresConfirmation: true,
        message:
          cmp === 'mismatch'
            ? `Detected paper code (${detectedPaperCode}) differs from your custom Mark Scheme "${customScheme.title}" (${customScheme.paperCode}). Confirm below to proceed with this custom Mark Scheme anyway.`
            : `Could not clearly match the exam session code on pages 1–2 to your custom Mark Scheme "${customScheme.title}" (${customScheme.paperCode}). Confirm below to proceed.`,
        fromCache: identity.fromCache,
        ...(identity.credits ? { credits: identity.credits } : {})
      };
    }

    return {
      status: 'unreadable',
      skill,
      detectedPaperCode: null,
      detectedSkill,
      pageCount,
      matchedMarkSchemeId: null,
      matchedMarkSchemeTitle: customScheme.title,
      matchedMarkSchemePaperCode: customScheme.paperCode,
      requiresConfirmation: true,
      message: `Could not read the exam session code from pages 1–2. Confirm below that this PDF matches your custom Mark Scheme "${customScheme.title}" (${customScheme.paperCode}) to proceed.`,
      fromCache: identity.fromCache,
      ...(identity.credits ? { credits: identity.credits } : {})
    };
  }

  const allSchemes = await listReadingMarkSchemes({
    viewerUser: user,
    isAdmin: Boolean(params.isAdminOverride || user.role === 'ADMIN'),
    instructorIds: resolvedInstructorIds,
    onlyActive: true,
    includeSections: false
  });
  const availableSchemes = allSchemes.filter((ms) => markSchemeMatchesSkill(ms, skill));

  if (availableSchemes.length === 0) {
    return {
      status: 'no_mark_schemes',
      skill,
      detectedPaperCode,
      detectedSkill,
      pageCount,
      matchedMarkSchemeId: null,
      matchedMarkSchemeTitle: null,
      matchedMarkSchemePaperCode: null,
      requiresConfirmation: false,
      message: `No active ${formatSkillLabel(skill)} Mark Schemes are available yet. Ask your administrator or instructor to add the matching Mark Scheme, or upload a custom Mark Scheme PDF.`,
      fromCache: identity.fromCache,
      ...(identity.credits ? { credits: identity.credits } : {})
    };
  }

  const selectedScheme = params.markSchemeId?.trim()
    ? availableSchemes.find((ms) => ms.id === params.markSchemeId!.trim()) ?? null
    : null;

  if (detectedPaperCode) {
    if (
      selectedScheme &&
      comparePaperSessionToMarkScheme(detectedPaperCode, selectedScheme) === 'exact_match'
    ) {
      return {
        status: 'matched',
        skill,
        detectedPaperCode,
        detectedSkill,
        pageCount,
        matchedMarkSchemeId: selectedScheme.id,
        matchedMarkSchemeTitle: selectedScheme.title,
        matchedMarkSchemePaperCode: selectedScheme.paperCode,
        requiresConfirmation: false,
        message: `Paper code ${detectedPaperCode} matches "${selectedScheme.title}" (${selectedScheme.paperCode}).`,
        fromCache: identity.fromCache,
        ...(identity.credits ? { credits: identity.credits } : {})
      };
    }

    const autoMatch = availableSchemes.find(
      (ms) => comparePaperSessionToMarkScheme(detectedPaperCode, ms) === 'exact_match'
    );
    if (autoMatch) {
      return {
        status: 'auto_switched',
        skill,
        detectedPaperCode,
        detectedSkill,
        pageCount,
        matchedMarkSchemeId: autoMatch.id,
        matchedMarkSchemeTitle: autoMatch.title,
        matchedMarkSchemePaperCode: autoMatch.paperCode,
        requiresConfirmation: false,
        message: selectedScheme
          ? `Detected ${detectedPaperCode} in your PDF — automatically switched Mark Scheme from "${selectedScheme.title}" to "${autoMatch.title}" (${autoMatch.paperCode}).`
          : `Detected ${detectedPaperCode} — automatically selected "${autoMatch.title}" (${autoMatch.paperCode}).`,
        fromCache: identity.fromCache,
        ...(identity.credits ? { credits: identity.credits } : {})
      };
    }

    const { detectedMonth, matches: monthMatches } = getMonthMatchingSchemes(
      detectedPaperCode,
      availableSchemes
    );

    if (monthMatches.length === 1) {
      const onlyMatch = monthMatches[0]!;
      const monthLabel = detectedMonth ?? detectedPaperCode;
      return {
        status: selectedScheme?.id === onlyMatch.id ? 'matched' : 'auto_switched',
        skill,
        detectedPaperCode,
        detectedSkill,
        pageCount,
        matchedMarkSchemeId: onlyMatch.id,
        matchedMarkSchemeTitle: onlyMatch.title,
        matchedMarkSchemePaperCode: onlyMatch.paperCode,
        requiresConfirmation: false,
        message: `Matched month "${monthLabel}" on PDF to "${onlyMatch.title}" (${onlyMatch.paperCode}).`,
        fromCache: identity.fromCache,
        ...(identity.credits ? { credits: identity.credits } : {})
      };
    }

    if (monthMatches.length >= 2) {
      const selectedInMonth =
        selectedScheme && monthMatches.some((ms) => ms.id === selectedScheme.id)
          ? selectedScheme
          : null;
      const monthLabel = detectedMonth ?? detectedPaperCode;
      return {
        status: 'unreadable',
        skill,
        detectedPaperCode,
        detectedSkill,
        pageCount,
        matchedMarkSchemeId: selectedInMonth?.id ?? null,
        matchedMarkSchemeTitle: selectedInMonth?.title ?? null,
        matchedMarkSchemePaperCode: selectedInMonth?.paperCode ?? null,
        requiresConfirmation: true,
        message: `Detected month "${monthLabel}" on the PDF, and multiple ${formatSkillLabel(skill)} Mark Schemes exist for that month (${monthMatches.map((m) => m.paperCode).join(', ')}). Select the exact Mark Scheme and confirm below to proceed.`,
        fromCache: identity.fromCache,
        ...(identity.credits ? { credits: identity.credits } : {})
      };
    }

    const detParsed = parsePaperSession(detectedPaperCode);
    const detSessionText = detParsed
      ? detParsed.kind === 'exact'
        ? ` (session ${detParsed.token})`
        : detParsed.kind === 'month_only'
          ? ` (month ${detParsed.month})`
          : ' (Specimen)'
      : '';
    return {
      status: 'mismatch_no_scheme',
      skill,
      detectedPaperCode,
      detectedSkill,
      pageCount,
      matchedMarkSchemeId: null,
      matchedMarkSchemeTitle: null,
      matchedMarkSchemePaperCode: null,
      requiresConfirmation: false,
      message: `No matching ${formatSkillLabel(skill)} Mark Scheme is available for detected paper ${detectedPaperCode}${detSessionText}. Select or upload a custom Mark Scheme PDF to grade.`,
      fromCache: identity.fromCache,
      ...(identity.credits ? { credits: identity.credits } : {})
    };
  }

  return {
    status: 'unreadable',
    skill,
    detectedPaperCode: null,
    detectedSkill,
    pageCount,
    matchedMarkSchemeId: selectedScheme?.id ?? null,
    matchedMarkSchemeTitle: selectedScheme?.title ?? null,
    matchedMarkSchemePaperCode: selectedScheme?.paperCode ?? null,
    requiresConfirmation: true,
    message:
      'Could not read the exam session code from pages 1–2 (cover sheet or footer may be cropped/unclear). Confirm below that this PDF matches your selected Mark Scheme to proceed.',
    fromCache: identity.fromCache,
    ...(identity.credits ? { credits: identity.credits } : {})
  };
}

async function runPaperGradingPipeline(
  params: GradeUniversalPaperParams
): Promise<InternalPaperPipelineResult> {
  const { user, skill, pdfBuffer, fileName } = params;
  const isEphemeral = Boolean(params.ephemeral);

  const loadedPdf = await loadValidatedPdfDoc(pdfBuffer);
  let srcDoc: PDFDocument | null = loadedPdf.srcDoc;
  const { pageCount } = loadedPdf;
  const resolvedInstructorIds = await resolvePaperInstructorIds({
    user,
    skill,
    instructorId: params.instructorId,
    instructorIds: params.instructorIds,
    isAdminOverride: params.isAdminOverride
  });
  const resolvedInstructorId = resolvedInstructorIds[0] ?? null;

  await checkCreditEligibility(
    user,
    isEphemeral ? null : resolvedInstructorId,
    isEphemeral ? undefined : resolvedInstructorIds
  );

  const seeded = await ensureUniversalPaperSeeded();
  const systemExercise =
    skill === 'WRITING'
      ? seeded.writingExercise
      : skill === 'LISTENING'
        ? seeded.listeningExercise
        : seeded.readingExercise;

  const allActiveExercises = await listUniversalPromptExercises(skill, { onlyActive: true });
  const requestedCodes = [
    ...new Set(params.selectedExerciseCodes.map((c) => c.trim().toLowerCase()).filter(Boolean))
  ];
  const selectedExercises = allActiveExercises.filter((ex) =>
    requestedCodes.includes(ex.code.toLowerCase())
  );

  if (selectedExercises.length === 0) {
    throw new HttpError(
      400,
      'Please select at least one valid exercise to grade.',
      'NO_EXERCISES_SELECTED'
    );
  }

  // Validate Reading/Listening Mark Scheme (custom one-time PDF OR library scheme)
  const isCustomMarkScheme =
    (skill === 'READING' || skill === 'LISTENING') &&
    Boolean(
      params.customMarkSchemeToken?.trim() ||
        (params.customMarkSchemePdfBuffer && params.customMarkSchemePdfBuffer.byteLength > 0)
    );

  let selectedMarkScheme: ReadingMarkSchemeView | null = null;
  if (isCustomMarkScheme && (skill === 'READING' || skill === 'LISTENING')) {
    selectedMarkScheme = await resolveCustomMarkSchemeForGrading({
      actorUser: user,
      skill,
      customMarkSchemeToken: params.customMarkSchemeToken,
      customMarkSchemePdfBuffer: params.customMarkSchemePdfBuffer,
      customMarkSchemeFileName: params.customMarkSchemeFileName
    });
  } else if (
    (skill === 'READING' || skill === 'LISTENING') &&
    params.markSchemeId &&
    params.markSchemeId.trim()
  ) {
    const ms = await getReadingMarkSchemeById(params.markSchemeId.trim());
    if (!ms || !ms.isActive) {
      throw new HttpError(404, 'Selected Mark Scheme was not found or is inactive.', 'MARK_SCHEME_NOT_FOUND');
    }
    if (ms.ownerId) {
      if (isEphemeral && user.role === 'ADMIN' && !params.isAdminOverride) {
        throw new HttpError(
          403,
          'Administrator partner keys can only access official Mark Schemes.',
          'FORBIDDEN'
        );
      }
      if (user.role !== 'ADMIN' && !params.isAdminOverride) {
        if (user.role === 'INSTRUCTOR' && ms.ownerId !== user.id) {
          throw new HttpError(403, 'You do not have access to that Mark Scheme.', 'FORBIDDEN');
        }
        if (user.role === 'STUDENT') {
          const approved = await prisma.studentInstructor.findFirst({
            where: { studentId: user.id, instructorId: ms.ownerId, status: 'APPROVED' },
            select: { id: true }
          });
          if (!approved) {
            throw new HttpError(403, 'Selected Mark Scheme belongs to another instructor.', 'FORBIDDEN');
          }
        }
      }
    }
    selectedMarkScheme = ms;
  }

  if (skill === 'READING' && !selectedMarkScheme) {
    throw new HttpError(
      400,
      'A matching Reading Mark Scheme (9280/R) is required to grade a Reading PDF. Please select a Reading Mark Scheme first.',
      'READING_MARK_SCHEME_REQUIRED'
    );
  }

  if (skill === 'LISTENING' && !selectedMarkScheme) {
    throw new HttpError(
      400,
      'A matching Listening Mark Scheme (9280/L) is required to grade a Listening PDF because the audio recording is not printed on the exam paper. Please select a Listening Mark Scheme first.',
      'LISTENING_MARK_SCHEME_REQUIRED'
    );
  }

  if (
    (skill === 'READING' || skill === 'LISTENING') &&
    selectedMarkScheme &&
    !markSchemeMatchesSkill(selectedMarkScheme, skill)
  ) {
    throw new HttpError(
      400,
      `Selected Mark Scheme "${selectedMarkScheme.title}" (${selectedMarkScheme.paperCode}) does not match ${formatSkillLabel(skill)}.`,
      isCustomMarkScheme ? 'MARK_SCHEME_SKILL_MISMATCH' : 'PAPER_MARK_SCHEME_MISMATCH'
    );
  }

  const overrideInstructorId =
    resolvedInstructorId ?? (user.role === 'INSTRUCTOR' ? user.id : null);
  const [visionOverride, evalOverride] = await Promise.all([
    resolveInstructorModelOverride(overrideInstructorId, 'vision'),
    resolveInstructorModelOverride(overrideInstructorId, 'evaluation')
  ]);

  // --- PREFLIGHT: Verify PDF paper code & skill BEFORE Stage 1 full-paper OCR ---
  const preflight = await inspectPaperIdentity({
    user,
    skill,
    pdfBuffer,
    srcDoc,
    pageCount,
    fileName,
    resolvedInstructorId,
    resolvedInstructorIds,
    visionOverride,
    isEphemeral
  });

  const preflightValidation = await validatePaperForGrading({
    detectedPaperCode: preflight.detectedPaperCode,
    detectedSkill: preflight.detectedSkill,
    markScheme: selectedMarkScheme,
    skill,
    isCustomMarkScheme,
    confirmUnreadablePaperCode: Boolean(params.confirmUnreadablePaperCode),
    viewerUser: user,
    isAdminOverride: params.isAdminOverride,
    resolvedInstructorIds
  });

  // --- STAGE 1: Chunked High-Resolution Vision OCR (ONLY Selected Exercises!) ---
  const ocrBatches: number[][] = [];
  if (pageCount <= OCR_CHUNK_THRESHOLD) {
    ocrBatches.push(Array.from({ length: pageCount }, (_, i) => i + 1));
  } else {
    for (let start = 1; start <= pageCount; start += OCR_CHUNK_SIZE) {
      const end = Math.min(pageCount, start + OCR_CHUNK_SIZE - 1);
      ocrBatches.push(Array.from({ length: end - start + 1 }, (_, idx) => start + idx));
    }
  }

  const ocrPromptGuide = selectedExercises
    .map((ex) => {
      const ocrSlots = ex.prompts.filter((p) => p.role === 'ocr' || p.role === 'custom');
      const guidance = ocrSlots.map((s) => `${s.label}: ${s.content}`).join('\n');
      return `• "${ex.code}" — ${ex.title} (${ex.questionRange || ''}):\n${guidance}`;
    })
    .join('\n\n');

  const ocrUsageAcc = createAccumulator();
  const evalUsageAcc = createAccumulator();
  let ocrBilled = false;
  let evalBilled = false;

  try {
  let detectedPaperCode: string | null = preflight.detectedPaperCode;
  let detectedOcrSkill: UniversalPaperSkill | 'UNKNOWN' = preflight.detectedSkill;
  let coverPageNumber: number | null = null;

  const activeSrcDoc = srcDoc;
  if (!activeSrcDoc) {
    throw new HttpError(500, 'PDF document handle unavailable for slicing.', 'INTERNAL_ERROR');
  }

  const chunkResults = await runWithConcurrency(ocrBatches, AI_CONCURRENCY, async (pageList) => {
    const chunkBuffer =
      ocrBatches.length === 1 ? pdfBuffer : await slicePdfPages(activeSrcDoc, pageList);

    const paperCodeLabel =
      skill === 'WRITING'
        ? '9280/W Writing'
        : skill === 'LISTENING'
          ? '9280/L Listening'
          : '9280/R Reading';

    const chunkSystemPrompt = [
      `You are an Oxford AQA IGCSE ESL (${paperCodeLabel}) OCR Specialist.`,
      'Read ONLY the SELECTED exercises listed below from this PDF chunk.',
      'Strictly IGNORE blank pages, "DO NOT WRITE ON THIS PAGE", empty "Additional page" sheets, and any exercise NOT in the selected list.',
      'Return STRICT JSON ONLY.'
    ].join(' ');

    const exampleCode = selectedExercises[0]?.code ?? (skill === 'LISTENING' ? 'task1' : 'ex1');

    const chunkUserPrompt = [
      `This PDF slice contains ${pageList.length} page(s) (in sequence 1..${pageList.length}).`,
      `ONLY extract content belonging to these SELECTED exercises:\n${ocrPromptGuide}`,
      '',
      'IMPORTANT INSTRUCTIONS:',
      '1. For each question/task found in this slice that belongs to a SELECTED exercise:',
      `   - Set "exerciseCode" to the exact selected code (e.g. "${exampleCode}").`,
      '   - Set "qNum" to the question number printed in the small boxes (e.g. "01", "02", ..., "35", or sub-parts like "01.1").',
      `   - Set "pageInSlice" to the starting 1-based page index INSIDE THIS PDF SLICE (1 to ${pageList.length}) where this question/answer box begins.`,
      `   - If a student answer continues onto additional page(s) inside this slice (e.g. an essay continuation page or Additional Answer Page), ALSO set "pagesInSlice": [1, 2] listing ALL 1-based pages inside this slice (1 to ${pageList.length}) that contain handwriting for that question.`,
      '   - Set "yPercent" to the approximate vertical position of the answer/question on that page (0 = very top, 50 = middle, 95 = bottom).',
      '   - Set "printedPrompt" to the question wording (+ bullet points/options if any).',
      skill === 'READING'
        ? '   - Set "printedPassage" to the relevant reading passage paragraphs on/preceding this question so the evaluator has full text context.'
        : skill === 'LISTENING'
          ? '   - Set "printedPassage" to any task header, speaker context, table column/row headings, or gap-fill sentence frame surrounding this question so the evaluator has full context.'
          : '   - Set "printedPassage" to "".',
      skill === 'LISTENING'
        ? '   - Set "studentAnswer" to the EXACT verbatim handwritten student answer, MCQ letter inside the box, or ticked statement letters (e.g. "A, C"). Preserve exact student spelling without auto-correcting so sound-based marking can be applied fairly. Double-check handwritten letter boxes carefully (e.g. A vs B vs C). For crossed-out words, ignore crossed-out words and read the replacement. If empty/unanswered, return "".'
        : skill === 'WRITING'
          ? '   - Set "studentAnswer" to the EXACT verbatim handwritten student response without auto-correcting spelling, grammar, punctuation, or capitalisation, omitting crossed-out words. Preserve EVERY distinct or indented handwritten paragraph separated by a blank line (\\n\\n); NEVER merge separate paragraphs into one block. If empty/unanswered, return "".'
          : '   - Set "studentAnswer" to the EXACT verbatim handwritten student answer or letter inside the box. Double-check handwritten letter boxes carefully (e.g. A vs B vs C). For crossed-out words, ignore crossed-out words and read the replacement. If empty/unanswered, return "".',
      '2. If the candidate Cover Sheet / Exam Title Page is in this slice, set "coverPageInSlice" (1..' + pageList.length + ') and extract "detectedPaperCode" from the footer/header (e.g. "Jun26/9280/R", "Jun26/9280/L", or "Jun25/9280/W"). Even without the cover sheet, read the footer barcode/code if visible (e.g. "IB/M/Jun25/9280/R" -> "Jun25/9280/R").',
      '',
      'Return JSON:',
      '{',
      '  "detectedPaperCode": string | null,',
      '  "coverPageInSlice": number | null,',
      '  "items": [',
      '    {',
      `      "exerciseCode": "${exampleCode}",`,
      '      "qNum": "01",',
      '      "pageInSlice": 1,',
      '      "pagesInSlice": [1],',
      '      "yPercent": 35,',
      '      "printedPrompt": "...",',
      '      "printedPassage": "...",',
      '      "studentAnswer": "..."',
      '    }',
      '  ]',
      '}'
    ].join('\n');

    const { parsed } = await invokePaperGraderJson(
      {
        taskType: 'vision',
        operationName: `Paper Grader OCR (${skill})`,
        systemPrompt: chunkSystemPrompt,
        userPrompt: chunkUserPrompt,
        files: [
          {
            base64: chunkBuffer.toString('base64'),
            mimeType: 'application/pdf',
            filename: fileName || 'exam-script.pdf'
          }
        ],
        temperature: 0.1,
        maxOutputTokens: 8192,
        routeOverride: visionOverride
      },
      ocrUsageAcc
    );

    let chunkPaperCode: string | null = null;
    let chunkInferredSkill: UniversalPaperSkill | null = null;
    if (typeof parsed.detectedPaperCode === 'string' && parsed.detectedPaperCode.trim()) {
      const normalized = normalizeDetectedPaperCode(parsed.detectedPaperCode.trim());
      chunkPaperCode = normalized.detectedPaperCode;
      chunkInferredSkill = normalized.inferredSkill;
    }

    let chunkCoverPage: number | null = null;
    if (typeof parsed.coverPageInSlice === 'number') {
      const idx = Math.trunc(parsed.coverPageInSlice) - 1;
      if (idx >= 0 && idx < pageList.length) {
        chunkCoverPage = pageList[idx]!;
      }
    }

    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const mapped: OcrExtractedQuestion[] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const exCode = String(r.exerciseCode ?? '').trim().toLowerCase();
      if (!requestedCodes.includes(exCode)) continue;

      const rawPageNum = Number(r.pageInSlice);
      const relIdx = Number.isFinite(rawPageNum) ? Math.trunc(rawPageNum) - 1 : -1;
      const hasValidPrimary = relIdx >= 0 && relIdx < pageList.length;
      const resolvedPage = hasValidPrimary ? pageList[relIdx]! : pageList[0]!;

      const collectedPages: number[] = [];
      if (hasValidPrimary) {
        collectedPages.push(resolvedPage);
      }
      if (Array.isArray(r.pagesInSlice)) {
        for (const candidate of r.pagesInSlice) {
          const num = Number(candidate);
          if (!Number.isFinite(num)) continue;
          const idx = Math.trunc(num) - 1;
          if (idx >= 0 && idx < pageList.length) {
            collectedPages.push(pageList[idx]!);
          }
        }
      }
      if (collectedPages.length === 0) {
        collectedPages.push(resolvedPage);
      }
      const pageNumbers = Array.from(new Set(collectedPages)).sort((a, b) => a - b);

      mapped.push({
        exerciseCode: exCode,
        qNum: normalizeQNum(r.qNum, exCode),
        pageNumber: pageNumbers[0] ?? resolvedPage,
        pageNumbers,
        yPercent: clampInt(r.yPercent ?? 35, 5, 92),
        printedPrompt: String(r.printedPrompt ?? '').trim(),
        printedPassage: String(r.printedPassage ?? '').trim(),
        studentAnswer: String(r.studentAnswer ?? '').trim()
      });
    }
    return {
      items: mapped,
      detectedPaperCode: chunkPaperCode,
      inferredSkill: chunkInferredSkill,
      coverPageNumber: chunkCoverPage
    };
  });

  // Deterministic OCR metadata reduction in chunk/page order
  for (const chunk of chunkResults) {
    if (!detectedPaperCode && chunk.detectedPaperCode) {
      detectedPaperCode = chunk.detectedPaperCode;
    }
    if (detectedOcrSkill === 'UNKNOWN' && chunk.inferredSkill) {
      detectedOcrSkill = chunk.inferredSkill;
    }
    if (coverPageNumber === null && chunk.coverPageNumber !== null) {
      coverPageNumber = chunk.coverPageNumber;
    }
  }

  // Merge OCR items across chunks using canonicalized keys (e.g. "03" === "3", "1a" !== "1b")
  const ocrItemMap = new Map<string, OcrExtractedQuestion>();
  for (const chunk of chunkResults) {
    for (const item of chunk.items) {
      const canonicalQ = canonicalizeQNumKey(item.qNum) || item.qNum.toLowerCase();
      const key = `${item.exerciseCode}::${canonicalQ}`;
      const existing = ocrItemMap.get(key);
      if (!existing) {
        ocrItemMap.set(key, item);
      } else {
        const mergedPageNumbers = Array.from(
          new Set([...existing.pageNumbers, ...item.pageNumbers])
        ).sort((a, b) => a - b);
        ocrItemMap.set(key, {
          ...existing,
          pageNumber: mergedPageNumbers[0] ?? existing.pageNumber,
          pageNumbers: mergedPageNumbers,
          printedPrompt: existing.printedPrompt || item.printedPrompt,
          printedPassage: [existing.printedPassage, item.printedPassage]
            .filter(Boolean)
            .join('\n')
            .trim(),
          studentAnswer: [existing.studentAnswer, item.studentAnswer]
            .filter(Boolean)
            .join('\n\n')
            .trim()
        });
      }
    }
  }
  const allOcrItems = Array.from(ocrItemMap.values());

  // Re-verify full-paper OCR detected paper code & skill BEFORE Stage 2 Evaluation (never fall back to unverified AI grading).
  let postOcrWarning: string | null = null;
  try {
    const postOcrValidation = await validatePaperForGrading({
      detectedPaperCode,
      detectedSkill: detectedOcrSkill,
      markScheme: selectedMarkScheme,
      skill,
      isCustomMarkScheme,
      confirmUnreadablePaperCode: Boolean(params.confirmUnreadablePaperCode),
      viewerUser: user,
      isAdminOverride: params.isAdminOverride,
      resolvedInstructorIds
    });
    postOcrWarning = postOcrValidation.paperMismatchWarning;
  } catch (validationErr: unknown) {
    srcDoc = null;
    if (hasBillableTokens(ocrUsageAcc)) {
      ocrBilled = true;
      try {
        await deductCreditsForAiUsage({
          studentUser: user,
          instructorId: isEphemeral ? null : resolvedInstructorId,
          ...(isEphemeral ? {} : { instructorIds: resolvedInstructorIds }),
          ...(isEphemeral ? { directBilledUserId: user.id } : {}),
          submissionId: null,
          provider: ocrUsageAcc.provider,
          model: ocrUsageAcc.model,
          promptTokens: ocrUsageAcc.hasUsage ? ocrUsageAcc.promptTokens : null,
          completionTokens: ocrUsageAcc.hasUsage ? ocrUsageAcc.completionTokens : null,
          tokensUsed: ocrUsageAcc.totalTokens,
          operation: isEphemeral ? 'partner_api:ocr' : 'ocr'
        });
      } catch (billingErr: unknown) {
        logger.warn(
          { err: billingErr, userId: user.id, skill },
          '[PaperGrader] Post-OCR mismatch billing failed'
        );
      }
    }
    throw validationErr;
  }

  const paperMismatchWarning: string | null =
    postOcrWarning ?? preflightValidation.paperMismatchWarning;
  const activeMarkScheme: ReadingMarkSchemeView | null = selectedMarkScheme;

  // Pre-slice any exercise PDFs needed by attachPdfToEvaluator, then drop srcDoc immediately to free memory!
  const preSlicedExercisePdfs = new Map<string, string>();
  for (const exercise of selectedExercises) {
    if (!exercise.attachPdfToEvaluator) continue;
    const exItems = allOcrItems.filter(
      (it) => it.exerciseCode === exercise.code.toLowerCase()
    );
    const exPages = [...new Set(exItems.flatMap((it) => it.pageNumbers))].sort((a, b) => a - b);
    if (exPages.length > 0 && srcDoc) {
      const slicedBuf = await slicePdfPages(srcDoc, exPages);
      preSlicedExercisePdfs.set(exercise.code.toLowerCase(), slicedBuf.toString('base64'));
    }
  }
  srcDoc = null;

  // --- STAGE 2: Parallel Per-Exercise Targeted Evaluation ---
  const perExerciseResults = await runWithConcurrency(
    selectedExercises,
    AI_CONCURRENCY,
    async (exercise: UniversalPromptExerciseView) => {
      const exOcrItems = allOcrItems
        .filter((it) => it.exerciseCode === exercise.code.toLowerCase())
        .sort((a, b) => a.pageNumber - b.pageNumber || compareQNums(a.qNum, b.qNum));

      const promptInstructions = exercise.prompts
        .filter((p) => p.role !== 'ocr')
        .map((p) => `### ${p.label}\n${p.content}`)
        .join('\n\n');

      const slicedBase64 = preSlicedExercisePdfs.get(exercise.code.toLowerCase());
      const filesToAttach = slicedBase64
        ? [
            {
              base64: slicedBase64,
              mimeType: 'application/pdf',
              filename: `${exercise.code}.pdf`
            }
          ]
        : undefined;

      if (skill === 'WRITING') {
        const contentMax = exercise.contentMax ?? Math.round(exercise.totalMarks / 2);
        const languageMax = exercise.languageMax ?? Math.max(0, exercise.totalMarks - contentMax);
        const primaryItem = exOcrItems[0];
        const fallbackQNum =
          exercise.questionRange?.replace(/^Q/i, '').trim() ||
          exercise.code.replace(/[^0-9]/g, '') ||
          '01';
        const qNum = primaryItem?.qNum || fallbackQNum;
        const pageNumber =
          primaryItem?.pageNumber ??
          (coverPageNumber ? Math.min(pageCount, coverPageNumber + 1) : 1);

        // Merge ALL OCR items for this WRITING exercise in page order so multi-page essays never truncate
        const mergedPrintedPrompt = Array.from(
          new Set(exOcrItems.map((it) => it.printedPrompt).filter(Boolean))
        ).join('\n\n');
        const mergedStudentAnswer = exOcrItems
          .map((it) => it.studentAnswer)
          .filter(Boolean)
          .join('\n\n')
          .trim();

        if (!mergedStudentAnswer && !filesToAttach) {
          const blankResult: PaperQuestionResult = {
            qNum,
            exerciseCode: exercise.code,
            pageNumber,
            yPercent: primaryItem?.yPercent ?? 35,
            topic: normalizeConciseTopic('', exercise.title),
            awardedMarks: 0,
            maxMarks: exercise.totalMarks,
            contentMarks: 0,
            contentMax,
            languageMarks: 0,
            languageMax,
            studentAnswer: '',
            earnedPoints: [],
            missedPoints: ['No written response detected on script.'],
            examinerNote: 'Content: No written answer was detected for this task. Language: No written answer available to assess.',
            revisionTip: 'Ensure you attempt every selected writing task within the exam time.',
            errors: [],
            contentFeedback: ['No handwritten response was detected for this exercise.'],
            correctedVersion: ''
          };
          return {
            questionResults: [blankResult],
            rawOcrText: `[Q${blankResult.qNum} - ${exercise.title}]\n`
          };
        }

        const writingSystemPrompt = [
          `You are a Senior Oxford AQA International GCSE ESL (9280/W) Examiner grading ONLY ${exercise.title}.`,
          promptInstructions,
          'Strictly return valid JSON.'
        ].join('\n\n');

        const writingUserPrompt = [
          `Grade Question Q${qNum} (Max Total: ${exercise.totalMarks} marks -> Content & Communication max ${contentMax}, Language max ${languageMax}).`,
          `Printed Prompt Extracted:\n${mergedPrintedPrompt || exercise.title}`,
          `Student Handwritten Response (Verbatim OCR):\n${mergedStudentAnswer || '(No handwritten answer detected on script.)'}`,
          '',
          'Return STRICT JSON:',
          '{',
          `  "qNum": "${qNum}",`,
          `  "topic": "<direct 1 to 3 word task type ONLY with NO parentheses or topic subtitles, e.g. Photo Description, Informal Letter, Blog, Diary, Email, Review, Persuasive Article, Discursive Article, Argumentative Article>",`,
          `  "contentMarks": <integer 0..${contentMax}>,`,
          `  "languageMarks": <integer 0..${languageMax}>,`,
          `  "levelContent": "<e.g. Level 3>",`,
          `  "levelLanguage": "<e.g. Level 2>",`,
          '  "earnedPoints": ["<4 to 7 short concise key concepts/details credited in student answer>"],',
          '  "missedPoints": ["<concise missed/weak elements if any>"],',
          '  "examinerNote": "Content: <2 to 3 crisp direct sentences explaining Content level and citing actual student details.> Language: <2 to 3 crisp direct sentences explaining Language level, grammar/vocabulary accuracy, and student examples.>",',
          '  "revisionTip": "<1 actionable sentence if marks < maxMarks, else empty string>",',
          '  "errors": [',
          '    { "original": "...", "correction": "...", "category": "Grammar|Spelling|Punctuation|Vocabulary|Structure", "explanation": "..." }',
          '  ],',
          '  "contentFeedback": ["<actionable content/structure feedback bullets>"],',
          '  "correctedVersion": "<improved version using <mark>correction</mark> and <ins>enhancement</ins> HTML tags>"',
          '}'
        ].join('\n');

        const { parsed } = await invokePaperGraderJson(
          {
            taskType: 'evaluation',
            operationName: `Paper Grader Eval (${skill} ${exercise.code})`,
            systemPrompt: writingSystemPrompt,
            userPrompt: writingUserPrompt,
            ...(filesToAttach ? { files: filesToAttach } : {}),
            temperature: 0.15,
            maxOutputTokens: 6144,
            routeOverride: evalOverride
          },
          evalUsageAcc
        );

        const contentMarks = clampInt(parsed.contentMarks, 0, contentMax);
        const languageMarks = clampInt(parsed.languageMarks, 0, languageMax);
        const awardedMarks = Math.min(exercise.totalMarks, contentMarks + languageMarks);

        const errorsRaw = Array.isArray(parsed.errors) ? parsed.errors : [];
        const cleanErrors: ErrorItem[] = errorsRaw
          .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
          .map((e) => ({
            original: String(e.original ?? ''),
            correction: String(e.correction ?? ''),
            category: String(e.category ?? 'Language'),
            explanation: String(e.explanation ?? '')
          }))
          .filter((e) => e.original || e.correction);

        const qResult: PaperQuestionResult = {
          qNum: normalizeQNum(parsed.qNum, qNum),
          exerciseCode: exercise.code,
          pageNumber,
          yPercent: primaryItem?.yPercent ?? 35,
          topic: normalizeConciseTopic(parsed.topic, exercise.title),
          awardedMarks,
          maxMarks: exercise.totalMarks,
          contentMarks,
          contentMax,
          languageMarks,
          languageMax,
          levelContent: typeof parsed.levelContent === 'string' ? parsed.levelContent : undefined,
          levelLanguage: typeof parsed.levelLanguage === 'string' ? parsed.levelLanguage : undefined,
          studentAnswer: mergedStudentAnswer,
          earnedPoints: Array.isArray(parsed.earnedPoints)
            ? parsed.earnedPoints.map(String).filter(Boolean).slice(0, 8)
            : [],
          missedPoints: Array.isArray(parsed.missedPoints)
            ? parsed.missedPoints.map(String).filter(Boolean).slice(0, 6)
            : [],
          examinerNote: String(parsed.examinerNote || ''),
          revisionTip:
            typeof parsed.revisionTip === 'string' && parsed.revisionTip.trim()
              ? parsed.revisionTip.trim()
              : undefined,
          errors: cleanErrors,
          contentFeedback: Array.isArray(parsed.contentFeedback)
            ? parsed.contentFeedback.map(String).filter(Boolean)
            : [],
          correctedVersion:
            typeof parsed.correctedVersion === 'string' ? parsed.correctedVersion : ''
        };

        return {
          questionResults: [qResult],
          rawOcrText: `[Q${qResult.qNum} - ${exercise.title}]\n${mergedStudentAnswer}`
        };
      }

      // READING & LISTENING EVALUATION
      const isListening = skill === 'LISTENING';
      const examCode = isListening ? '9280/L' : '9280/R';
      const msSection: ReadingMarkSchemeSection | undefined = findMarkSchemeSection(
        activeMarkScheme?.sections,
        exercise.code
      );

      const listeningRules = isListening
        ? [
            'OXFORD AQA 9280/L LISTENING EVALUATION RULES:',
            '1. Sound-Based Spelling Acceptance: Accept phonetic or imperfect spellings on short-answer, gap-fill, and own-words responses whenever the intended English word is unambiguous when spoken aloud (provided it does not form a different valid word with the wrong meaning).',
            '2. Right-Speaker & Right-Time Distractor Rule: Verify speaker attribution (correct speaker holding the view/action) and time frame (confirmed current/future plan rather than a rejected/past distractor).',
            '3. MCQ & Tick-Box Items: Match exact letters/ticked boxes; apply excess-tick deductions if a candidate ticks more than the allowed number of boxes.'
          ].join('\n')
        : '';

      const readingSystemPrompt = [
        `You are a Senior Oxford AQA International GCSE ESL (${examCode}) Examiner grading ONLY ${exercise.title}.`,
        promptInstructions,
        ...(listeningRules ? [listeningRules] : []),
        msSection
          ? 'AUTHORITATIVE OFFICIAL MARK SCHEME FOR THIS SECTION (use strictly as ground truth):\n' +
            JSON.stringify(msSection)
          : isListening
            ? 'No pre-loaded Mark Scheme for this Listening paper: apply Universal Oxford AQA 9280/L Listening Rules using the extracted question prompts, gap-fill sentence frames, table headings, and student answers carefully (noting in examinerNote where an official mark scheme key is needed for exact verification of any purely arbitrary MCQ key).'
            : 'No pre-loaded Mark Scheme for this paper: apply Universal Oxford AQA Reading Rules using the extracted passage & question text carefully.',
        'Strictly return valid JSON.'
      ].join('\n\n');

      const ocrPayloadText =
        exOcrItems.length > 0
          ? exOcrItems
              .map(
                (it) =>
                  `Question Q${it.qNum} (Page ${it.pageNumber}, y=${it.yPercent}%):\n${isListening ? 'Task / Table / Gap-Fill Context' : 'Passage Context'}: ${it.printedPassage || (isListening ? '(See task prompt)' : '(See prior passage)')}\nPrompt: ${it.printedPrompt}\nStudent Written Answer: "${it.studentAnswer || '(Blank)'}"`
              )
              .join('\n\n---\n\n')
          : 'No items detected by OCR for this exercise.';

      const readingUserPrompt = [
        `Evaluate ALL questions belonging to ${exercise.title} (${exercise.questionRange || ''}, max ${exercise.totalMarks} marks total).`,
        ocrPayloadText,
        '',
        'Return STRICT JSON:',
        '{',
        '  "items": [',
        '    {',
        '      "qNum": "01",',
        '      "pageNumber": 2,',
        '      "yPercent": 55,',
        isListening
          ? '      "topic": "<direct 1 to 3 word skill label ONLY with NO parentheses, e.g. Detail Retrieval, Gap Fill, Speaker Attitude, Table Completion, MCQ Selection, Own Words>",'
          : '      "topic": "<direct 1 to 3 word skill label ONLY with NO parentheses, e.g. Detail Retrieval, Vocabulary, Main Idea, Inference, True Statements, Summary>",',
        '      "awardedMarks": 1,',
        '      "maxMarks": 1,',
        '      "studentAnswer": "<what student wrote>",',
        '      "correctAnswer": "<expected answer if MCQ or incorrect>",',
        '      "earnedPoints": ["<credited phrases/letters>"],',
        '      "missedPoints": ["<missed phrases/letters if partial/0>"],',
        isListening
          ? '      "examinerNote": "<concise justification referencing mark scheme, sound-based spelling acceptance, or speaker/time distractor rule>",'
          : '      "examinerNote": "<concise justification referencing text/mark scheme>",',
        '      "revisionTip": "<1 concise actionable tip ONLY if awardedMarks < maxMarks, else empty string>"',
        '    }',
        '  ]',
        '}'
      ].join('\n');

      const { parsed } = await invokePaperGraderJson(
        {
          taskType: 'evaluation',
          operationName: `Paper Grader Eval (${skill} ${exercise.code})`,
          systemPrompt: readingSystemPrompt,
          userPrompt: readingUserPrompt,
          temperature: 0.1,
          maxOutputTokens: 8192,
          routeOverride: evalOverride
        },
        evalUsageAcc
      );
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];

      const qResults: PaperQuestionResult[] = [];
      const seenQKeys = new Set<string>();
      for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const qNum = normalizeQNum(r.qNum);
        const qKey = canonicalizeQNumKey(qNum) || qNum.toLowerCase();
        if (seenQKeys.has(qKey)) continue;
        seenQKeys.add(qKey);

        const ocrMatch = exOcrItems.find((it) => compareQNums(it.qNum, qNum) === 0);
        const msQ = msSection?.questions.find((q) => compareQNums(q.qNum, qNum) === 0);

        const maxMarks = msQ ? msQ.marks : clampInt(r.maxMarks ?? 1, 1, exercise.totalMarks);
        const awardedMarks = clampInt(r.awardedMarks, 0, maxMarks);

        qResults.push({
          qNum,
          exerciseCode: exercise.code,
          pageNumber: clampInt(ocrMatch?.pageNumber ?? r.pageNumber ?? 1, 1, pageCount),
          yPercent: ocrMatch?.yPercent ?? clampInt(r.yPercent ?? 40, 5, 92),
          topic: normalizeConciseTopic(
            typeof r.topic === 'string' && r.topic.trim() ? r.topic : msQ?.topic,
            isListening ? 'Listening Comprehension' : 'Reading Comprehension'
          ),
          awardedMarks,
          maxMarks,
          studentAnswer: String(ocrMatch?.studentAnswer ?? r.studentAnswer ?? ''),
          correctAnswer:
            typeof r.correctAnswer === 'string' && r.correctAnswer.trim()
              ? r.correctAnswer.trim()
              : msQ?.acceptedAnswers?.[0],
          earnedPoints: Array.isArray(r.earnedPoints)
            ? r.earnedPoints.map(String).filter(Boolean).slice(0, 6)
            : [],
          missedPoints: Array.isArray(r.missedPoints)
            ? r.missedPoints.map(String).filter(Boolean).slice(0, 6)
            : [],
          examinerNote: String(r.examinerNote || ''),
          revisionTip:
            typeof r.revisionTip === 'string' && r.revisionTip.trim()
              ? r.revisionTip.trim()
              : undefined
        });
      }

      // Backfill any official mark scheme questions omitted by the LLM as 0/max
      if (msSection?.questions && msSection.questions.length > 0) {
        const defaultSectionPage = exOcrItems[0]?.pageNumber ?? 1;
        for (const msQ of msSection.questions) {
          const msQNum = normalizeQNum(msQ.qNum);
          const msQKey = canonicalizeQNumKey(msQNum) || msQNum.toLowerCase();
          if (seenQKeys.has(msQKey)) continue;
          seenQKeys.add(msQKey);

          const ocrMatch = exOcrItems.find((it) => compareQNums(it.qNum, msQNum) === 0);
          qResults.push({
            qNum: msQNum,
            exerciseCode: exercise.code,
            pageNumber: clampInt(ocrMatch?.pageNumber ?? defaultSectionPage, 1, pageCount),
            yPercent: ocrMatch?.yPercent ?? 40,
            topic: normalizeConciseTopic(
              msQ.topic,
              isListening ? 'Listening Comprehension' : 'Reading Comprehension'
            ),
            awardedMarks: 0,
            maxMarks: msQ.marks,
            studentAnswer: String(ocrMatch?.studentAnswer ?? ''),
            correctAnswer: msQ.acceptedAnswers?.[0],
            earnedPoints: [],
            missedPoints: msQ.acceptedAnswers?.slice(0, 3) ?? [],
            examinerNote: ocrMatch?.studentAnswer
              ? 'No credit awarded against the mark scheme.'
              : 'Unanswered or omitted on the script.',
            revisionTip: 'Attempt every question on the paper and check the mark scheme criteria.'
          });
        }
      }

      qResults.sort((a, b) => compareQNums(a.qNum, b.qNum));

      const rawText = exOcrItems
        .map((it) => `Q${it.qNum}: ${it.studentAnswer}`)
        .join('\n');

      return {
        questionResults: qResults,
        rawOcrText: `[${exercise.title}]\n${rawText}`
      };
    }
  );

  // --- DETERMINISTIC AGGREGATION ---
  const allQuestions: PaperQuestionResult[] = perExerciseResults
    .flatMap((r) => r.questionResults)
    .sort((a, b) => compareQNums(a.qNum, b.qNum));

  const totalMax = selectedExercises.reduce((sum, ex) => {
    if (skill === 'READING' || skill === 'LISTENING') {
      const msSection = findMarkSchemeSection(activeMarkScheme?.sections, ex.code);
      if (msSection && msSection.maxMarks > 0) {
        return sum + msSection.maxMarks;
      }
    }
    return sum + ex.totalMarks;
  }, 0);
  const rawAwarded = allQuestions.reduce((sum, q) => sum + q.awardedMarks, 0);
  const totalAwarded = Math.min(rawAwarded, totalMax);
  const percentage = totalMax > 0 ? Math.round((totalAwarded / totalMax) * 100) : 0;
  const performanceBand = computePerformanceBand(percentage);

  const pageMarks: Record<string, { awarded: number; max: number }> = {};
  for (const q of allQuestions) {
    const key = String(q.pageNumber);
    const cur = pageMarks[key] ?? { awarded: 0, max: 0 };
    cur.awarded += q.awardedMarks;
    cur.max += q.maxMarks;
    pageMarks[key] = cur;
  }

  const questionPageSet = new Set<number>(allQuestions.map((q) => q.pageNumber));
  if (coverPageNumber !== null && coverPageNumber >= 1 && coverPageNumber <= pageCount) {
    questionPageSet.add(coverPageNumber);
  }
  // Ensure every OCR page of selected exercises is also included (e.g. Q03/Q04 multi-page essays)
  for (const item of allOcrItems) {
    for (const pageNum of item.pageNumbers) {
      if (pageNum >= 1 && pageNum <= pageCount) {
        questionPageSet.add(pageNum);
      }
    }
  }
  const includedPageNumbers = Array.from(questionPageSet).sort((a, b) => a - b);

  const revisionFocus: PaperRevisionFocusItem[] = allQuestions
    .filter((q) => q.awardedMarks < q.maxMarks)
    .map((q) => ({
      topic: q.topic,
      questionRef: `Q${q.qNum}`,
      marksLost: q.maxMarks - q.awardedMarks,
      advice:
        q.revisionTip ||
        q.examinerNote ||
        `Review your response for Q${q.qNum} (${q.awardedMarks}/${q.maxMarks}).`
    }))
    .sort((a, b) => b.marksLost - a.marksLost)
    .slice(0, 8);

  const overallSummary: string[] = [
    `Score: ${totalAwarded}/${totalMax} (${percentage}%) — ${performanceBand}.`,
    `Graded exercises: ${selectedExercises.map((e) => e.title.split('—')[0]?.trim() || e.code.toUpperCase()).join(', ')}.`,
    ...(activeMarkScheme
      ? [`Marked using scheme: ${activeMarkScheme.title} (${activeMarkScheme.paperCode}).`]
      : [
          skill === 'READING'
            ? 'Marked using Universal AI Reading assessment against the paper text.'
            : skill === 'LISTENING'
              ? 'Marked using Oxford AQA 9280/L Universal AI Listening rubrics (sound-based spelling & distractor rules).'
              : 'Marked using Oxford AQA 9280/W Universal Writing rubrics.'
        ]),
    ...(revisionFocus.length > 0
      ? [
          `Primary revision focus: ${revisionFocus
            .slice(0, 3)
            .map((r) => `${r.questionRef} (-${r.marksLost})`)
            .join(', ')}.`
        ]
      : ['Full marks achieved across all graded questions!'])
  ];

  const paperGradingResult: UniversalPaperGradingResult = {
    version: 1,
    skill,
    selectedExerciseCodes: selectedExercises.map((e) => e.code),
    detectedPaperCode,
    markSchemeId: isCustomMarkScheme ? null : (activeMarkScheme?.id ?? null),
    markSchemeTitle: activeMarkScheme?.title ?? null,
    paperMismatchWarning,
    coverPageNumber,
    includedPageNumbers,
    totalAwarded,
    totalMax,
    percentage,
    performanceBand,
    overallSummary,
    revisionFocus,
    questions: allQuestions,
    pageMarks
  };

  // Build compatible MarkingReport aggregates
  const sumContent =
    skill === 'WRITING'
      ? allQuestions.reduce((s, q) => s + (q.contentMarks ?? 0), 0)
      : totalAwarded;
  const sumContentMax =
    skill === 'WRITING'
      ? selectedExercises.reduce(
          (s, ex) => s + (ex.contentMax ?? Math.round(ex.totalMarks / 2)),
          0
        )
      : totalMax;
  const sumLang =
    skill === 'WRITING'
      ? allQuestions.reduce((s, q) => s + (q.languageMarks ?? 0), 0)
      : 0;
  const sumLangMax =
    skill === 'WRITING'
      ? Math.max(0, totalMax - sumContentMax)
      : 0;

  const mergedErrors: ErrorItem[] = allQuestions.flatMap((q) => q.errors ?? []);
  const mergedContentFeedback: string[] = allQuestions.flatMap((q) => q.contentFeedback ?? []);
  const combinedCorrectedVersion =
    skill === 'WRITING'
      ? allQuestions
          .filter((q) => q.correctedVersion)
          .map((q) => `Q${q.qNum}: ${q.correctedVersion}`)
          .join('\n\n')
      : '';

  const combinedText = perExerciseResults.map((r) => r.rawOcrText).join('\n\n');
  const evaluationReport: MarkingReport = {
    marks: {
      content: sumContent,
      content_max: sumContentMax,
      language: sumLang,
      language_max: sumLangMax,
      total: totalAwarded,
      total_max: totalMax
    },
    justification: {
      content:
        skill === 'WRITING'
          ? `Writing Paper Total Content: ${sumContent}/${sumContentMax}. ${overallSummary[0]}`
          : skill === 'LISTENING'
            ? `Listening Comprehension Score: ${totalAwarded}/${totalMax} (${percentage}%).`
            : `Reading Comprehension Score: ${totalAwarded}/${totalMax} (${percentage}%).`,
      language:
        skill === 'WRITING'
          ? `Writing Paper Total Language: ${sumLang}/${sumLangMax}.`
          : `Assessed across ${allQuestions.length} questions.`
    },
    errors: mergedErrors,
    content_feedback:
      mergedContentFeedback.length > 0 ? mergedContentFeedback : overallSummary,
    corrected_version: combinedCorrectedVersion || combinedText.slice(0, 4000)
  };

  const combinedPromptTokens =
    ocrUsageAcc.hasUsage || evalUsageAcc.hasUsage
      ? ocrUsageAcc.promptTokens + evalUsageAcc.promptTokens
      : null;
  const combinedCompletionTokens =
    ocrUsageAcc.hasUsage || evalUsageAcc.hasUsage
      ? ocrUsageAcc.completionTokens + evalUsageAcc.completionTokens
      : null;
  const combinedTotalTokens =
    ocrUsageAcc.hasUsage || evalUsageAcc.hasUsage
      ? ocrUsageAcc.totalTokens + evalUsageAcc.totalTokens
      : null;

  if (isEphemeral) {
    let totalCreditsDeducted = 0;
    let latestBalance = user.creditBalance;
    let isLowCredit = false;
    let aiDetection: AiDetectionReportView | null | undefined = undefined;

    try {
      if (hasBillableTokens(ocrUsageAcc)) {
        ocrBilled = true;
        const ocrBill = await deductCreditsForAiUsage({
          studentUser: user,
          directBilledUserId: user.id,
          submissionId: null,
          provider: ocrUsageAcc.provider,
          model: ocrUsageAcc.model,
          promptTokens: ocrUsageAcc.hasUsage ? ocrUsageAcc.promptTokens : null,
          completionTokens: ocrUsageAcc.hasUsage ? ocrUsageAcc.completionTokens : null,
          tokensUsed: ocrUsageAcc.totalTokens,
          operation: 'partner_api:ocr'
        });
        totalCreditsDeducted += ocrBill.creditsDeducted;
        latestBalance = ocrBill.balanceAfter;
        isLowCredit = isLowCredit || ocrBill.isLowCredit;
      }

      if (hasBillableTokens(evalUsageAcc)) {
        evalBilled = true;
        const evalBill = await deductCreditsForAiUsage({
          studentUser: user,
          directBilledUserId: user.id,
          submissionId: null,
          provider: evalUsageAcc.provider || ocrUsageAcc.provider,
          model: evalUsageAcc.model || ocrUsageAcc.model,
          promptTokens: evalUsageAcc.hasUsage ? evalUsageAcc.promptTokens : null,
          completionTokens: evalUsageAcc.hasUsage ? evalUsageAcc.completionTokens : null,
          tokensUsed: evalUsageAcc.totalTokens,
          operation: 'partner_api:grade_paper'
        });
        totalCreditsDeducted += evalBill.creditsDeducted;
        latestBalance = evalBill.balanceAfter;
        isLowCredit = isLowCredit || evalBill.isLowCredit;
      }
    } catch (billingErr: unknown) {
      logger.warn({ err: billingErr, userId: user.id }, 'Partner stateless paper grader credit deduction failed');
    }

    if (params.includeIntegrity && skill === 'WRITING') {
      const taskPromptLabel = `Full Paper PDF Grader — ${skill} (${selectedExercises.map((e) => e.code.toUpperCase()).join(', ')})`;
      if (user.role === 'INSTRUCTOR') {
        const instructorOptedIn =
          (await resolveOptedInWritingPaperInstructorId([user.id])) !== null;
        if (instructorOptedIn) {
          const statelessAi = await runStatelessAiDetection({
            studentText: combinedText,
            taskPrompt: taskPromptLabel,
            exerciseTitle: systemExercise.title,
            billableUser: user,
            bypassGlobalDisable: true
          });
          aiDetection = statelessAi.aiDetection;
          totalCreditsDeducted += statelessAi.creditsDeducted;
          latestBalance = statelessAi.balanceAfter;
          isLowCredit = isLowCredit || statelessAi.isLowCredit;
        } else {
          aiDetection = await buildSkippedStatelessAiDetection({
            studentText: combinedText,
            summary:
              'Academic Integrity AI screening is disabled in your Instructor Writing Full-Paper Grader settings. Enable it in Instructor → Full-Paper Grader to run screening.'
          });
        }
      } else if (systemExercise.integrityEnabled === false) {
        aiDetection = await buildSkippedStatelessAiDetection({
          studentText: combinedText,
          summary: 'Academic Integrity AI screening is disabled for Writing Full-Paper Grader.'
        });
      } else {
        const statelessAi = await runStatelessAiDetection({
          studentText: combinedText,
          taskPrompt: taskPromptLabel,
          exerciseTitle: systemExercise.title,
          billableUser: user,
          bypassGlobalDisable: false
        });
        aiDetection = statelessAi.aiDetection;
        totalCreditsDeducted += statelessAi.creditsDeducted;
        latestBalance = statelessAi.balanceAfter;
        isLowCredit = isLowCredit || statelessAi.isLowCredit;
      }
    }

    return {
      kind: 'ephemeral',
      output: {
        paperGradingResult,
        evaluationReport,
        ...(aiDetection !== undefined ? { aiDetection } : {}),
        credits: {
          creditsDeducted: totalCreditsDeducted,
          balanceAfter: latestBalance,
          isLowCredit
        },
        usage: {
          provider: evalUsageAcc.provider || ocrUsageAcc.provider || 'openrouter',
          model: evalUsageAcc.model || ocrUsageAcc.model || 'unknown',
          promptTokens: combinedPromptTokens,
          completionTokens: combinedCompletionTokens,
          totalTokens: combinedTotalTokens,
          latencyMs: evalUsageAcc.latencyMs + ocrUsageAcc.latencyMs
        }
      }
    };
  }

  const persisted = await createEvaluatedSubmission({
    exerciseId: systemExercise.exerciseId,
    promptVersionId: systemExercise.promptVersionId,
    studentId: user.id,
    instructorId: resolvedInstructorId,
    instructorIds: resolvedInstructorIds,
    student: {
      name: user.name?.trim() || 'Student',
      ...(user.telegramId ? { telegram: user.telegramId } : {}),
      ...(user.school ? { school: user.school } : {}),
      ...(user.className ? { className: user.className } : {})
    },
    taskPrompt: `Full Paper PDF Grader — ${skill} (${selectedExercises.map((e) => e.code.toUpperCase()).join(', ')})`,
    rawText: combinedText,
    finalText: combinedText || `[Full Paper PDF Submission: ${fileName}]`,
    isPreview: false,
    formData: {
      paperToolSkill: skill,
      selectedExerciseCodes: selectedExercises.map((e) => e.code),
      markSchemeId: isCustomMarkScheme ? null : (activeMarkScheme?.id ?? null),
      ...(resolvedInstructorIds.length > 0 ? { instructorIds: resolvedInstructorIds } : {}),
      ...(isCustomMarkScheme ? { customMarkScheme: true } : {})
    },
    includeInternalAiMeta: Boolean(params.isAdminOverride || user.role === 'ADMIN'),
    paperGradingResult,
    paperAsset: {
      sourcePdf: pdfBuffer,
      fileName: fileName || `exam-paper-${skill.toLowerCase()}.pdf`,
      pageCount,
      fileSizeBytes: pdfBuffer.byteLength
    },
    evaluationResult: {
      report: evaluationReport,
      provider: evalUsageAcc.provider || ocrUsageAcc.provider || 'openrouter',
      model: evalUsageAcc.model || ocrUsageAcc.model || 'unknown',
      usage: {
        promptTokens: combinedPromptTokens,
        completionTokens: combinedCompletionTokens,
        totalTokens: combinedTotalTokens,
        latencyMs: evalUsageAcc.latencyMs + ocrUsageAcc.latencyMs
      }
    }
  });

  // Bill OCR + Evaluation credits separately so Finance & Metrics breaks down both operations accurately
  // without double-counting OCR in EvaluationReport (OCR is already logged in its 'ocr' CreditTransaction).
  let creditsSummary:
    | { creditsDeducted: number; balanceAfter: number; isLowCredit: boolean }
    | undefined;

  try {
    let totalCreditsDeducted = 0;
    let evalCreditsDeducted = 0;
    let evalCostUsd: number | null = null;
    let latestBalance = user.creditBalance;
    let isLowCredit = false;

    if (hasBillableTokens(ocrUsageAcc)) {
      ocrBilled = true;
      const ocrBill = await deductCreditsForAiUsage({
        studentUser: user,
        instructorId: resolvedInstructorId,
        instructorIds: resolvedInstructorIds,
        submissionId: persisted.submissionId,
        provider: ocrUsageAcc.provider,
        model: ocrUsageAcc.model,
        promptTokens: ocrUsageAcc.promptTokens,
        completionTokens: ocrUsageAcc.completionTokens,
        tokensUsed: ocrUsageAcc.totalTokens,
        operation: 'ocr'
      });
      totalCreditsDeducted += ocrBill.creditsDeducted;
      latestBalance = ocrBill.balanceAfter;
      isLowCredit = isLowCredit || ocrBill.isLowCredit;
    }

    if (hasBillableTokens(evalUsageAcc)) {
      evalBilled = true;
      const evalBill = await deductCreditsForAiUsage({
        studentUser: user,
        instructorId: resolvedInstructorId,
        instructorIds: resolvedInstructorIds,
        submissionId: persisted.submissionId,
        provider: evalUsageAcc.provider || ocrUsageAcc.provider,
        model: evalUsageAcc.model || ocrUsageAcc.model,
        promptTokens: evalUsageAcc.promptTokens,
        completionTokens: evalUsageAcc.completionTokens,
        tokensUsed: evalUsageAcc.totalTokens,
        operation: 'evaluation'
      });
      totalCreditsDeducted += evalBill.creditsDeducted;
      evalCreditsDeducted = evalBill.creditsDeducted;
      evalCostUsd =
        typeof evalBill.estimatedCostUsd === 'number' && evalBill.estimatedCostUsd > 0
          ? Number(evalBill.estimatedCostUsd.toFixed(6))
          : null;
      latestBalance = evalBill.balanceAfter;
      isLowCredit = isLowCredit || evalBill.isLowCredit;
    }

    if (evalCreditsDeducted > 0 || evalCostUsd !== null) {
      await recordReportCreditCharge(persisted.reportId, evalCreditsDeducted, evalCostUsd);
    }

    creditsSummary = {
      creditsDeducted: totalCreditsDeducted,
      balanceAfter: latestBalance,
      isLowCredit
    };
  } catch (billingErr: unknown) {
    logger.warn({ err: billingErr, reportId: persisted.reportId }, 'Paper grader credit deduction failed');
  }

  // Trigger Academic Integrity AI Content Screening (WRITING only) and dispatch Marked PDF to Telegram
  void (async () => {
    try {
      if (skill === 'WRITING') {
        await triggerBackgroundAiScreening(persisted.reportId).catch((bgErr: unknown) => {
          logger.warn(
            { err: bgErr, reportId: persisted.reportId },
            'Background AI screening trigger failed for Writing paper'
          );
        });
      }
      await dispatchReportToTelegramById({
        reportId: persisted.reportId,
        respectTemplateDisable: false
      });
    } catch (notifyErr: unknown) {
      logger.warn({ err: notifyErr, reportId: persisted.reportId }, 'Full paper Telegram PDF dispatch failed');
    }
  })();

  return {
    kind: 'persisted',
    output: {
      reportId: persisted.reportId,
      submissionId: persisted.submissionId,
      report: persisted.report,
      ...(creditsSummary ? { credits: creditsSummary } : {})
    }
  };
  } finally {
    srcDoc = null;
    if (!ocrBilled && hasBillableTokens(ocrUsageAcc)) {
      ocrBilled = true;
      try {
        await deductCreditsForAiUsage({
          studentUser: user,
          instructorId: isEphemeral ? null : resolvedInstructorId,
          ...(isEphemeral ? {} : { instructorIds: resolvedInstructorIds }),
          ...(isEphemeral ? { directBilledUserId: user.id } : {}),
          submissionId: null,
          provider: ocrUsageAcc.provider,
          model: ocrUsageAcc.model,
          promptTokens: ocrUsageAcc.hasUsage ? ocrUsageAcc.promptTokens : null,
          completionTokens: ocrUsageAcc.hasUsage ? ocrUsageAcc.completionTokens : null,
          tokensUsed: ocrUsageAcc.totalTokens,
          operation: isEphemeral ? 'partner_api:ocr' : 'ocr'
        });
      } catch (billingErr: unknown) {
        logger.warn({ err: billingErr, userId: user.id, skill }, '[PaperGrader] Finally OCR billing failed');
      }
    }
    if (!evalBilled && hasBillableTokens(evalUsageAcc)) {
      evalBilled = true;
      try {
        await deductCreditsForAiUsage({
          studentUser: user,
          instructorId: isEphemeral ? null : resolvedInstructorId,
          ...(isEphemeral ? {} : { instructorIds: resolvedInstructorIds }),
          ...(isEphemeral ? { directBilledUserId: user.id } : {}),
          submissionId: null,
          provider: evalUsageAcc.provider || ocrUsageAcc.provider,
          model: evalUsageAcc.model || ocrUsageAcc.model,
          promptTokens: evalUsageAcc.hasUsage ? evalUsageAcc.promptTokens : null,
          completionTokens: evalUsageAcc.hasUsage ? evalUsageAcc.completionTokens : null,
          tokensUsed: evalUsageAcc.totalTokens,
          operation: isEphemeral ? 'partner_api:grade_paper' : 'evaluation'
        });
      } catch (billingErr: unknown) {
        logger.warn({ err: billingErr, userId: user.id, skill }, '[PaperGrader] Finally eval billing failed');
      }
    }
  }
}
