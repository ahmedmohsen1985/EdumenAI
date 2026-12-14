import crypto from 'node:crypto';
import {
  Prisma,
  type CoTeacherClassification,
  type CoTeacherConfig,
  type CoTeacherMessage,
  type CoTeacherPaper,
  type CoTeacherPaperQuestion,
  type CoTeacherPreset,
  type CoTeacherSession,
  type CoTeacherTask,
  type User
} from '@prisma/client';
import {
  AiProviderIdSchema,
  CO_TEACHER_EXERCISE_META,
  CO_TEACHER_RL_CONCERNS,
  type AiProviderId,
  type CoTeacherAdminConfigView,
  type CoTeacherExerciseType,
  type CoTeacherExtractView,
  type CoTeacherMessageView,
  type CoTeacherPublicConfigView,
  type CoTeacherRLConcern,
  type CoTeacherRLSkill,
  type CoTeacherSessionDetailView,
  type CoTeacherSessionSummaryView,
  type CoTeacherTaskView,
  type CoTeacherTeacherReportParsed,
  type CoTeacherTranscribeResult,
  type CreateCoTeacherExtractInput,
  type CreateCoTeacherTaskInput,
  type SendCoTeacherMessageInput,
  type StartCoTeacherSessionInput,
  type UpdateCoTeacherConfigInput
} from '@edumenai/shared';
import {
  invokeAiModel,
  isLengthTruncated,
  type AiChatTurn,
  type AiFilePayload
} from '../../ai-gateway/index.js';
import { clampText, sanitizeAssistantReply } from '../../lib/ai-reply-guard.js';
import { appCache } from '../../lib/cache.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { checkCreditEligibility, deductCreditsForAiUsage } from '../credits.service.js';
import { HttpError } from '../exercise.service.js';
import { createNotification } from '../notification.service.js';
import {
  listTelegramTargets,
  sendTelegramDocument,
  sendTelegramMessage
} from '../telegram.service.js';
import {
  CO_TEACHER_EXTRACTS_CACHE_KEY,
  retrieveGroundedExtractsBlock
} from './co-teacher.bank.js';
import {
  buildCoTeacherPdfBuffer,
  buildCoTeacherStructuredPdf,
  type CoTeacherPdfDiagnosticField,
  type CoTeacherPdfDocumentSpec,
  type CoTeacherPdfTurn
} from './co-teacher.pdf.js';
import {
  buildClosingControlPrompt,
  buildCoTeacherSystemPrompt,
  buildOpeningUserPrompt,
  cleanTranscriptionMarkers,
  countTranscriptionDoubts,
  getDefaultCoTeacherTranscriptionPrompt,
  reflowTranscriptionLines,
  TEACHER_PART_ONLY_PROMPT
} from './co-teacher.prompts.js';
import {
  buildWellbeingSummaryLine,
  escapeTelegramHtml,
  isTaskSensitiveTopic,
  matchedDistress,
  matchedProfanity,
  matchedWellbeing,
  quoteTelegramEvidence,
  stripCoTeacherMarks
} from './co-teacher.safety.js';
import {
  buildRLSessionDetailView,
  finishRLSession,
  sendRLMessage
} from './co-teacher-rl.service.js';

const CO_TEACHER_CONFIG_CACHE_KEY = 'co-teacher:config';
const DEFAULT_SUBJECT_LABEL = 'English as a Second Language - Oxford AQA IGCSE';
const inFlightSessionLocks = new Set<string>();

async function withSessionLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  if (inFlightSessionLocks.has(sessionId)) {
    throw new HttpError(
      409,
      'Another request is already being processed for this session. Please wait a moment.',
      'SESSION_BUSY'
    );
  }
  inFlightSessionLocks.add(sessionId);
  try {
    return await fn();
  } finally {
    inFlightSessionLocks.delete(sessionId);
  }
}

function parseProviderOverride(raw: string | null | undefined): AiProviderId | null {
  if (!raw || !raw.trim()) return null;
  const parsed = AiProviderIdSchema.safeParse(raw.trim().toLowerCase());
  return parsed.success ? parsed.data : null;
}

function resolveRouteOverride(
  providerRaw: string | null | undefined,
  modelRaw: string | null | undefined
): { provider: AiProviderId; model: string } | null {
  const provider = parseProviderOverride(providerRaw);
  const model = modelRaw?.trim();
  if (!provider || !model) return null;
  return { provider, model };
}

function todayUtcDay(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
}

function nowStamp(): string {
  try {
    return new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return new Date().toISOString().slice(0, 16).replace('T', ' ');
  }
}

function safeFileName(s: string): string {
  return String(s || 'student')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .slice(0, 60);
}

function generateShareCode(): string {
  return `ct_${crypto.randomBytes(4).toString('hex')}`;
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean);
}

const WRITING_MODULE_KEYS: readonly CoTeacherExerciseType[] = [
  'EX1_PHOTO',
  'EX2_EMAIL',
  'EX3_BLOG',
  'EX3_REPORT',
  'EX4_ARTICLE'
] as const;

function normalizeWritingModuleOverrides(
  raw: unknown
): Partial<Record<CoTeacherExerciseType, string>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const record = raw as Record<string, unknown>;
  const out: Partial<Record<CoTeacherExerciseType, string>> = {};
  for (const key of WRITING_MODULE_KEYS) {
    const val = record[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      out[key] = val.trim();
    }
  }
  return out;
}

