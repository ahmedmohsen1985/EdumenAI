import type {
  CoTeacherClassification,
  CoTeacherMessage,
  CoTeacherPaper,
  CoTeacherPaperQuestion,
  CoTeacherSession,
  ExerciseSkill,
  Prisma,
  User
} from '@prisma/client';
import {
  CO_TEACHER_RL_CONCERNS,
  type CoTeacherAdminConfigView,
  type CoTeacherAudioCueGroup,
  type CoTeacherMessageView,
  type CoTeacherPaperQuestionAdminView,
  type CoTeacherPaperQuestionPublicView,
  type CoTeacherPaperSummaryView,
  type CoTeacherRLConcern,
  type CoTeacherRLPaperDetailPublicView,
  type CoTeacherRLSecret,
  type CoTeacherRLSkill,
  type CoTeacherSessionDetailView,
  type CreateCoTeacherPaperInput,
  type SendCoTeacherMessageInput,
  type StartCoTeacherRLSessionInput,
  type UpdateCoTeacherPaperInput,
  type UpsertCoTeacherPaperQuestionInput
} from '@edumenai/shared';
import { invokeAiModel, type AiChatTurn } from '../../ai-gateway/index.js';
import { clampText, sanitizeAssistantReply } from '../../lib/ai-reply-guard.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { saveAudioAsset } from '../audio-asset.service.js';
import { checkCreditEligibility, deductCreditsForAiUsage } from '../credits.service.js';
import { HttpError } from '../exercise.service.js';
import { createNotification } from '../notification.service.js';
import { listTelegramTargets, sendTelegramMessage } from '../telegram.service.js';
import {
  buildRLQuestionBlock,
  checkRLAntiLeak,
  DEFAULT_RL_SUMMARY_PROMPT,
  DEFAULT_RL_SYSTEM_PROMPT_CORE,
  sanitizeRLReply,
  type RLQuestionPromptInput
} from './co-teacher-rl.prompts.js';
import {
  buildWellbeingSummaryLine,
  escapeTelegramHtml,
  matchedDistress,
  matchedProfanity,
  matchedWellbeing,
  quoteTelegramEvidence
} from './co-teacher.safety.js';

function todayUtcDay(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
}

function parseParasJson(raw: unknown): Array<[string | null, string]> {
  if (!Array.isArray(raw)) return [];
  const out: Array<[string | null, string]> = [];
  for (const item of raw) {
    if (Array.isArray(item) && item.length >= 2) {
      out.push([
        item[0] === null || item[0] === undefined ? null : String(item[0]),
        String(item[1] ?? '')
      ]);
    }
  }
  return out;
}

function parseOptionsJson(raw: unknown): Array<[string, string]> | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: Array<[string, string]> = [];
  for (const item of raw) {
    if (Array.isArray(item) && item.length >= 2) {
      out.push([String(item[0]), String(item[1])]);
    }
  }
  return out.length > 0 ? out : null;
}

function parseStringArrayJson(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out = raw.filter((x): x is string => typeof x === 'string');
  return out.length > 0 ? out : null;
}

function parseSecretJson(raw: unknown): CoTeacherRLSecret {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    answer:
      typeof r.answer === 'string' || Array.isArray(r.answer)
        ? (r.answer as string | string[])
        : null,
    msText: typeof r.msText === 'string' ? r.msText : '',
    ms: Array.isArray(r.ms) ? r.ms.map(String) : null,
    teacherMs: typeof r.teacherMs === 'string' ? r.teacherMs : null,
    guide: typeof r.guide === 'string' ? r.guide : null,
    why: r.why && typeof r.why === 'object' && !Array.isArray(r.why)
      ? (r.why as Record<string, string>)
      : null,
    reveal: typeof r.reveal === 'string' ? r.reveal : null,
    ideas: Array.isArray(r.ideas) ? r.ideas.map(String) : null,
    hl: typeof r.hl === 'string' ? r.hl : null,
    model: typeof r.model === 'string' ? r.model : null,
    leakBan: typeof r.leakBan === 'string' ? r.leakBan : null
  };
}

function parseAudioCuesJson(raw: unknown): CoTeacherAudioCueGroup[] {
  if (!Array.isArray(raw)) return [];
  const out: CoTeacherAudioCueGroup[] = [];
  for (const grp of raw) {
    if (!grp || typeof grp !== 'object') continue;
    const g = grp as Record<string, unknown>;
    if (typeof g.group !== 'string' || !Array.isArray(g.items)) continue;
    const items: Array<{ label: string; seconds: number }> = [];
    for (const item of g.items) {
      if (!item || typeof item !== 'object') continue;
      const it = item as Record<string, unknown>;
      if (typeof it.label === 'string' && typeof it.seconds === 'number') {
        items.push({ label: it.label, seconds: it.seconds });
      }
    }
    if (items.length > 0) {
      out.push({ group: g.group, items });
    }
  }
  return out;
}

export function toPaperSummaryView(
  paper: CoTeacherPaper & { _count?: { questions: number } }
): CoTeacherPaperSummaryView {
  return {
    id: paper.id,
    skill: (paper.skill === 'LISTENING' ? 'LISTENING' : 'READING') as CoTeacherRLSkill,
    series: paper.series,
    fileKey: paper.fileKey,
    subject: paper.subject,
    hasAudio: Boolean(paper.audioAssetId),
    audioCues: parseAudioCuesJson(paper.audioCuesJson),
    audioNote: paper.audioNote ?? null,
    isActive: paper.isActive,
    sortOrder: paper.sortOrder,
    questionCount: paper._count?.questions ?? 0,
    createdAt: paper.createdAt.toISOString(),
    updatedAt: paper.updatedAt.toISOString()
  };
}

export function toPublicRLQuestionView(
  q: CoTeacherPaperQuestion,
  paper: CoTeacherPaper,
  hideTranscript = false
): CoTeacherPaperQuestionPublicView {
  const skill = (paper.skill === 'LISTENING' ? 'LISTENING' : 'READING') as CoTeacherRLSkill;
  return {
    id: q.id,
    paperId: q.paperId,
    paperSkill: skill,
    paperSeries: paper.series,
    externalId: q.externalId,
    num: q.num,
    textIndex: q.textIndex,
    textNumber: q.textNumber,
    textTitle: q.textTitle,
    textName: q.textName,
    partIndex: q.partIndex,
    partIntro: q.partIntro,
    paras: hideTranscript ? [] : parseParasJson(q.parasJson),
    questionOrder: q.questionOrder,
    type: q.type,
    marks: q.marks,
    stem: q.stem,
    options: parseOptionsJson(q.optionsJson),
    boxes: q.boxes,
    boxLabels: parseStringArrayJson(q.boxLabelsJson),
    need: q.need,
    isActive: q.isActive
  };
}

export function toAdminRLQuestionView(
  q: CoTeacherPaperQuestion,
  paper: CoTeacherPaper
): CoTeacherPaperQuestionAdminView {
  return {
    ...toPublicRLQuestionView(q, paper, false),
    secret: parseSecretJson(q.secretJson),
    createdAt: q.createdAt.toISOString(),
    updatedAt: q.updatedAt.toISOString()
  };
}

function toPromptQuestionInput(
  q: CoTeacherPaperQuestion,
  paper: CoTeacherPaper
): RLQuestionPromptInput {
  return {
    skill: (paper.skill === 'LISTENING' ? 'LISTENING' : 'READING') as CoTeacherRLSkill,
    series: paper.series,
    subject: paper.subject,
    textTitle: q.textTitle,
    textName: q.textName,
    partIntro: q.partIntro,
    paras: parseParasJson(q.parasJson),
    num: q.num,
    type: q.type,
    marks: q.marks,
    stem: q.stem,
    options: parseOptionsJson(q.optionsJson),
    boxes: q.boxes,
    need: q.need,
    secret: parseSecretJson(q.secretJson)
  };
}

/* ---------- Public Bank Queries ---------- */

