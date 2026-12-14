import { Prisma, type User } from '@prisma/client';
import {
  AiDetectionResultSchema,
  IntegrityLogSchema,
  InteractiveQuestionStateSchema,
  InteractiveSectionScoreSchema,
  MediaAttachmentSchema,
  TemplateSchema,
  type AiDetectionReportView,
  type ComprehensionQuestion,
  type ComprehensionSectionProps,
  type ErrorItem,
  type IntegrityLog,
  type InteractivePersistedReport,
  type InteractiveQuestionState,
  type InteractiveSectionScore,
  type Justification,
  type MarkingReport,
  type MediaAttachment,
  type PersistedReport,
  type StudentInfo,
  type TemplateConfig,
  type TranscriptionMeta,
  UniversalPaperGradingResultSchema,
  type UniversalPaperGradingResult
} from '@edumenai/shared';
import { appCache } from '../lib/cache.js';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { getIntegrityConfig } from './ai-detector.service.js';
import { extractComprehensionSections } from './comprehension.service.js';
import { HttpError } from './exercise.service.js';

export interface EvaluationUsageMetrics {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  latencyMs: number | null;
}

export interface PipelineEvaluationResult {
  report: MarkingReport;
  provider: string;
  model: string;
  usage: EvaluationUsageMetrics;
}

export interface CreateEvaluatedSubmissionParams {
  exerciseId: string;
  promptVersionId: string;
  studentId?: string | null;
  instructorId?: string | null;
  instructorIds?: string[];
  student: StudentInfo;
  taskPrompt: string;
  rawText?: string;
  finalText: string;
  transcriptionMeta?: TranscriptionMeta;
  isPreview?: boolean;
  formData?: Record<string, unknown>;
  integrityLog?: IntegrityLog;
  estimatedCostUsd?: number | null;
  creditsCharged?: number | null;
  includeInternalAiMeta?: boolean;
  paperGradingResult?: UniversalPaperGradingResult | null;
  paperAsset?: {
    sourcePdf: Buffer;
    fileName: string;
    pageCount: number;
    fileSizeBytes: number;
  } | null;
  evaluationResult: PipelineEvaluationResult;
}

export interface CreatedEvaluatedSubmission {
  submissionId: string;
  reportId: string;
  isPreview: boolean;
  report: PersistedReport;
}

export interface ListReportsParams {
  viewerUser?: User | null;
  isAdminOverride?: boolean;
  exerciseCode?: string;
  studentId?: string;
  instructorId?: string;
  search?: string;
  flaggedOnly?: boolean;
  includePreview?: boolean;
  limit?: number;
  offset?: number;
}

export interface ListReportsResult {
  items: PersistedReport[];
  total: number;
}

export interface ReportAccessContext {
  report: PersistedReport;
  studentTelegramId: string | null;
  parentTelegramId: string | null;
  studentPhone: string | null;
  parentPhone: string | null;
  studentRole: User['role'] | null;
  submissionInstructorId: string | null;
  submissionInstructorIds: string[];
  exerciseOwnerId: string | null;
  submissionStudentId: string | null;
  templateEnableTelegramSend: boolean;
  templateTelegramTargetIds: string[] | undefined;
}

export interface InstructorOverviewStats {
  approvedStudentsCount: number;
  pendingRequestsCount: number;
  myExercisesCount: number;
  publishedExercisesCount: number;
  totalSubmissionsCount: number;
  recentSubmissions: PersistedReport[];
}

const REPORT_INCLUDE = {
  submission: {
    include: {
      exercise: true,
      promptVersion: true,
      instructor: {
        select: {
          id: true,
          name: true
        }
      },
      instructors: {
        orderBy: { createdAt: 'asc' },
        include: {
          instructor: {
            select: {
              id: true,
              name: true
            }
          }
        }
      },
      student: {
        select: {
          id: true,
          role: true,
          phone: true,
          telegramId: true,
          parentTelegramId: true,
          parentPhone: true
        }
      },
      interactiveState: true,
      paperAsset: {
        select: {
          id: true
        }
      }
    }
  }
} as const;