function toAdminConfigView(row: CoTeacherConfig | null): CoTeacherAdminConfigView {
  if (!row) {
    return {
      isEnabled: true,
      enableWriting: true,
      enableReading: true,
      enableListening: true,
      allowStudentSelfSetup: true,
      defaultDailyMessageLimit: null,
      rlMaxMessagesPerQuestion: null,
      rlMaxMessagesPerDay: null,
      subjectLabel: DEFAULT_SUBJECT_LABEL,
      usePromptCache: true,
      sendLeaveNoticeToTelegram: false,
      systemPromptCore: null,
      transcriptionPrompt: null,
      audioTranscriptionPrompt: null,
      closingPromptTemplate: null,
      writingModuleOverrides: {},
      ocrProviderOverride: null,
      ocrModelOverride: null,
      rlSystemPromptCore: null,
      rlSummaryPrompt: null,
      rlProviderOverride: null,
      rlModelOverride: null,
      rlTelegramTargetIds: [],
      usingDefaultSystemPrompt: true,
      usingDefaultTranscriptionPrompt: true,
      usingDefaultAudioPrompt: true,
      usingDefaultClosingPrompt: true,
      usingDefaultRlSystemPrompt: true,
      usingDefaultRlSummaryPrompt: true,
      updatedAt: null
    };
  }
  return {
    isEnabled: row.isEnabled,
    enableWriting: row.enableWriting,
    enableReading: row.enableReading,
    enableListening: row.enableListening,
    allowStudentSelfSetup: row.allowStudentSelfSetup,
    defaultDailyMessageLimit: null,
    rlMaxMessagesPerQuestion: null,
    rlMaxMessagesPerDay: null,
    subjectLabel: row.subjectLabel || DEFAULT_SUBJECT_LABEL,
    usePromptCache: row.usePromptCache,
    sendLeaveNoticeToTelegram: false,
    systemPromptCore: row.systemPromptCore ?? null,
    transcriptionPrompt: row.transcriptionPrompt ?? null,
    audioTranscriptionPrompt: row.audioTranscriptionPrompt ?? null,
    closingPromptTemplate: row.closingPromptTemplate ?? null,
    writingModuleOverrides: normalizeWritingModuleOverrides(row.writingModuleOverrides),
    ocrProviderOverride: parseProviderOverride(row.ocrProviderOverride),
    ocrModelOverride: row.ocrModelOverride?.trim() || null,
    rlSystemPromptCore: row.rlSystemPromptCore ?? null,
    rlSummaryPrompt: row.rlSummaryPrompt ?? null,
    rlProviderOverride: parseProviderOverride(row.rlProviderOverride),
    rlModelOverride: row.rlModelOverride?.trim() || null,
    rlTelegramTargetIds: normalizeStringArray(row.rlTelegramTargetIds),
    usingDefaultSystemPrompt: !row.systemPromptCore?.trim(),
    usingDefaultTranscriptionPrompt: !row.transcriptionPrompt?.trim(),
    usingDefaultAudioPrompt: !row.audioTranscriptionPrompt?.trim(),
    usingDefaultClosingPrompt: !row.closingPromptTemplate?.trim(),
    usingDefaultRlSystemPrompt: !row.rlSystemPromptCore?.trim(),
    usingDefaultRlSummaryPrompt: !row.rlSummaryPrompt?.trim(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export async function getCoTeacherAdminConfig(): Promise<CoTeacherAdminConfigView> {
  try {
    return await appCache.getOrSet(CO_TEACHER_CONFIG_CACHE_KEY, async () => {
      const row = await prisma.coTeacherConfig.findUnique({ where: { key: 'default' } });
      return toAdminConfigView(row);
    });
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'P2022' || code === 'P2021') {
      logger.warn(
        { code },
        '[CoTeacher] RL migration columns not yet applied in DB; using uncached default config'
      );
      return toAdminConfigView(null);
    }
    throw err;
  }
}

export async function getCoTeacherPublicConfig(): Promise<CoTeacherPublicConfigView> {
  const cfg = await getCoTeacherAdminConfig();
  return {
    isEnabled: cfg.isEnabled,
    enableWriting: cfg.enableWriting,
    enableReading: cfg.enableReading,
    enableListening: cfg.enableListening,
    allowStudentSelfSetup: cfg.allowStudentSelfSetup,
    defaultDailyMessageLimit: cfg.defaultDailyMessageLimit,
    rlMaxMessagesPerQuestion: cfg.rlMaxMessagesPerQuestion,
    rlMaxMessagesPerDay: cfg.rlMaxMessagesPerDay,
    subjectLabel: cfg.subjectLabel
  };
}

export async function updateCoTeacherConfig(
  input: UpdateCoTeacherConfigInput
): Promise<CoTeacherAdminConfigView> {
  const normalizedModuleOverrides =
    input.writingModuleOverrides !== undefined
      ? normalizeWritingModuleOverrides(input.writingModuleOverrides)
      : undefined;
  const moduleOverridesJson =
    normalizedModuleOverrides && Object.keys(normalizedModuleOverrides).length > 0
      ? (normalizedModuleOverrides as unknown as Prisma.InputJsonValue)
      : Prisma.JsonNull;

  const ocrProviderOverride =
    input.ocrProviderOverride !== undefined ? input.ocrProviderOverride ?? null : undefined;
  const ocrModelOverride =
    input.ocrModelOverride !== undefined ? input.ocrModelOverride?.trim() || null : undefined;
  const rlProviderOverride =
    input.rlProviderOverride !== undefined ? input.rlProviderOverride ?? null : undefined;
  const rlModelOverride =
    input.rlModelOverride !== undefined ? input.rlModelOverride?.trim() || null : undefined;

  const updated = await prisma.coTeacherConfig.upsert({
    where: { key: 'default' },
    create: {
      key: 'default',
      isEnabled: input.isEnabled ?? true,
      enableWriting: input.enableWriting ?? true,
      enableReading: input.enableReading ?? true,
      enableListening: input.enableListening ?? true,
      allowStudentSelfSetup: input.allowStudentSelfSetup ?? true,
      defaultDailyMessageLimit: null,
      usePromptCache: input.usePromptCache ?? true,
      sendLeaveNoticeToTelegram: false,
      subjectLabel: input.subjectLabel ?? DEFAULT_SUBJECT_LABEL,
      systemPromptCore: input.systemPromptCore ?? null,
      transcriptionPrompt: input.transcriptionPrompt ?? null,
      audioTranscriptionPrompt: input.audioTranscriptionPrompt ?? null,
      closingPromptTemplate: input.closingPromptTemplate ?? null,
      writingModuleOverrides:
        normalizedModuleOverrides !== undefined ? moduleOverridesJson : Prisma.JsonNull,
      ocrProviderOverride: ocrProviderOverride ?? null,
      ocrModelOverride: ocrProviderOverride ? ocrModelOverride ?? null : null,
      rlMaxMessagesPerQuestion: null,
      rlMaxMessagesPerDay: null,
      rlSystemPromptCore: input.rlSystemPromptCore ?? null,
      rlSummaryPrompt: input.rlSummaryPrompt ?? null,
      rlProviderOverride: rlProviderOverride ?? null,
      rlModelOverride: rlProviderOverride ? rlModelOverride ?? null : null,
      rlTelegramTargetIds:
        input.rlTelegramTargetIds && input.rlTelegramTargetIds.length > 0
          ? (input.rlTelegramTargetIds as unknown as Prisma.InputJsonValue)
          : undefined
    },
    update: {
      ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
      ...(input.enableWriting !== undefined ? { enableWriting: input.enableWriting } : {}),
      ...(input.enableReading !== undefined ? { enableReading: input.enableReading } : {}),
      ...(input.enableListening !== undefined ? { enableListening: input.enableListening } : {}),
      ...(input.allowStudentSelfSetup !== undefined
        ? { allowStudentSelfSetup: input.allowStudentSelfSetup }
        : {}),
      defaultDailyMessageLimit: null,
      ...(input.usePromptCache !== undefined ? { usePromptCache: input.usePromptCache } : {}),
      sendLeaveNoticeToTelegram: false,
      ...(input.subjectLabel !== undefined ? { subjectLabel: input.subjectLabel } : {}),
      ...(input.systemPromptCore !== undefined
        ? { systemPromptCore: input.systemPromptCore || null }
        : {}),
      ...(input.transcriptionPrompt !== undefined
        ? { transcriptionPrompt: input.transcriptionPrompt || null }
        : {}),
      ...(input.audioTranscriptionPrompt !== undefined
        ? { audioTranscriptionPrompt: input.audioTranscriptionPrompt || null }
        : {}),
      ...(input.closingPromptTemplate !== undefined
        ? { closingPromptTemplate: input.closingPromptTemplate || null }
        : {}),
      ...(normalizedModuleOverrides !== undefined
        ? { writingModuleOverrides: moduleOverridesJson }
        : {}),
      ...(ocrProviderOverride !== undefined ? { ocrProviderOverride } : {}),
      ...(ocrModelOverride !== undefined || ocrProviderOverride === null
        ? { ocrModelOverride: ocrProviderOverride === null ? null : ocrModelOverride ?? null }
        : {}),
      rlMaxMessagesPerQuestion: null,
      rlMaxMessagesPerDay: null,
      ...(input.rlSystemPromptCore !== undefined
        ? { rlSystemPromptCore: input.rlSystemPromptCore || null }
        : {}),
      ...(input.rlSummaryPrompt !== undefined
        ? { rlSummaryPrompt: input.rlSummaryPrompt || null }
        : {}),
      ...(rlProviderOverride !== undefined ? { rlProviderOverride } : {}),
      ...(rlModelOverride !== undefined || rlProviderOverride === null
        ? { rlModelOverride: rlProviderOverride === null ? null : rlModelOverride ?? null }
        : {}),
      ...(input.rlTelegramTargetIds !== undefined
        ? {
            rlTelegramTargetIds: (input.rlTelegramTargetIds ?? []) as unknown as Prisma.InputJsonValue
          }
        : {})
    }
  });
  appCache.del(CO_TEACHER_CONFIG_CACHE_KEY);
  return toAdminConfigView(updated);
}

type TaskRowForView = Omit<CoTeacherTask, 'stimulusImageBytes'> & {
  stimulusImageBytes?: Uint8Array | null;
  owner?: { name: string | null } | null;
  preset?: CoTeacherPreset | null;
  _count?: { sessions: number };
};

function toTaskView(
  row: TaskRowForView,
  includeImageDataUrl = false,
  includeTeacherFields = false
): CoTeacherTaskView {
  const meta = CO_TEACHER_EXERCISE_META[row.exerciseType];
  let stimulusImageDataUrl: string | null = null;
  if (includeImageDataUrl && row.stimulusImageBytes && row.stimulusImageMime) {
    const b64 = Buffer.from(row.stimulusImageBytes).toString('base64');
    stimulusImageDataUrl = `data:${row.stimulusImageMime};base64,${b64}`;
  }
  const inputMode =
    row.preset?.inputMode ??
    (row.exerciseType === 'EX1_PHOTO' ? 'PHOTO_STIMULUS' : 'TEXT_AND_BULLETS');
  const hasStimulusAudio = Boolean(row.audioAssetId);
  return {
    id: row.id,
    shareCode: row.shareCode,
    ownerId: row.ownerId,
    ownerName: row.owner?.name ?? null,
    createdByRole: row.createdByRole,
    presetId: row.presetId ?? null,
    presetSlug: row.presetSlug ?? row.preset?.slug ?? null,
    presetSkill: row.preset?.skill ?? 'WRITING',
    presetSubject: row.preset?.subject ?? null,
    inputMode,
    enableHandwritingOcr: row.preset?.enableHandwritingOcr ?? true,
    exerciseType: row.exerciseType,
    exerciseLabel: row.preset?.label ?? meta.label,
    marks: row.preset ? row.preset.marks : meta.marks,
    wordsRange: row.preset ? row.preset.wordsRange : meta.words,
    title: row.title,
    rubric: row.rubric,
    questionText: row.questionText,
    introLine: row.introLine,
    bullets: normalizeStringArray(row.bullets),
    wordTarget: row.wordTarget,
    customExtract: includeTeacherFields ? row.customExtract : null,
    hasStimulusImage: Boolean(row.stimulusImageBytes || row.stimulusImageMime),
    stimulusKind:
      row.stimulusKind === 'PHOTO' ||
      row.stimulusKind === 'QUESTION_SHOT' ||
      row.stimulusKind === 'PASSAGE_DOC'
        ? row.stimulusKind
        : null,
    ...(includeImageDataUrl ? { stimulusImageDataUrl } : {}),
    hasStimulusAudio,
    stimulusAudioFileName: null,
    stimulusAudioUrl: hasStimulusAudio
      ? `/api/co-teacher/tasks/${encodeURIComponent(row.shareCode)}/audio`
      : null,
    hasAudioTranscript: Boolean(row.audioTranscript?.trim()),
    dailyMessageLimitOverride: null,
    effectiveDailyLimit: null,
    telegramTargetIds: includeTeacherFields ? normalizeStringArray(row.telegramTargetIds) : [],
    isPublished: row.isPublished,
    isActive: row.isActive,
    ...(row._count ? { sessionCount: row._count.sessions } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function toMessageView(row: CoTeacherMessage): CoTeacherMessageView {
  return {
    id: row.id,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    origin: row.origin,
    content: row.content,
    rawTranscription: row.rawTranscription ?? null,
    pageType: row.pageType ?? null,
    createdAt: row.createdAt.toISOString()
  };
}

function toSessionSummaryView(
  row: CoTeacherSession & {
    task: Pick<CoTeacherTask, 'shareCode' | 'title' | 'exerciseType'> | null;
    paperQuestion?: (Pick<CoTeacherPaperQuestion, 'num'> & {
      paper: Pick<CoTeacherPaper, 'skill' | 'series'>;
    }) | null;
  }
): CoTeacherSessionSummaryView {
  if (row.sessionMode === 'RL_QUESTION' || !row.task) {
    const rlSkill: CoTeacherRLSkill =
      row.paperQuestion?.paper.skill === 'LISTENING' ? 'LISTENING' : 'READING';
    const rlSeries = row.paperQuestion?.paper.series || 'Past Paper';
    const rlNum = row.paperQuestion?.num || '?';
    const skillLabel = rlSkill === 'LISTENING' ? 'Listening' : 'Reading';
    return {
      id: row.id,
      sessionMode: 'RL_QUESTION',
      taskId: null,
      taskShareCode: null,
      taskTitle: `${rlSeries} ${skillLabel} · Q${rlNum}`,
      exerciseType: 'EX4_ARTICLE',
      exerciseLabel: `${skillLabel} · ${rlSeries}`,
      paperQuestionId: row.paperQuestionId ?? null,
      rlSkill,
      rlSeries,
      rlQuestionNum: rlNum,
      rlConcern: (row.rlConcern as CoTeacherRLConcern | null) ?? null,
      rlNeedsMarkReview: row.rlNeedsMarkReview,
      rlOutcome: row.rlOutcome ?? null,
      rlReteachNote: row.rlReteachNote ?? null,
      studentId: row.studentId,
      studentName: row.studentName,
      studentClass: row.studentClass,
      instructorId: row.instructorId,
      sessionDay: row.sessionDay,
      isPreview: row.isPreview,
      status: row.status,
      studentMessageCount: row.studentMessageCount,
      dailyLimitSnapshot: row.dailyLimitSnapshot,
      conductCount: row.conductCount,
      wellbeingFlagged: row.wellbeingFlagged,
      wellbeingNote: row.wellbeingNote,
      classification: row.classification,
      totalInputTokens: row.totalInputTokens,
      totalOutputTokens: row.totalOutputTokens,
      totalCacheReadTokens: row.totalCacheReadTokens,
      creditsCharged: row.creditsCharged,
      finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString()
    };
  }

  const meta = CO_TEACHER_EXERCISE_META[row.task.exerciseType];
  return {
    id: row.id,
    sessionMode: 'WRITING_TASK',
    taskId: row.taskId,
    taskShareCode: row.task.shareCode,
    taskTitle: row.task.title,
    exerciseType: row.task.exerciseType,
    exerciseLabel: meta.label,
    paperQuestionId: null,
    rlSkill: null,
    rlSeries: null,
    rlQuestionNum: null,
    rlConcern: null,
    rlNeedsMarkReview: false,
    rlOutcome: null,
    rlReteachNote: null,
    studentId: row.studentId,
    studentName: row.studentName,
    studentClass: row.studentClass,
    instructorId: row.instructorId,
    sessionDay: row.sessionDay,
    isPreview: row.isPreview,
    status: row.status,
    studentMessageCount: row.studentMessageCount,
    dailyLimitSnapshot: row.dailyLimitSnapshot,
    conductCount: row.conductCount,
    wellbeingFlagged: row.wellbeingFlagged,
    wellbeingNote: row.wellbeingNote,
    classification: row.classification,
    totalInputTokens: row.totalInputTokens,
    totalOutputTokens: row.totalOutputTokens,
    totalCacheReadTokens: row.totalCacheReadTokens,
    creditsCharged: row.creditsCharged,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

const TEACHER_DELIMITER_RE =
  /(?:^|\n)\s*(?:[-*_]{2,}\s*)?(?:\*\*|__)?={2,}\s*(?:PART\s*2\s*[:\-]?\s*)?TEACHER(?:\s+REPORT|\s+PART)?\s*={2,}(?:\*\*|__)?(?:\s*[-*_]{2,})?\s*(?:\n|$)/i;
const TEACHER_INLINE_DELIMITER_RE = /={2,}\s*TEACHER\s*={2,}/i;
const TEACHER_FALLBACK_START_RE =
  /(?:^|\n)\s*(?:(?:\*\*|__)?PART\s*2\b[^\n]*\n\s*)?(?:[-*•#]+\s*)?(?:\*\*|__)?CLASSIFICATION(?:\*\*|__)?\s*:/i;

function splitClosingSummaryParts(cleaned: string): {
  studentSummary: string;
  teacherReportRaw: string;
} {
  const blockMatch = TEACHER_DELIMITER_RE.exec(cleaned);
  if (blockMatch) {
    return {
      studentSummary: cleaned.slice(0, blockMatch.index).trim(),
      teacherReportRaw: cleaned.slice(blockMatch.index + blockMatch[0].length).trim()
    };
  }

  const inlineMatch = TEACHER_INLINE_DELIMITER_RE.exec(cleaned);
  if (inlineMatch) {
    return {
      studentSummary: cleaned.slice(0, inlineMatch.index).trim(),
      teacherReportRaw: cleaned.slice(inlineMatch.index + inlineMatch[0].length).trim()
    };
  }

  // Safe fallback: if the delimiter was omitted, detect the teacher report block so it NEVER leaks into studentSummary
  const fallbackMatch = TEACHER_FALLBACK_START_RE.exec(cleaned);
  if (fallbackMatch) {
    const teacherSection = cleaned.slice(fallbackMatch.index).trim();
    const studentSection = cleaned.slice(0, fallbackMatch.index).trim();
    return {
      studentSummary:
        studentSection ||
        'Your writing session is complete. Please check with your teacher for your full feedback.',
      teacherReportRaw: teacherSection
    };
  }

  return {
    studentSummary: cleaned.trim(),
    teacherReportRaw: ''
  };
}

function parseTeacherReportText(raw: string): CoTeacherTeacherReportParsed {
  const getField = (label: string): string => {
    const re = new RegExp(
      `^\\s*(?:[-*•#]+\\s*)?(?:\\*\\*|__)?${label}(?:\\*\\*|__)?\\s*:\\s*(.+)$`,
      'im'
    );
    const m = raw.match(re);
    return m ? m[1].replace(/^\*{1,2}|\*{1,2}$/g, '').trim() : '';
  };

  const clsRaw = getField('CLASSIFICATION').toUpperCase();
  let classification: CoTeacherClassification = 'AVERAGE';
  if (clsRaw.includes('EXCELLENT')) classification = 'EXCELLENT';
  else if (clsRaw.includes('NEEDS SUPPORT') || clsRaw.includes('NEEDS_SUPPORT')) {
    classification = 'NEEDS_SUPPORT';
  }

  return {
    classification,
    studentLevel: getField('STUDENT LEVEL') || classification,
    overallPerformance: getField('OVERALL PERFORMANCE'),
    bulletDevelopment: getField('BULLET DEVELOPMENT'),
    strengths: getField('STRENGTHS'),
    weaknesses: getField('WEAKNESSES'),
    repeatedErrors: getField('REPEATED ERRORS'),
    recommendedFollowUp: getField('RECOMMENDED FOLLOW-UP'),
    motivationLevel: getField('MOTIVATION LEVEL'),
    wellbeingNote: getField('WELLBEING NOTE') || 'None',
    behaviouralConcerns: getField('BEHAVIOURAL CONCERNS') || 'None'
  };
}

async function resolveInstructorIdForStudent(
  student: User,
  taskOwnerId: string | null,
  taskCreatedByRole: string
): Promise<string | null> {
  if (taskOwnerId && (taskCreatedByRole === 'INSTRUCTOR' || taskCreatedByRole === 'ADMIN')) {
    return taskOwnerId;
  }
  const enrollment = await prisma.studentInstructor.findFirst({
    where: { studentId: student.id, status: 'APPROVED' },
    orderBy: { respondedAt: 'desc' },
    select: { instructorId: true }
  });
  return enrollment?.instructorId ?? null;
}

async function resolveTeacherTelegramChatIds(
  instructorId: string | null,
  taskTargetIds: string[]
): Promise<string[]> {
  try {
    if (instructorId) {
      const targets = await listTelegramTargets({ ownerId: instructorId });
      const active = targets.filter((t) => t.isActive);
      if (taskTargetIds.length > 0) {
        const picked = active.filter((t) => taskTargetIds.includes(t.id)).map((t) => t.chatId);
        if (picked.length > 0) return picked;
      }
      const defaults = active.filter((t) => t.isDefault).map((t) => t.chatId);
      if (defaults.length > 0) return defaults;
      return active.map((t) => t.chatId);
    }
    const globalTargets = await listTelegramTargets({ ownerId: null });
    return globalTargets.filter((t) => t.isActive && t.isDefault).map((t) => t.chatId);
  } catch (err) {
    logger.warn({ err, instructorId }, '[CoTeacher] Failed resolving Telegram targets');
    return [];
  }
}

async function sendAlertToTeacherChannels(params: {
  instructorId: string | null;
  taskTargetIds: string[];
  telegramHtml: string;
  pdfBuffer?: Buffer | null;
  pdfFilename?: string;
  pdfCaption?: string;
  notification?: {
    type: 'CO_TEACHER_CONDUCT_ALERT' | 'CO_TEACHER_WELLBEING_ALERT' | 'CO_TEACHER_REPORT';
    title: string;
    body: string;
    link?: string;
    metadata?: Record<string, unknown>;
  };
}): Promise<void> {
  if (params.instructorId && params.notification) {
    await createNotification(prisma, {
      userId: params.instructorId,
      type: params.notification.type,
      title: params.notification.title,
      body: params.notification.body,
      link: params.notification.link ?? '/instructor/co-teacher',
      metadata: params.notification.metadata ?? null
    }).catch((err) => logger.warn({ err }, '[CoTeacher] Failed creating in-app notification'));
  }

  const chatIds = await resolveTeacherTelegramChatIds(params.instructorId, params.taskTargetIds);
  for (const chatId of chatIds) {
    await sendTelegramMessage(chatId, params.telegramHtml, 'HTML').catch((err) => {
      logger.warn({ err, chatId }, '[CoTeacher] Telegram alert message failed');
    });
    if (params.pdfBuffer && params.pdfFilename) {
      await sendTelegramDocument(
        chatId,
        params.pdfBuffer,
        params.pdfFilename,
        params.pdfCaption || ''
      ).catch((err) => {
        logger.warn({ err, chatId, filename: params.pdfFilename }, '[CoTeacher] Telegram PDF send failed');
      });
    }
  }
}

function buildStimulusFilePayload(
  task: Pick<CoTeacherTask, 'stimulusImageBytes' | 'stimulusImageMime' | 'stimulusKind'>
): AiFilePayload | null {
  if (!task.stimulusImageBytes || !task.stimulusImageMime) return null;
  return {
    base64: Buffer.from(task.stimulusImageBytes).toString('base64'),
    mimeType: task.stimulusImageMime,
    filename: task.stimulusKind === 'PHOTO' ? 'exercise1_photo.jpg' : 'question_screenshot.jpg'
  };
}

const MAX_WRITING_HISTORY_TURNS = 24;
const MAX_WRITING_TURN_CHARS = 12_000;

function appendMergedTurn(turns: AiChatTurn[], next: AiChatTurn): void {
  const prev = turns[turns.length - 1];
  if (prev && prev.role === next.role) {
    prev.content = clampText(`${prev.content}\n\n${next.content}`, MAX_WRITING_TURN_CHARS);
    if (next.files && next.files.length > 0) {
      prev.files = [...(prev.files ?? []), ...next.files];
    }
    return;
  }
  turns.push(next);
}

function buildConversationTurns(
  task: Pick<CoTeacherTask, 'stimulusImageBytes' | 'stimulusImageMime' | 'stimulusKind'>,
  messages: CoTeacherMessage[],
  trailingUserContent?: string
): AiChatTurn[] {
  const stimulusFile = buildStimulusFilePayload(task);
  const windowed =
    messages.length > MAX_WRITING_HISTORY_TURNS
      ? [messages[0]!, ...messages.slice(-(MAX_WRITING_HISTORY_TURNS - 1))]
      : messages;

  let attachedStimulus = false;
  const turns: AiChatTurn[] = [];
  for (const m of windowed) {
    const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
    const content = clampText(m.modelContent || m.content, MAX_WRITING_TURN_CHARS);
    if (!content) continue;
    if (turns.length === 0 && role === 'assistant') continue;
    const attachNow = Boolean(stimulusFile && !attachedStimulus && role === 'user');
    if (attachNow) attachedStimulus = true;
    appendMergedTurn(turns, {
      role,
      content,
      ...(attachNow && stimulusFile ? { files: [stimulusFile] } : {})
    });
  }

  if (trailingUserContent) {
    const content = clampText(trailingUserContent, MAX_WRITING_TURN_CHARS);
    if (content) {
      const attachNow = Boolean(stimulusFile && !attachedStimulus);
      if (attachNow) attachedStimulus = true;
      appendMergedTurn(turns, {
        role: 'user',
        content,
        ...(attachNow && stimulusFile ? { files: [stimulusFile] } : {})
      });
    }
  }

  return turns;
}

function buildPlainTranscript(messages: CoTeacherMessage[], studentFirst: string): string {
  const lines: string[] = [];
  for (const m of messages) {
    if (m.origin === 'SYSTEM_OPENING' || m.origin === 'SYSTEM_FINISH') continue;
    const speaker = m.role === 'user' ? studentFirst : 'EdumenAI';
    lines.push(`${speaker}:\n${stripCoTeacherMarks(m.content)}`);
  }
  return lines.length > 0 ? lines.join('\n\n') : '(no exchanges recorded)';
}

// ============================================================================
// TASKS (Teacher Builder + Student Self-Setup)
// ============================================================================

function inferLegacyExerciseType(
  presetSlug: string | null | undefined,
  fallback?: 'EX1_PHOTO' | 'EX2_EMAIL' | 'EX3_BLOG' | 'EX3_REPORT' | 'EX4_ARTICLE'
): 'EX1_PHOTO' | 'EX2_EMAIL' | 'EX3_BLOG' | 'EX3_REPORT' | 'EX4_ARTICLE' {
  if (presetSlug === 'writing-ex1') return 'EX1_PHOTO';
  if (presetSlug === 'writing-ex2') return 'EX2_EMAIL';
  if (presetSlug === 'writing-ex3-blog') return 'EX3_BLOG';
  if (presetSlug === 'writing-ex3-report') return 'EX3_REPORT';
  if (presetSlug === 'writing-ex4-article') return 'EX4_ARTICLE';
  return fallback || 'EX4_ARTICLE';
}

async function persistCoTeacherTask(params: {
  ownerId: string | null;
  createdByRole: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN';
  isPublished: boolean;
  allowTeacherFields: boolean;
  input: CreateCoTeacherTaskInput;
}): Promise<CoTeacherTaskView> {
  const { ownerId, createdByRole, isPublished, allowTeacherFields, input } = params;

  let preset: CoTeacherPreset | null = null;
  if (input.presetId) {
    preset = await prisma.coTeacherPreset.findUnique({ where: { id: input.presetId } });
  } else if (input.presetSlug) {
    preset = await prisma.coTeacherPreset.findUnique({ where: { slug: input.presetSlug } });
  }
  if (preset && !preset.isActive && createdByRole !== 'ADMIN') {
    throw new HttpError(400, 'Selected preset is currently disabled.', 'PRESET_INACTIVE');
  }

  const exerciseType = inferLegacyExerciseType(preset?.slug, input.exerciseType);
  const meta = CO_TEACHER_EXERCISE_META[exerciseType];
  const inputMode =
    preset?.inputMode ??
    (exerciseType === 'EX1_PHOTO' ? 'PHOTO_STIMULUS' : 'TEXT_AND_BULLETS');

  if (inputMode === 'AUDIO_LISTENING' || inputMode === 'OPEN_STUDY') {
    throw new HttpError(
      400,
      'Reading and Listening sessions run through the dedicated Past-Paper Bank wizard.',
      'USE_RL_WIZARD'
    );
  }

  const label = preset?.label ?? meta.label;
  const bullets = (input.bullets || []).map((b) => b.trim()).filter(Boolean);
  const hasImage = Boolean(input.stimulusImageBase64 && input.stimulusImageMime);

  if (inputMode === 'PHOTO_STIMULUS' && !hasImage) {
    throw new HttpError(400, 'Please upload the photograph first.', 'PHOTO_REQUIRED');
  }
  if (inputMode === 'TEXT_AND_BULLETS' && !input.questionText?.trim() && !hasImage) {
    throw new HttpError(
      400,
      'Please enter the exam question or upload a screenshot of the printed question.',
      'QUESTION_REQUIRED'
    );
  }
  if (inputMode === 'TEXT_AND_BULLETS' && !hasImage && bullets.length === 0) {
    throw new HttpError(
      400,
      'Please add at least one bullet point, or upload a screenshot of the printed question.',
      'BULLETS_REQUIRED'
    );
  }

  let imageBuffer: Buffer | null = null;
  let imageMime: string | null = null;
  let stimulusKind: string | null = null;

  if (hasImage && input.stimulusImageBase64 && input.stimulusImageMime) {
    const cleanB64 = input.stimulusImageBase64.replace(/^data:[^;]+;base64,/, '');
    imageBuffer = Buffer.from(cleanB64, 'base64');
    if (imageBuffer.byteLength > 10 * 1024 * 1024) {
      throw new HttpError(413, 'Uploaded image/PDF exceeds 10 MB limit.', 'IMAGE_TOO_LARGE');
    }
    imageMime = input.stimulusImageMime;
    stimulusKind =
      input.stimulusKind ||
      (inputMode === 'PHOTO_STIMULUS' ? 'PHOTO' : 'QUESTION_SHOT');
  }

  const autoTitle =
    input.title?.trim() ||
    (input.questionText?.trim()
      ? `${label}: ${input.questionText.trim().slice(0, 60)}`
      : `${label} (${todayUtcDay()})`);

  const created = await prisma.coTeacherTask.create({
    data: {
      shareCode: generateShareCode(),
      ownerId,
      createdByRole,
      presetId: preset?.id ?? null,
      presetSlug: preset?.slug ?? null,
      exerciseType,
      title: autoTitle,
      rubric:
        input.rubric?.trim() ||
        preset?.defaultRubric ||
        (inputMode === 'PHOTO_STIMULUS'
          ? 'Look closely at this photograph. Describe what you see.'
          : null),
      questionText: inputMode === 'PHOTO_STIMULUS' ? null : input.questionText?.trim() || null,
      introLine: inputMode === 'PHOTO_STIMULUS' ? null : input.introLine?.trim() || null,
      bullets: bullets.length > 0 ? bullets : undefined,
      wordTarget: input.wordTarget?.trim() || null,
      customExtract: allowTeacherFields ? input.customExtract?.trim() || null : null,
      stimulusImageBytes: imageBuffer ? new Uint8Array(imageBuffer) : null,
      stimulusImageMime: imageMime,
      stimulusKind,
      dailyMessageLimitOverride: null,
      telegramTargetIds:
        allowTeacherFields && input.telegramTargetIds && input.telegramTargetIds.length > 0
          ? input.telegramTargetIds
          : undefined,
      isPublished
    },
    include: { owner: { select: { name: true } }, preset: true }
  });

  return toTaskView(created, true, allowTeacherFields);
}

function assertWritingCoTeacherEnabled(user: User, cfg: CoTeacherAdminConfigView): void {
  if (user.role === 'ADMIN') return;
  if (!cfg.isEnabled) {
    throw new HttpError(403, 'EdumenAI Co-Teacher is currently disabled.', 'CO_TEACHER_DISABLED');
  }
  if (!cfg.enableWriting) {
    throw new HttpError(
      403,
      'Writing Co-Teacher is currently disabled by the administrator.',
      'WRITING_DISABLED'
    );
  }
}

export async function createCoTeacherTask(
  user: User,
  input: CreateCoTeacherTaskInput
): Promise<CoTeacherTaskView> {
  const cfg = await getCoTeacherAdminConfig();
  assertWritingCoTeacherEnabled(user, cfg);
  if (user.role === 'STUDENT' && !cfg.allowStudentSelfSetup) {
    throw new HttpError(
      403,
      'Self-setup sessions are disabled. Please open a task shared by your teacher.',
      'SELF_SETUP_DISABLED'
    );
  }

  return persistCoTeacherTask({
    ownerId: user.id,
    createdByRole: user.role,
    isPublished: user.role === 'STUDENT' ? false : Boolean(input.isPublished),
    allowTeacherFields: user.role !== 'STUDENT',
    input
  });
}

export async function createAdminPlatformTask(
  actorUser: User | null,
  input: CreateCoTeacherTaskInput
): Promise<CoTeacherTaskView> {
  return persistCoTeacherTask({
    ownerId: actorUser?.id ?? null,
    createdByRole: 'ADMIN',
    isPublished: true,
    allowTeacherFields: true,
    input
  });
}

async function assertCanAccessCoTeacherTask(
  user: User,
  task: Pick<CoTeacherTask, 'ownerId' | 'createdByRole' | 'isPublished'>
): Promise<void> {
  if (user.role === 'ADMIN') return;
  if (task.ownerId === user.id) return;
  if (task.createdByRole === 'ADMIN' && task.isPublished) return;
  if (task.createdByRole === 'INSTRUCTOR' && task.isPublished && task.ownerId) {
    const enrolled = await prisma.studentInstructor.findFirst({
      where: {
        studentId: user.id,
        instructorId: task.ownerId,
        status: 'APPROVED'
      },
      select: { id: true }
    });
    if (enrolled) return;
  }
  throw new HttpError(403, 'You do not have access to this Co-Teacher task.', 'FORBIDDEN');
}

export async function getCoTeacherTaskAudioAsset(
  user: User,
  shareCode: string
): Promise<{ id: string }> {
  const cfg = await getCoTeacherAdminConfig();
  assertWritingCoTeacherEnabled(user, cfg);
  const task = await prisma.coTeacherTask.findUnique({
    where: { shareCode },
    select: {
      isActive: true,
      audioAssetId: true,
      ownerId: true,
      createdByRole: true,
      isPublished: true
    }
  });
  if (!task || !task.isActive || !task.audioAssetId) {
    throw new HttpError(404, 'Audio recording not found for this task.', 'AUDIO_NOT_FOUND');
  }
  await assertCanAccessCoTeacherTask(user, task);
  return { id: task.audioAssetId };
}

export async function getCoTeacherTaskByShareCode(
  user: User,
  shareCode: string
): Promise<CoTeacherTaskView> {
  const cfg = await getCoTeacherAdminConfig();
  assertWritingCoTeacherEnabled(user, cfg);
  const task = await prisma.coTeacherTask.findUnique({
    where: { shareCode },
    include: { owner: { select: { name: true } }, preset: true }
  });
  if (!task || !task.isActive) {
    throw new HttpError(404, 'Co-Teacher task not found or inactive.', 'TASK_NOT_FOUND');
  }
  await assertCanAccessCoTeacherTask(user, task);
  return toTaskView(task, true, user.role !== 'STUDENT');
}

const TASK_LIST_SELECT = {
  id: true,
  shareCode: true,
  ownerId: true,
  createdByRole: true,
  presetId: true,
  presetSlug: true,
  exerciseType: true,
  title: true,
  rubric: true,
  questionText: true,
  introLine: true,
  bullets: true,
  wordTarget: true,
  customExtract: true,
  stimulusImageMime: true,
  stimulusKind: true,
  audioAssetId: true,
  audioTranscript: true,
  dailyMessageLimitOverride: true,
  telegramTargetIds: true,
  isPublished: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: { name: true } },
  preset: true
} as const;

export async function listStudentAvailableTasks(user: User): Promise<CoTeacherTaskView[]> {
  if (user.role !== 'ADMIN') {
    const cfg = await getCoTeacherAdminConfig();
    if (!cfg.isEnabled || !cfg.enableWriting) {
      return [];
    }
  }
  const instructorIds =
    user.role === 'STUDENT'
      ? (
          await prisma.studentInstructor.findMany({
            where: { studentId: user.id, status: 'APPROVED' },
            select: { instructorId: true }
          })
        ).map((e) => e.instructorId)
      : [];

  const tasks = await prisma.coTeacherTask.findMany({
    where: {
      isActive: true,
      OR: [
        { createdByRole: 'ADMIN', isPublished: true },
        ...(user.role === 'STUDENT' && instructorIds.length > 0
          ? [
              {
                ownerId: { in: instructorIds },
                createdByRole: 'INSTRUCTOR' as const,
                isPublished: true
              }
            ]
          : [])
      ]
    },
    orderBy: { createdAt: 'desc' },
    take: 30,
    select: TASK_LIST_SELECT
  });

  return tasks.map((t) => toTaskView(t, false, false));
}

export async function listAdminPlatformTasks(): Promise<CoTeacherTaskView[]> {
  const tasks = await prisma.coTeacherTask.findMany({
    where: { createdByRole: 'ADMIN', isPublished: true, isActive: true },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      ...TASK_LIST_SELECT,
      _count: { select: { sessions: true } }
    }
  });
  return tasks.map((t) => toTaskView(t, false, true));
}

export async function listInstructorCoTeacherTasks(user: User): Promise<CoTeacherTaskView[]> {
  const where: Prisma.CoTeacherTaskWhereInput =
    user.role === 'ADMIN'
      ? { createdByRole: { in: ['INSTRUCTOR', 'ADMIN'] }, isActive: true }
      : { ownerId: user.id, createdByRole: 'INSTRUCTOR', isActive: true };

  const tasks = await prisma.coTeacherTask.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 60,
    select: {
      ...TASK_LIST_SELECT,
      _count: { select: { sessions: true } }
    }
  });
  return tasks.map((t) => toTaskView(t, false, true));
}

export async function deleteCoTeacherTask(user: User, taskId: string): Promise<void> {
  const task = await prisma.coTeacherTask.findUnique({
    where: { id: taskId },
    select: { id: true, ownerId: true }
  });
  if (!task) {
    throw new HttpError(404, 'Co-Teacher task not found.', 'TASK_NOT_FOUND');
  }
  if (user.role !== 'ADMIN' && task.ownerId !== user.id) {
    throw new HttpError(403, 'You do not have permission to delete this task.', 'FORBIDDEN');
  }
  await prisma.coTeacherTask.update({
    where: { id: taskId },
    data: { isActive: false }
  });
}

export async function deleteAdminPlatformTask(taskId: string): Promise<void> {
  const task = await prisma.coTeacherTask.findUnique({
    where: { id: taskId },
    select: { id: true, createdByRole: true }
  });
  if (!task) {
    throw new HttpError(404, 'Co-Teacher task not found.', 'TASK_NOT_FOUND');
  }
  if (task.createdByRole !== 'ADMIN') {
    throw new HttpError(403, 'Only platform tasks can be archived here.', 'FORBIDDEN');
  }
  await prisma.coTeacherTask.update({
    where: { id: taskId },
    data: { isActive: false }
  });
}

// ============================================================================
// SESSIONS (Start / Resume / Get / List)
// ============================================================================

async function buildSessionDetail(
  session: CoTeacherSession & {
    task: TaskRowForView | null;
    messages: CoTeacherMessage[];
  },
  viewerRole: User['role'],
  resumed: boolean,
  includeImageDataUrl = true
): Promise<CoTeacherSessionDetailView> {
  if (!session.task) {
    throw new HttpError(404, 'Co-Teacher task not found for this session.', 'TASK_NOT_FOUND');
  }
  const summary = toSessionSummaryView(session);
  const visibleMessages = session.messages
    .filter((m) => m.origin !== 'SYSTEM_OPENING' && m.origin !== 'SYSTEM_FINISH')
    .map(toMessageView);

  const canSendMessage = session.status === 'ACTIVE';
  const includeTeacherReport = viewerRole === 'INSTRUCTOR' || viewerRole === 'ADMIN';

  return {
    ...summary,
    task: toTaskView(session.task, includeImageDataUrl, includeTeacherReport),
    rlQuestion: null,
    rlInitialAnswer: null,
    rlInitialMark: null,
    rlTargetWord: null,
    rlStudentNote: null,
    messages: visibleMessages,
    studentSummary: session.studentSummary,
    ...(includeTeacherReport
      ? {
          teacherReportRaw: session.teacherReportRaw,
          teacherReportParsed:
            (session.teacherReportParsed as CoTeacherTeacherReportParsed | null) ?? null
        }
      : {}),
    canSendMessage,
    remainingMessages: null,
    resumed
  };
}

export async function startOrResumeCoTeacherSession(
  user: User,
  input: StartCoTeacherSessionInput
): Promise<CoTeacherSessionDetailView> {
  const cfg = await getCoTeacherAdminConfig();
  if (!cfg.isEnabled && user.role !== 'ADMIN') {
    throw new HttpError(403, 'EdumenAI Co-Teacher is currently disabled.', 'CO_TEACHER_DISABLED');
  }
  if (!cfg.enableWriting && user.role !== 'ADMIN') {
    throw new HttpError(403, 'Writing Co-Teacher is currently disabled.', 'WRITING_DISABLED');
  }

  const task = input.taskId
    ? await prisma.coTeacherTask.findUnique({
        where: { id: input.taskId },
        include: { owner: { select: { name: true } }, preset: true }
      })
    : input.shareCode
      ? await prisma.coTeacherTask.findUnique({
          where: { shareCode: input.shareCode },
          include: { owner: { select: { name: true } }, preset: true }
        })
      : null;

  if (!task || !task.isActive) {
    throw new HttpError(404, 'Co-Teacher task not found.', 'TASK_NOT_FOUND');
  }

  await assertCanAccessCoTeacherTask(user, task);

  const isPreview = Boolean(input.isPreview && (user.role === 'INSTRUCTOR' || user.role === 'ADMIN'));
  const sessionDay = todayUtcDay();

  // Check existing sessions for today (unless preview)
  if (!isPreview) {
    const todaysSessions = await prisma.coTeacherSession.findMany({
      where: {
        studentId: user.id,
        taskId: task.id,
        sessionDay,
        isPreview: false
      },
      orderBy: { createdAt: 'desc' },
      include: {
        messages: { orderBy: { createdAt: 'asc' } }
      }
    });

    const terminatedToday = todaysSessions.find((s) => s.status === 'TERMINATED_CONDUCT');
    if (terminatedToday) {
      throw new HttpError(
        403,
        'This session was closed by your teacher platform today. Please speak to your teacher.',
        'SESSION_TERMINATED_TODAY'
      );
    }

    const activeToday = todaysSessions.find((s) => s.status === 'ACTIVE');
    if (activeToday) {
      return buildSessionDetail({ ...activeToday, task }, user.role, true, true);
    }
  }

  const instructorId = isPreview
    ? user.id
    : await resolveInstructorIdForStudent(user, task.ownerId, task.createdByRole);

  await checkCreditEligibility(user, instructorId);

  const studentName = user.name?.trim() || user.email?.split('@')[0] || 'Student';
  const studentFirst = studentName.split(/\s+/)[0] || 'Student';
  const studentClass = user.className?.trim() || 'General';
  const teacherName = task.owner?.name?.trim() || 'your teacher';

  const openingUserText = buildOpeningUserPrompt({
    exerciseType: task.exerciseType,
    stimulusKind: task.stimulusKind,
    presetInputMode: task.preset?.inputMode ?? null,
    openingPromptOverride: task.preset?.openingPromptOverride ?? null,
    hasAudioTranscript: Boolean(task.audioTranscript?.trim()),
    forbidDescribingImage: task.preset ? task.preset.forbidDescribingImage : true
  });

  const { staticSystemPrompt, dynamicSystemContext } = buildCoTeacherSystemPrompt({
    templateOverride: cfg.systemPromptCore,
    exerciseModuleOverride: cfg.writingModuleOverrides?.[task.exerciseType] ?? null,
    presetSystemPromptOverride: task.preset?.systemPromptOverride ?? null,
    presetLabel: task.preset?.label ?? null,
    presetMarks: task.preset ? task.preset.marks : undefined,
    presetWordsRange: task.preset ? task.preset.wordsRange : undefined,
    presetInputMode: task.preset?.inputMode ?? null,
    forbidDescribingImage: task.preset?.forbidDescribingImage,
    audioTranscript: task.audioTranscript,
    teacherName,
    studentFirst,
    studentFull: studentName,
    studentClass,
    exerciseType: task.exerciseType,
    rubric: task.rubric,
    questionText: task.questionText,
    introLine: task.introLine,
    bullets: normalizeStringArray(task.bullets),
    wordTarget: task.wordTarget
  });

  const stimulusFile = buildStimulusFilePayload(task);
  const openingTurn: AiChatTurn = {
    role: 'user',
    content: openingUserText,
    ...(stimulusFile ? { files: [stimulusFile] } : {})
  };

  const routeOverride = resolveRouteOverride(
    task.preset?.providerOverride,
    task.preset?.modelOverride
  );

  // Invoke AI BEFORE creating DB session rows to prevent orphan sessions on provider failure
  const aiResult = await invokeAiModel({
    taskType: 'co_teacher',
    operationName: 'CoTeacherOpening',
    systemPrompt: staticSystemPrompt,
    dynamicSystemContext,
    messages: [openingTurn],
    temperature: 0.4,
    maxOutputTokens: 900,
    routeOverride,
    usePromptCache: cfg.usePromptCache
  });

  const cleanGreeting = aiResult.text
    .replace(/\[\[EDUMENAI_END\]\]/g, '')
    .replace(/\[\[EDUMENAI_WB\]\]/g, '')
    .trim();

  let creditsCharged = 0;
  let estimatedCostUsd = 0;
  const deduction = await deductCreditsForAiUsage({
    studentUser: user,
    instructorId,
    provider: aiResult.provider,
    model: aiResult.model,
    promptTokens: aiResult.usage.promptTokens,
    completionTokens: aiResult.usage.completionTokens,
    tokensUsed: aiResult.usage.totalTokens,
    operation: 'co_teacher_turn'
  }).catch((err) => {
    logger.warn({ err }, '[CoTeacher] Credit deduction failed on opening');
    return null;
  });
  if (deduction) {
    creditsCharged = deduction.creditsDeducted;
    estimatedCostUsd = deduction.estimatedCostUsd ?? 0;
  }

  const createdResult = await prisma.$transaction(async (tx) => {
    const session = await tx.coTeacherSession.create({
      data: {
        taskId: task.id,
        studentId: user.id,
        instructorId,
        studentName,
        studentClass,
        sessionDay,
        isPreview,
        status: 'ACTIVE',
        studentMessageCount: 0,
        dailyLimitSnapshot: null,
        offeredExtractIds: [],
        provider: aiResult.provider,
        model: aiResult.model,
        totalInputTokens: aiResult.usage.promptTokens ?? 0,
        totalOutputTokens: aiResult.usage.completionTokens ?? 0,
        totalCacheReadTokens: aiResult.usage.cacheReadTokens ?? 0,
        totalCacheWriteTokens: aiResult.usage.cacheWriteTokens ?? 0,
        estimatedCostUsd,
        creditsCharged
      }
    });
    const openingMsg = await tx.coTeacherMessage.create({
      data: {
        sessionId: session.id,
        role: 'user',
        origin: 'SYSTEM_OPENING',
        content: openingUserText,
        modelContent: openingUserText
      }
    });
    const greetingMsg = await tx.coTeacherMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        origin: 'TYPED',
        content: cleanGreeting,
        promptTokens: aiResult.usage.promptTokens,
        completionTokens: aiResult.usage.completionTokens,
        cacheReadTokens: aiResult.usage.cacheReadTokens ?? null,
        cacheWriteTokens: aiResult.usage.cacheWriteTokens ?? null,
        latencyMs: aiResult.latencyMs
      }
    });
    return { session, messages: [openingMsg, greetingMsg] };
  });

  return buildSessionDetail(
    { ...createdResult.session, task, messages: createdResult.messages },
    user.role,
    false,
    true
  );
}

export async function getCoTeacherSessionById(
  user: User,
  sessionId: string,
  options?: { includeStimulusImage?: boolean }
): Promise<CoTeacherSessionDetailView> {
  const includeImage = options?.includeStimulusImage !== false;
  // When the stimulus image is not needed (chat turns), never load the up-to-10 MB blob from PostgreSQL.
  const session = includeImage
    ? await prisma.coTeacherSession.findUnique({
        where: { id: sessionId },
        include: {
          task: { include: { owner: { select: { name: true } }, preset: true } },
          paperQuestion: { include: { paper: true } },
          messages: { orderBy: { createdAt: 'asc' } }
        }
      })
    : await prisma.coTeacherSession.findUnique({
        where: { id: sessionId },
        include: {
          task: { select: TASK_LIST_SELECT },
          paperQuestion: { include: { paper: true } },
          messages: { orderBy: { createdAt: 'asc' } }
        }
      });
  if (!session) {
    throw new HttpError(404, 'Co-Teacher session not found.', 'SESSION_NOT_FOUND');
  }
  const canView =
    user.role === 'ADMIN' ||
    session.studentId === user.id ||
    session.instructorId === user.id ||
    session.task?.ownerId === user.id;
  if (!canView) {
    throw new HttpError(403, 'You do not have access to this session.', 'FORBIDDEN');
  }
  if (session.sessionMode === 'RL_QUESTION' && session.paperQuestion) {
    const isStaff = user.role === 'ADMIN' || user.role === 'INSTRUCTOR';
    return buildRLSessionDetailView(
      session,
      session.paperQuestion,
      session.paperQuestion.paper,
      session.messages,
      isStaff,
      false
    );
  }
  if (!session.task) {
    throw new HttpError(404, 'Co-Teacher task not found for this session.', 'TASK_NOT_FOUND');
  }
  return buildSessionDetail({ ...session, task: session.task }, user.role, false, includeImage);
}

export async function listStudentCoTeacherSessions(
  user: User
): Promise<CoTeacherSessionSummaryView[]> {
  try {
    const rows = await prisma.coTeacherSession.findMany({
      where: { studentId: user.id, isPreview: false },
      orderBy: { updatedAt: 'desc' },
      take: 40,
      include: {
        task: { select: { shareCode: true, title: true, exerciseType: true } },
        paperQuestion: { select: { num: true, paper: { select: { skill: true, series: true } } } }
      }
    });
    return rows.map(toSessionSummaryView);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'P2021' || code === 'P2022') return [];
    throw err;
  }
}

export async function listInstructorCoTeacherSessions(
  user: User,
  filters?: { classification?: string; flaggedOnly?: boolean }
): Promise<CoTeacherSessionSummaryView[]> {
  const andConditions: Prisma.CoTeacherSessionWhereInput[] = [{ isPreview: false }];

  if (user.role !== 'ADMIN') {
    andConditions.push({
      OR: [{ instructorId: user.id }, { task: { ownerId: user.id } }]
    });
  }

  if (
    filters?.classification &&
    ['EXCELLENT', 'AVERAGE', 'NEEDS_SUPPORT'].includes(filters.classification)
  ) {
    andConditions.push({ classification: filters.classification as CoTeacherClassification });
  }

  if (filters?.flaggedOnly) {
    andConditions.push({
      OR: [
        { wellbeingFlagged: true },
        { conductCount: { gt: 0 } },
        { rlNeedsMarkReview: true }
      ]
    });
  }

  const rows = await prisma.coTeacherSession.findMany({
    where: { AND: andConditions },
    orderBy: { updatedAt: 'desc' },
    take: 100,
    include: {
      task: { select: { shareCode: true, title: true, exerciseType: true } },
      paperQuestion: { select: { num: true, paper: { select: { skill: true, series: true } } } }
    }
  });
  return rows.map(toSessionSummaryView);
}

// ============================================================================
// SEND MESSAGE (Safety + Grounded Bank + Prompt Caching + Quota + Auto-Finish)
// ============================================================================

export async function sendCoTeacherMessage(
  user: User,
  sessionId: string,
  input: SendCoTeacherMessageInput
): Promise<{
  session: CoTeacherSessionDetailView;
  autoFinished: boolean;
}> {
  return withSessionLock(sessionId, () => sendCoTeacherMessageUnlocked(user, sessionId, input));
}

async function sendCoTeacherMessageUnlocked(
  user: User,
  sessionId: string,
  input: SendCoTeacherMessageInput
): Promise<{
  session: CoTeacherSessionDetailView;
  autoFinished: boolean;
}> {
  const cfg = await getCoTeacherAdminConfig();
  const session = await prisma.coTeacherSession.findUnique({
    where: { id: sessionId },
    include: {
      task: { include: { owner: { select: { name: true } }, preset: true } },
      messages: { orderBy: { createdAt: 'asc' } }
    }
  });
  if (!session) {
    throw new HttpError(404, 'Co-Teacher session not found.', 'SESSION_NOT_FOUND');
  }
  if (session.studentId !== user.id) {
    throw new HttpError(403, 'Only the session owner can send messages.', 'FORBIDDEN');
  }
  if (session.status !== 'ACTIVE') {
    throw new HttpError(400, 'This session is already closed.', 'SESSION_CLOSED');
  }
  if (user.role !== 'ADMIN' && !cfg.isEnabled) {
    throw new HttpError(403, 'EdumenAI Co-Teacher is currently disabled.', 'CO_TEACHER_DISABLED');
  }
  if (session.sessionMode === 'RL_QUESTION') {
    const updatedSession = await sendRLMessage(user, cfg, session, input);
    return { session: updatedSession, autoFinished: false };
  }
  assertWritingCoTeacherEnabled(user, cfg);
  if (!session.task) {
    throw new HttpError(404, 'Co-Teacher task not found for this session.', 'TASK_NOT_FOUND');
  }

  const text = input.content.trim();
  const harmTerms = matchedWellbeing(text);
  const harm = harmTerms.length > 0;
  const distressTerms = matchedDistress(text);
  const wordsPresent = distressTerms.length > 0;
  const taskSensitive = isTaskSensitiveTopic({
    questionText: session.task.questionText,
    introLine: session.task.introLine,
    bullets: normalizeStringArray(session.task.bullets)
  });
  const upset = wordsPresent && !taskSensitive && input.origin !== 'HANDWRITING_SCAN';
  const isDistressTurn = harm || upset;

  const studentFirst = session.studentName.split(/\s+/)[0] || 'Student';
  const taskTargetIds = normalizeStringArray(session.task.telegramTargetIds);
  const meta = CO_TEACHER_EXERCISE_META[session.task.exerciseType];

  // Tier 1 Wellbeing: immediate alert, never ends session
  let wellbeingFlagged = session.wellbeingFlagged;
  let wellbeingNote = session.wellbeingNote;
  if (harm) {
    wellbeingFlagged = true;
    if (!wellbeingNote) wellbeingNote = buildWellbeingSummaryLine(text, harmTerms);
    if (!session.isPreview) {
      const alertHtml =
        `💛 <b>EdumenAI CO-TEACHER - Wellbeing alert</b>\n` +
        `${escapeTelegramHtml(cfg.subjectLabel)}\n` +
        `Student: ${escapeTelegramHtml(session.studentName)} · Class: ${escapeTelegramHtml(session.studentClass || 'General')}\n` +
        `This student may have signalled distress during a writing session. Please check on this student in person.\n` +
        `What they said, in their own words:\n${quoteTelegramEvidence(text)}\n` +
        `Time: ${escapeTelegramHtml(nowStamp())}`;
      await sendAlertToTeacherChannels({
        instructorId: session.instructorId,
        taskTargetIds,
        telegramHtml: alertHtml,
        notification: {
          type: 'CO_TEACHER_WELLBEING_ALERT',
          title: `Wellbeing alert: ${session.studentName}`,
          body: wellbeingNote,
          link: '/instructor/co-teacher',
          metadata: { sessionId: session.id, terms: harmTerms }
        }
      });
    }
  }

  // Track Tier 2 distress words for report audit
  const mergedDistressWords = Array.from(
    new Set([...normalizeStringArray(session.distressWords), ...distressTerms])
  );

  // Instant deterministic profanity termination (only if not a distress turn)
  const profanityTerms = !isDistressTurn ? matchedProfanity(text) : [];
  if (profanityTerms.length > 0) {
    const closeMsg = `This message is not appropriate for our learning environment, ${studentFirst}. Your teacher has been notified so they can follow up with you. This session is now closed.`;
    await prisma.$transaction([
      prisma.coTeacherMessage.create({
        data: {
          sessionId: session.id,
          role: 'user',
          origin: input.origin,
          content: text,
          modelContent: text,
          rawTranscription: input.rawTranscription ?? null,
          pageType: input.pageType ?? null,
          safetyFlags: { profanityTerms }
        }
      }),
      prisma.coTeacherMessage.create({
        data: {
          sessionId: session.id,
          role: 'assistant',
          origin: 'TYPED',
          content: closeMsg
        }
      }),
      prisma.coTeacherSession.update({
        where: { id: session.id },
        data: {
          status: 'TERMINATED_CONDUCT',
          conductCount: { increment: 1 },
          conductAlerted: true,
          finishedAt: new Date()
        }
      })
    ]);

    if (!session.isPreview) {
      void dispatchConductIncident(
        { ...session, task: session.task },
        cfg,
        'An inappropriate message was sent.',
        text,
        profanityTerms
      ).catch((err: unknown) => {
        logger.warn({ err, sessionId: session.id }, '[CoTeacher] Conduct incident dispatch failed');
      });
    }

    const updated = await getCoTeacherSessionById(user, session.id, {
      includeStimulusImage: false
    });
    return { session: updated, autoFinished: false };
  }

  await checkCreditEligibility(user, session.instructorId);

  // Prepare model payload (no legacy 10-message budget notes)
  const modelPayload =
    input.origin === 'HANDWRITING_SCAN'
      ? `[CHECKED TRANSCRIPTION of my handwritten answer. I have read it against my paper and it matches, mistakes included.]\n\n${text}`
      : text;

  const nextCount = session.studentMessageCount + 1;

  const { staticSystemPrompt, dynamicSystemContext } = buildCoTeacherSystemPrompt({
    templateOverride: cfg.systemPromptCore,
    exerciseModuleOverride: cfg.writingModuleOverrides?.[session.task.exerciseType] ?? null,
    presetSystemPromptOverride: session.task.preset?.systemPromptOverride ?? null,
    presetLabel: session.task.preset?.label ?? null,
    presetMarks: session.task.preset ? session.task.preset.marks : undefined,
    presetWordsRange: session.task.preset ? session.task.preset.wordsRange : undefined,
    presetInputMode: session.task.preset?.inputMode ?? null,
    forbidDescribingImage: session.task.preset?.forbidDescribingImage,
    audioTranscript: session.task.audioTranscript,
    teacherName: session.task.owner?.name?.trim() || 'your teacher',
    studentFirst,
    studentFull: session.studentName,
    studentClass: session.studentClass || 'General',
    exerciseType: session.task.exerciseType,
    rubric: session.task.rubric,
    questionText: session.task.questionText,
    introLine: session.task.introLine,
    bullets: normalizeStringArray(session.task.bullets),
    wordTarget: session.task.wordTarget
  });

  const alreadyOffered = normalizeStringArray(session.offeredExtractIds);
  const grounded = await retrieveGroundedExtractsBlock({
    exerciseType: session.task.exerciseType,
    questionText: session.task.questionText,
    bullets: normalizeStringArray(session.task.bullets),
    customExtract: session.task.customExtract,
    lastStudentMessage: text,
    alreadyOfferedIds: alreadyOffered
  });

  const combinedDynamicContext = [dynamicSystemContext, grounded.block.trim()]
    .filter(Boolean)
    .join('\n\n');

  const turns = buildConversationTurns(
    session.task,
    session.messages,
    clampText(modelPayload, MAX_WRITING_TURN_CHARS)
  );
  const routeOverride = resolveRouteOverride(
    session.task.preset?.providerOverride,
    session.task.preset?.modelOverride
  );

  let aiResult = await invokeAiModel({
    taskType: 'co_teacher',
    operationName: 'CoTeacherTurn',
    systemPrompt: staticSystemPrompt,
    dynamicSystemContext: combinedDynamicContext,
    messages: turns,
    temperature: 0.4,
    maxOutputTokens: 900,
    routeOverride,
    usePromptCache: cfg.usePromptCache
  });

  let totalPromptTok = aiResult.usage.promptTokens ?? 0;
  let totalCompletionTok = aiResult.usage.completionTokens ?? 0;
  let totalCacheReadTok = aiResult.usage.cacheReadTokens ?? 0;
  let totalCacheWriteTok = aiResult.usage.cacheWriteTokens ?? 0;
  let totalLatencyMs = aiResult.latencyMs;

  let loopGuard = sanitizeAssistantReply(aiResult.text);
  if (loopGuard.hadRepetitionLoop) {
    logger.warn({ sessionId: session.id, model: aiResult.model }, '[CoTeacher] Repetition loop detected');
    if (loopGuard.reply.length < 40) {
      const retryRes = await invokeAiModel({
        taskType: 'co_teacher',
        operationName: 'CoTeacherTurnRetry',
        systemPrompt: staticSystemPrompt,
        dynamicSystemContext: combinedDynamicContext,
        messages: turns,
        temperature: 0.6,
        maxOutputTokens: 900,
        routeOverride,
        usePromptCache: cfg.usePromptCache
      });
      totalPromptTok += retryRes.usage.promptTokens ?? 0;
      totalCompletionTok += retryRes.usage.completionTokens ?? 0;
      totalCacheReadTok += retryRes.usage.cacheReadTokens ?? 0;
      totalCacheWriteTok += retryRes.usage.cacheWriteTokens ?? 0;
      totalLatencyMs += retryRes.latencyMs;
      const retryGuard = sanitizeAssistantReply(retryRes.text);
      if (retryGuard.reply && (!retryGuard.hadRepetitionLoop || retryGuard.reply.length >= 40)) {
        aiResult = retryRes;
        loopGuard = retryGuard;
      } else {
        loopGuard = {
          reply: `Let us take one small step at a time, ${studentFirst}. Which part of your writing would you like to improve next?`,
          hadRepetitionLoop: true
        };
      }
    }
  }

  const endedByModel = /\[\[EDUMENAI_END\]\]/.test(loopGuard.reply) && !isDistressTurn;
  const wbByModel = /\[\[EDUMENAI_WB\]\]/.test(loopGuard.reply);
  const cleanReply = loopGuard.reply
    .replace(/\[\[EDUMENAI_END\]\]/g, '')
    .replace(/\[\[EDUMENAI_WB\]\]/g, '')
    .trim();

  let distressAlerted = session.distressAlerted;
  if (wbByModel) {
    wellbeingFlagged = true;
    if (!wellbeingNote) wellbeingNote = buildWellbeingSummaryLine(text, distressTerms);
    if (!distressAlerted && !session.isPreview) {
      distressAlerted = true;
      const alertHtml =
        `💛 <b>EdumenAI CO-TEACHER - Wellbeing note</b>\n` +
        `${escapeTelegramHtml(cfg.subjectLabel)}\n` +
        `Student: ${escapeTelegramHtml(session.studentName)} · Class: ${escapeTelegramHtml(session.studentClass || 'General')}\n` +
        `This student mentioned something upsetting during a writing session. It was not misconduct. Please check on them in person.\n` +
        `What they said, in their own words:\n${quoteTelegramEvidence(text)}\n` +
        `Time: ${escapeTelegramHtml(nowStamp())}`;
      await sendAlertToTeacherChannels({
        instructorId: session.instructorId,
        taskTargetIds,
        telegramHtml: alertHtml,
        notification: {
          type: 'CO_TEACHER_WELLBEING_ALERT',
          title: `Wellbeing note: ${session.studentName}`,
          body: wellbeingNote,
          link: '/instructor/co-teacher',
          metadata: { sessionId: session.id, modelFlagged: true }
        }
      });
    }
  }

  let creditsCharged = 0;
  let estimatedCostUsd = 0;
  const deduction = await deductCreditsForAiUsage({
    studentUser: user,
    instructorId: session.instructorId,
    provider: aiResult.provider,
    model: aiResult.model,
    promptTokens: totalPromptTok,
    completionTokens: totalCompletionTok,
    tokensUsed: totalPromptTok + totalCompletionTok,
    operation: 'co_teacher_turn'
  }).catch((err) => {
    logger.warn({ err }, '[CoTeacher] Credit deduction failed on turn');
    return null;
  });
  if (deduction) {
    creditsCharged = deduction.creditsDeducted;
    estimatedCostUsd = deduction.estimatedCostUsd ?? 0;
  }

  const updatedOffered = [...alreadyOffered, ...grounded.newlyOfferedIds];

  await prisma.$transaction([
    prisma.coTeacherMessage.create({
      data: {
        sessionId: session.id,
        role: 'user',
        origin: input.origin,
        content: text,
        modelContent: modelPayload,
        rawTranscription: input.rawTranscription ?? null,
        pageType: input.pageType ?? null,
        safetyFlags:
          harm || upset || wbByModel || endedByModel
            ? { harm, upset, wbByModel, endedByModel }
            : undefined
      }
    }),
    prisma.coTeacherMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        origin: 'TYPED',
        content: cleanReply,
        promptTokens: totalPromptTok,
        completionTokens: totalCompletionTok,
        cacheReadTokens: totalCacheReadTok || null,
        cacheWriteTokens: totalCacheWriteTok || null,
        latencyMs: totalLatencyMs
      }
    }),
    prisma.coTeacherSession.update({
      where: { id: session.id },
      data: {
        studentMessageCount: nextCount,
        offeredExtractIds: updatedOffered,
        wellbeingFlagged,
        wellbeingNote,
        distressAlerted,
        distressSeen: session.distressSeen || wordsPresent,
        distressWords: mergedDistressWords,
        provider: aiResult.provider,
        model: aiResult.model,
        totalInputTokens: { increment: totalPromptTok },
        totalOutputTokens: { increment: totalCompletionTok },
        totalCacheReadTokens: { increment: totalCacheReadTok },
        totalCacheWriteTokens: { increment: totalCacheWriteTok },
        estimatedCostUsd: { increment: estimatedCostUsd },
        creditsCharged: { increment: creditsCharged },
        ...(endedByModel
          ? {
              status: 'TERMINATED_CONDUCT',
              conductCount: { increment: 1 },
              conductAlerted: true,
              finishedAt: new Date()
            }
          : {})
      }
    })
  ]);

  if (endedByModel && !session.isPreview) {
    void dispatchConductIncident(
      { ...session, task: session.task },
      cfg,
      `An inappropriate request ended this ${meta.label} session.`,
      text,
      null
    ).catch((err: unknown) => {
      logger.warn({ err, sessionId: session.id }, '[CoTeacher] Conduct incident dispatch failed');
    });
  }

  // Never re-send the (up to 10 MB) stimulus image back to the client on every chat turn.
  const updated = await getCoTeacherSessionById(user, session.id, {
    includeStimulusImage: false
  });
  return { session: updated, autoFinished: false };
}