async function readRLToggleFlags(
  provided?: Pick<CoTeacherAdminConfigView, 'isEnabled' | 'enableReading' | 'enableListening'>
): Promise<{ isEnabled: boolean; enableReading: boolean; enableListening: boolean }> {
  if (provided) {
    return provided;
  }
  try {
    const row = await prisma.coTeacherConfig.findUnique({
      where: { key: 'default' },
      select: { isEnabled: true, enableReading: true, enableListening: true }
    });
    return row ?? { isEnabled: true, enableReading: true, enableListening: true };
  } catch {
    return { isEnabled: true, enableReading: true, enableListening: true };
  }
}

function assertRLSessionQuestionActive(
  user: User,
  config: CoTeacherAdminConfigView,
  question: CoTeacherPaperQuestion & { paper: CoTeacherPaper }
): void {
  if (user.role === 'ADMIN') return;
  if (!config.isEnabled) {
    throw new HttpError(403, 'EdumenAI Co-Teacher is currently paused.', 'CO_TEACHER_DISABLED');
  }
  if (question.paper.skill === 'READING' && !config.enableReading) {
    throw new HttpError(403, 'Reading Co-Teacher is currently disabled.', 'RL_SKILL_DISABLED');
  }
  if (question.paper.skill === 'LISTENING' && !config.enableListening) {
    throw new HttpError(403, 'Listening Co-Teacher is currently disabled.', 'RL_SKILL_DISABLED');
  }
  if (!question.isActive || !question.paper.isActive) {
    throw new HttpError(404, 'This past-paper question is no longer available.', 'RL_QUESTION_NOT_FOUND');
  }
}

export async function listPublicRLPapers(
  skill?: CoTeacherRLSkill,
  options?: {
    isAdmin?: boolean;
    config?: Pick<CoTeacherAdminConfigView, 'isEnabled' | 'enableReading' | 'enableListening'>;
  }
): Promise<CoTeacherPaperSummaryView[]> {
  if (!options?.isAdmin) {
    const cfg = await readRLToggleFlags(options?.config);
    if (!cfg.isEnabled) {
      return [];
    }
    const allowedSkills: ExerciseSkill[] = [];
    if (cfg.enableReading) allowedSkills.push('READING');
    if (cfg.enableListening) allowedSkills.push('LISTENING');
    if (allowedSkills.length === 0) {
      return [];
    }
    if (skill && !allowedSkills.includes(skill as ExerciseSkill)) {
      return [];
    }
    try {
      const rows = await prisma.coTeacherPaper.findMany({
        where: {
          isActive: true,
          skill: skill ? (skill as ExerciseSkill) : { in: allowedSkills }
        },
        orderBy: [{ sortOrder: 'desc' }, { series: 'desc' }],
        include: { _count: { select: { questions: { where: { isActive: true } } } } }
      });
      return rows.map(toPaperSummaryView);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'P2021' || code === 'P2022') return [];
      throw err;
    }
  }

  try {
    const rows = await prisma.coTeacherPaper.findMany({
      where: {
        isActive: true,
        ...(skill ? { skill: skill as ExerciseSkill } : { skill: { in: ['READING', 'LISTENING'] } })
      },
      orderBy: [{ sortOrder: 'desc' }, { series: 'desc' }],
      include: { _count: { select: { questions: { where: { isActive: true } } } } }
    });
    return rows.map(toPaperSummaryView);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'P2021' || code === 'P2022') return [];
    throw err;
  }
}

export async function getPublicRLPaperDetail(
  paperIdOrKey: string,
  options?: {
    isAdmin?: boolean;
    config?: Pick<CoTeacherAdminConfigView, 'isEnabled' | 'enableReading' | 'enableListening'>;
  }
): Promise<CoTeacherRLPaperDetailPublicView> {
  let cfg: { isEnabled: boolean; enableReading: boolean; enableListening: boolean } | null = null;
  if (!options?.isAdmin) {
    cfg = await readRLToggleFlags(options?.config);
    if (!cfg.isEnabled) {
      throw new HttpError(403, 'EdumenAI Co-Teacher is currently disabled.', 'CO_TEACHER_DISABLED');
    }
  }

  const paper = await prisma.coTeacherPaper.findFirst({
    where: {
      isActive: true,
      OR: [{ id: paperIdOrKey }, { fileKey: paperIdOrKey }]
    },
    include: {
      _count: { select: { questions: { where: { isActive: true } } } },
      questions: {
        where: { isActive: true },
        orderBy: [{ questionOrder: 'asc' }, { num: 'asc' }]
      }
    }
  });
  if (!paper) {
    throw new HttpError(404, 'Exam paper not found.', 'RL_PAPER_NOT_FOUND');
  }
  if (!options?.isAdmin && cfg) {
    if (
      (paper.skill === 'READING' && !cfg.enableReading) ||
      (paper.skill === 'LISTENING' && !cfg.enableListening)
    ) {
      throw new HttpError(
        403,
        'This Reading & Listening Co-Teacher module is currently disabled.',
        'RL_SKILL_DISABLED'
      );
    }
  }
  const hideListeningInList = paper.skill === 'LISTENING';
  return {
    paper: toPaperSummaryView(paper),
    questions: paper.questions.map((q) => toPublicRLQuestionView(q, paper, hideListeningInList))
  };
}

export async function getRLPaperAudioAsset(
  paperIdOrKey: string,
  allowInactive = false,
  config?: Pick<CoTeacherAdminConfigView, 'isEnabled' | 'enableReading' | 'enableListening'>
): Promise<{ id: string }> {
  if (!allowInactive) {
    const cfg = await readRLToggleFlags(config);
    if (!cfg.isEnabled) {
      throw new HttpError(403, 'EdumenAI Co-Teacher is currently disabled.', 'CO_TEACHER_DISABLED');
    }
    if (!cfg.enableListening) {
      throw new HttpError(403, 'Listening Co-Teacher is currently disabled.', 'RL_SKILL_DISABLED');
    }
  }
  const paper = await prisma.coTeacherPaper.findFirst({
    where: {
      OR: [{ id: paperIdOrKey }, { fileKey: paperIdOrKey }]
    },
    select: {
      isActive: true,
      audioAssetId: true
    }
  });
  if (!paper || (!allowInactive && !paper.isActive) || !paper.audioAssetId) {
    throw new HttpError(404, 'No audio recording attached to this paper.', 'RL_AUDIO_NOT_FOUND');
  }
  return { id: paper.audioAssetId };
}

/* ---------- Admin Bank CRUD ---------- */

export async function listAdminRLPapers(
  skill?: CoTeacherRLSkill
): Promise<CoTeacherPaperSummaryView[]> {
  try {
    const rows = await prisma.coTeacherPaper.findMany({
      where: skill ? { skill: skill as ExerciseSkill } : { skill: { in: ['READING', 'LISTENING'] } },
      orderBy: [{ sortOrder: 'desc' }, { series: 'desc' }],
      include: { _count: { select: { questions: true } } }
    });
    return rows.map(toPaperSummaryView);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'P2021' || code === 'P2022') return [];
    throw err;
  }
}

export async function createAdminRLPaper(
  input: CreateCoTeacherPaperInput
): Promise<CoTeacherPaperSummaryView> {
  const skill = input.skill;
  const series = input.series.trim();
  const fileKey =
    input.fileKey?.trim() ||
    `${skill.toLowerCase()}_${series.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}.json`;

  const existing = await prisma.coTeacherPaper.findUnique({ where: { fileKey } });
  if (existing) {
    throw new HttpError(409, `A paper with key "${fileKey}" already exists.`, 'RL_PAPER_EXISTS');
  }

  const created = await prisma.coTeacherPaper.create({
    data: {
      skill: skill as ExerciseSkill,
      series,
      fileKey,
      subject: input.subject?.trim() || 'Oxford AQA IGCSE ESL (9280)',
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? 100
    },
    include: { _count: { select: { questions: true } } }
  });

  return toPaperSummaryView(created);
}