// Slim projection for list views: omits heavy `formData` and `promptVersion` blobs (templateSchema/prompts).
const REPORT_LIST_INCLUDE = {
  submission: {
    select: {
      id: true,
      exerciseId: true,
      promptVersionId: true,
      studentId: true,
      instructorId: true,
      studentName: true,
      studentClass: true,
      studentSchool: true,
      taskPrompt: true,
      rawText: true,
      finalText: true,
      transcriptionMeta: true,
      isPreview: true,
      integrityLog: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      exercise: true,
      promptVersion: {
        select: {
          version: true
        }
      },
      instructor: {
        select: {
          id: true,
          name: true
        }
      },
      instructors: {
        orderBy: { createdAt: 'asc' },
        include: {
          instructor: {
            select: {
              id: true,
              name: true
            }
          }
        }
      },
      student: {
        select: {
          id: true,
          role: true,
          phone: true,
          telegramId: true,
          parentTelegramId: true,
          parentPhone: true
        }
      },
      interactiveState: true,
      paperAsset: {
        select: {
          id: true
        }
      }
    }
  }
} as const;

type FullReportWithRelations = Prisma.EvaluationReportGetPayload<{
  include: typeof REPORT_INCLUDE;
}>;

type ListReportWithRelations = Prisma.EvaluationReportGetPayload<{
  include: typeof REPORT_LIST_INCLUDE;
}>;

type ReportWithRelations = FullReportWithRelations | ListReportWithRelations;

function readTemplateSchema(record: ReportWithRelations): unknown {
  const pv = record.submission.promptVersion;
  return 'templateSchema' in pv ? pv.templateSchema : null;
}

function readFormData(record: ReportWithRelations): Prisma.JsonValue | null {
  const sub = record.submission;
  return 'formData' in sub ? (sub.formData ?? null) : null;
}

function extractTelegramSettingsFromTemplate(rawTemplate: unknown): {
  enableTelegramSend: boolean;
  targetIds: string[] | undefined;
} {
  if (!rawTemplate || typeof rawTemplate !== 'object' || Array.isArray(rawTemplate)) {
    return { enableTelegramSend: true, targetIds: undefined };
  }
  const blocks = (rawTemplate as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) {
    return { enableTelegramSend: true, targetIds: undefined };
  }
  const evalBlock = blocks.find(
    (b): b is { type?: unknown; bindings?: unknown } =>
      Boolean(b && typeof b === 'object' && (b as { type?: unknown }).type === 'examiner_evaluation')
  );
  const bindings =
    evalBlock?.bindings && typeof evalBlock.bindings === 'object' && !Array.isArray(evalBlock.bindings)
      ? (evalBlock.bindings as Record<string, unknown>)
      : null;
  const enableTelegramSend = bindings?.enableTelegramSend !== false;
  const rawIds = bindings?.telegramTargetIds;
  const cleaned = Array.isArray(rawIds)
    ? rawIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  return {
    enableTelegramSend,
    targetIds: cleaned.length > 0 ? cleaned : undefined
  };
}

function sanitizeReportQuestion(
  question: ComprehensionQuestion,
  qState: InteractiveQuestionState | undefined
): ComprehensionQuestion {
  const { leakBan: _leakBan, guide: _guide, ...baseQuestion } = question;
  if (qState?.status === 'open') {
    const {
      answer: _answer,
      ms: _ms,
      msText: _msText,
      teacherMs: _teacherMs,
      ideas: _ideas,
      model: _model,
      reveal: _reveal,
      why: _why,
      ...openSafeQuestion
    } = baseQuestion;
    return openSafeQuestion;
  }
  return baseQuestion;
}