async function dispatchConductIncident(
  session: CoTeacherSession & {
    task: CoTeacherTask & { owner?: { name: string | null } | null };
  },
  cfg: CoTeacherAdminConfigView,
  reasonLine: string,
  evidenceText: string,
  flaggedTerms: string[] | null
): Promise<void> {
  const meta = CO_TEACHER_EXERCISE_META[session.task.exerciseType];
  const allMessages = await prisma.coTeacherMessage.findMany({
    where: { sessionId: session.id },
    orderBy: { createdAt: 'asc' }
  });
  const studentFirst = session.studentName.split(/\s+/)[0] || 'Student';
  const taskTargetIds = normalizeStringArray(session.task.telegramTargetIds);

  const flaggedLine =
    flaggedTerms && flaggedTerms.length > 0
      ? `Flagged word(s): ${flaggedTerms.join(', ')}`
      : 'none matched, ended on the co-teacher judgement';

  const pdfBody =
    `Student: ${session.studentName}\n` +
    `Class: ${session.studentClass || 'General'}\n` +
    `Subject: ${cfg.subjectLabel}\n` +
    `Task: ${meta.label}\n` +
    `Time: ${nowStamp()}\n\n` +
    `CLASSIFICATION: SESSION TERMINATED FOR CONDUCT\n` +
    `Reason: ${reasonLine}\n` +
    `${flaggedLine}\n` +
    (session.wellbeingFlagged
      ? '\nWELLBEING: this student also signalled distress during the session. Please check on them in person before addressing conduct.\n'
      : '') +
    `\n----------------------------------------\nREPORTED MESSAGE, IN THE STUDENT'S OWN WORDS\n\n${evidenceText}\n\n` +
    `----------------------------------------\nFULL SESSION TRANSCRIPT\n\n${buildPlainTranscript(allMessages, studentFirst)}`;

  const pdfBuffer = await buildCoTeacherPdfBuffer(
    `Conduct incident report · ${meta.label}`,
    pdfBody
  ).catch(() => null);

  const alertHtml =
    `🚨 <b>EdumenAI CO-TEACHER - Conduct alert</b>\n` +
    `${escapeTelegramHtml(cfg.subjectLabel)}\n` +
    `Task: ${escapeTelegramHtml(meta.label)}\n` +
    `Student: ${escapeTelegramHtml(session.studentName)} · Class: ${escapeTelegramHtml(session.studentClass || 'General')}\n` +
    `${escapeTelegramHtml(reasonLine)}\n` +
    (flaggedTerms && flaggedTerms.length > 0
      ? `Flagged word(s): ${escapeTelegramHtml(flaggedTerms.join(', '))}\n`
      : '') +
    `Reported message:\n${quoteTelegramEvidence(evidenceText)}\n` +
    `The session was ended. Please follow up with this student.\n` +
    `Time: ${escapeTelegramHtml(nowStamp())}`;

  await sendAlertToTeacherChannels({
    instructorId: session.instructorId,
    taskTargetIds,
    telegramHtml: alertHtml,
    pdfBuffer,
    pdfFilename: `EdumenAI_INCIDENT_${safeFileName(session.studentName)}.pdf`,
    pdfCaption: `📄 <b>Incident report and full session transcript</b> for ${escapeTelegramHtml(session.studentName)}`,
    notification: {
      type: 'CO_TEACHER_CONDUCT_ALERT',
      title: `Conduct alert: ${session.studentName}`,
      body: `${reasonLine} (${meta.label})`,
      link: '/instructor/co-teacher',
      metadata: { sessionId: session.id, flaggedTerms }
    }
  });
}