export async function updateAdminRLPaper(
  paperId: string,
  input: UpdateCoTeacherPaperInput
): Promise<CoTeacherPaperSummaryView> {
  const existing = await prisma.coTeacherPaper.findUnique({ where: { id: paperId } });
  if (!existing) {
    throw new HttpError(404, 'Paper not found.', 'RL_PAPER_NOT_FOUND');
  }

  const updated = await prisma.coTeacherPaper.update({
    where: { id: paperId },
    data: {
      ...(input.skill !== undefined ? { skill: input.skill as ExerciseSkill } : {}),
      ...(input.series !== undefined ? { series: input.series.trim() } : {}),
      ...(input.fileKey !== undefined ? { fileKey: input.fileKey.trim() } : {}),
      ...(input.subject !== undefined ? { subject: input.subject.trim() } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {})
    },
    include: { _count: { select: { questions: true } } }
  });

  return toPaperSummaryView(updated);
}

export async function deleteAdminRLPaper(paperId: string): Promise<void> {
  const existing = await prisma.coTeacherPaper.findUnique({
    where: { id: paperId },
    select: { id: true, audioAssetId: true }
  });
  if (!existing) {
    throw new HttpError(404, 'Paper not found.', 'RL_PAPER_NOT_FOUND');
  }
  await prisma.coTeacherPaper.delete({ where: { id: paperId } });
  if (existing.audioAssetId) {
    await prisma.exerciseAudioAsset
      .delete({ where: { id: existing.audioAssetId } })
      .catch(() => null);
  }
}

export async function listAdminRLPaperQuestions(
  paperId: string
): Promise<CoTeacherPaperQuestionAdminView[]> {
  const paper = await prisma.coTeacherPaper.findUnique({
    where: { id: paperId },
    include: {
      questions: {
        orderBy: [{ questionOrder: 'asc' }, { num: 'asc' }]
      }
    }
  });
  if (!paper) {
    throw new HttpError(404, 'Paper not found.', 'RL_PAPER_NOT_FOUND');
  }
  return paper.questions.map((q) => toAdminRLQuestionView(q, paper));
}