function buildInteractivePersistedReport(
  record: ReportWithRelations,
  includeSections: boolean
): InteractivePersistedReport | null {
  const state = record.submission.interactiveState;
  if (!state) return null;

  const questionStates: Record<string, InteractiveQuestionState> = {};
  if (state.questionStates && typeof state.questionStates === 'object' && !Array.isArray(state.questionStates)) {
    for (const [key, rawVal] of Object.entries(state.questionStates as Record<string, unknown>)) {
      const parsed = InteractiveQuestionStateSchema.safeParse(rawVal);
      if (parsed.success) {
        questionStates[key] = parsed.data;
      }
    }
  }

  const sectionScores: Record<string, InteractiveSectionScore> = {};
  if (state.sectionScores && typeof state.sectionScores === 'object' && !Array.isArray(state.sectionScores)) {
    for (const [key, rawVal] of Object.entries(state.sectionScores as Record<string, unknown>)) {
      const parsed = InteractiveSectionScoreSchema.safeParse(rawVal);
      if (parsed.success) {
        sectionScores[key] = parsed.data;
      }
    }
  }

  let correctedCount = 0;
  let inferenceNeededCount = 0;
  let openInferenceCount = 0;
  for (const qState of Object.values(questionStates)) {
    if (qState.type === 'explain' && qState.firstEarned < qState.marks) {
      inferenceNeededCount += 1;
      if (qState.status === 'corrected') {
        correctedCount += 1;
      } else if (qState.status === 'open') {
        openInferenceCount += 1;
      }
    }
  }

  let sections: ComprehensionSectionProps[] = [];
  if (includeSections) {
    const rawTemplate = readTemplateSchema(record);
    const parsedTemplate = TemplateSchema.safeParse(rawTemplate);
    const templateForExtract: TemplateConfig | null = parsedTemplate.success
      ? parsedTemplate.data
      : rawTemplate &&
          typeof rawTemplate === 'object' &&
          !Array.isArray(rawTemplate) &&
          Array.isArray((rawTemplate as { blocks?: unknown }).blocks)
        ? (rawTemplate as TemplateConfig)
        : null;

    if (templateForExtract) {
      sections = extractComprehensionSections(templateForExtract).map((sec) => ({
        ...sec,
        transcriptHidden: false,
        parts: sec.parts.map((part) => ({
          ...part,
          questions: part.questions.map((q) => sanitizeReportQuestion(q, questionStates[q.id]))
        }))
      }));
    }
  }

  const safeTotal = Math.max(1, state.totalMarks);
  const percentage = Math.min(100, Math.max(0, Math.round((state.examMark / safeTotal) * 100)));

  return {
    skill: state.skill,
    stage: state.stage === 'finished' ? 'finished' : 'correcting',
    examMark: state.examMark,
    totalMarks: safeTotal,
    percentage,
    sectionScores,
    questions: questionStates,
    correctedCount,
    inferenceNeededCount,
    openInferenceCount,
    sections
  };
}