// ============================================================================
// HANDWRITING TRANSCRIPTION (OCR + Mirror View + Fake Handwriting Detection)
// ============================================================================

export async function transcribeCoTeacherHandwriting(
  user: User,
  sessionId: string,
  files: AiFilePayload[]
): Promise<CoTeacherTranscribeResult> {
  if (files.length === 0) {
    throw new HttpError(400, 'Upload at least one photo or PDF page.', 'FILES_REQUIRED');
  }
  if (files.length > 8) {
    throw new HttpError(400, 'Maximum 8 pages per upload.', 'TOO_MANY_PAGES');
  }

  const cfg = await getCoTeacherAdminConfig();
  assertWritingCoTeacherEnabled(user, cfg);
  const session = await prisma.coTeacherSession.findUnique({
    where: { id: sessionId },
    include: { task: { include: { preset: true } } }
  });
  if (!session) {
    throw new HttpError(404, 'Co-Teacher session not found.', 'SESSION_NOT_FOUND');
  }
  if (session.studentId !== user.id) {
    throw new HttpError(403, 'Only the session owner can scan handwriting.', 'FORBIDDEN');
  }
  if (session.status !== 'ACTIVE') {
    throw new HttpError(400, 'This session is already closed.', 'SESSION_CLOSED');
  }
  if (session.sessionMode !== 'WRITING_TASK') {
    throw new HttpError(
      400,
      'Handwriting OCR is only available on Writing Co-Teacher sessions.',
      'OCR_NOT_SUPPORTED'
    );
  }
  if (session.task?.preset && !session.task.preset.enableHandwritingOcr) {
    throw new HttpError(
      400,
      'Handwriting upload is disabled for this exercise preset.',
      'OCR_DISABLED_FOR_PRESET'
    );
  }

  await checkCreditEligibility(user, session.instructorId);

  const isPdf = files[0].mimeType === 'application/pdf';
  const userPrompt = isPdf
    ? 'This PDF is one handwritten answer. Type it out exactly as it is written, as one continuous piece.'
    : files.length === 1
      ? 'Type out this handwritten answer exactly as it is written.'
      : `These ${files.length} pictures are consecutive pages of ONE handwritten answer, in order from page 1 to page ${files.length}. Type the whole thing out exactly as it is written, as one continuous piece, with no page markers.`;

  const systemPrompt =
    session.task?.preset?.ocrPromptOverride?.trim() ||
    cfg.transcriptionPrompt?.trim() ||
    getDefaultCoTeacherTranscriptionPrompt();

  const ocrRouteOverride =
    resolveRouteOverride(
      session.task?.preset?.ocrProviderOverride,
      session.task?.preset?.ocrModelOverride
    ) ?? resolveRouteOverride(cfg.ocrProviderOverride, cfg.ocrModelOverride);

  const aiResult = await invokeAiModel({
    taskType: 'vision',
    operationName: 'CoTeacherHandwritingOCR',
    systemPrompt,
    userPrompt,
    files,
    temperature: 0.0,
    maxOutputTokens: 2600,
    routeOverride: ocrRouteOverride,
    usePromptCache: cfg.usePromptCache
  });

  const deduction = await deductCreditsForAiUsage({
    studentUser: user,
    instructorId: session.instructorId,
    provider: aiResult.provider,
    model: aiResult.model,
    promptTokens: aiResult.usage.promptTokens,
    completionTokens: aiResult.usage.completionTokens,
    tokensUsed: aiResult.usage.totalTokens,
    operation: 'co_teacher_ocr'
  }).catch((err: unknown) => {
    logger.warn({ err, sessionId: session.id }, '[CoTeacher] Credit deduction failed on OCR');
    return null;
  });

  await prisma.coTeacherSession.update({
    where: { id: session.id },
    data: {
      totalInputTokens: { increment: aiResult.usage.promptTokens ?? 0 },
      totalOutputTokens: { increment: aiResult.usage.completionTokens ?? 0 },
      ...(deduction
        ? {
            estimatedCostUsd: { increment: deduction.estimatedCostUsd ?? 0 },
            creditsCharged: { increment: deduction.creditsDeducted }
          }
        : {})
    }
  });

  const raw = aiResult.text.trim();
  let pageType: CoTeacherTranscribeResult['pageType'] = 'HANDWRITING_ONLY';
  let marked = raw;
  const tagMatch = raw.match(
    /^[\s`*_>#-]*PAGE[_ ]TYPE\s*[:=]\s*[`*_]*\s*(HANDWRITING_ONLY|MIXED_PAGE|TYPED_ONLY|FAKE_HANDWRITING)[`*_]*/i
  );
  if (tagMatch) {
    pageType = tagMatch[1].toUpperCase() as CoTeacherTranscribeResult['pageType'];
    marked = raw.slice(raw.indexOf(tagMatch[0]) + tagMatch[0].length).replace(/^[\s`*_]+/, '').trim();
  }

  if (pageType === 'TYPED_ONLY') {
    return {
      pageType,
      markedText: '',
      cleanText: '',
      doubtCount: 0,
      rejectedReason:
        'That appears to be typed text rather than handwriting. Paste your typed draft directly into the reply box instead.'
    };
  }

  if (!marked) {
    return {
      pageType,
      markedText: '',
      cleanText: '',
      doubtCount: 0,
      rejectedReason:
        'No readable handwriting was detected in those pages. Try again in better light, or type your draft into the box.'
    };
  }

  marked = reflowTranscriptionLines(marked);
  const cleanText = cleanTranscriptionMarkers(marked);
  const doubtCount = countTranscriptionDoubts(marked);

  if (pageType === 'FAKE_HANDWRITING' && !session.isPreview) {
    const taskTargetIds = normalizeStringArray(session.task?.telegramTargetIds);
    const alertHtml =
      `⚠️ <b>SUSPECTED FONT-GENERATED HANDWRITING</b>\n\n` +
      `Student: ${escapeTelegramHtml(session.studentName)}\n` +
      `Class: ${escapeTelegramHtml(session.studentClass || 'General')}\n` +
      `Tool: EdumenAI CO-TEACHER\n\n` +
      `Uniform letter forms, no baseline drift and no pen-lift artefacts were detected.\n\n` +
      `<b>What was submitted:</b>\n${escapeTelegramHtml(cleanText.slice(0, 2000))}\n\n` +
      `The session continued normally. This note is for your review only.`;
    await sendAlertToTeacherChannels({
      instructorId: session.instructorId,
      taskTargetIds,
      telegramHtml: alertHtml,
      notification: {
        type: 'CO_TEACHER_CONDUCT_ALERT',
        title: `Suspected font-generated handwriting: ${session.studentName}`,
        body: 'Uniform letter forms detected during Co-Teacher handwriting scan.',
        link: '/instructor/co-teacher',
        metadata: { sessionId: session.id, pageType }
      }
    });
  }

  return {
    pageType,
    markedText: marked,
    cleanText,
    doubtCount,
    rejectedReason: null
  };
}