export async function upsertAdminRLPaperQuestion(
  paperId: string,
  input: UpsertCoTeacherPaperQuestionInput
): Promise<CoTeacherPaperQuestionAdminView> {
  const paper = await prisma.coTeacherPaper.findUnique({ where: { id: paperId } });
  if (!paper) {
    throw new HttpError(404, 'Paper not found.', 'RL_PAPER_NOT_FOUND');
  }

  const saved = await prisma.coTeacherPaperQuestion.upsert({
    where: {
      paperId_externalId: {
        paperId,
        externalId: input.externalId.trim()
      }
    },
    create: {
      paperId,
      externalId: input.externalId.trim(),
      num: input.num.trim(),
      textIndex: input.textIndex ?? 0,
      textNumber: input.textNumber ?? 1,
      textTitle: input.textTitle.trim(),
      textName: input.textName.trim(),
      partIndex: input.partIndex ?? 0,
      partIntro: input.partIntro ?? null,
      parasJson: (input.paras ?? []) as unknown as Prisma.InputJsonValue,
      questionOrder: input.questionOrder ?? 0,
      type: input.type ?? 'WRITTEN',
      marks: input.marks ?? 1,
      stem: input.stem.trim(),
      optionsJson: (input.options ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
      boxes: input.boxes ?? 1,
      boxLabelsJson: (input.boxLabels ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
      need: input.need ?? null,
      secretJson: input.secret as unknown as Prisma.InputJsonValue,
      isActive: input.isActive ?? true
    },
    update: {
      num: input.num.trim(),
      textIndex: input.textIndex ?? 0,
      textNumber: input.textNumber ?? 1,
      textTitle: input.textTitle.trim(),
      textName: input.textName.trim(),
      partIndex: input.partIndex ?? 0,
      partIntro: input.partIntro ?? null,
      parasJson: (input.paras ?? []) as unknown as Prisma.InputJsonValue,
      questionOrder: input.questionOrder ?? 0,
      type: input.type ?? 'WRITTEN',
      marks: input.marks ?? 1,
      stem: input.stem.trim(),
      optionsJson: (input.options ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
      boxes: input.boxes ?? 1,
      boxLabelsJson: (input.boxLabels ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
      need: input.need ?? null,
      secretJson: input.secret as unknown as Prisma.InputJsonValue,
      isActive: input.isActive ?? true
    }
  });

  return toAdminRLQuestionView(saved, paper);
}

export async function setAdminRLPaperQuestionActive(
  questionId: string,
  isActive: boolean
): Promise<CoTeacherPaperQuestionAdminView> {
  const existing = await prisma.coTeacherPaperQuestion.findUnique({
    where: { id: questionId },
    include: { paper: true }
  });
  if (!existing) {
    throw new HttpError(404, 'Question not found.', 'RL_QUESTION_NOT_FOUND');
  }
  const updated = await prisma.coTeacherPaperQuestion.update({
    where: { id: questionId },
    data: { isActive }
  });
  return toAdminRLQuestionView(updated, existing.paper);
}

export async function deleteAdminRLPaperQuestion(questionId: string): Promise<void> {
  const existing = await prisma.coTeacherPaperQuestion.findUnique({ where: { id: questionId } });
  if (!existing) {
    throw new HttpError(404, 'Question not found.', 'RL_QUESTION_NOT_FOUND');
  }
  await prisma.coTeacherPaperQuestion.delete({ where: { id: questionId } });
}

export async function uploadAdminRLPaperAudio(
  paperId: string,
  params: {
    buffer: Buffer;
    fileName?: string;
    mimeType: string;
    audioCues?: CoTeacherAudioCueGroup[];
    audioNote?: string | null;
  }
): Promise<CoTeacherPaperSummaryView> {
  const existing = await prisma.coTeacherPaper.findUnique({
    where: { id: paperId },
    select: { id: true, fileKey: true, audioAssetId: true }
  });
  if (!existing) {
    throw new HttpError(404, 'Paper not found.', 'RL_PAPER_NOT_FOUND');
  }
  const savedAsset = await saveAudioAsset({
    buffer: params.buffer,
    fileName: params.fileName || `${existing.fileKey.replace(/\.json$/i, '')}.mp3`,
    mimeType: params.mimeType || 'audio/mpeg'
  });

  let updated;
  try {
    updated = await prisma.coTeacherPaper.update({
      where: { id: paperId },
      data: {
        audioAssetId: savedAsset.assetId,
        ...(params.audioCues !== undefined
          ? { audioCuesJson: params.audioCues as unknown as Prisma.InputJsonValue }
          : {}),
        ...(params.audioNote !== undefined ? { audioNote: params.audioNote } : {})
      },
      include: { _count: { select: { questions: true } } }
    });
  } catch (err) {
    await prisma.exerciseAudioAsset
      .delete({ where: { id: savedAsset.assetId } })
      .catch((cleanupErr: unknown) => {
        logger.warn({ err: cleanupErr, assetId: savedAsset.assetId }, '[CoTeacher RL] Failed cleaning up orphaned uploaded audio');
      });
    throw err;
  }

  if (existing.audioAssetId && existing.audioAssetId !== savedAsset.assetId) {
    await prisma.exerciseAudioAsset
      .delete({ where: { id: existing.audioAssetId } })
      .catch((cleanupErr: unknown) => {
        logger.warn({ err: cleanupErr, assetId: existing.audioAssetId }, '[CoTeacher RL] Failed deleting replaced audio asset');
      });
  }

  return toPaperSummaryView(updated);
}

/* ---------- RL Session Lifecycle ---------- */

function toMessageView(m: CoTeacherMessage): CoTeacherMessageView {
  return {
    id: m.id,
    role: m.role === 'assistant' ? 'assistant' : 'user',
    origin: m.origin,
    content: m.content,
    rawTranscription: m.rawTranscription ?? null,
    pageType: m.pageType ?? null,
    createdAt: m.createdAt.toISOString()
  };
}

export function buildRLSessionDetailView(
  session: CoTeacherSession,
  question: CoTeacherPaperQuestion,
  paper: CoTeacherPaper,
  messages: CoTeacherMessage[],
  isStaff: boolean,
  resumed: boolean
): CoTeacherSessionDetailView {
  const skill = (paper.skill === 'LISTENING' ? 'LISTENING' : 'READING') as CoTeacherRLSkill;
  const concern = (session.rlConcern || 'hint') as CoTeacherRLConcern;
  const hideTranscript =
    skill === 'LISTENING' &&
    session.status === 'ACTIVE' &&
    (concern === 'hint' ||
      (concern !== 'ms' &&
        !session.rlInitialAnswer?.trim() &&
        session.studentMessageCount === 0));
  const canSendMessage = session.status === 'ACTIVE';

  return {
    id: session.id,
    sessionMode: 'RL_QUESTION',
    taskId: null,
    taskShareCode: null,
    taskTitle: `${paper.series} ${skill === 'LISTENING' ? 'Listening' : 'Reading'} · Q${question.num}`,
    exerciseType: 'EX4_ARTICLE',
    exerciseLabel: `${skill === 'LISTENING' ? 'Listening' : 'Reading'} · ${paper.series}`,
    paperQuestionId: question.id,
    rlSkill: skill,
    rlSeries: paper.series,
    rlQuestionNum: question.num,
    rlConcern: concern,
    rlNeedsMarkReview: session.rlNeedsMarkReview,
    rlOutcome: session.rlOutcome ?? null,
    rlReteachNote: isStaff ? (session.rlReteachNote ?? null) : null,
    studentId: session.studentId,
    studentName: session.studentName,
    studentClass: session.studentClass ?? null,
    instructorId: session.instructorId ?? null,
    sessionDay: session.sessionDay,
    isPreview: session.isPreview,
    status: session.status,
    studentMessageCount: session.studentMessageCount,
    dailyLimitSnapshot: null,
    conductCount: session.conductCount,
    wellbeingFlagged: session.wellbeingFlagged,
    wellbeingNote: isStaff ? (session.wellbeingNote ?? null) : null,
    classification: session.classification ?? null,
    totalInputTokens: session.totalInputTokens,
    totalOutputTokens: session.totalOutputTokens,
    totalCacheReadTokens: session.totalCacheReadTokens,
    creditsCharged: session.creditsCharged,
    finishedAt: session.finishedAt ? session.finishedAt.toISOString() : null,
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
    task: null,
    rlQuestion: toPublicRLQuestionView(question, paper, hideTranscript),
    rlPaperId: paper.id,
    rlPaperHasAudio: Boolean(paper.audioAssetId),
    rlAudioCues: parseAudioCuesJson(paper.audioCuesJson),
    rlAudioNote: paper.audioNote ?? null,
    rlInitialAnswer: session.rlInitialAnswer ?? null,
    rlInitialMark: session.rlInitialMark ?? null,
    rlTargetWord: session.rlTargetWord ?? null,
    rlStudentNote: session.rlStudentNote ?? null,
    messages: messages.map(toMessageView),
    studentSummary: session.studentSummary ?? null,
    teacherReportRaw: isStaff ? (session.teacherReportRaw ?? null) : undefined,
    teacherReportParsed: undefined,
    canSendMessage,
    remainingMessages: null,
    resumed
  };
}

const RL_MAX_HISTORY_TURNS = 24;
const RL_MAX_TURN_CHARS = 12_000;

function buildRLSystemPromptParts(
  config: CoTeacherAdminConfigView,
  question: CoTeacherPaperQuestion,
  paper: CoTeacherPaper,
  session: {
    studentName: string;
    rlConcern: string | null;
    rlInitialAnswer: string | null;
    rlInitialMark: string | null;
    rlTargetWord: string | null;
  }
): { staticSystemPrompt: string; dynamicSystemContext: string } {
  const core = config.rlSystemPromptCore?.trim() || DEFAULT_RL_SYSTEM_PROMPT_CORE;
  const firstName = session.studentName.trim().split(/\s+/)[0] || 'Student';
  const concern = (session.rlConcern || 'hint') as CoTeacherRLConcern;
  const { staticQuestionBlock, studentContextBlock } = buildRLQuestionBlock(
    toPromptQuestionInput(question, paper),
    {
      firstName,
      concern,
      answer: session.rlInitialAnswer,
      mark: session.rlInitialMark,
      word: session.rlTargetWord
    }
  );
  return {
    staticSystemPrompt: `${core}\n\n=====\n${staticQuestionBlock}`,
    dynamicSystemContext: studentContextBlock
  };
}

function buildRLChatTurns(history: ReadonlyArray<{ role: string; content: string }>): AiChatTurn[] {
  const recent =
    history.length > RL_MAX_HISTORY_TURNS
      ? [history[0]!, ...history.slice(-(RL_MAX_HISTORY_TURNS - 1))]
      : [...history];

  const chatTurns: AiChatTurn[] = [];
  for (const m of recent) {
    const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
    const content = clampText(m.content, RL_MAX_TURN_CHARS);
    if (!content) continue;
    if (chatTurns.length === 0 && role === 'assistant') {
      continue;
    }
    if (chatTurns.length > 0 && chatTurns[chatTurns.length - 1]!.role === role) {
      chatTurns[chatTurns.length - 1]!.content = clampText(
        `${chatTurns[chatTurns.length - 1]!.content}\n\n${content}`,
        RL_MAX_TURN_CHARS
      );
    } else {
      chatTurns.push({ role, content });
    }
  }
  return chatTurns;
}

function resolveRLRouteOverride(config: CoTeacherAdminConfigView) {
  return config.rlProviderOverride && config.rlModelOverride?.trim()
    ? {
        provider: config.rlProviderOverride,
        model: config.rlModelOverride.trim()
      }
    : null;
}

const RL_SUMMARY_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['reached', 'partly', 'stuck'] },
    summary: { type: 'string' },
    reteach: { type: 'string' }
  },
  required: ['outcome', 'summary', 'reteach'],
  additionalProperties: false
};

async function runRLTutorTurn(params: {
  user: User;
  config: CoTeacherAdminConfigView;
  session: {
    id: string;
    instructorId: string | null;
    studentName: string;
    rlConcern: string | null;
    rlInitialAnswer: string | null;
    rlInitialMark: string | null;
    rlTargetWord: string | null;
  };
  question: CoTeacherPaperQuestion;
  paper: CoTeacherPaper;
  history: ReadonlyArray<{ role: string; content: string }>;
  operationName: string;
}): Promise<{
  replyText: string;
  needsMarkReview: boolean;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  creditsCharged: number;
}> {
  const { user, config, session, question, paper, history, operationName } = params;
  const { staticSystemPrompt, dynamicSystemContext } = buildRLSystemPromptParts(
    config,
    question,
    paper,
    session
  );
  const chatTurns = buildRLChatTurns(history);
  const routeOverride = resolveRLRouteOverride(config);
  const promptQuestionInput = toPromptQuestionInput(question, paper);

  let aiRes = await invokeAiModel({
    taskType: 'co_teacher',
    operationName,
    systemPrompt: staticSystemPrompt,
    dynamicSystemContext,
    messages: chatTurns,
    temperature: 0.25,
    maxOutputTokens: 500,
    routeOverride,
    usePromptCache: config.usePromptCache
  });

  let totalIn = aiRes.usage.promptTokens ?? 0;
  let totalOut = aiRes.usage.completionTokens ?? 0;
  let totalCacheRead = aiRes.usage.cacheReadTokens ?? 0;
  let totalCacheWrite = aiRes.usage.cacheWriteTokens ?? 0;
  let totalLatency = aiRes.latencyMs;

  const studentMessagesText = history
    .filter((m) => m.role === 'user')
    .map((m) => m.content)
    .join('\n');

  const concern = (session.rlConcern || 'hint') as CoTeacherRLConcern;
  const leaked = checkRLAntiLeak({
    reply: aiRes.text,
    question: promptQuestionInput,
    concern,
    studentMessagesText
  });

  if (leaked.length > 0) {
    logger.info(
      { sessionId: session.id, leaked },
      '[CoTeacher RL] Anti-leak triggered; regenerating reply'
    );
    const correctionSuffix = `${dynamicSystemContext}\n\nANTI-LEAK REWRITE REQUIREMENT:\nYour last draft gave away part of the hidden answer, using these words before the student did: ${leaked.join(', ')}. Write the reply again without them and without hinting at them letter by letter. Point to the place in the text and ask a question instead.`;
    const retryRes = await invokeAiModel({
      taskType: 'co_teacher',
      operationName: `${operationName}_AntiLeakRetry`,
      systemPrompt: staticSystemPrompt,
      dynamicSystemContext: correctionSuffix,
      messages: chatTurns,
      temperature: 0.2,
      maxOutputTokens: 500,
      routeOverride,
      usePromptCache: config.usePromptCache
    });
    if (retryRes.text.trim()) {
      aiRes = retryRes;
    }
    totalIn += retryRes.usage.promptTokens ?? 0;
    totalOut += retryRes.usage.completionTokens ?? 0;
    totalCacheRead += retryRes.usage.cacheReadTokens ?? 0;
    totalCacheWrite += retryRes.usage.cacheWriteTokens ?? 0;
    totalLatency += retryRes.latencyMs;
  }

  let loopGuard = sanitizeAssistantReply(aiRes.text);
  if (loopGuard.hadRepetitionLoop) {
    logger.warn({ sessionId: session.id, model: aiRes.model }, '[CoTeacher RL] Repetition loop detected');
    if (loopGuard.reply.length < 40) {
      const retryRes = await invokeAiModel({
        taskType: 'co_teacher',
        operationName: `${operationName}_LoopRetry`,
        systemPrompt: staticSystemPrompt,
        dynamicSystemContext,
        messages: chatTurns,
        temperature: 0.55,
        maxOutputTokens: 500,
        routeOverride,
        usePromptCache: config.usePromptCache
      });
      totalIn += retryRes.usage.promptTokens ?? 0;
      totalOut += retryRes.usage.completionTokens ?? 0;
      totalCacheRead += retryRes.usage.cacheReadTokens ?? 0;
      totalCacheWrite += retryRes.usage.cacheWriteTokens ?? 0;
      totalLatency += retryRes.latencyMs;
      const retryGuard = sanitizeAssistantReply(retryRes.text);
      if (retryGuard.reply && (!retryGuard.hadRepetitionLoop || retryGuard.reply.length >= 40)) {
        const postLoopLeaked = checkRLAntiLeak({
          reply: retryGuard.reply,
          question: promptQuestionInput,
          concern,
          studentMessagesText
        });
        if (postLoopLeaked.length > 0) {
          logger.warn(
            { sessionId: session.id, leaked: postLoopLeaked },
            '[CoTeacher RL] Loop retry leaked hidden answer; substituting safe Socratic prompt'
          );
          loopGuard = {
            reply: 'Let us look closely at the evidence in the text. Which exact words in the passage connect to your idea?',
            hadRepetitionLoop: true
          };
        } else {
          aiRes = retryRes;
          loopGuard = retryGuard;
        }
      } else {
        loopGuard = {
          reply: 'Let us focus on one small part of this question. Which sentence in the text connects to your idea?',
          hadRepetitionLoop: true
        };
      }
    }
  }

  const sanitized = sanitizeRLReply(loopGuard.reply);

  let creditsCharged = 0;
  let estimatedCostUsd = 0;
  const deduction = await deductCreditsForAiUsage({
    studentUser: user,
    instructorId: session.instructorId,
    provider: aiRes.provider,
    model: aiRes.model,
    promptTokens: totalIn,
    completionTokens: totalOut,
    tokensUsed: totalIn + totalOut,
    operation: 'co_teacher_turn'
  }).catch((err: unknown) => {
    logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Credit deduction failed');
    return null;
  });
  if (deduction) {
    creditsCharged = deduction.creditsDeducted;
    estimatedCostUsd = deduction.estimatedCostUsd ?? 0;
  }

  return {
    replyText: sanitized.text,
    needsMarkReview: sanitized.needsMarkReview,
    provider: aiRes.provider,
    model: aiRes.model,
    inputTokens: totalIn,
    outputTokens: totalOut,
    cacheReadTokens: totalCacheRead,
    cacheWriteTokens: totalCacheWrite,
    estimatedCostUsd,
    latencyMs: totalLatency,
    creditsCharged
  };
}

export async function startOrResumeRLSession(
  user: User,
  config: CoTeacherAdminConfigView,
  input: StartCoTeacherRLSessionInput
): Promise<CoTeacherSessionDetailView> {
  if (!config.isEnabled && user.role !== 'ADMIN') {
    throw new HttpError(403, 'EdumenAI Co-Teacher is currently paused.', 'CO_TEACHER_DISABLED');
  }

  const question = await prisma.coTeacherPaperQuestion.findUnique({
    where: { id: input.paperQuestionId },
    include: { paper: true }
  });

  if (!question || !question.isActive || !question.paper.isActive) {
    throw new HttpError(404, 'This past-paper question is not available.', 'RL_QUESTION_NOT_FOUND');
  }

  const skill = question.paper.skill;
  if (skill === 'READING' && !config.enableReading && user.role !== 'ADMIN') {
    throw new HttpError(403, 'Reading Co-Teacher is currently disabled.', 'RL_SKILL_DISABLED');
  }
  if (skill === 'LISTENING' && !config.enableListening && user.role !== 'ADMIN') {
    throw new HttpError(403, 'Listening Co-Teacher is currently disabled.', 'RL_SKILL_DISABLED');
  }

  const concernMeta = CO_TEACHER_RL_CONCERNS[input.concern];
  const answer = input.answer?.trim() || '';
  const mark = input.mark?.trim() || '';
  const word = input.word?.trim() || '';
  const note = input.note?.trim() || '';

  if (concernMeta.needsAnswer && !answer) {
    throw new HttpError(400, 'Please enter your answer first.', 'ANSWER_REQUIRED');
  }
  if (concernMeta.needsAnswer && !mark) {
    throw new HttpError(400, 'Please select the mark you received.', 'MARK_REQUIRED');
  }
  if (input.concern === 'word' && !word) {
    throw new HttpError(400, 'Please enter the word or phrase you do not understand.', 'WORD_REQUIRED');
  }

  const isPreview = Boolean(input.isPreview && (user.role === 'ADMIN' || user.role === 'INSTRUCTOR'));
  const isStaff = user.role === 'ADMIN' || user.role === 'INSTRUCTOR';
  const sessionDay = todayUtcDay();

  // Enforce daily conduct termination check (non-preview)
  if (!isPreview) {
    const terminatedToday = await prisma.coTeacherSession.findFirst({
      where: {
        studentId: user.id,
        sessionMode: 'RL_QUESTION',
        sessionDay,
        status: 'TERMINATED_CONDUCT',
        isPreview: false
      },
      select: { id: true }
    });
    if (terminatedToday) {
      throw new HttpError(
        403,
        'Your Co-Teacher session was closed for conduct today. Please speak to your teacher.',
        'SESSION_TERMINATED_TODAY'
      );
    }
  }

  // Check if an active session already exists for this student + question + concern + answer
  const existing = await prisma.coTeacherSession.findFirst({
    where: {
      studentId: user.id,
      sessionMode: 'RL_QUESTION',
      paperQuestionId: question.id,
      rlConcern: input.concern,
      status: 'ACTIVE',
      isPreview
    },
    orderBy: { updatedAt: 'desc' },
    include: { messages: { orderBy: { createdAt: 'asc' } } }
  });

  if (existing && (existing.rlInitialAnswer || '') === answer) {
    return buildRLSessionDetailView(
      existing,
      question,
      question.paper,
      existing.messages,
      isStaff,
      true
    );
  }

  // Resolve linked instructor if student is enrolled in a class
  const enrollment = await prisma.studentInstructor.findFirst({
    where: { studentId: user.id, status: 'APPROVED' },
    select: { instructorId: true },
    orderBy: { respondedAt: 'desc' }
  });
  const instructorId = enrollment?.instructorId ?? null;

  // Enforce credit eligibility (Admins bypass blocking automatically inside checkCreditEligibility)
  await checkCreditEligibility(user, instructorId);

  // Build opening student message
  let firstMsg = `My concern: ${concernMeta.label.toLowerCase()}.`;
  if (answer) firstMsg += `\nMy answer: ${answer}`;
  if (mark) {
    firstMsg += `\nMy mark: ${mark === 'not marked' ? 'not marked yet' : `${mark} out of ${question.marks}`}`;
  }
  if (word) firstMsg += `\nThe word: ${word}`;
  if (note) firstMsg += `\n${note}`;

  const studentName = user.name?.trim() || user.email?.split('@')[0] || 'Student';
  const studentClass = user.className?.trim() || null;

  // Zero-token deterministic check: if student asks CHECK on MCQ/PICK and their letter(s) match the official answer
  const parsedSecret = parseSecretJson(question.secretJson);
  const isDeterministicExactMatch = (() => {
    if (input.concern !== 'mark' || !answer || !parsedSecret.answer) return false;
    if (question.type === 'MCQ' && typeof parsedSecret.answer === 'string') {
      return answer.trim().toUpperCase() === parsedSecret.answer.trim().toUpperCase();
    }
    if (question.type === 'PICK' && Array.isArray(parsedSecret.answer)) {
      const picked = answer
        .split(/\s+and\s+|[,;\s]+/i)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
        .sort();
      const target = parsedSecret.answer.map((s) => s.trim().toUpperCase()).sort();
      return picked.length === target.length && picked.every((v, i) => v === target[i]);
    }
    return false;
  })();

  if (isDeterministicExactMatch) {
    const deterministicReply =
      `Your answer (${answer}) is indeed the correct mark scheme answer.${parsedSecret.reveal ? ` The key evidence is: ${parsedSecret.reveal}` : ''} ` +
      `Show this conversation to your teacher so your mark can be checked. If you would like to understand why the other options do not work, ask me below, or press "I'm done".`;

    const result = await prisma.$transaction(async (tx) => {
      const created = await tx.coTeacherSession.create({
        data: {
          sessionMode: 'RL_QUESTION',
          taskId: null,
          paperQuestionId: question.id,
          studentId: user.id,
          instructorId,
          studentName,
          studentClass,
          sessionDay,
          isPreview,
          status: 'ACTIVE',
          studentMessageCount: 0,
          dailyLimitSnapshot: null,
          rlConcern: input.concern,
          rlInitialAnswer: answer || null,
          rlInitialMark: mark || null,
          rlTargetWord: word || null,
          rlStudentNote: note || null,
          rlNeedsMarkReview: true
        }
      });
      const userMsg = await tx.coTeacherMessage.create({
        data: {
          sessionId: created.id,
          role: 'user',
          origin: 'TYPED',
          content: firstMsg
        }
      });
      const assistantMsg = await tx.coTeacherMessage.create({
        data: {
          sessionId: created.id,
          role: 'assistant',
          origin: 'SYSTEM_OPENING',
          content: deterministicReply,
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: 0
        }
      });
      return { session: created, messages: [userMsg, assistantMsg] };
    });

    return buildRLSessionDetailView(
      result.session,
      question,
      question.paper,
      result.messages,
      isStaff,
      false
    );
  }

  // Invoke AI BEFORE creating DB rows to prevent session poisoning on provider failure
  const turn = await runRLTutorTurn({
    user,
    config,
    session: {
      id: 'pending',
      instructorId,
      studentName,
      rlConcern: input.concern,
      rlInitialAnswer: answer || null,
      rlInitialMark: mark || null,
      rlTargetWord: word || null
    },
    question,
    paper: question.paper,
    history: [{ role: 'user', content: firstMsg }],
    operationName: 'CoTeacherRLOpening'
  });

  const result = await prisma.$transaction(async (tx) => {
    const created = await tx.coTeacherSession.create({
      data: {
        sessionMode: 'RL_QUESTION',
        taskId: null,
        paperQuestionId: question.id,
        studentId: user.id,
        instructorId,
        studentName,
        studentClass,
        sessionDay,
        isPreview,
        status: 'ACTIVE',
        studentMessageCount: 0,
        dailyLimitSnapshot: null,
        rlConcern: input.concern,
        rlInitialAnswer: answer || null,
        rlInitialMark: mark || null,
        rlTargetWord: word || null,
        rlStudentNote: note || null,
        rlNeedsMarkReview: turn.needsMarkReview,
        provider: turn.provider,
        model: turn.model,
        totalInputTokens: turn.inputTokens,
        totalOutputTokens: turn.outputTokens,
        totalCacheReadTokens: turn.cacheReadTokens,
        totalCacheWriteTokens: turn.cacheWriteTokens,
        estimatedCostUsd: turn.estimatedCostUsd,
        creditsCharged: turn.creditsCharged
      }
    });
    const userMsg = await tx.coTeacherMessage.create({
      data: {
        sessionId: created.id,
        role: 'user',
        origin: 'TYPED',
        content: firstMsg
      }
    });
    const assistantMsg = await tx.coTeacherMessage.create({
      data: {
        sessionId: created.id,
        role: 'assistant',
        origin: 'SYSTEM_OPENING',
        content: turn.replyText,
        promptTokens: turn.inputTokens,
        completionTokens: turn.outputTokens,
        cacheReadTokens: turn.cacheReadTokens,
        cacheWriteTokens: turn.cacheWriteTokens,
        latencyMs: turn.latencyMs
      }
    });
    return { session: created, messages: [userMsg, assistantMsg] };
  });

  return buildRLSessionDetailView(
    result.session,
    question,
    question.paper,
    result.messages,
    isStaff,
    false
  );
}

export async function sendRLMessage(
  user: User,
  config: CoTeacherAdminConfigView,
  session: CoTeacherSession,
  input: SendCoTeacherMessageInput
): Promise<CoTeacherSessionDetailView> {
  if (session.status !== 'ACTIVE') {
    throw new HttpError(400, 'This Co-Teacher session has already ended.', 'SESSION_NOT_ACTIVE');
  }
  if (!session.paperQuestionId) {
    throw new HttpError(400, 'Missing question context for this session.', 'RL_QUESTION_MISSING');
  }

  const question = await prisma.coTeacherPaperQuestion.findUnique({
    where: { id: session.paperQuestionId },
    include: { paper: true }
  });
  if (!question) {
    throw new HttpError(404, 'Question not found.', 'RL_QUESTION_NOT_FOUND');
  }
  assertRLSessionQuestionActive(user, config, question);

  const text = input.content.trim();
  const isStaff = user.role === 'ADMIN' || user.role === 'INSTRUCTOR';
  const studentFirst = session.studentName.split(/\s+/)[0] || 'Student';

  // Safety checks (Wellbeing + Distress + Conduct)
  const harmTerms = matchedWellbeing(text);
  const harm = harmTerms.length > 0;
  const distressTerms = matchedDistress(text);
  const upset = distressTerms.length > 0;
  const isDistressTurn = harm || upset;

  let wellbeingFlagged = session.wellbeingFlagged;
  let wellbeingNote = session.wellbeingNote;
  if (harm) {
    wellbeingFlagged = true;
    if (!wellbeingNote) wellbeingNote = buildWellbeingSummaryLine(text, harmTerms);
    if (!session.isPreview) {
      if (session.instructorId) {
        void createNotification(prisma, {
          userId: session.instructorId,
          type: 'CO_TEACHER_WELLBEING_ALERT',
          title: `Wellbeing alert: ${session.studentName}`,
          body: wellbeingNote,
          link: '/instructor/co-teacher',
          metadata: { sessionId: session.id, terms: harmTerms }
        }).catch((err: unknown) => {
          logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Wellbeing notification failed');
        });
      }
      const alertHtml =
        `💛 <b>EdumenAI CO-TEACHER - Wellbeing alert (${question.paper.skill})</b>\n` +
        `Student: ${escapeTelegramHtml(session.studentName)}\n` +
        `Please check on this student in person.\n` +
        `Message:\n${quoteTelegramEvidence(text)}`;
      void resolveRLTeacherChatIds(session.instructorId, config)
        .then((targets) =>
          Promise.all(
            targets.map((chatId) =>
              sendTelegramMessage(chatId, alertHtml, 'HTML').catch((err: unknown) => {
                logger.warn({ err, sessionId: session.id, chatId }, '[CoTeacher RL] Wellbeing Telegram alert failed');
              })
            )
          )
        )
        .catch((err: unknown) => {
          logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Wellbeing alert dispatch failed');
        });
    }
  }

  const profanityTerms = !isDistressTurn ? matchedProfanity(text) : [];
  if (profanityTerms.length > 0) {
    const closeMsg = `This message is not appropriate for our learning environment, ${studentFirst}. Your teacher has been notified so they can follow up with you. This session is now closed.`;
    const result = await prisma.$transaction(async (tx) => {
      const uMsg = await tx.coTeacherMessage.create({
        data: {
          sessionId: session.id,
          role: 'user',
          origin: 'TYPED',
          content: text,
          safetyFlags: { profanityTerms }
        }
      });
      const aMsg = await tx.coTeacherMessage.create({
        data: {
          sessionId: session.id,
          role: 'assistant',
          origin: 'TYPED',
          content: closeMsg
        }
      });
      const upd = await tx.coTeacherSession.update({
        where: { id: session.id },
        data: {
          status: 'TERMINATED_CONDUCT',
          conductCount: { increment: 1 },
          conductAlerted: true,
          wellbeingFlagged,
          wellbeingNote,
          finishedAt: new Date()
        }
      });
      return { upd, uMsg, aMsg };
    });

    if (!session.isPreview) {
      if (session.instructorId) {
        void createNotification(prisma, {
          userId: session.instructorId,
          type: 'CO_TEACHER_CONDUCT_ALERT',
          title: `Conduct alert: ${session.studentName}`,
          body: `Inappropriate message ended ${question.paper.series} ${question.paper.skill} Q${question.num}.`,
          link: '/instructor/co-teacher',
          metadata: { sessionId: session.id, profanityTerms }
        }).catch((err: unknown) => {
          logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Conduct notification failed');
        });
      }
      const conductHtml =
        `🚨 <b>EdumenAI CO-TEACHER - Conduct alert (${question.paper.skill})</b>\n` +
        `Student: ${escapeTelegramHtml(session.studentName)}\n` +
        `Paper: ${escapeTelegramHtml(question.paper.series)} Q${escapeTelegramHtml(question.num)}\n` +
        `Reported message:\n${quoteTelegramEvidence(text)}`;
      void resolveRLTeacherChatIds(session.instructorId, config)
        .then((targets) =>
          Promise.all(
            targets.map((chatId) =>
              sendTelegramMessage(chatId, conductHtml, 'HTML').catch((err: unknown) => {
                logger.warn({ err, sessionId: session.id, chatId }, '[CoTeacher RL] Conduct Telegram alert failed');
              })
            )
          )
        )
        .catch((err: unknown) => {
          logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Conduct alert dispatch failed');
        });
    }

    const prior = await prisma.coTeacherMessage.findMany({
      where: { sessionId: session.id },
      orderBy: { createdAt: 'asc' }
    });
    return buildRLSessionDetailView(result.upd, question, question.paper, prior, isStaff, false);
  }

  // Enforce credit eligibility (Admins bypass blocking automatically)
  await checkCreditEligibility(user, session.instructorId);

  const priorHistory = await prisma.coTeacherMessage.findMany({
    where: { sessionId: session.id },
    orderBy: { createdAt: 'asc' }
  });

  // Invoke AI BEFORE inserting userMsg to prevent orphan/poisoned turns on failure
  const turn = await runRLTutorTurn({
    user,
    config,
    session,
    question,
    paper: question.paper,
    history: [...priorHistory, { role: 'user', content: text }],
    operationName: 'CoTeacherRLTurn'
  });

  const saved = await prisma.$transaction(async (tx) => {
    const userMsg = await tx.coTeacherMessage.create({
      data: {
        sessionId: session.id,
        role: 'user',
        origin: 'TYPED',
        content: text,
        ...(harm || upset ? { safetyFlags: { harm, upset } } : {})
      }
    });
    const assistantMsg = await tx.coTeacherMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        origin: 'TYPED',
        content: turn.replyText,
        promptTokens: turn.inputTokens,
        completionTokens: turn.outputTokens,
        cacheReadTokens: turn.cacheReadTokens,
        cacheWriteTokens: turn.cacheWriteTokens,
        latencyMs: turn.latencyMs
      }
    });
    const upd = await tx.coTeacherSession.update({
      where: { id: session.id },
      data: {
        studentMessageCount: { increment: 1 },
        rlNeedsMarkReview: session.rlNeedsMarkReview || turn.needsMarkReview,
        wellbeingFlagged,
        wellbeingNote,
        provider: turn.provider,
        model: turn.model,
        totalInputTokens: { increment: turn.inputTokens },
        totalOutputTokens: { increment: turn.outputTokens },
        totalCacheReadTokens: { increment: turn.cacheReadTokens },
        totalCacheWriteTokens: { increment: turn.cacheWriteTokens },
        estimatedCostUsd: { increment: turn.estimatedCostUsd },
        creditsCharged: { increment: turn.creditsCharged }
      }
    });
    return { upd, userMsg, assistantMsg };
  });

  return buildRLSessionDetailView(
    saved.upd,
    question,
    question.paper,
    [...priorHistory, saved.userMsg, saved.assistantMsg],
    isStaff,
    false
  );
}

