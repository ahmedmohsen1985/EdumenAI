import type {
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
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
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
import { escapeTelegramHtml } from './co-teacher.safety.js';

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

type PaperWithoutAudioBytes = Omit<CoTeacherPaper, 'audioBytes'>;

export function toPaperSummaryView(
  paper: PaperWithoutAudioBytes & { _count?: { questions: number } }
): CoTeacherPaperSummaryView {
  return {
    id: paper.id,
    skill: (paper.skill === 'LISTENING' ? 'LISTENING' : 'READING') as CoTeacherRLSkill,
    series: paper.series,
    fileKey: paper.fileKey,
    subject: paper.subject,
    hasAudio: Boolean(paper.audioMime),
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
  paper: PaperWithoutAudioBytes,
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
  paper: PaperWithoutAudioBytes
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
  paper: PaperWithoutAudioBytes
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

export async function listPublicRLPapers(
  skill?: CoTeacherRLSkill
): Promise<CoTeacherPaperSummaryView[]> {
  try {
    const rows = await prisma.coTeacherPaper.findMany({
      where: {
        isActive: true,
        ...(skill ? { skill: skill as ExerciseSkill } : { skill: { in: ['READING', 'LISTENING'] } })
      },
      omit: { audioBytes: true },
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
  paperIdOrKey: string
): Promise<CoTeacherRLPaperDetailPublicView> {
  const paper = await prisma.coTeacherPaper.findFirst({
    where: {
      isActive: true,
      OR: [{ id: paperIdOrKey }, { fileKey: paperIdOrKey }]
    },
    omit: { audioBytes: true },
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
  const hideListeningInList = paper.skill === 'LISTENING';
  return {
    paper: toPaperSummaryView(paper),
    questions: paper.questions.map((q) => toPublicRLQuestionView(q, paper, hideListeningInList))
  };
}

export async function getRLPaperAudioBuffer(paperIdOrKey: string): Promise<{
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}> {
  const paper = await prisma.coTeacherPaper.findFirst({
    where: {
      OR: [{ id: paperIdOrKey }, { fileKey: paperIdOrKey }]
    },
    select: {
      fileKey: true,
      audioBytes: true,
      audioMime: true
    }
  });
  if (!paper || !paper.audioBytes || !paper.audioMime) {
    throw new HttpError(404, 'No audio recording attached to this paper.', 'RL_AUDIO_NOT_FOUND');
  }
  const ext = paper.audioMime.includes('wav') ? 'wav' : 'mp3';
  const baseName = paper.fileKey.replace(/\.json$/i, '');
  return {
    buffer: Buffer.from(paper.audioBytes),
    mimeType: paper.audioMime,
    fileName: `${baseName}.${ext}`
  };
}

/* ---------- Admin Bank CRUD ---------- */

export async function listAdminRLPapers(
  skill?: CoTeacherRLSkill
): Promise<CoTeacherPaperSummaryView[]> {
  try {
    const rows = await prisma.coTeacherPaper.findMany({
      where: skill ? { skill: skill as ExerciseSkill } : { skill: { in: ['READING', 'LISTENING'] } },
      omit: { audioBytes: true },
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
  const existing = await prisma.coTeacherPaper.findUnique({ where: { id: paperId } });
  if (!existing) {
    throw new HttpError(404, 'Paper not found.', 'RL_PAPER_NOT_FOUND');
  }
  await prisma.coTeacherPaper.delete({ where: { id: paperId } });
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
    mimeType: string;
    audioCues?: CoTeacherAudioCueGroup[];
    audioNote?: string | null;
  }
): Promise<CoTeacherPaperSummaryView> {
  const existing = await prisma.coTeacherPaper.findUnique({
    where: { id: paperId },
    select: { id: true }
  });
  if (!existing) {
    throw new HttpError(404, 'Paper not found.', 'RL_PAPER_NOT_FOUND');
  }
  const updated = await prisma.coTeacherPaper.update({
    where: { id: paperId },
    omit: { audioBytes: true },
    data: {
      audioBytes: new Uint8Array(params.buffer),
      audioMime: params.mimeType || 'audio/mpeg',
      ...(params.audioCues !== undefined
        ? { audioCuesJson: params.audioCues as unknown as Prisma.InputJsonValue }
        : {}),
      ...(params.audioNote !== undefined ? { audioNote: params.audioNote } : {})
    },
    include: { _count: { select: { questions: true } } }
  });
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
  paper: PaperWithoutAudioBytes,
  messages: CoTeacherMessage[],
  isStaff: boolean,
  resumed: boolean
): CoTeacherSessionDetailView {
  const skill = (paper.skill === 'LISTENING' ? 'LISTENING' : 'READING') as CoTeacherRLSkill;
  const concern = (session.rlConcern || 'hint') as CoTeacherRLConcern;
  const hideTranscript = skill === 'LISTENING' && concern === 'hint' && session.status === 'ACTIVE';
  const limit = session.dailyLimitSnapshot;
  const remaining = limit !== null ? Math.max(0, limit - session.studentMessageCount) : null;
  const canSendMessage =
    session.status === 'ACTIVE' && (remaining === null || remaining > 0);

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
    rlReteachNote: session.rlReteachNote ?? null,
    studentId: session.studentId,
    studentName: session.studentName,
    studentClass: session.studentClass ?? null,
    instructorId: session.instructorId ?? null,
    sessionDay: session.sessionDay,
    isPreview: session.isPreview,
    status: session.status,
    studentMessageCount: session.studentMessageCount,
    dailyLimitSnapshot: limit,
    conductCount: session.conductCount,
    wellbeingFlagged: session.wellbeingFlagged,
    wellbeingNote: session.wellbeingNote ?? null,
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
    rlPaperHasAudio: Boolean(paper.audioMime),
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
    remainingMessages: remaining,
    resumed
  };
}

async function countStudentDailyRLMessages(studentId: string, sessionDay: string): Promise<number> {
  const agg = await prisma.coTeacherSession.aggregate({
    where: {
      studentId,
      sessionMode: 'RL_QUESTION',
      sessionDay,
      isPreview: false
    },
    _sum: { studentMessageCount: true }
  });
  return agg._sum.studentMessageCount ?? 0;
}

function buildRLSystemPrompt(
  config: CoTeacherAdminConfigView,
  question: CoTeacherPaperQuestion,
  paper: PaperWithoutAudioBytes,
  session: CoTeacherSession
): string {
  const core = config.rlSystemPromptCore?.trim() || DEFAULT_RL_SYSTEM_PROMPT_CORE;
  const firstName = session.studentName.trim().split(/\s+/)[0] || 'Student';
  const concern = (session.rlConcern || 'hint') as CoTeacherRLConcern;
  const qBlock = buildRLQuestionBlock(toPromptQuestionInput(question, paper), {
    firstName,
    concern,
    answer: session.rlInitialAnswer,
    mark: session.rlInitialMark,
    word: session.rlTargetWord
  });
  return `${core}\n\n=====\n${qBlock}`;
}

async function runRLTutorTurn(params: {
  user: User;
  config: CoTeacherAdminConfigView;
  session: CoTeacherSession;
  question: CoTeacherPaperQuestion;
  paper: PaperWithoutAudioBytes;
  history: CoTeacherMessage[];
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
  latencyMs: number;
  creditsCharged: number;
}> {
  const { user, config, session, question, paper, history, operationName } = params;
  const systemPrompt = buildRLSystemPrompt(config, question, paper, session);

  // Merge consecutive same-role turns cleanly
  const chatTurns: AiChatTurn[] = [];
  for (const m of history) {
    const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
    if (chatTurns.length > 0 && chatTurns[chatTurns.length - 1].role === role) {
      chatTurns[chatTurns.length - 1].content += `\n\n${m.content}`;
    } else {
      chatTurns.push({ role, content: m.content });
    }
  }

  const routeOverride =
    config.rlProviderOverride && config.rlModelOverride
      ? { provider: config.rlProviderOverride, model: config.rlModelOverride }
      : null;

  let aiRes = await invokeAiModel({
    taskType: 'co_teacher',
    operationName,
    systemPrompt,
    promptCache: config.usePromptCache,
    messages: chatTurns,
    temperature: 0.25,
    maxOutputTokens: 500,
    routeOverride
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
    question: toPromptQuestionInput(question, paper),
    concern,
    studentMessagesText
  });

  if (leaked.length > 0) {
    logger.info(
      { sessionId: session.id, leaked },
      '[CoTeacher RL] Anti-leak triggered; regenerating reply'
    );
    const correctionSuffix = `Your last draft gave away part of the hidden answer, using these words before the student did: ${leaked.join(', ')}. Write the reply again without them and without hinting at them letter by letter. Point to the place in the text and ask a question instead.`;
    const retryRes = await invokeAiModel({
      taskType: 'co_teacher',
      operationName: `${operationName}_AntiLeakRetry`,
      systemPrompt,
      dynamicSystemSuffix: correctionSuffix,
      promptCache: config.usePromptCache,
      messages: chatTurns,
      temperature: 0.2,
      maxOutputTokens: 500,
      routeOverride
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

  const sanitized = sanitizeRLReply(aiRes.text);

  let creditsCharged = 0;
  if (!session.isPreview && user.role !== 'ADMIN') {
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
    }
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
    include: { paper: { omit: { audioBytes: true } } }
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

  // Enforce daily quota across RL sessions
  if (!isPreview && user.role !== 'ADMIN') {
    const dayUsed = await countStudentDailyRLMessages(user.id, sessionDay);
    if (dayUsed >= config.rlMaxMessagesPerDay) {
      throw new HttpError(
        429,
        `You have reached today's limit of ${config.rlMaxMessagesPerDay} Reading & Listening messages. Come back tomorrow or ask your teacher in class.`,
        'RL_DAILY_LIMIT_REACHED'
      );
    }
    await checkCreditEligibility(user, instructorId);
  }

  // Build opening student message
  let firstMsg = `My concern: ${concernMeta.label.toLowerCase()}.`;
  if (answer) firstMsg += `\nMy answer: ${answer}`;
  if (mark) {
    firstMsg += `\nMy mark: ${mark === 'not marked' ? 'not marked yet' : `${mark} out of ${question.marks}`}`;
  }
  if (word) firstMsg += `\nThe word: ${word}`;
  if (note) firstMsg += `\n${note}`;

  const studentName = user.name?.trim() || user.email?.split('@')[0] || 'Student';
  const created = await prisma.coTeacherSession.create({
    data: {
      sessionMode: 'RL_QUESTION',
      taskId: null,
      paperQuestionId: question.id,
      studentId: user.id,
      instructorId,
      studentName,
      studentClass: null,
      sessionDay,
      isPreview,
      status: 'ACTIVE',
      studentMessageCount: 0,
      dailyLimitSnapshot: config.rlMaxMessagesPerQuestion,
      rlConcern: input.concern,
      rlInitialAnswer: answer || null,
      rlInitialMark: mark || null,
      rlTargetWord: word || null,
      rlStudentNote: note || null
    }
  });

  const userMsg = await prisma.coTeacherMessage.create({
    data: {
      sessionId: created.id,
      role: 'user',
      origin: 'TYPED',
      content: firstMsg
    }
  });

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
    const assistantMsg = await prisma.coTeacherMessage.create({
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
    const updated = await prisma.coTeacherSession.update({
      where: { id: created.id },
      data: { rlNeedsMarkReview: true }
    });
    return buildRLSessionDetailView(
      updated,
      question,
      question.paper,
      [userMsg, assistantMsg],
      isStaff,
      false
    );
  }

  const turn = await runRLTutorTurn({
    user,
    config,
    session: created,
    question,
    paper: question.paper,
    history: [userMsg],
    operationName: 'CoTeacherRLOpening'
  });

  const assistantMsg = await prisma.coTeacherMessage.create({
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

  const updated = await prisma.coTeacherSession.update({
    where: { id: created.id },
    data: {
      rlNeedsMarkReview: turn.needsMarkReview || created.rlNeedsMarkReview,
      provider: turn.provider,
      model: turn.model,
      totalInputTokens: { increment: turn.inputTokens },
      totalOutputTokens: { increment: turn.outputTokens },
      totalCacheReadTokens: { increment: turn.cacheReadTokens },
      totalCacheWriteTokens: { increment: turn.cacheWriteTokens },
      creditsCharged: { increment: turn.creditsCharged }
    }
  });

  return buildRLSessionDetailView(
    updated,
    question,
    question.paper,
    [userMsg, assistantMsg],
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
    include: { paper: { omit: { audioBytes: true } } }
  });
  if (!question) {
    throw new HttpError(404, 'Question not found.', 'RL_QUESTION_NOT_FOUND');
  }

  const perQuestionLimit = session.dailyLimitSnapshot ?? config.rlMaxMessagesPerQuestion;
  if (!session.isPreview && user.role !== 'ADMIN') {
    if (session.studentMessageCount >= perQuestionLimit) {
      throw new HttpError(
        429,
        `You have used all ${perQuestionLimit} messages for this question. Press "I'm done" to save your summary.`,
        'RL_QUESTION_LIMIT_REACHED'
      );
    }
    const dayUsed = await countStudentDailyRLMessages(user.id, todayUtcDay());
    if (dayUsed >= config.rlMaxMessagesPerDay) {
      throw new HttpError(
        429,
        `You have reached today's limit of ${config.rlMaxMessagesPerDay} Reading & Listening messages.`,
        'RL_DAILY_LIMIT_REACHED'
      );
    }
    await checkCreditEligibility(user, session.instructorId);
  }

  await prisma.coTeacherMessage.create({
    data: {
      sessionId: session.id,
      role: 'user',
      origin: 'TYPED',
      content: input.content.trim()
    }
  });

  const history = await prisma.coTeacherMessage.findMany({
    where: { sessionId: session.id },
    orderBy: { createdAt: 'asc' }
  });

  const turn = await runRLTutorTurn({
    user,
    config,
    session,
    question,
    paper: question.paper,
    history,
    operationName: 'CoTeacherRLTurn'
  });

  const assistantMsg = await prisma.coTeacherMessage.create({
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

  const updated = await prisma.coTeacherSession.update({
    where: { id: session.id },
    data: {
      studentMessageCount: { increment: 1 },
      rlNeedsMarkReview: session.rlNeedsMarkReview || turn.needsMarkReview,
      provider: turn.provider,
      model: turn.model,
      totalInputTokens: { increment: turn.inputTokens },
      totalOutputTokens: { increment: turn.outputTokens },
      totalCacheReadTokens: { increment: turn.cacheReadTokens },
      totalCacheWriteTokens: { increment: turn.cacheWriteTokens },
      creditsCharged: { increment: turn.creditsCharged }
    }
  });

  const isStaff = user.role === 'ADMIN' || user.role === 'INSTRUCTOR';
  return buildRLSessionDetailView(
    updated,
    question,
    question.paper,
    [...history, assistantMsg],
    isStaff,
    false
  );
}

export async function finishRLSession(
  user: User,
  config: CoTeacherAdminConfigView,
  session: CoTeacherSession
): Promise<CoTeacherSessionDetailView> {
  if (!session.paperQuestionId) {
    throw new HttpError(400, 'Missing question context.', 'RL_QUESTION_MISSING');
  }
  const question = await prisma.coTeacherPaperQuestion.findUnique({
    where: { id: session.paperQuestionId },
    include: { paper: { omit: { audioBytes: true } } }
  });
  if (!question) {
    throw new HttpError(404, 'Question not found.', 'RL_QUESTION_NOT_FOUND');
  }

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

  const routeOverride =
    config.rlProviderOverride && config.rlModelOverride
      ? { provider: config.rlProviderOverride, model: config.rlModelOverride }
      : null;

  let outcome = 'unknown';
  let summary = 'Session completed.';
  let reteach = '';
  let inTok = 0;
  let outTok = 0;

  // Zero-token guard: skip AI summary call if student sent 0 follow-up replies
  if (session.studentMessageCount > 0) {
    try {
      const res = await invokeAiModel({
        taskType: 'co_teacher',
        operationName: 'CoTeacherRLSummary',
        systemPrompt: summaryPrompt,
        userPrompt: userSummaryInput,
        temperature: 0.1,
        maxOutputTokens: 320,
        routeOverride
      });
      inTok = res.usage.promptTokens ?? 0;
      outTok = res.usage.completionTokens ?? 0;
      const raw = res.text;
      const start = raw.indexOf('{');
      const end = raw.lastIndexOf('}');
      if (start !== -1 && end > start) {
        const parsed = JSON.parse(raw.slice(start, end + 1)) as {
          outcome?: string;
          summary?: string;
          reteach?: string;
        };
        if (parsed.outcome) outcome = String(parsed.outcome);
        if (parsed.summary) summary = String(parsed.summary);
        if (parsed.reteach) reteach = String(parsed.reteach);
      }
    } catch (err) {
      logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Summary generation failed');
    }
  } else if (session.rlNeedsMarkReview) {
    outcome = 'reached';
    summary = 'Student submitted an answer matching the mark scheme for teacher mark review.';
  }

  const classification =
    outcome === 'reached' ? 'EXCELLENT' : outcome === 'partly' ? 'AVERAGE' : 'NEEDS_SUPPORT';

  const updated = await prisma.coTeacherSession.update({
    where: { id: session.id },
    data: {
      status: 'COMPLETED',
      classification,
      rlOutcome: outcome,
      studentSummary: summary,
      rlReteachNote: reteach || null,
      teacherReportRaw: JSON.stringify({ outcome, summary, reteach }),
      totalInputTokens: { increment: inTok },
      totalOutputTokens: { increment: outTok },
      finishedAt: new Date()
    }
  });

  // Notify instructor in-app if mark review was requested
  if (!session.isPreview && session.instructorId && updated.rlNeedsMarkReview) {
    void createNotification(prisma, {
      userId: session.instructorId,
      type: 'CO_TEACHER_REPORT',
      title: `Mark Review Requested · ${session.studentName}`,
      body: `Co-Teacher judged ${session.studentName}'s original answer acceptable on ${question.paper.series} ${question.paper.skill} Q${question.num}.`,
      link: `/co-teacher/session/${session.id}`
    }).catch((err: unknown) => {
      logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Mark review notification failed');
    });
  }

  // Send Telegram report to configured RL targets (non-blocking)
  if (!session.isPreview) {
    void sendRLTelegramReport(updated, question, question.paper, config).catch((err: unknown) => {
      logger.warn({ err, sessionId: session.id }, '[CoTeacher RL] Telegram report failed');
    });
  }

  return buildRLSessionDetailView(updated, question, question.paper, messages, isStaff, false);
}

async function sendRLTelegramReport(
  session: CoTeacherSession,
  question: CoTeacherPaperQuestion,
  paper: PaperWithoutAudioBytes,
  config: CoTeacherAdminConfigView
): Promise<void> {
  const targetIds = config.rlTelegramTargetIds;
  if (!targetIds || targetIds.length === 0) return;

  const allTargets = await listTelegramTargets();
  const activeTargets = allTargets.filter((t) => t.isActive && targetIds.includes(t.id));
  if (activeTargets.length === 0) return;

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
  for (const target of activeTargets) {
    await sendTelegramMessage(target.chatId, html, 'HTML').catch(() => null);
  }
}