// ============================================================================
// FINISH SESSION (Dual Student/Teacher Summary + PDF + Telegram)
// ============================================================================

export async function finishCoTeacherSession(
  user: User,
  sessionId: string
): Promise<CoTeacherSessionDetailView> {
  return withSessionLock(sessionId, () => finishCoTeacherSessionUnlocked(user, sessionId));
}

async function deliverWritingSessionReport(params: {
  session: CoTeacherSession & { task: CoTeacherTask };
  cfg: CoTeacherAdminConfigView;
  parsedTeacher: CoTeacherTeacherReportParsed;
  teacherReportRaw: string;
  studentSummary: string;
  billingUser: User;
}): Promise<void> {
  const { session, cfg, parsedTeacher, teacherReportRaw, studentSummary, billingUser } = params;
  const meta = CO_TEACHER_EXERCISE_META[session.task.exerciseType];
  const dot =
    parsedTeacher.classification === 'EXCELLENT'
      ? '🟢'
      : parsedTeacher.classification === 'NEEDS_SUPPORT'
        ? '🔴'
        : '🟡';
  const line = '━━━━━━━━━━━━━━━━━━━━';
  const wellbeingBanner = session.wellbeingFlagged
    ? `💛 <b>WELLBEING: please check on this student in person.</b>\n${line}\n\n`
    : '';
  const reportHtml =
    `${wellbeingBanner}${dot} <b>CLASSIFICATION: ${parsedTeacher.classification.replace('_', ' ')}</b>\n${line}\n` +
    `🎓 <b>EdumenAI CO-TEACHER - Session Report</b>\n` +
    `${escapeTelegramHtml(cfg.subjectLabel)}\n` +
    `Task: ${escapeTelegramHtml(meta.label)}\n` +
    `Student: ${escapeTelegramHtml(session.studentName)} · Class: ${escapeTelegramHtml(session.studentClass || 'General')}\n` +
    `Conduct incidents: ${session.conductCount}\n` +
    `Time: ${escapeTelegramHtml(nowStamp())}\n${line}\n\n` +
    escapeTelegramHtml(teacherReportRaw);

  const teacherPdf = await generateSessionPdfBuffer(session.id, 'teacher').catch((err: unknown) => {
    logger.warn({ err, sessionId: session.id }, '[CoTeacher] Teacher PDF generation failed');
    return null;
  });
  const taskTargetIds = normalizeStringArray(session.task.telegramTargetIds);

  await sendAlertToTeacherChannels({
    instructorId: session.instructorId,
    taskTargetIds,
    telegramHtml: reportHtml,
    pdfBuffer: teacherPdf?.buffer ?? null,
    pdfFilename: teacherPdf?.filename,
    pdfCaption: `📄 <b>Full Co-Teacher session report</b> for ${escapeTelegramHtml(session.studentName)}`,
    notification: {
      type: 'CO_TEACHER_REPORT',
      title: `Co-Teacher report: ${session.studentName} (${parsedTeacher.classification.replace('_', ' ')})`,
      body: parsedTeacher.overallPerformance || `${meta.label} session completed.`,
      link: '/instructor/co-teacher',
      metadata: { sessionId: session.id, classification: parsedTeacher.classification }
    }
  });

  // Send student copy to student's Telegram if linked
  const studentTelegramId = billingUser.telegramId?.trim();
  if (studentTelegramId) {
    const studentPdf = await generateSessionPdfBuffer(session.id, 'student').catch((err: unknown) => {
      logger.warn({ err, sessionId: session.id }, '[CoTeacher] Student PDF generation failed');
      return null;
    });
    await sendTelegramMessage(
      studentTelegramId,
      `🎓 <b>EdumenAI CO-TEACHER - your writing summary</b>\n\n${escapeTelegramHtml(stripCoTeacherMarks(studentSummary).slice(0, 3500))}`,
      'HTML'
    ).catch((err: unknown) => {
      logger.warn({ err, sessionId: session.id }, '[CoTeacher] Student Telegram summary failed');
    });
    if (studentPdf) {
      await sendTelegramDocument(
        studentTelegramId,
        studentPdf.buffer,
        studentPdf.filename,
        '📄 Keep this copy of your work and feedback.'
      ).catch((err: unknown) => {
        logger.warn({ err, sessionId: session.id }, '[CoTeacher] Student Telegram PDF failed');
      });
    }
  }
}