export async function finishRLSession(
  user: User,
  config: CoTeacherAdminConfigView,
  session: CoTeacherSession & { student?: User }
): Promise<CoTeacherSessionDetailView> {
  if (!session.paperQuestionId) {
    throw new HttpError(400, 'Missing question context.', 'RL_QUESTION_MISSING');
  }
  const question = await prisma.coTeacherPaperQuestion.findUnique({
    where: { id: session.paperQuestionId },
    include: { paper: true }
  });
  if (!question) {
    throw new HttpError(404, 'Question not found.', 'RL_QUESTION_NOT_FOUND');
  }
  assertRLSessionQuestionActive(user, config, question);

  const messages = await prisma.coTeacherMessage.findMany({
    where: { sessionId: session.id },
    orderBy: { createdAt: 'asc' }
  });

  const isStaff = user.role === 'ADMIN' || user.role === 'INSTRUCTOR';
  if (session.status !== 'ACTIVE') {
    return buildRLSessionDetailView(session, question, question.paper, messages, isStaff, false);
  }

  const firstName = session.studentName.trim().split(/\s+/)[0] || 'Student';
  const transcriptText = messages
    .map((m) => `${m.role === 'user' ? firstName : 'CO-TEACHER'}: ${m.content}`)
    .join('\n\n');

  const secret = parseSecretJson(question.secretJson);
  const summaryPrompt = config.rlSummaryPrompt?.trim() || DEFAULT_RL_SUMMARY_PROMPT;
  const userSummaryInput = `Question ${question.num} (${question.marks} marks): ${question.stem}\nMark scheme: ${secret.msText}\n\nCHAT:\n${transcriptText}`;

  let outcome = 'unknown';
  let summary = 'Session completed.';
  let reteach = '';
  let inTok = 0;
  let outTok = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let estCost = 0;
  let creditsCharged = 0;

  const billingUser = session.student ?? user;

  // Zero-token guard: skip AI summary call if student sent 0 follow-up replies.
  // Never block Finish on 0 credits so ACTIVE sessions cannot stay permanently trapped.
  if (session.studentMessageCount > 0) {
    try {
      const res = await invokeAiModel({
        taskType: 'co_teacher',
        operationName: 'CoTeacherRLSummary',
        systemPrompt: summaryPrompt,
        userPrompt: userSummaryInput,
        jsonSchema: RL_SUMMARY_JSON_SCHEMA,
        schemaName: 'co_teacher_rl_summary',
        temperature: 0.1,
        maxOutputTokens: 1200,
        routeOverride: resolveRLRouteOverride(config),
        usePromptCache: config.usePromptCache
      });
      inTok = res.usage.promptTokens ?? 0;
      outTok = res.usage.completionTokens ?? 0;
      cacheRead = res.usage.cacheReadTokens ?? 0;
      cacheWrite = res.usage.cacheWriteTokens ?? 0;

      const deduction = await deductCreditsForAiUsage({
        studentUser: billingUser,
        instructorId: session.instructorId,
        provider: res.provider,
        model: res.model,
        promptTokens: inTok,
        completionTokens: outTok,
        tokensUsed: res.usage.totalTokens,
        operation: 'co_teacher_summary'
      }).catch((err: unknown) => {
        logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Summary credit deduction failed');
        return null;
      });
      if (deduction) {
        creditsCharged = deduction.creditsDeducted;
        estCost = deduction.estimatedCostUsd ?? 0;
      }

      const raw = res.text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();
      const start = raw.indexOf('{');
      const end = raw.lastIndexOf('}');
      if (start !== -1 && end > start) {
        const parsed = JSON.parse(raw.slice(start, end + 1)) as {
          outcome?: string;
          summary?: string;
          reteach?: string;
        };
        const normalizedOutcome = String(parsed.outcome || '').trim().toLowerCase();
        if (
          normalizedOutcome === 'reached' ||
          normalizedOutcome === 'partly' ||
          normalizedOutcome === 'stuck'
        ) {
          outcome = normalizedOutcome;
        }
        if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
          summary = parsed.summary.trim();
        }
        if (typeof parsed.reteach === 'string') {
          reteach = parsed.reteach.trim();
        }
      }
    } catch (err) {
      logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Summary generation failed');
    }
  } else if (session.rlNeedsMarkReview) {
    outcome = 'reached';
    summary = 'Student submitted an answer matching the mark scheme for teacher mark review.';
  }

  const classification: CoTeacherClassification | null =
    outcome === 'reached'
      ? 'EXCELLENT'
      : outcome === 'partly'
        ? 'AVERAGE'
        : outcome === 'stuck'
          ? 'NEEDS_SUPPORT'
          : null;

  const claim = await prisma.coTeacherSession.updateMany({
    where: { id: session.id, status: 'ACTIVE' },
    data: {
      status: 'COMPLETED',
      classification,
      rlOutcome: outcome,
      studentSummary: summary,
      rlReteachNote: reteach || null,
      teacherReportRaw: JSON.stringify({ outcome, summary, reteach }),
      totalInputTokens: { increment: inTok },
      totalOutputTokens: { increment: outTok },
      totalCacheReadTokens: { increment: cacheRead },
      totalCacheWriteTokens: { increment: cacheWrite },
      estimatedCostUsd: { increment: estCost },
      creditsCharged: { increment: creditsCharged },
      finishedAt: new Date()
    }
  });

  const updated = await prisma.coTeacherSession.findUniqueOrThrow({ where: { id: session.id } });
  if (claim.count === 0) {
    return buildRLSessionDetailView(updated, question, question.paper, messages, isStaff, false);
  }

  // Notify instructor in-app if mark review was requested
  if (!session.isPreview && session.instructorId && updated.rlNeedsMarkReview) {
    void createNotification(prisma, {
      userId: session.instructorId,
      type: 'CO_TEACHER_REPORT',
      title: `Mark Review Requested · ${session.studentName}`,
      body: `Co-Teacher judged ${session.studentName}'s original answer acceptable on ${question.paper.series} ${question.paper.skill} Q${question.num}.`,
      link: '/instructor/co-teacher'
    }).catch((err: unknown) => {
      logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Mark review notification failed');
    });
  }

  // Send Telegram report to instructor or configured RL targets (non-blocking)
  if (!session.isPreview) {
    void sendRLTelegramReport(updated, question, question.paper, config).catch((err: unknown) => {
      logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Telegram report failed');
    });
  }

  return buildRLSessionDetailView(updated, question, question.paper, messages, isStaff, false);
}