function mapReportToPersisted(
  record: ReportWithRelations,
  options?: {
    includeIntegrity?: boolean;
    includeAiScreeningInPdf?: boolean;
    includeInternalAiMeta?: boolean;
    includeInteractiveSections?: boolean;
  }
): PersistedReport {
  const includeInternalAiMeta = Boolean(options?.includeInternalAiMeta);
  const { submission } = record;
  const transcriptionMeta =
    submission.transcriptionMeta &&
    typeof submission.transcriptionMeta === 'object' &&
    !Array.isArray(submission.transcriptionMeta)
      ? (submission.transcriptionMeta as Record<string, unknown>)
      : null;

  const rawFormData = readFormData(record);
  const formData =
    rawFormData && typeof rawFormData === 'object' && !Array.isArray(rawFormData)
      ? (rawFormData as Record<string, unknown>)
      : null;

  let integrityLog: IntegrityLog | null = null;
  let aiDetection: AiDetectionReportView | null = null;
  if (options?.includeIntegrity === true) {
    if (submission.integrityLog != null) {
      const parsedIntegrity = IntegrityLogSchema.safeParse(submission.integrityLog);
      if (parsedIntegrity.success) {
        integrityLog = parsedIntegrity.data;
      }
    }
    if (record.aiDetectionStatus != null) {
      const parsedAiResult =
        record.aiDetectionResult != null
          ? AiDetectionResultSchema.safeParse(record.aiDetectionResult)
          : null;
      aiDetection = {
        status: record.aiDetectionStatus,
        score: record.aiDetectionScore ?? null,
        flagged: record.aiDetectionFlagged,
        threshold: record.aiDetectionThreshold ?? null,
        includeInInstructorPdf: options.includeAiScreeningInPdf ?? true,
        provider: includeInternalAiMeta ? (record.aiDetectionProvider ?? null) : null,
        model: includeInternalAiMeta ? (record.aiDetectionModel ?? null) : null,
        tokens: includeInternalAiMeta ? (record.aiDetectionTokens ?? null) : null,
        latencyMs: includeInternalAiMeta ? (record.aiDetectionLatencyMs ?? null) : null,
        detectedAt: record.aiDetectedAt ? record.aiDetectedAt.toISOString() : null,
        result: parsedAiResult?.success ? parsedAiResult.data : null
      };
    }
  }

  let mediaAttachments: MediaAttachment[] | null = null;
  const rawAttachments = formData?._mediaAttachments;
  if (Array.isArray(rawAttachments) && rawAttachments.length > 0) {
    const presetLookup = new Map<string, string>();
    const rawTemplateSchema = readTemplateSchema(record);
    const templateSchema =
      rawTemplateSchema &&
      typeof rawTemplateSchema === 'object' &&
      !Array.isArray(rawTemplateSchema)
        ? (rawTemplateSchema as {
            blocks?: Array<{ id?: unknown; type?: unknown; props?: unknown }>;
          })
        : null;

    if (Array.isArray(templateSchema?.blocks)) {
      for (const block of templateSchema.blocks) {
        if (block?.type !== 'media_upload' || typeof block.id !== 'string') continue;
        const props =
          block.props && typeof block.props === 'object' && !Array.isArray(block.props)
            ? (block.props as Record<string, unknown>)
            : null;
        if (typeof props?.presetImageDataUrl === 'string' && props.presetImageDataUrl.trim()) {
          presetLookup.set(block.id, props.presetImageDataUrl.trim());
        }
      }
    }

    const hydrated: MediaAttachment[] = [];
    for (const item of rawAttachments) {
      const parsed = MediaAttachmentSchema.safeParse(item);
      if (!parsed.success) continue;
      const att = parsed.data;
      if (att.source === 'preset' && !att.dataUrl && att.presetBlockId) {
        const presetUrl = presetLookup.get(att.presetBlockId);
        if (presetUrl) {
          hydrated.push({ ...att, dataUrl: presetUrl });
          continue;
        }
      }
      hydrated.push(att);
    }

    if (hydrated.length > 0) {
      mediaAttachments = hydrated;
    }
  }

  const parsedPaperResult =
    record.paperGradingResult != null
      ? UniversalPaperGradingResultSchema.safeParse(record.paperGradingResult)
      : null;

  const interactiveReport = buildInteractivePersistedReport(
    record,
    options?.includeInteractiveSections !== false
  );

  const instructorIds: string[] = [];
  const instructorNames: string[] = [];
  const seenInstructorIds = new Set<string>();
  for (const link of submission.instructors ?? []) {
    const id = link.instructorId?.trim();
    if (!id || seenInstructorIds.has(id)) continue;
    seenInstructorIds.add(id);
    instructorIds.push(id);
    const name = link.instructor?.name?.trim();
    if (name) {
      instructorNames.push(name);
    }
  }
  if (submission.instructorId && !seenInstructorIds.has(submission.instructorId)) {
    seenInstructorIds.add(submission.instructorId);
    instructorIds.unshift(submission.instructorId);
    const primaryName = submission.instructor?.name?.trim();
    if (primaryName) {
      instructorNames.unshift(primaryName);
    }
  }

  return {
    id: record.id,
    submissionId: submission.id,
    studentId: submission.studentId,
    instructorId: submission.instructorId ?? instructorIds[0] ?? null,
    instructorName: submission.instructor?.name ?? instructorNames[0] ?? null,
    instructorIds,
    instructorNames,
    exerciseOwnerId: submission.exercise.ownerId ?? null,
    exerciseCode: submission.exercise.code,
    exerciseTitle: submission.exercise.title,
    exerciseSkill: submission.exercise.skill,
    promptVersion: submission.promptVersion.version,
    studentName: submission.studentName,
    studentClass: submission.studentClass,
    studentSchool: submission.studentSchool,
    taskPrompt: submission.taskPrompt,
    rawText: submission.rawText,
    finalText: submission.finalText,
    transcriptionMeta,
    isPreview: submission.isPreview,
    formData,
    integrityLog,
    aiDetection,
    mediaAttachments,
    marks: {
      content: record.marksContent,
      content_max: record.marksContentMax,
      language: record.marksLanguage,
      language_max: record.marksLanguageMax,
      total: record.marksTotal,
      total_max: record.marksTotalMax
    },
    justification: record.justification as unknown as Justification,
    errors: record.errors as unknown as ErrorItem[],
    contentFeedback: Array.isArray(record.contentFeedback)
      ? (record.contentFeedback as string[])
      : [],
    correctedVersion: record.correctedVersion,
    interactiveReport,
    paperGradingResult: parsedPaperResult?.success ? parsedPaperResult.data : null,
    hasMarkedPdf: Boolean(submission.paperAsset?.id),
    provider: includeInternalAiMeta ? record.provider : null,
    model: includeInternalAiMeta ? record.model : null,
    promptTokens: includeInternalAiMeta ? record.promptTokens : null,
    completionTokens: includeInternalAiMeta ? record.completionTokens : null,
    totalTokens: includeInternalAiMeta ? record.totalTokens : null,
    latencyMs: includeInternalAiMeta ? record.latencyMs : null,
    createdAt: record.createdAt.toISOString()
  };
}