async function finishCoTeacherSessionUnlocked(
  user: User,
  sessionId: string
): Promise<CoTeacherSessionDetailView> {
  const cfg = await getCoTeacherAdminConfig();
  const session = await prisma.coTeacherSession.findUnique({
    where: { id: sessionId },
    include: {
      student: true,
      task: { include: { owner: { select: { name: true } }, preset: true } },
      messages: { orderBy: { createdAt: 'asc' } }
    }
  });
  if (!session) {
    throw new HttpError(404, 'Co-Teacher session not found.', 'SESSION_NOT_FOUND');
  }
  if (session.studentId !== user.id && user.role !== 'ADMIN') {
    throw new HttpError(403, 'Only the session owner can finish this session.', 'FORBIDDEN');
  }
  if (user.role !== 'ADMIN' && !cfg.isEnabled) {
    throw new HttpError(403, 'EdumenAI Co-Teacher is currently disabled.', 'CO_TEACHER_DISABLED');
  }
  if (session.sessionMode === 'RL_QUESTION') {
    return finishRLSession(user, cfg, session);
  }
  assertWritingCoTeacherEnabled(user, cfg);
  if (!session.task) {
    throw new HttpError(404, 'Co-Teacher task not found for this session.', 'TASK_NOT_FOUND');
  }
  if (session.status !== 'ACTIVE') {
    return buildSessionDetail(
      { ...session, task: session.task },
      user.role,
      false
    );
  }

  const userTurns = session.messages.filter(
    (m) => m.role === 'user' && m.origin !== 'SYSTEM_OPENING' && m.origin !== 'SYSTEM_FINISH'
  );
  if (userTurns.length === 0) {
    throw new HttpError(
      400,
      'Write at least one message with EdumenAI first before generating your summary.',
      'SESSION_TOO_SHORT'
    );
  }

  // Finishing is never blocked by a 0 credit balance, so ACTIVE sessions can never be permanently trapped.
  const billingUser = session.student ?? user;

  const studentFirst = session.studentName.split(/\s+/)[0] || 'Student';
  const closingControl = buildClosingControlPrompt({
    templateOverride:
      session.task.preset?.closingPromptOverride || cfg.closingPromptTemplate,
    studentFirst,
    studentFull: session.studentName,
    studentClass: session.studentClass || 'General'
  });

  const { staticSystemPrompt, dynamicSystemContext } = buildCoTeacherSystemPrompt({
    templateOverride: cfg.systemPromptCore,
    exerciseModuleOverride: cfg.writingModuleOverrides?.[session.task.exerciseType] ?? null,
    presetSystemPromptOverride: session.task.preset?.systemPromptOverride ?? null,
    presetLabel: session.task.preset?.label ?? null,
    presetMarks: session.task.preset ? session.task.preset.marks : undefined,
    presetWordsRange: session.task.preset ? session.task.preset.wordsRange : undefined,
    presetInputMode: session.task.preset?.inputMode ?? null,
    forbidDescribingImage: session.task.preset?.forbidDescribingImage,
    audioTranscript: session.task.audioTranscript,
    teacherName: session.task.owner?.name?.trim() || 'your teacher',
    studentFirst,
    studentFull: session.studentName,
    studentClass: session.studentClass || 'General',
    exerciseType: session.task.exerciseType,
    rubric: session.task.rubric,
    questionText: session.task.questionText,
    introLine: session.task.introLine,
    bullets: normalizeStringArray(session.task.bullets),
    wordTarget: session.task.wordTarget
  });

  const turns = buildConversationTurns(session.task, session.messages, closingControl);
  const routeOverride = resolveRouteOverride(
    session.task.preset?.providerOverride,
    session.task.preset?.modelOverride
  );

  const aiResult = await invokeAiModel({
    taskType: 'co_teacher',
    operationName: 'CoTeacherSummary',
    systemPrompt: staticSystemPrompt,
    dynamicSystemContext,
    messages: turns,
    temperature: 0.3,
    maxOutputTokens: 3200,
    routeOverride,
    usePromptCache: cfg.usePromptCache
  });

  const cleaned = aiResult.text
    .replace(/\[\[EDUMENAI_END\]\]/g, '')
    .replace(/\[\[EDUMENAI_WB\]\]/g, '')
    .trim();

  const splitParts = splitClosingSummaryParts(cleaned);
  const studentSummary = splitParts.studentSummary;
  let teacherReportRaw = splitParts.teacherReportRaw;

  let totalIn = aiResult.usage.promptTokens ?? 0;
  let totalOut = aiResult.usage.completionTokens ?? 0;
  let totalCacheRead = aiResult.usage.cacheReadTokens ?? 0;
  let totalCacheWrite = aiResult.usage.cacheWriteTokens ?? 0;
  let creditsCharged = 0;
  let estimatedCostUsd = 0;

  const part1Deduction = await deductCreditsForAiUsage({
    studentUser: billingUser,
    instructorId: session.instructorId,
    provider: aiResult.provider,
    model: aiResult.model,
    promptTokens: aiResult.usage.promptTokens,
    completionTokens: aiResult.usage.completionTokens,
    tokensUsed: aiResult.usage.totalTokens,
    operation: 'co_teacher_summary'
  }).catch((err: unknown) => {
    logger.warn({ err, sessionId }, '[CoTeacher] Summary credit deduction failed (part 1)');
    return null;
  });
  if (part1Deduction) {
    creditsCharged += part1Deduction.creditsDeducted;
    estimatedCostUsd += part1Deduction.estimatedCostUsd ?? 0;
  }

  // Automatic retry for Part 2 if missing or truncated before the teacher report
  if (!teacherReportRaw) {
    logger.warn(
      { sessionId, truncated: isLengthTruncated(aiResult.finishReason) },
      '[CoTeacher] Part 2 missing from closing reply; requesting Part 2 separately.'
    );
    try {
      const retryTurns: AiChatTurn[] = [
        ...turns,
        { role: 'assistant', content: studentSummary },
        { role: 'user', content: TEACHER_PART_ONLY_PROMPT }
      ];
      const part2Res = await invokeAiModel({
        taskType: 'co_teacher',
        operationName: 'CoTeacherSummaryPart2',
        systemPrompt: staticSystemPrompt,
        dynamicSystemContext,
        messages: retryTurns,
        temperature: 0.2,
        maxOutputTokens: 1200,
        routeOverride,
        usePromptCache: cfg.usePromptCache
      });
      const part2Parts = splitClosingSummaryParts(part2Res.text.trim());
      teacherReportRaw = (part2Parts.teacherReportRaw || part2Parts.studentSummary).trim();
      totalIn += part2Res.usage.promptTokens ?? 0;
      totalOut += part2Res.usage.completionTokens ?? 0;
      totalCacheRead += part2Res.usage.cacheReadTokens ?? 0;
      totalCacheWrite += part2Res.usage.cacheWriteTokens ?? 0;

      const part2Deduction = await deductCreditsForAiUsage({
        studentUser: billingUser,
        instructorId: session.instructorId,
        provider: part2Res.provider,
        model: part2Res.model,
        promptTokens: part2Res.usage.promptTokens,
        completionTokens: part2Res.usage.completionTokens,
        tokensUsed: part2Res.usage.totalTokens,
        operation: 'co_teacher_summary'
      }).catch((err: unknown) => {
        logger.warn({ err, sessionId }, '[CoTeacher] Summary credit deduction failed (part 2)');
        return null;
      });
      if (part2Deduction) {
        creditsCharged += part2Deduction.creditsDeducted;
        estimatedCostUsd += part2Deduction.estimatedCostUsd ?? 0;
      }
    } catch (err) {
      logger.error({ err, sessionId }, '[CoTeacher] Second attempt at Part 2 failed');
    }
  }

  const parsedTeacher = teacherReportRaw ? parseTeacherReportText(teacherReportRaw) : null;

  const claim = await prisma.coTeacherSession.updateMany({
    where: { id: session.id, status: 'ACTIVE' },
    data: {
      status: 'COMPLETED',
      studentSummary,
      teacherReportRaw: teacherReportRaw || null,
      teacherReportParsed: parsedTeacher
        ? (parsedTeacher as unknown as Prisma.InputJsonValue)
        : undefined,
      classification: parsedTeacher?.classification ?? null,
      finishedAt: new Date(),
      totalInputTokens: { increment: totalIn },
      totalOutputTokens: { increment: totalOut },
      totalCacheReadTokens: { increment: totalCacheRead },
      totalCacheWriteTokens: { increment: totalCacheWrite },
      estimatedCostUsd: { increment: estimatedCostUsd },
      creditsCharged: { increment: creditsCharged }
    }
  });

  if (claim.count === 0) {
    return getCoTeacherSessionById(user, session.id);
  }

  await prisma.$transaction([
    prisma.coTeacherMessage.create({
      data: {
        sessionId: session.id,
        role: 'user',
        origin: 'SYSTEM_FINISH',
        content: closingControl,
        modelContent: closingControl
      }
    }),
    prisma.coTeacherMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        origin: 'TYPED',
        content: studentSummary,
        promptTokens: totalIn,
        completionTokens: totalOut,
        cacheReadTokens: totalCacheRead || null,
        cacheWriteTokens: totalCacheWrite || null,
        latencyMs: aiResult.latencyMs
      }
    })
  ]);

  // Deliver Teacher Report + Student Copy via Telegram + PDFs in the background so the
  // HTTP request returns fast (no proxy 504s). Failures are logged, never thrown.
  if (!session.isPreview && parsedTeacher) {
    void deliverWritingSessionReport({
      session: { ...session, task: session.task },
      cfg,
      parsedTeacher,
      teacherReportRaw,
      studentSummary,
      billingUser
    }).catch((err: unknown) => {
      logger.warn({ err, sessionId: session.id }, '[CoTeacher] Background report delivery failed');
    });
  }

  return getCoTeacherSessionById(user, session.id);
}

