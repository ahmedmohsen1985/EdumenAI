import crypto from 'node:crypto';
import type {
  CoTeacherClassification,
  CoTeacherConfig,
  CoTeacherMessage,
  CoTeacherPaper,
  CoTeacherPaperQuestion,
  CoTeacherPreset,
  CoTeacherSession,
  CoTeacherTask,
  Prisma,
  User
} from '@prisma/client';
import {
  AiProviderIdSchema,
  CO_TEACHER_EXERCISE_META,
  type AiProviderId,
  type CoTeacherAdminConfigView,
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
  type AiChatTurn,
  type AiFilePayload
} from '../../ai-gateway/index.js';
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
import { retrieveGroundedExtractsBlock } from './co-teacher.bank.js';
import { buildCoTeacherPdfBuffer } from './co-teacher.pdf.js';
import {
  buildBudgetNote,
  buildClosingControlPrompt,
  buildCoTeacherSystemPrompt,
  buildOpeningUserPrompt,
  cleanTranscriptionMarkers,
  countTranscriptionDoubts,
  getDefaultCoTeacherAudioTranscriptionPrompt,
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

function parseProviderId(raw: string | null | undefined): AiProviderId | null {
  if (!raw || !raw.trim()) return null;
  const parsed = AiProviderIdSchema.safeParse(raw.trim().toLowerCase());
  return parsed.success ? parsed.data : null;
}

function toAdminConfigView(row: CoTeacherConfig | null): CoTeacherAdminConfigView {
  if (!row) {
    return {
      isEnabled: true,
      enableWriting: true,
      enableReading: true,
      enableListening: true,
      allowStudentSelfSetup: true,
      defaultDailyMessageLimit: 10,
      rlMaxMessagesPerQuestion: 12,
      rlMaxMessagesPerDay: 40,
      subjectLabel: DEFAULT_SUBJECT_LABEL,
      usePromptCache: true,
      sendLeaveNoticeToTelegram: true,
      systemPromptCore: null,
      transcriptionPrompt: null,
      audioTranscriptionPrompt: null,
      closingPromptTemplate: null,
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
    defaultDailyMessageLimit: row.defaultDailyMessageLimit ?? null,
    rlMaxMessagesPerQuestion: row.rlMaxMessagesPerQuestion ?? 12,
    rlMaxMessagesPerDay: row.rlMaxMessagesPerDay ?? 40,
    subjectLabel: row.subjectLabel || DEFAULT_SUBJECT_LABEL,
    usePromptCache: row.usePromptCache,
    sendLeaveNoticeToTelegram: row.sendLeaveNoticeToTelegram,
    systemPromptCore: row.systemPromptCore ?? null,
    transcriptionPrompt: row.transcriptionPrompt ?? null,
    audioTranscriptionPrompt: row.audioTranscriptionPrompt ?? null,
    closingPromptTemplate: row.closingPromptTemplate ?? null,
    ocrProviderOverride: parseProviderId(row.ocrProviderOverride),
    ocrModelOverride: row.ocrModelOverride?.trim() || null,
    rlSystemPromptCore: row.rlSystemPromptCore ?? null,
    rlSummaryPrompt: row.rlSummaryPrompt ?? null,
    rlProviderOverride: parseProviderId(row.rlProviderOverride),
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
  return appCache.getOrSet(CO_TEACHER_CONFIG_CACHE_KEY, async () => {
    try {
      const row = await prisma.coTeacherConfig.findUnique({ where: { key: 'default' } });
      return toAdminConfigView(row);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'P2022' || code === 'P2021') {
        logger.warn(
          { code },
          '[CoTeacher] RL migration columns not yet applied in DB; falling back to default config'
        );
        return toAdminConfigView(null);
      }
      throw err;
    }
  });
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
  const updated = await prisma.coTeacherConfig.upsert({
    where: { key: 'default' },
    create: {
      key: 'default',
      isEnabled: input.isEnabled ?? true,
      enableWriting: input.enableWriting ?? true,
      enableReading: input.enableReading ?? true,
      enableListening: input.enableListening ?? true,
      allowStudentSelfSetup: input.allowStudentSelfSetup ?? true,
      defaultDailyMessageLimit:
        input.defaultDailyMessageLimit === undefined ? 10 : input.defaultDailyMessageLimit,
      usePromptCache: input.usePromptCache ?? true,
      sendLeaveNoticeToTelegram: input.sendLeaveNoticeToTelegram ?? true,
      subjectLabel: input.subjectLabel ?? DEFAULT_SUBJECT_LABEL,
      systemPromptCore: input.systemPromptCore ?? null,
      transcriptionPrompt: input.transcriptionPrompt ?? null,
      audioTranscriptionPrompt: input.audioTranscriptionPrompt ?? null,
      closingPromptTemplate: input.closingPromptTemplate ?? null,
      ocrProviderOverride: input.ocrProviderOverride ?? null,
      ocrModelOverride: input.ocrModelOverride?.trim() || null,
      rlMaxMessagesPerQuestion: input.rlMaxMessagesPerQuestion ?? 12,
      rlMaxMessagesPerDay: input.rlMaxMessagesPerDay ?? 40,
      rlSystemPromptCore: input.rlSystemPromptCore ?? null,
      rlSummaryPrompt: input.rlSummaryPrompt ?? null,
      rlProviderOverride: input.rlProviderOverride ?? null,
      rlModelOverride: input.rlModelOverride?.trim() || null,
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
      ...(input.defaultDailyMessageLimit !== undefined
        ? { defaultDailyMessageLimit: input.defaultDailyMessageLimit }
        : {}),
      ...(input.usePromptCache !== undefined ? { usePromptCache: input.usePromptCache } : {}),
      ...(input.sendLeaveNoticeToTelegram !== undefined
        ? { sendLeaveNoticeToTelegram: input.sendLeaveNoticeToTelegram }
        : {}),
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
      ...(input.ocrProviderOverride !== undefined
        ? { ocrProviderOverride: input.ocrProviderOverride || null }
        : {}),
      ...(input.ocrModelOverride !== undefined
        ? { ocrModelOverride: input.ocrModelOverride?.trim() || null }
        : {}),
      ...(input.rlMaxMessagesPerQuestion !== undefined
        ? { rlMaxMessagesPerQuestion: input.rlMaxMessagesPerQuestion }
        : {}),
      ...(input.rlMaxMessagesPerDay !== undefined
        ? { rlMaxMessagesPerDay: input.rlMaxMessagesPerDay }
        : {}),
      ...(input.rlSystemPromptCore !== undefined
        ? { rlSystemPromptCore: input.rlSystemPromptCore || null }
        : {}),
      ...(input.rlSummaryPrompt !== undefined
        ? { rlSummaryPrompt: input.rlSummaryPrompt || null }
        : {}),
      ...(input.rlProviderOverride !== undefined
        ? { rlProviderOverride: input.rlProviderOverride || null }
        : {}),
      ...(input.rlModelOverride !== undefined
        ? { rlModelOverride: input.rlModelOverride?.trim() || null }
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

function resolveEffectiveDailyLimit(
  taskOverride: number | null | undefined,
  globalDefault: number | null
): number | null {
  if (taskOverride === 0) return null; // explicit Open/Unlimited override
  if (typeof taskOverride === 'number' && taskOverride > 0) return taskOverride;
  return globalDefault && globalDefault > 0 ? globalDefault : null;
}

function toTaskView(
  row: CoTeacherTask & {
    owner?: { name: string | null } | null;
    preset?: CoTeacherPreset | null;
    _count?: { sessions: number };
  },
  globalDefaultLimit: number | null,
  includeImageDataUrl = false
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
  const hasStimulusAudio = Boolean(row.stimulusAudioBytes && row.stimulusAudioMime);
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
    customExtract: row.customExtract,
    hasStimulusImage: Boolean(row.stimulusImageBytes),
    stimulusKind:
      row.stimulusKind === 'PHOTO' ||
      row.stimulusKind === 'QUESTION_SHOT' ||
      row.stimulusKind === 'PASSAGE_DOC'
        ? row.stimulusKind
        : null,
    ...(includeImageDataUrl ? { stimulusImageDataUrl } : {}),
    hasStimulusAudio,
    stimulusAudioFileName: row.stimulusAudioFileName ?? null,
    stimulusAudioUrl: hasStimulusAudio
      ? `/api/co-teacher/tasks/${encodeURIComponent(row.shareCode)}/audio`
      : null,
    hasAudioTranscript: Boolean(row.audioTranscript?.trim()),
    dailyMessageLimitOverride: row.dailyMessageLimitOverride ?? null,
    effectiveDailyLimit: resolveEffectiveDailyLimit(
      row.dailyMessageLimitOverride,
      globalDefaultLimit
    ),
    telegramTargetIds: normalizeStringArray(row.telegramTargetIds),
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

function parseTeacherReportText(raw: string): CoTeacherTeacherReportParsed {
  const getField = (label: string): string => {
    const re = new RegExp(`^\\s*${label}\\s*:\\s*(.+)$`, 'im');
    const m = raw.match(re);
    return m ? m[1].trim() : '';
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
    await sendTelegramMessage(chatId, params.telegramHtml, 'HTML').catch(() => null);
    if (params.pdfBuffer && params.pdfFilename) {
      await sendTelegramDocument(
        chatId,
        params.pdfBuffer,
        params.pdfFilename,
        params.pdfCaption || ''
      ).catch(() => null);
    }
  }
}

function buildStimulusFilePayload(task: CoTeacherTask): AiFilePayload | null {
  if (!task.stimulusImageBytes || !task.stimulusImageMime) return null;
  return {
    base64: Buffer.from(task.stimulusImageBytes).toString('base64'),
    mimeType: task.stimulusImageMime,
    filename: task.stimulusKind === 'PHOTO' ? 'exercise1_photo.jpg' : 'question_screenshot.jpg'
  };
}

function buildConversationTurns(
  task: CoTeacherTask,
  messages: CoTeacherMessage[]
): AiChatTurn[] {
  const stimulusFile = buildStimulusFilePayload(task);
  return messages.map((m, idx) => {
    const content = m.modelContent || m.content;
    const isFirstOpening = idx === 0 && m.role === 'user' && Boolean(stimulusFile);
    return {
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content,
      ...(isFirstOpening && stimulusFile ? { files: [stimulusFile] } : {})
    };
  });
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

function resolveRouteOverride(
  providerRaw: string | null | undefined,
  modelRaw: string | null | undefined
): { provider: AiProviderId; model: string } | null {
  const provider = parseProviderId(providerRaw);
  const model = modelRaw?.trim();
  if (provider && model) return { provider, model };
  return null;
}

export async function createCoTeacherTask(
  user: User,
  input: CreateCoTeacherTaskInput
): Promise<CoTeacherTaskView> {
  const cfg = await getCoTeacherAdminConfig();
  if (!cfg.isEnabled && user.role !== 'ADMIN') {
    throw new HttpError(403, 'EdumenAI Co-Teacher is currently disabled.', 'CO_TEACHER_DISABLED');
  }
  if (user.role === 'STUDENT' && !cfg.allowStudentSelfSetup) {
    throw new HttpError(
      403,
      'Self-setup sessions are disabled. Please open a task link shared by your teacher.',
      'SELF_SETUP_DISABLED'
    );
  }

  let preset: CoTeacherPreset | null = null;
  if (input.presetId) {
    preset = await prisma.coTeacherPreset.findUnique({ where: { id: input.presetId } });
  } else if (input.presetSlug) {
    preset = await prisma.coTeacherPreset.findUnique({ where: { slug: input.presetSlug } });
  }

  const exerciseType = inferLegacyExerciseType(preset?.slug, input.exerciseType);
  const meta = CO_TEACHER_EXERCISE_META[exerciseType];
  const inputMode =
    preset?.inputMode ??
    (exerciseType === 'EX1_PHOTO' ? 'PHOTO_STIMULUS' : 'TEXT_AND_BULLETS');
  const label = preset?.label ?? meta.label;

  const bullets = (input.bullets || []).map((b) => b.trim()).filter(Boolean);
  const hasImage = Boolean(input.stimulusImageBase64 && input.stimulusImageMime);
  const hasAudio = Boolean(input.stimulusAudioBase64 && input.stimulusAudioMime);

  if (inputMode === 'PHOTO_STIMULUS' && !hasImage) {
    throw new HttpError(400, 'Please upload the photograph first.', 'PHOTO_REQUIRED');
  }
  if (inputMode === 'AUDIO_LISTENING' && !hasAudio && !input.questionText?.trim()) {
    throw new HttpError(
      400,
      'Please upload an MP3/audio file (or paste the listening questions/transcript).',
      'AUDIO_REQUIRED'
    );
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
  if (inputMode === 'OPEN_STUDY' && !input.questionText?.trim() && !hasImage && !hasAudio) {
    throw new HttpError(
      400,
      'Please enter your study text/questions or upload an image/PDF.',
      'CONTENT_REQUIRED'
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
      (inputMode === 'PHOTO_STIMULUS'
        ? 'PHOTO'
        : inputMode === 'OPEN_STUDY'
          ? 'PASSAGE_DOC'
          : 'QUESTION_SHOT');
  }

  let audioBuffer: Buffer | null = null;
  let audioMime: string | null = null;
  let audioTranscript: string | null = null;

  if (hasAudio && input.stimulusAudioBase64 && input.stimulusAudioMime) {
    const cleanAudioB64 = input.stimulusAudioBase64.replace(/^data:[^;]+;base64,/, '');
    audioBuffer = Buffer.from(cleanAudioB64, 'base64');
    if (audioBuffer.byteLength > 20 * 1024 * 1024) {
      throw new HttpError(413, 'Uploaded audio file exceeds 20 MB limit.', 'AUDIO_TOO_LARGE');
    }
    audioMime = input.stimulusAudioMime === 'audio/mp3' ? 'audio/mpeg' : input.stimulusAudioMime;

    // Transcribe audio once so any chat model (Claude/Gemini/OpenAI) can coach on it cleanly
    try {
      const audioRes = await invokeAiModel({
        taskType: 'audio',
        operationName: 'CoTeacherAudioTranscription',
        systemPrompt:
          cfg.audioTranscriptionPrompt?.trim() || getDefaultCoTeacherAudioTranscriptionPrompt(),
        userPrompt: 'Transcribe this audio recording verbatim for a listening coaching session.',
        file: {
          base64: cleanAudioB64,
          mimeType: audioMime,
          filename: input.stimulusAudioFileName || 'listening.mp3'
        },
        temperature: 0.0,
        maxOutputTokens: 4096
      });
      audioTranscript = audioRes.text.trim() || null;
      await deductCreditsForAiUsage({
        studentUser: user,
        provider: audioRes.provider,
        model: audioRes.model,
        promptTokens: audioRes.usage.promptTokens,
        completionTokens: audioRes.usage.completionTokens,
        tokensUsed: audioRes.usage.totalTokens,
        operation: 'co_teacher_audio'
      }).catch(() => null);
    } catch (err) {
      logger.warn({ err }, '[CoTeacher] Audio transcription failed; continuing without transcript');
    }
  }

  const autoTitle =
    input.title?.trim() ||
    (input.questionText?.trim()
      ? `${label}: ${input.questionText.trim().slice(0, 60)}`
      : input.stimulusAudioFileName
        ? `${label}: ${input.stimulusAudioFileName}`
        : `${label} (${todayUtcDay()})`);

  const created = await prisma.coTeacherTask.create({
    data: {
      shareCode: generateShareCode(),
      ownerId: user.id,
      createdByRole: user.role,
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
      customExtract:
        user.role === 'STUDENT' ? null : input.customExtract?.trim() || null,
      stimulusImageBytes: imageBuffer ? new Uint8Array(imageBuffer) : null,
      stimulusImageMime: imageMime,
      stimulusKind,
      stimulusAudioBytes: audioBuffer ? new Uint8Array(audioBuffer) : null,
      stimulusAudioMime: audioMime,
      stimulusAudioFileName: input.stimulusAudioFileName?.trim() || null,
      audioTranscript,
      dailyMessageLimitOverride:
        user.role === 'STUDENT' ? null : (input.dailyMessageLimitOverride ?? null),
      telegramTargetIds:
        user.role === 'STUDENT'
          ? undefined
          : input.telegramTargetIds && input.telegramTargetIds.length > 0
            ? input.telegramTargetIds
            : undefined
    },
    include: { owner: { select: { name: true } }, preset: true }
  });

  return toTaskView(created, cfg.defaultDailyMessageLimit, true);
}

export async function getCoTeacherTaskAudioBuffer(
  shareCode: string
): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
  const task = await prisma.coTeacherTask.findUnique({
    where: { shareCode },
    select: {
      isActive: true,
      stimulusAudioBytes: true,
      stimulusAudioMime: true,
      stimulusAudioFileName: true
    }
  });
  if (!task || !task.isActive || !task.stimulusAudioBytes || !task.stimulusAudioMime) {
    throw new HttpError(404, 'Audio recording not found for this task.', 'AUDIO_NOT_FOUND');
  }
  return {
    buffer: Buffer.from(task.stimulusAudioBytes),
    mimeType: task.stimulusAudioMime,
    fileName: task.stimulusAudioFileName || 'audio.mp3'
  };
}

export async function getCoTeacherTaskByShareCode(
  shareCode: string
): Promise<CoTeacherTaskView> {
  const cfg = await getCoTeacherAdminConfig();
  const task = await prisma.coTeacherTask.findUnique({
    where: { shareCode },
    include: { owner: { select: { name: true } }, preset: true }
  });
  if (!task || !task.isActive) {
    throw new HttpError(404, 'Co-Teacher task not found or inactive.', 'TASK_NOT_FOUND');
  }
  return toTaskView(task, cfg.defaultDailyMessageLimit, true);
}

export async function listStudentAvailableTasks(user: User): Promise<CoTeacherTaskView[]> {
  const cfg = await getCoTeacherAdminConfig();
  const enrollments = await prisma.studentInstructor.findMany({
    where: { studentId: user.id, status: 'APPROVED' },
    select: { instructorId: true }
  });
  const instructorIds = enrollments.map((e) => e.instructorId);
  if (instructorIds.length === 0) return [];

  const tasks = await prisma.coTeacherTask.findMany({
    where: {
      ownerId: { in: instructorIds },
      createdByRole: { in: ['INSTRUCTOR', 'ADMIN'] },
      isActive: true
    },
    orderBy: { createdAt: 'desc' },
    take: 30,
    include: { owner: { select: { name: true } }, preset: true }
  });

  return tasks.map((t) => toTaskView(t, cfg.defaultDailyMessageLimit, false));
}

export async function listInstructorCoTeacherTasks(user: User): Promise<CoTeacherTaskView[]> {
  const cfg = await getCoTeacherAdminConfig();
  const where: Prisma.CoTeacherTaskWhereInput =
    user.role === 'ADMIN'
      ? { createdByRole: { in: ['INSTRUCTOR', 'ADMIN'] } }
      : { ownerId: user.id, createdByRole: 'INSTRUCTOR' };

  const tasks = await prisma.coTeacherTask.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 60,
    include: {
      owner: { select: { name: true } },
      preset: true,
      _count: { select: { sessions: true } }
    }
  });
  return tasks.map((t) => toTaskView(t, cfg.defaultDailyMessageLimit, false));
}

export async function deleteCoTeacherTask(user: User, taskId: string): Promise<void> {
  const task = await prisma.coTeacherTask.findUnique({ where: { id: taskId } });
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

// ============================================================================
// SESSIONS (Start / Resume / Get / List)
// ============================================================================

async function buildSessionDetail(
  session: CoTeacherSession & {
    task:
      | (CoTeacherTask & {
          owner?: { name: string | null } | null;
          preset?: CoTeacherPreset | null;
        })
      | null;
    messages: CoTeacherMessage[];
  },
  viewerRole: User['role'],
  globalDefaultLimit: number | null,
  resumed: boolean
): Promise<CoTeacherSessionDetailView> {
  if (!session.task) {
    throw new HttpError(404, 'Co-Teacher task not found for this session.', 'TASK_NOT_FOUND');
  }
  const summary = toSessionSummaryView(session);
  const visibleMessages = session.messages
    .filter((m) => m.origin !== 'SYSTEM_OPENING' && m.origin !== 'SYSTEM_FINISH')
    .map(toMessageView);

  const limit = session.dailyLimitSnapshot;
  const remaining =
    limit && limit > 0 ? Math.max(0, limit - session.studentMessageCount) : null;
  const canSendMessage =
    session.status === 'ACTIVE' && (remaining === null || remaining > 0);

  const includeTeacherReport = viewerRole === 'INSTRUCTOR' || viewerRole === 'ADMIN';

  return {
    ...summary,
    task: toTaskView(session.task, globalDefaultLimit, true),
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
    remainingMessages: remaining,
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

  const isPreview = Boolean(input.isPreview && (user.role === 'INSTRUCTOR' || user.role === 'ADMIN'));
  const sessionDay = todayUtcDay();
  const effectiveLimit = resolveEffectiveDailyLimit(
    task.dailyMessageLimitOverride,
    cfg.defaultDailyMessageLimit
  );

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
        task: { include: { owner: { select: { name: true } } } },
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
      return buildSessionDetail(activeToday, user.role, cfg.defaultDailyMessageLimit, true);
    }

    const totalSentToday = todaysSessions.reduce((sum, s) => sum + s.studentMessageCount, 0);
    if (effectiveLimit && totalSentToday >= effectiveLimit) {
      throw new HttpError(
        429,
        `You have used all ${effectiveLimit} messages for this task today. You can continue tomorrow.`,
        'DAILY_LIMIT_REACHED'
      );
    }
  }

  const instructorId = isPreview
    ? user.id
    : await resolveInstructorIdForStudent(user, task.ownerId, task.createdByRole);

  if (!isPreview) {
    await checkCreditEligibility(user, instructorId);
  }

  const studentName = user.name?.trim() || user.email?.split('@')[0] || 'Student';
  const studentFirst = studentName.split(/\s+/)[0] || 'Student';
  const studentClass = user.className?.trim() || 'General';
  const teacherName = task.owner?.name?.trim() || 'your teacher';

  const existingUsedToday = isPreview
    ? 0
    : (
        await prisma.coTeacherSession.aggregate({
          where: { studentId: user.id, taskId: task.id, sessionDay, isPreview: false },
          _sum: { studentMessageCount: true }
        })
      )._sum.studentMessageCount ?? 0;

  const session = await prisma.coTeacherSession.create({
    data: {
      taskId: task.id,
      studentId: user.id,
      instructorId,
      studentName,
      studentClass,
      sessionDay,
      isPreview,
      status: 'ACTIVE',
      studentMessageCount: existingUsedToday,
      dailyLimitSnapshot: effectiveLimit,
      offeredExtractIds: []
    }
  });

  const openingUserText = buildOpeningUserPrompt({
    exerciseType: task.exerciseType,
    stimulusKind: task.stimulusKind,
    presetInputMode: task.preset?.inputMode ?? null,
    openingPromptOverride: task.preset?.openingPromptOverride ?? null,
    hasAudioTranscript: Boolean(task.audioTranscript?.trim())
  });

  const systemPrompt = buildCoTeacherSystemPrompt({
    templateOverride: cfg.systemPromptCore,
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
    wordTarget: task.wordTarget,
    dailyLimit: effectiveLimit
  });

  const stimulusFile = buildStimulusFilePayload(task);
  const openingTurn: AiChatTurn = {
    role: 'user',
    content: openingUserText,
    ...(stimulusFile ? { files: [stimulusFile] } : {})
  };

  const presetRouteOverride = resolveRouteOverride(
    task.preset?.providerOverride,
    task.preset?.modelOverride
  );

  const aiResult = await invokeAiModel({
    taskType: 'co_teacher',
    operationName: 'CoTeacherOpening',
    systemPrompt,
    promptCache: cfg.usePromptCache,
    messages: [openingTurn],
    temperature: 0.4,
    maxOutputTokens: 900,
    routeOverride: presetRouteOverride
  });

  const cleanGreeting = aiResult.text
    .replace(/\[\[EDUMENAI_END\]\]/g, '')
    .replace(/\[\[EDUMENAI_WB\]\]/g, '')
    .trim();

  let creditsCharged = 0;
  let estimatedCostUsd = 0;
  if (!isPreview) {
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
  }

  await prisma.$transaction([
    prisma.coTeacherMessage.create({
      data: {
        sessionId: session.id,
        role: 'user',
        origin: 'SYSTEM_OPENING',
        content: openingUserText,
        modelContent: openingUserText
      }
    }),
    prisma.coTeacherMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        origin: 'SYSTEM_OPENING',
        content: cleanGreeting,
        promptTokens: aiResult.usage.promptTokens,
        completionTokens: aiResult.usage.completionTokens,
        cacheReadTokens: aiResult.usage.cacheReadTokens ?? null,
        cacheWriteTokens: aiResult.usage.cacheWriteTokens ?? null,
        latencyMs: aiResult.latencyMs
      }
    }),
    prisma.coTeacherSession.update({
      where: { id: session.id },
      data: {
        provider: aiResult.provider,
        model: aiResult.model,
        totalInputTokens: { increment: aiResult.usage.promptTokens ?? 0 },
        totalOutputTokens: { increment: aiResult.usage.completionTokens ?? 0 },
        totalCacheReadTokens: { increment: aiResult.usage.cacheReadTokens ?? 0 },
        totalCacheWriteTokens: { increment: aiResult.usage.cacheWriteTokens ?? 0 },
        estimatedCostUsd: { increment: estimatedCostUsd },
        creditsCharged: { increment: creditsCharged }
      }
    })
  ]);

  // Note: the assistant greeting should be visible to the student! Mark assistant greeting as TYPED origin
  await prisma.coTeacherMessage.updateMany({
    where: { sessionId: session.id, role: 'assistant', origin: 'SYSTEM_OPENING' },
    data: { origin: 'TYPED' }
  });

  const fullSession = await prisma.coTeacherSession.findUniqueOrThrow({
    where: { id: session.id },
    include: {
      task: { include: { owner: { select: { name: true } }, preset: true } },
      messages: { orderBy: { createdAt: 'asc' } }
    }
  });

  return buildSessionDetail(fullSession, user.role, cfg.defaultDailyMessageLimit, false);
}

export async function getCoTeacherSessionById(
  user: User,
  sessionId: string
): Promise<CoTeacherSessionDetailView> {
  const cfg = await getCoTeacherAdminConfig();
  const session = await prisma.coTeacherSession.findUnique({
    where: { id: sessionId },
    include: {
      task: { include: { owner: { select: { name: true } }, preset: true } },
      paperQuestion: { include: { paper: { omit: { audioBytes: true } } } },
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
  return buildSessionDetail(
    { ...session, task: session.task },
    user.role,
    cfg.defaultDailyMessageLimit,
    false
  );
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
  const where: Prisma.CoTeacherSessionWhereInput = {
    isPreview: false,
    ...(user.role === 'ADMIN'
      ? {}
      : {
          OR: [{ instructorId: user.id }, { task: { ownerId: user.id } }]
        }),
    ...(filters?.classification &&
    ['EXCELLENT', 'AVERAGE', 'NEEDS_SUPPORT'].includes(filters.classification)
      ? { classification: filters.classification as CoTeacherClassification }
      : {}),
    ...(filters?.flaggedOnly
      ? {
          OR: [
            { wellbeingFlagged: true },
            { conductCount: { gt: 0 } },
            { rlNeedsMarkReview: true }
          ]
        }
      : {})
  };

  const rows = await prisma.coTeacherSession.findMany({
    where,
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
  if (session.sessionMode === 'RL_QUESTION') {
    const updatedSession = await sendRLMessage(user, cfg, session, input);
    return { session: updatedSession, autoFinished: false };
  }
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

  // Enforce daily message limit (wellbeing/distress overrides cap so distressed students are never cut off)
  const limit = session.dailyLimitSnapshot;
  if (limit && limit > 0 && session.studentMessageCount >= limit && !isDistressTurn) {
    throw new HttpError(
      429,
      `You have used all ${limit} messages for today. Press Finish to get your summary.`,
      'DAILY_LIMIT_REACHED'
    );
  }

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
      await dispatchConductIncident(
        { ...session, task: session.task },
        cfg,
        'An inappropriate message was sent.',
        text,
        profanityTerms
      );
    }

    const updated = await getCoTeacherSessionById(user, session.id);
    return { session: updated, autoFinished: false };
  }

  if (!session.isPreview) {
    await checkCreditEligibility(user, session.instructorId);
  }

  // Prepare model payload
  const basePayload =
    input.origin === 'HANDWRITING_SCAN'
      ? `[CHECKED TRANSCRIPTION of my handwritten answer. I have read it against my paper and it matches, mistakes included.]\n\n${text}`
      : text;

  const nextCount = session.studentMessageCount + 1;
  const budgetSuffix = isDistressTurn ? '' : buildBudgetNote(nextCount, limit);
  const modelPayload = `${basePayload}${budgetSuffix}`;

  const systemPrompt = buildCoTeacherSystemPrompt({
    templateOverride: cfg.systemPromptCore,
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
    wordTarget: session.task.wordTarget,
    dailyLimit: limit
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

  const turns = buildConversationTurns(session.task, session.messages);
  turns.push({ role: 'user', content: modelPayload });

  const presetRouteOverride = resolveRouteOverride(
    session.task.preset?.providerOverride,
    session.task.preset?.modelOverride
  );

  const aiResult = await invokeAiModel({
    taskType: 'co_teacher',
    operationName: 'CoTeacherTurn',
    systemPrompt,
    dynamicSystemSuffix: grounded.block || undefined,
    promptCache: cfg.usePromptCache,
    messages: turns,
    temperature: 0.4,
    maxOutputTokens: 900,
    routeOverride: presetRouteOverride
  });

  const endedByModel = /\[\[EDUMENAI_END\]\]/.test(aiResult.text) && !isDistressTurn;
  const wbByModel = /\[\[EDUMENAI_WB\]\]/.test(aiResult.text);
  const cleanReply = aiResult.text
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
  if (!session.isPreview) {
    const deduction = await deductCreditsForAiUsage({
      studentUser: user,
      instructorId: session.instructorId,
      provider: aiResult.provider,
      model: aiResult.model,
      promptTokens: aiResult.usage.promptTokens,
      completionTokens: aiResult.usage.completionTokens,
      tokensUsed: aiResult.usage.totalTokens,
      operation: 'co_teacher_turn'
    }).catch((err) => {
      logger.warn({ err }, '[CoTeacher] Credit deduction failed on turn');
      return null;
    });
    if (deduction) {
      creditsCharged = deduction.creditsDeducted;
      estimatedCostUsd = deduction.estimatedCostUsd ?? 0;
    }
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
        promptTokens: aiResult.usage.promptTokens,
        completionTokens: aiResult.usage.completionTokens,
        cacheReadTokens: aiResult.usage.cacheReadTokens ?? null,
        cacheWriteTokens: aiResult.usage.cacheWriteTokens ?? null,
        latencyMs: aiResult.latencyMs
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
        totalInputTokens: { increment: aiResult.usage.promptTokens ?? 0 },
        totalOutputTokens: { increment: aiResult.usage.completionTokens ?? 0 },
        totalCacheReadTokens: { increment: aiResult.usage.cacheReadTokens ?? 0 },
        totalCacheWriteTokens: { increment: aiResult.usage.cacheWriteTokens ?? 0 },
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
    await dispatchConductIncident(
      { ...session, task: session.task },
      cfg,
      `An inappropriate request ended this ${meta.label} session.`,
      text,
      null
    );
    const updated = await getCoTeacherSessionById(user, session.id);
    return { session: updated, autoFinished: false };
  }

  // Auto-finish when daily message limit is reached (unless distress turn)
  if (limit && limit > 0 && nextCount >= limit && !isDistressTurn) {
    const finished = await finishCoTeacherSession(user, session.id);
    return { session: finished, autoFinished: true };
  }

  const updated = await getCoTeacherSessionById(user, session.id);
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

  if (!session.isPreview) {
    await checkCreditEligibility(user, session.instructorId);
  }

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
    ) || resolveRouteOverride(cfg.ocrProviderOverride, cfg.ocrModelOverride);

  const aiResult = await invokeAiModel({
    taskType: 'co_teacher',
    operationName: 'CoTeacherHandwritingOCR',
    systemPrompt,
    userPrompt,
    files,
    temperature: 0.0,
    maxOutputTokens: 2600,
    routeOverride: ocrRouteOverride
  });

  if (!session.isPreview) {
    const deduction = await deductCreditsForAiUsage({
      studentUser: user,
      instructorId: session.instructorId,
      provider: aiResult.provider,
      model: aiResult.model,
      promptTokens: aiResult.usage.promptTokens,
      completionTokens: aiResult.usage.completionTokens,
      tokensUsed: aiResult.usage.totalTokens,
      operation: 'co_teacher_ocr'
    }).catch(() => null);

    if (deduction) {
      await prisma.coTeacherSession.update({
        where: { id: session.id },
        data: {
          totalInputTokens: { increment: aiResult.usage.promptTokens ?? 0 },
          totalOutputTokens: { increment: aiResult.usage.completionTokens ?? 0 },
          estimatedCostUsd: { increment: deduction.estimatedCostUsd ?? 0 },
          creditsCharged: { increment: deduction.creditsDeducted }
        }
      });
    }
  }

  const raw = aiResult.text.trim();
  let pageType: CoTeacherTranscribeResult['pageType'] = 'HANDWRITING_ONLY';
  let marked = raw;
  const tagMatch = raw.match(/^\s*PAGE_TYPE\s*:\s*(HANDWRITING_ONLY|MIXED_PAGE|TYPED_ONLY|FAKE_HANDWRITING)/);
  if (tagMatch) {
    pageType = tagMatch[1] as CoTeacherTranscribeResult['pageType'];
    marked = raw.slice(raw.indexOf(tagMatch[0]) + tagMatch[0].length).trim();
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
  if (session.studentId !== user.id && user.role !== 'ADMIN') {
    throw new HttpError(403, 'Only the session owner can finish this session.', 'FORBIDDEN');
  }
  if (session.sessionMode === 'RL_QUESTION') {
    return finishRLSession(user, cfg, session);
  }
  if (!session.task) {
    throw new HttpError(404, 'Co-Teacher task not found for this session.', 'TASK_NOT_FOUND');
  }
  if (session.status !== 'ACTIVE') {
    return buildSessionDetail(
      { ...session, task: session.task },
      user.role,
      cfg.defaultDailyMessageLimit,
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

  const studentFirst = session.studentName.split(/\s+/)[0] || 'Student';
  const closingControl = buildClosingControlPrompt({
    templateOverride:
      session.task.preset?.closingPromptOverride || cfg.closingPromptTemplate,
    studentFirst,
    studentFull: session.studentName,
    studentClass: session.studentClass || 'General'
  });

  const systemPrompt = buildCoTeacherSystemPrompt({
    templateOverride: cfg.systemPromptCore,
    teacherName: session.task.owner?.name?.trim() || 'your teacher',
    studentFirst,
    studentFull: session.studentName,
    studentClass: session.studentClass || 'General',
    exerciseType: session.task.exerciseType,
    rubric: session.task.rubric,
    questionText: session.task.questionText,
    introLine: session.task.introLine,
    bullets: normalizeStringArray(session.task.bullets),
    wordTarget: session.task.wordTarget,
    dailyLimit: session.dailyLimitSnapshot
  });

  const turns = buildConversationTurns(session.task, session.messages);
  turns.push({ role: 'user', content: closingControl });

  const aiResult = await invokeAiModel({
    taskType: 'co_teacher',
    operationName: 'CoTeacherSummary',
    systemPrompt,
    promptCache: cfg.usePromptCache,
    messages: turns,
    temperature: 0.3,
    maxOutputTokens: 3200
  });

  const cleaned = aiResult.text
    .replace(/\[\[EDUMENAI_END\]\]/g, '')
    .replace(/\[\[EDUMENAI_WB\]\]/g, '')
    .trim();

  const parts = cleaned.split(/===TEACHER===/i);
  const studentSummary = (parts[0] || cleaned).trim();
  let teacherReportRaw = (parts[1] || '').trim();

  // Automatic retry for Part 2 if truncated before ===TEACHER===
  if (!teacherReportRaw) {
    logger.warn({ sessionId }, '[CoTeacher] Part 2 missing from closing reply; requesting Part 2 separately.');
    try {
      const retryTurns: AiChatTurn[] = [
        ...turns,
        { role: 'assistant', content: studentSummary },
        { role: 'user', content: TEACHER_PART_ONLY_PROMPT }
      ];
      const part2Res = await invokeAiModel({
        taskType: 'co_teacher',
        operationName: 'CoTeacherSummaryPart2',
        systemPrompt,
        promptCache: cfg.usePromptCache,
        messages: retryTurns,
        temperature: 0.2,
        maxOutputTokens: 1200
      });
      teacherReportRaw = part2Res.text.split(/===TEACHER===/i).pop()?.trim() || '';
    } catch (err) {
      logger.error({ err, sessionId }, '[CoTeacher] Second attempt at Part 2 failed');
    }
  }

  const parsedTeacher = teacherReportRaw ? parseTeacherReportText(teacherReportRaw) : null;

  let creditsCharged = 0;
  let estimatedCostUsd = 0;
  if (!session.isPreview) {
    const deduction = await deductCreditsForAiUsage({
      studentUser: user,
      instructorId: session.instructorId,
      provider: aiResult.provider,
      model: aiResult.model,
      promptTokens: aiResult.usage.promptTokens,
      completionTokens: aiResult.usage.completionTokens,
      tokensUsed: aiResult.usage.totalTokens,
      operation: 'co_teacher_summary'
    }).catch(() => null);
    if (deduction) {
      creditsCharged = deduction.creditsDeducted;
      estimatedCostUsd = deduction.estimatedCostUsd ?? 0;
    }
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
        promptTokens: aiResult.usage.promptTokens,
        completionTokens: aiResult.usage.completionTokens,
        cacheReadTokens: aiResult.usage.cacheReadTokens ?? null,
        cacheWriteTokens: aiResult.usage.cacheWriteTokens ?? null,
        latencyMs: aiResult.latencyMs
      }
    }),
    prisma.coTeacherSession.update({
      where: { id: session.id },
      data: {
        status: 'COMPLETED',
        studentSummary,
        teacherReportRaw: teacherReportRaw || null,
        teacherReportParsed: parsedTeacher
          ? (parsedTeacher as unknown as Prisma.InputJsonValue)
          : undefined,
        classification: parsedTeacher?.classification ?? null,
        finishedAt: new Date(),
        totalInputTokens: { increment: aiResult.usage.promptTokens ?? 0 },
        totalOutputTokens: { increment: aiResult.usage.completionTokens ?? 0 },
        totalCacheReadTokens: { increment: aiResult.usage.cacheReadTokens ?? 0 },
        totalCacheWriteTokens: { increment: aiResult.usage.cacheWriteTokens ?? 0 },
        estimatedCostUsd: { increment: estimatedCostUsd },
        creditsCharged: { increment: creditsCharged }
      }
    })
  ]);

  // Deliver Teacher Report + Student Copy via Telegram (non-blocking)
  if (!session.isPreview && parsedTeacher) {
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

    const teacherPdf = await generateSessionPdfBuffer(session.id, 'teacher').catch(() => null);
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
    if (user.telegramId?.trim()) {
      const studentPdf = await generateSessionPdfBuffer(session.id, 'student').catch(() => null);
      await sendTelegramMessage(
        user.telegramId.trim(),
        `🎓 <b>EdumenAI CO-TEACHER - your writing summary</b>\n\n${escapeTelegramHtml(stripCoTeacherMarks(studentSummary).slice(0, 3500))}`,
        'HTML'
      ).catch(() => null);
      if (studentPdf) {
        await sendTelegramDocument(
          user.telegramId.trim(),
          studentPdf.buffer,
          studentPdf.filename,
          '📄 Keep this copy of your work and feedback.'
        ).catch(() => null);
      }
    }
  }

  return getCoTeacherSessionById(user, session.id);
}

// ============================================================================
// PDF EXPORT & LEAVE NOTICE
// ============================================================================

export async function generateSessionPdfBuffer(
  sessionId: string,
  audience: 'student' | 'teacher'
): Promise<{ buffer: Buffer; filename: string }> {
  const cfg = await getCoTeacherAdminConfig();
  const session = await prisma.coTeacherSession.findUnique({
    where: { id: sessionId },
    include: {
      task: { include: { owner: { select: { name: true } }, preset: true } },
      messages: { orderBy: { createdAt: 'asc' } }
    }
  });
  if (!session || !session.task) {
    throw new HttpError(404, 'Co-Teacher session not found.', 'SESSION_NOT_FOUND');
  }

  const meta = CO_TEACHER_EXERCISE_META[session.task.exerciseType];
  if (audience === 'student') {
    const body =
      `${session.studentName} · ${session.studentClass || 'General'}\n` +
      `${nowStamp()}\n\n` +
      (session.studentSummary || buildPlainTranscript(session.messages, session.studentName));
    const buffer = await buildCoTeacherPdfBuffer(`Your writing summary · ${meta.label}`, body);
    return {
      buffer,
      filename: `EdumenAI_Summary_${safeFileName(session.studentName)}.pdf`
    };
  }

  const teacherBody =
    `Student: ${session.studentName}\n` +
    `Class: ${session.studentClass || 'General'}\n` +
    `Subject: ${cfg.subjectLabel}\n` +
    `Task: ${meta.label}\n` +
    `Time: ${nowStamp()}\n` +
    `Status: ${session.status}\n` +
    `CLASSIFICATION: ${session.classification || 'N/A'}\n` +
    (session.wellbeingFlagged
      ? `WELLBEING: please check on this student in person.\n${session.wellbeingNote || ''}\n`
      : '') +
    `Conduct incidents: ${session.conductCount}\n\n` +
    `${session.teacherReportRaw || '(No teacher report generated yet)'}\n\n` +
    `----------------------------------------\nSTUDENT'S CLOSING SUMMARY\n\n` +
    `${session.studentSummary || '(Session not finished)'}`;

  const buffer = await buildCoTeacherPdfBuffer(`Session Report · ${meta.label}`, teacherBody);
  return {
    buffer,
    filename: `EdumenAI_Report_${safeFileName(session.studentName)}.pdf`
  };
}

export async function recordCoTeacherLeaveNotice(user: User, sessionId: string): Promise<void> {
  const cfg = await getCoTeacherAdminConfig();
  if (!cfg.sendLeaveNoticeToTelegram) return;

  const session = await prisma.coTeacherSession.findUnique({
    where: { id: sessionId },
    include: {
      task: true,
      messages: { orderBy: { createdAt: 'asc' } }
    }
  });
  if (
    !session ||
    session.studentId !== user.id ||
    session.isPreview ||
    session.status !== 'ACTIVE' ||
    session.studentMessageCount < 1
  ) {
    return;
  }
  // Avoid spamming leave notices within 5 minutes
  if (session.leaveNotifiedAt && Date.now() - session.leaveNotifiedAt.getTime() < 5 * 60_000) {
    return;
  }

  await prisma.coTeacherSession.update({
    where: { id: session.id },
    data: { leaveNotifiedAt: new Date() }
  });

  if (!session.task) return;
  const meta = CO_TEACHER_EXERCISE_META[session.task.exerciseType];
  const taskTargetIds = normalizeStringArray(session.task.telegramTargetIds);
  const limitText = session.dailyLimitSnapshot
    ? `${session.studentMessageCount} of ${session.dailyLimitSnapshot}`
    : `${session.studentMessageCount}`;

  const html =
    `ℹ️ <b>EdumenAI CO-TEACHER - Left without finishing</b>\n` +
    `Student: ${escapeTelegramHtml(session.studentName)} (${escapeTelegramHtml(session.studentClass || 'General')})\n` +
    `Task: ${escapeTelegramHtml(meta.label)}\n` +
    `Messages used: ${limitText}\n` +
    (session.distressSeen
      ? `Note: an upset or wellbeing word appeared in this session.\n`
      : '') +
    `The student may return later today to continue and finish.`;

  const chatIds = await resolveTeacherTelegramChatIds(session.instructorId, taskTargetIds);
  for (const chatId of chatIds) {
    await sendTelegramMessage(chatId, html, 'HTML').catch(() => null);
  }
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

export async function deleteCoTeacherExtract(id: string): Promise<void> {
  await prisma.coTeacherPastPaperExtract.delete({ where: { id } });
}