export async function createEvaluatedSubmission(
  params: CreateEvaluatedSubmissionParams
): Promise<CreatedEvaluatedSubmission> {
  const isPreview = Boolean(params.isPreview);
  const { report, provider, model, usage } = params.evaluationResult;
  const orderedInstructorIds = Array.from(
    new Set(
      [...(params.instructorIds ?? []), ...(params.instructorId ? [params.instructorId] : [])]
        .map((v) => v.trim())
        .filter(Boolean)
    )
  );
  const primaryInstructorId = params.instructorId?.trim() || orderedInstructorIds[0] || null;

  const created = await prisma.$transaction(async (tx) => {
    const submission = await tx.submission.create({
      data: {
        exerciseId: params.exerciseId,
        promptVersionId: params.promptVersionId,
        studentId: params.studentId ?? null,
        instructorId: primaryInstructorId,
        ...(orderedInstructorIds.length > 0
          ? {
              instructors: {
                createMany: {
                  data: orderedInstructorIds.map((id) => ({ instructorId: id })),
                  skipDuplicates: true
                }
              }
            }
          : {}),
        studentName: params.student.name,
        studentClass: params.student.className ?? null,
        studentSchool: params.student.school ?? null,
        taskPrompt: params.taskPrompt,
        rawText: params.rawText ?? null,
        finalText: params.finalText,
        ...(params.transcriptionMeta !== undefined
          ? { transcriptionMeta: params.transcriptionMeta as unknown as Prisma.InputJsonValue }
          : {}),
        isPreview,
        ...(params.formData !== undefined
          ? { formData: params.formData as unknown as Prisma.InputJsonValue }
          : {}),
        ...(params.integrityLog !== undefined
          ? { integrityLog: params.integrityLog as unknown as Prisma.InputJsonValue }
          : {}),
        status: 'COMPLETED'
      }
    });

    if (params.paperAsset) {
      await tx.paperSubmissionAsset.create({
        data: {
          submissionId: submission.id,
          sourcePdf: new Uint8Array(params.paperAsset.sourcePdf),
          fileName: params.paperAsset.fileName,
          pageCount: params.paperAsset.pageCount,
          fileSizeBytes: params.paperAsset.fileSizeBytes
        }
      });
    }

    const evaluationReport = await tx.evaluationReport.create({
      data: {
        submissionId: submission.id,
        marksContent: report.marks.content,
        marksContentMax: report.marks.content_max,
        marksLanguage: report.marks.language,
        marksLanguageMax: report.marks.language_max,
        marksTotal: report.marks.total,
        marksTotalMax: report.marks.total_max,
        justification: report.justification as unknown as Prisma.InputJsonValue,
        errors: report.errors as unknown as Prisma.InputJsonValue,
        contentFeedback: report.content_feedback as unknown as Prisma.InputJsonValue,
        correctedVersion: report.corrected_version,
        ...(params.paperGradingResult !== undefined
          ? { paperGradingResult: params.paperGradingResult as unknown as Prisma.InputJsonValue }
          : {}),
        provider,
        model,
        promptTokens: usage.promptTokens ?? null,
        completionTokens: usage.completionTokens ?? null,
        totalTokens: usage.totalTokens ?? null,
        estimatedCostUsd: params.estimatedCostUsd ?? null,
        creditsCharged: params.creditsCharged ?? null,
        latencyMs: usage.latencyMs ?? null
      },
      include: REPORT_INCLUDE
    });

    return evaluationReport;
  }, TX_OPTIONS);

  appCache.delPrefix('metrics:');

  return {
    submissionId: created.submissionId,
    reportId: created.id,
    isPreview,
    report: mapReportToPersisted(created, {
      includeIntegrity: false,
      includeInternalAiMeta: Boolean(params.includeInternalAiMeta)
    })
  };
}