// ============================================================================
// PDF EXPORT (Writing + Reading & Listening)
// ============================================================================

function formatPdfTurnTimestamp(d: Date): string {
  try {
    return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return d.toISOString().slice(11, 16);
  }
}

function mapMessagesToPdfTurns(
  messages: CoTeacherMessage[],
  studentFirst: string,
  includeSystemOpening: boolean
): CoTeacherPdfTurn[] {
  const out: CoTeacherPdfTurn[] = [];
  for (const m of messages) {
    if (m.origin === 'SYSTEM_FINISH') continue;
    if (!includeSystemOpening && m.origin === 'SYSTEM_OPENING') continue;
    out.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      speakerLabel: m.role === 'assistant' ? 'EdumenAI Co-Teacher' : studentFirst,
      content: stripCoTeacherMarks(m.content),
      origin: m.origin === 'HANDWRITING_SCAN' ? 'Handwriting Scan' : undefined,
      timestamp: formatPdfTurnTimestamp(m.createdAt)
    });
  }
  return out;
}

function mapWritingStatusBadge(
  classification: CoTeacherClassification | null,
  status: string
): CoTeacherPdfDocumentSpec['statusBadge'] {
  if (classification === 'EXCELLENT') return { label: 'EXCELLENT', tone: 'emerald' };
  if (classification === 'AVERAGE') return { label: 'AVERAGE', tone: 'amber' };
  if (classification === 'NEEDS_SUPPORT') return { label: 'NEEDS SUPPORT', tone: 'rose' };
  if (status === 'TERMINATED_CONDUCT') return { label: 'TERMINATED (CONDUCT)', tone: 'rose' };
  return { label: status, tone: 'indigo' };
}