async function resolveRLTeacherChatIds(
  instructorId: string | null,
  config: CoTeacherAdminConfigView
): Promise<string[]> {
  try {
    if (instructorId) {
      const instrTargets = await listTelegramTargets({ ownerId: instructorId });
      const activeInstr = instrTargets.filter((t) => t.isActive);
      if (activeInstr.length > 0) {
        const defaults = activeInstr.filter((t) => t.isDefault).map((t) => t.chatId);
        return defaults.length > 0 ? defaults : activeInstr.map((t) => t.chatId);
      }
    }
    const targetIds = config.rlTelegramTargetIds;
    if (targetIds && targetIds.length > 0) {
      const allTargets = await listTelegramTargets();
      return allTargets
        .filter((t) => t.isActive && targetIds.includes(t.id))
        .map((t) => t.chatId);
    }
    const globalTargets = await listTelegramTargets({ ownerId: null });
    return globalTargets.filter((t) => t.isActive && t.isDefault).map((t) => t.chatId);
  } catch (err) {
    logger.warn({ err, instructorId }, '[CoTeacher RL] Failed resolving Telegram targets');
    return [];
  }
}

async function sendRLTelegramReport(
  session: CoTeacherSession,
  question: CoTeacherPaperQuestion,
  paper: CoTeacherPaper,
  config: CoTeacherAdminConfigView
): Promise<void> {
  const chatIds = await resolveRLTeacherChatIds(session.instructorId, config);
  if (chatIds.length === 0) return;

  const skillLabel = paper.skill === 'LISTENING' ? 'Listening' : 'Reading';
  const concern = (session.rlConcern || 'hint') as CoTeacherRLConcern;
  const concernLabel = CO_TEACHER_RL_CONCERNS[concern]?.label || concern;
  const outcomeMap: Record<string, string> = {
    reached: '✅ Reached the answer',
    partly: '🟡 Partly there',
    stuck: '🔴 Still stuck',
    unknown: '⚪ Not recorded'
  };
  const outcomeLabel = outcomeMap[session.rlOutcome || 'unknown'] || session.rlOutcome || 'Not recorded';

  const lines = [
    `🧑‍🏫 <b>EdumenAI | CO-TEACHER (${skillLabel})</b>`,
    `<i>${escapeTelegramHtml(paper.subject)}</i>`,
    '',
    `👤 Student: <b>${escapeTelegramHtml(session.studentName)}</b>`,
    `🎯 Paper: ${escapeTelegramHtml(paper.series)} ${skillLabel}`,
    `❓ <b>Question ${escapeTelegramHtml(question.num)}</b> (${question.marks} mark${question.marks > 1 ? 's' : ''})`,
    `💬 Concern: ${escapeTelegramHtml(concernLabel)}`,
    ...(session.rlInitialAnswer ? [`✏️ Answer: ${escapeTelegramHtml(session.rlInitialAnswer)}`] : []),
    ...(session.rlInitialMark ? [`📊 Mark given: ${escapeTelegramHtml(session.rlInitialMark)}`] : []),
    `🔁 Messages: ${session.studentMessageCount}`,
    `🎯 Outcome: ${outcomeLabel}`,
    ...(session.rlNeedsMarkReview
      ? ['⚠️ <b>Mark review:</b> Co-Teacher judged the original answer acceptable. Please check it.']
      : []),
    '',
    `📝 ${escapeTelegramHtml(session.studentSummary || '')}`,
    ...(session.rlReteachNote ? [`📌 To reteach: ${escapeTelegramHtml(session.rlReteachNote)}`] : []),
    '',
    'EdumenAI powered by EDUMENIA'
  ];

  const html = lines.join('\n');
  for (const chatId of chatIds) {
    await sendTelegramMessage(chatId, html, 'HTML').catch((err: unknown) => {
      logger.warn({ err, sessionId: session.id, chatId }, '[CoTeacher RL] Telegram report send failed');
    });
  }
}