function isActiveAdminViewer(viewer: User | null | undefined): boolean {
  return Boolean(viewer && viewer.role === 'ADMIN' && viewer.accountStatus === 'ACTIVE');
}

function assertViewerAccountActive(viewer: User | null | undefined): void {
  if (viewer && viewer.accountStatus !== 'ACTIVE') {
    throw new HttpError(403, 'Your account is not active.', 'ACCOUNT_NOT_ACTIVE');
  }
}

export async function recordReportCreditCharge(
  reportId: string,
  creditsCharged: number,
  estimatedCostUsd: number | null
): Promise<void> {
  await prisma.evaluationReport.update({
    where: { id: reportId },
    data: {
      creditsCharged,
      estimatedCostUsd
    }
  });
  appCache.delPrefix('metrics:');
}

export async function listReports(params: ListReportsParams = {}): Promise<ListReportsResult> {
  const viewerUser = params.viewerUser ?? null;
  const isAdminOverride = Boolean(params.isAdminOverride);

  if (!viewerUser && !isAdminOverride) {
    throw new HttpError(401, 'Authentication required to view evaluation reports.', 'AUTH_REQUIRED');
  }
  if (!isAdminOverride) {
    assertViewerAccountActive(viewerUser);
  }

  const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
  const offset = Math.max(params.offset ?? 0, 0);
  const andConditions: Prisma.SubmissionWhereInput[] = [];

  if (params.exerciseCode) {
    andConditions.push({ exercise: { code: params.exerciseCode } });
  }

  if (isAdminOverride || isActiveAdminViewer(viewerUser)) {
    if (!params.includePreview) {
      andConditions.push({ isPreview: false });
    }
    if (params.studentId) {
      andConditions.push({ studentId: params.studentId });
    }
    if (params.instructorId) {
      andConditions.push({
        OR: [
          { instructorId: params.instructorId },
          { instructors: { some: { instructorId: params.instructorId } } },
          { exercise: { ownerId: params.instructorId } }
        ]
      });
    }
  } else if (viewerUser?.role === 'INSTRUCTOR') {
    if (viewerUser.accountStatus !== 'ACTIVE') {
      throw new HttpError(
        403,
        'Your instructor account must be active to view student reports.',
        'FORBIDDEN'
      );
    }
    if (!params.includePreview) {
      andConditions.push({ isPreview: false });
    }
    andConditions.push({
      OR: [
        { instructorId: viewerUser.id },
        { instructors: { some: { instructorId: viewerUser.id } } },
        { exercise: { ownerId: viewerUser.id } }
      ]
    });
    if (params.studentId) {
      andConditions.push({ studentId: params.studentId });
    }
  } else if (viewerUser) {
    // Students can only ever view their own non-preview reports
    andConditions.push({ studentId: viewerUser.id });
    andConditions.push({ isPreview: false });
  }

  const search = params.search?.trim();
  if (search) {
    andConditions.push({
      OR: [
        { studentName: { contains: search, mode: 'insensitive' } },
        { studentSchool: { contains: search, mode: 'insensitive' } },
        { studentClass: { contains: search, mode: 'insensitive' } },
        { exercise: { title: { contains: search, mode: 'insensitive' } } },
        { exercise: { code: { contains: search, mode: 'insensitive' } } }
      ]
    });
  }

  const includeIntegrity = Boolean(
    isAdminOverride || viewerUser?.role === 'ADMIN' || viewerUser?.role === 'INSTRUCTOR'
  );
  const includeInternalAiMeta = Boolean(isAdminOverride || isActiveAdminViewer(viewerUser));

  const where: Prisma.EvaluationReportWhereInput = {
    submission: andConditions.length > 0 ? { AND: andConditions } : {},
    ...(params.flaggedOnly && includeIntegrity ? { aiDetectionFlagged: true } : {})
  };

  const [rows, total, integrityCfg] = await Promise.all([
    prisma.evaluationReport.findMany({
      where,
      include: REPORT_LIST_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: offset
    }),
    prisma.evaluationReport.count({ where }),
    includeIntegrity ? getIntegrityConfig().catch(() => null) : Promise.resolve(null)
  ]);

  const includeAiScreeningInPdf = integrityCfg?.includeInInstructorPdf ?? true;

  return {
    items: rows.map((row) =>
      mapReportToPersisted(row, {
        includeIntegrity,
        includeAiScreeningInPdf,
        includeInternalAiMeta,
        includeInteractiveSections: false
      })
    ),
    total
  };
}