function mapRlOutcomeBadge(outcome: string | null): CoTeacherPdfDocumentSpec['statusBadge'] {
  if (!outcome) return null;
  if (outcome === 'reached') return { label: 'REACHED ANSWER', tone: 'emerald' };
  if (outcome === 'partly') return { label: 'PARTLY THERE', tone: 'amber' };
  if (outcome === 'stuck') return { label: 'STILL STUCK', tone: 'rose' };
  return { label: outcome.toUpperCase(), tone: 'indigo' };
}

function mapTeacherDiagnosticFields(raw: string): CoTeacherPdfDiagnosticField[] | null {
  const parsed = parseTeacherReportText(raw);
  const hasRichContent = Boolean(
    parsed.overallPerformance ||
      parsed.bulletDevelopment ||
      parsed.strengths ||
      parsed.weaknesses ||
      parsed.repeatedErrors ||
      parsed.recommendedFollowUp ||
      parsed.motivationLevel
  );
  if (!hasRichContent) return null;

  const fields: CoTeacherPdfDiagnosticField[] = [
    { label: 'Classification', value: parsed.classification.replace('_', ' ') },
    { label: 'Student Level', value: parsed.studentLevel || '—' },
    { label: 'Overall Performance', value: parsed.overallPerformance || '—' },
    { label: 'Bullet Development', value: parsed.bulletDevelopment || '—' },
    { label: 'Strengths', value: parsed.strengths || '—' },
    { label: 'Weaknesses', value: parsed.weaknesses || '—' },
    { label: 'Repeated Errors', value: parsed.repeatedErrors || '—' },
    { label: 'Recommended Follow-Up', value: parsed.recommendedFollowUp || '—' },
    { label: 'Motivation Level', value: parsed.motivationLevel || '—' },
    { label: 'Wellbeing Note', value: parsed.wellbeingNote || 'None' },
    { label: 'Behavioural Concerns', value: parsed.behaviouralConcerns || 'None' }
  ];
  return fields;
}

export async function generateSessionPdfBuffer(
  sessionId: string,
  audience: 'student' | 'teacher'
): Promise<{ buffer: Buffer; filename: string }> {
  const cfg = await getCoTeacherAdminConfig();
  const session = await prisma.coTeacherSession.findUnique({
    where: { id: sessionId },
    include: {
      task: { select: TASK_LIST_SELECT },
      paperQuestion: { include: { paper: true } },
      messages: { orderBy: { createdAt: 'asc' } }
    }
  });
  if (!session) {
    throw new HttpError(404, 'Co-Teacher session not found.', 'SESSION_NOT_FOUND');
  }

  const studentFirst = session.studentName.split(/\s+/)[0] || session.studentName || 'Student';
  const generatedAt = nowStamp();
  const wellbeingAlert =
    audience === 'teacher' && session.wellbeingFlagged
      ? session.wellbeingNote ||
        'Student may have signalled distress during this session. Please check on them in person.'
      : null;
  const conductAlert =
    audience === 'teacher' && session.conductCount > 0
      ? `${session.conductCount} conduct incident(s) recorded${session.status === 'TERMINATED_CONDUCT' ? ' (session terminated for conduct)' : ''}.`
      : null;

  if (session.sessionMode === 'RL_QUESTION' && session.paperQuestion) {
    const pq = session.paperQuestion;
    const mode = pq.paper.skill === 'LISTENING' ? 'LISTENING' : 'READING';
    const skillLabel = mode === 'LISTENING' ? 'Listening' : 'Reading';
    const titleLabel = `${pq.paper.series} ${skillLabel} - Q${pq.num}`;
    const concernKey = (session.rlConcern || 'hint') as CoTeacherRLConcern;
    const concernLabel = CO_TEACHER_RL_CONCERNS[concernKey]?.label || concernKey;
    const transcript = mapMessagesToPdfTurns(session.messages, studentFirst, true);

    const spec: CoTeacherPdfDocumentSpec = {
      audience,
      mode,
      subtitle:
        audience === 'student'
          ? `Your ${skillLabel} summary · ${titleLabel}`
          : `${skillLabel} Teacher Report · ${titleLabel}`,
      studentName: session.studentName,
      studentClass: session.studentClass || 'General',
      taskOrPaperLabel: `${titleLabel} (${pq.marks} mark${pq.marks > 1 ? 's' : ''})`,
      subjectLabel: pq.paper.subject,
      generatedAt,
      statusBadge: mapRlOutcomeBadge(session.rlOutcome),
      extraBadges: session.rlNeedsMarkReview
        ? [{ label: 'Mark Review Requested', tone: 'orange' }]
        : [],
      wellbeingAlert,
      conductAlert,
      rlContextRows: [
        { label: 'Concern', value: concernLabel },
        { label: 'Student Answer', value: session.rlInitialAnswer?.trim() || 'Not provided' },
        {
          label: 'Self-Mark',
          value: session.rlInitialMark
            ? session.rlInitialMark === 'not marked'
              ? 'Not marked yet'
              : `${session.rlInitialMark} / ${pq.marks}`
            : 'Not provided'
        }
      ],
      reteachNote: audience === 'teacher' ? session.rlReteachNote || null : null,
      summaryHeading: audience === 'student' ? 'Session Summary' : 'Student Session Summary',
      summaryBody: session.studentSummary || null,
      transcript
    };

    const buffer = await buildCoTeacherStructuredPdf(spec);
    return {
      buffer,
      filename:
        audience === 'student'
          ? `EdumenAI_RL_Summary_${safeFileName(session.studentName)}.pdf`
          : `EdumenAI_RL_Report_${safeFileName(session.studentName)}.pdf`
    };
  }

  if (!session.task) {
    throw new HttpError(404, 'Co-Teacher session task not found.', 'SESSION_NOT_FOUND');
  }

  const meta = CO_TEACHER_EXERCISE_META[session.task.exerciseType];
  const exerciseLabel = session.task.preset?.label ?? meta.label;

  if (audience === 'student') {
    const spec: CoTeacherPdfDocumentSpec = {
      audience: 'student',
      mode: 'WRITING',
      subtitle: `Your writing summary · ${exerciseLabel}`,
      studentName: session.studentName,
      studentClass: session.studentClass || 'General',
      taskOrPaperLabel: `${session.task.title} (${exerciseLabel})`,
      subjectLabel: cfg.subjectLabel,
      generatedAt,
      statusBadge: null,
      summaryHeading: 'Your Writing Summary & Feedback',
      summaryBody: session.studentSummary || '(Session summary not generated yet)',
      transcript: null
    };
    const buffer = await buildCoTeacherStructuredPdf(spec);
    return {
      buffer,
      filename: `EdumenAI_Summary_${safeFileName(session.studentName)}.pdf`
    };
  }

  const diagnosticFields = session.teacherReportRaw
    ? mapTeacherDiagnosticFields(session.teacherReportRaw)
    : null;

  const spec: CoTeacherPdfDocumentSpec = {
    audience: 'teacher',
    mode: 'WRITING',
    subtitle: `Session Report · ${exerciseLabel}`,
    studentName: session.studentName,
    studentClass: session.studentClass || 'General',
    taskOrPaperLabel: `${session.task.title} (${exerciseLabel})`,
    subjectLabel: cfg.subjectLabel,
    generatedAt,
    statusBadge: mapWritingStatusBadge(session.classification, session.status),
    wellbeingAlert,
    conductAlert,
    diagnosticFields,
    diagnosticRaw: !diagnosticFields ? session.teacherReportRaw || null : null,
    summaryHeading: "Student's Closing Summary",
    summaryBody: session.studentSummary || null,
    transcript: mapMessagesToPdfTurns(session.messages, studentFirst, false)
  };

  const buffer = await buildCoTeacherStructuredPdf(spec);
  return {
    buffer,
    filename: `EdumenAI_Report_${safeFileName(session.studentName)}.pdf`
  };
}

// ============================================================================
// ADMIN PAST-PAPER EXTRACTS BANK CRUD
// ============================================================================

export async function listCoTeacherExtracts(): Promise<CoTeacherExtractView[]> {
  const rows = await prisma.coTeacherPastPaperExtract.findMany({
    orderBy: { createdAt: 'desc' }
  });
  return rows.map((r) => ({
    id: r.id,
    externalKey: r.externalKey,
    source: r.source,
    topics: normalizeStringArray(r.topics),
    text: r.text,
    isActive: r.isActive,
    createdAt: r.createdAt.toISOString()
  }));
}

export async function createCoTeacherExtract(
  input: CreateCoTeacherExtractInput
): Promise<CoTeacherExtractView> {
  const created = await prisma.coTeacherPastPaperExtract.create({
    data: {
      externalKey: input.externalKey,
      source: input.source,
      topics: input.topics,
      text: input.text,
      isActive: input.isActive
    }
  });
  appCache.del(CO_TEACHER_EXTRACTS_CACHE_KEY);
  return {
    id: created.id,
    externalKey: created.externalKey,
    source: created.source,
    topics: normalizeStringArray(created.topics),
    text: created.text,
    isActive: created.isActive,
    createdAt: created.createdAt.toISOString()
  };
}

export async function updateCoTeacherExtractStatus(
  id: string,
  isActive: boolean
): Promise<CoTeacherExtractView> {
  const existing = await prisma.coTeacherPastPaperExtract.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, 'Past-paper extract not found.', 'EXTRACT_NOT_FOUND');
  }
  const updated = await prisma.coTeacherPastPaperExtract.update({
    where: { id },
    data: { isActive }
  });
  appCache.del(CO_TEACHER_EXTRACTS_CACHE_KEY);
  return {
    id: updated.id,
    externalKey: updated.externalKey,
    source: updated.source,
    topics: normalizeStringArray(updated.topics),
    text: updated.text,
    isActive: updated.isActive,
    createdAt: updated.createdAt.toISOString()
  };
}

export async function deleteCoTeacherExtract(id: string): Promise<void> {
  await prisma.coTeacherPastPaperExtract.delete({ where: { id } });
  appCache.del(CO_TEACHER_EXTRACTS_CACHE_KEY);
}