export async function getReportAccessContext(
  id: string,
  viewerUser?: User | null,
  isAdminOverride = false
): Promise<ReportAccessContext> {
  const record = await prisma.evaluationReport.findUnique({
    where: { id },
    include: REPORT_INCLUDE
  });

  if (!record) {
    throw new HttpError(404, `Evaluation report "${id}" not found.`, 'REPORT_NOT_FOUND');
  }

  if (!viewerUser && !isAdminOverride) {
    throw new HttpError(401, 'Authentication required to view this evaluation report.', 'AUTH_REQUIRED');
  }

  if (!isAdminOverride && viewerUser) {
    assertViewerAccountActive(viewerUser);
  }

  if (!isAdminOverride && viewerUser && viewerUser.role !== 'ADMIN') {
    if (viewerUser.role === 'INSTRUCTOR') {
      const ownsSubmission =
        record.submission.instructorId === viewerUser.id ||
        record.submission.instructors.some((item) => item.instructorId === viewerUser.id) ||
        record.submission.exercise.ownerId === viewerUser.id;
      if (viewerUser.accountStatus !== 'ACTIVE' || !ownsSubmission) {
        throw new HttpError(403, 'You do not have permission to access this report.', 'FORBIDDEN');
      }
    } else {
      const isOwnStudentReport =
        record.submission.studentId === viewerUser.id && !record.submission.isPreview;
      if (!isOwnStudentReport) {
        throw new HttpError(403, 'You do not have permission to access this report.', 'FORBIDDEN');
      }
    }
  }

  const includeIntegrity = Boolean(
    isAdminOverride || viewerUser?.role === 'ADMIN' || viewerUser?.role === 'INSTRUCTOR'
  );
  const includeInternalAiMeta = Boolean(isAdminOverride || isActiveAdminViewer(viewerUser));
  const integrityCfg = includeIntegrity ? await getIntegrityConfig().catch(() => null) : null;
  const includeAiScreeningInPdf = integrityCfg?.includeInInstructorPdf ?? true;

  const telegramSettings = extractTelegramSettingsFromTemplate(
    record.submission.promptVersion.templateSchema
  );

  const submissionInstructorIds = Array.from(
    new Set(
      [
        ...(record.submission.instructors?.map((item) => item.instructorId) ?? []),
        ...(record.submission.instructorId ? [record.submission.instructorId] : [])
      ]
        .map((val) => val.trim())
        .filter(Boolean)
    )
  );

  return {
    report: mapReportToPersisted(record, {
      includeIntegrity,
      includeAiScreeningInPdf,
      includeInternalAiMeta
    }),
    studentTelegramId: record.submission.student?.telegramId ?? null,
    parentTelegramId: record.submission.student?.parentTelegramId ?? null,
    studentPhone: record.submission.student?.phone ?? null,
    parentPhone: record.submission.student?.parentPhone ?? null,
    studentRole: record.submission.student?.role ?? null,
    submissionInstructorId: record.submission.instructorId,
    submissionInstructorIds,
    exerciseOwnerId: record.submission.exercise.ownerId,
    submissionStudentId: record.submission.studentId,
    templateEnableTelegramSend: telegramSettings.enableTelegramSend,
    templateTelegramTargetIds: telegramSettings.targetIds
  };
}

export async function getReportById(id: string): Promise<PersistedReport> {
  const ctx = await getReportAccessContext(id, null, true);
  return ctx.report;
}

export async function getPaperAssetForReport(
  id: string,
  viewerUser?: User | null,
  isAdminOverride = false
): Promise<{
  report: PersistedReport;
  sourcePdf: Buffer;
  fileName: string;
  pageCount: number;
} | null> {
  const ctx = await getReportAccessContext(id, viewerUser ?? null, isAdminOverride);
  const asset = await prisma.paperSubmissionAsset.findUnique({
    where: { submissionId: ctx.report.submissionId }
  });
  if (!asset) return null;
  return {
    report: ctx.report,
    sourcePdf: Buffer.from(asset.sourcePdf),
    fileName: asset.fileName,
    pageCount: asset.pageCount
  };
}

export async function deleteReportById(
  id: string,
  viewerUser?: User | null,
  isAdminOverride = false
): Promise<{ deleted: true; id: string; submissionId: string }> {
  if (!viewerUser && !isAdminOverride) {
    throw new HttpError(401, 'Authentication required to delete evaluation reports.', 'AUTH_REQUIRED');
  }

  const record = await prisma.evaluationReport.findUnique({
    where: { id },
    select: {
      id: true,
      submission: {
        select: {
          id: true,
          exercise: {
            select: {
              ownerId: true
            }
          }
        }
      }
    }
  });

  if (!record) {
    throw new HttpError(404, `Evaluation report "${id}" not found.`, 'REPORT_NOT_FOUND');
  }

  if (!isAdminOverride) {
    assertViewerAccountActive(viewerUser);
  }

  if (!isAdminOverride && viewerUser?.role !== 'ADMIN') {
    if (viewerUser?.role === 'INSTRUCTOR') {
      if (
        viewerUser.accountStatus !== 'ACTIVE' ||
        record.submission.exercise.ownerId !== viewerUser.id
      ) {
        throw new HttpError(
          403,
          'Instructors can only delete reports belonging to their own custom exercises.',
          'FORBIDDEN'
        );
      }
    } else {
      throw new HttpError(
        403,
        'You do not have permission to delete evaluation reports.',
        'FORBIDDEN'
      );
    }
  }

  await prisma.submission.delete({
    where: { id: record.submission.id }
  });

  appCache.delPrefix('metrics:');

  return {
    deleted: true,
    id: record.id,
    submissionId: record.submission.id
  };
}

export async function getInstructorOverviewStats(
  instructorId: string
): Promise<InstructorOverviewStats> {
  const instructorSubmissionScope: Prisma.SubmissionWhereInput = {
    isPreview: false,
    OR: [
      { instructorId },
      { instructors: { some: { instructorId } } },
      { exercise: { ownerId: instructorId } }
    ]
  };

  const [
    approvedStudentsCount,
    pendingRequestsCount,
    myExercisesCount,
    publishedExercisesCount,
    totalSubmissionsCount,
    recentRows,
    integrityCfg
  ] = await Promise.all([
    prisma.studentInstructor.count({
      where: { instructorId, status: 'APPROVED' }
    }),
    prisma.studentInstructor.count({
      where: { instructorId, status: 'PENDING' }
    }),
    prisma.exercise.count({
      where: { ownerId: instructorId }
    }),
    prisma.exercise.count({
      where: {
        ownerId: instructorId,
        isVisible: true,
        promptVersions: {
          some: {
            status: 'PUBLISHED',
            isActive: true
          }
        }
      }
    }),
    prisma.evaluationReport.count({
      where: { submission: instructorSubmissionScope }
    }),
    prisma.evaluationReport.findMany({
      where: { submission: instructorSubmissionScope },
      include: REPORT_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 5
    }),
    getIntegrityConfig().catch(() => null)
  ]);

  const includeAiScreeningInPdf = integrityCfg?.includeInInstructorPdf ?? true;

  return {
    approvedStudentsCount,
    pendingRequestsCount,
    myExercisesCount,
    publishedExercisesCount,
    totalSubmissionsCount,
    recentSubmissions: recentRows.map((row) =>
      mapReportToPersisted(row, { includeIntegrity: true, includeAiScreeningInPdf })
    )
  };
}
