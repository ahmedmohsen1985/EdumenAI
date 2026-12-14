import crypto from 'node:crypto';
import type { PartnerApiKey, User } from '@prisma/client';
import {
  CreatePartnerApiKeySchema,
  PARTNER_API_SCOPES,
  PartnerApiScopeSchema,
  PartnerGradeSingleRequestSchema,
  UpdatePartnerApiKeySchema,
  type AiDetectionReportView,
  type MarkingMarksLimits,
  type MediaAttachment,
  type PartnerApiKeySecretResponse,
  type PartnerApiKeyView,
  type PartnerApiScope,
  type PartnerCatalogPayload,
  type PartnerCreditsSummary,
  type PartnerGradeSingleResponseData,
  type PartnerOcrResponseData,
  type PromptEntry,
  type UniversalPaperSkill
} from '@edumenai/shared';
import { evaluateAssessment, runDynamicOcr } from '../ai-gateway/evaluation.pipeline.js';
import type { AiFilePayload } from '../ai-gateway/index.js';
import { prisma } from '../lib/prisma.js';
import { sha256Hex } from '../middleware/partner-auth.middleware.js';
import {
  buildSkippedStatelessAiDetection,
  runStatelessAiDetection
} from './ai-detector.service.js';
import { checkCreditEligibility, deductCreditsForAiUsage } from './credits.service.js';
import {
  HttpError,
  resolveVersionForExecution,
  type ResolvedExecutionContext
} from './exercise.service.js';
import { resolveInstructorModelOverride } from './instructor-ai.service.js';
import {
  gradeUniversalPaperStateless,
  type GradeUniversalPaperStatelessOutput
} from './paper-grader.service.js';
import {
  listUniversalPromptExercises,
  SYSTEM_PAPER_EXERCISE_CODES
} from './universal-paper.service.js';

type PartnerKeyWithOwner = PartnerApiKey & {
  owner?: {
    id: string;
    name: string | null;
    email: string | null;
    role: User['role'];
  };
};

function generatePlaintextPartnerKey(): {
  plaintextKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const randomHex = crypto.randomBytes(16).toString('hex');
  const plaintextKey = `edai_live_${randomHex}`;
  return {
    plaintextKey,
    keyPrefix: plaintextKey.slice(0, 16),
    keyHash: sha256Hex(plaintextKey)
  };
}

function normalizeScopes(raw: string[]): PartnerApiScope[] {
  const parsed: PartnerApiScope[] = [];
  for (const item of raw) {
    const res = PartnerApiScopeSchema.safeParse(item);
    if (res.success && !parsed.includes(res.data)) {
      parsed.push(res.data);
    }
  }
  return parsed.length > 0 ? parsed : [...PARTNER_API_SCOPES];
}

function toPartnerKeyView(row: PartnerKeyWithOwner): PartnerApiKeyView {
  return {
    id: row.id,
    ownerId: row.ownerId,
    ...(row.owner
      ? {
          ownerName: row.owner.name,
          ownerEmail: row.owner.email,
          ownerRole: row.owner.role
        }
      : {}),
    name: row.name,
    partnerSlug: row.partnerSlug ?? null,
    keyPrefix: row.keyPrefix,
    scopes: normalizeScopes(row.scopes),
    rateLimitPerMin: row.rateLimitPerMin,
    isActive: row.isActive,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

const KEY_OWNER_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true
} as const;

export async function listPartnerApiKeys(params: {
  viewerUser?: User | null;
  isAdminScope: boolean;
  ownerIdFilter?: string;
}): Promise<PartnerApiKeyView[]> {
  if (!params.isAdminScope && !params.viewerUser) {
    throw new HttpError(401, 'Authentication required.', 'AUTH_REQUIRED');
  }

  const where = params.isAdminScope
    ? params.ownerIdFilter?.trim()
      ? { ownerId: params.ownerIdFilter.trim() }
      : {}
    : { ownerId: params.viewerUser!.id };

  const rows = await prisma.partnerApiKey.findMany({
    where,
    include: { owner: { select: KEY_OWNER_SELECT } },
    orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }]
  });

  return rows.map(toPartnerKeyView);
}

export async function createPartnerApiKey(params: {
  viewerUser?: User | null;
  isAdminScope: boolean;
  rawInput: unknown;
}): Promise<PartnerApiKeySecretResponse> {
  if (!params.isAdminScope && !params.viewerUser) {
    throw new HttpError(401, 'Authentication required.', 'AUTH_REQUIRED');
  }

  const parsed = CreatePartnerApiKeySchema.parse(params.rawInput ?? {});
  let resolvedOwnerId: string | null = null;

  if (params.isAdminScope) {
    if (parsed.ownerId) {
      const targetUser = await prisma.user.findUnique({
        where: { id: parsed.ownerId },
        select: { id: true, role: true, accountStatus: true }
      });
      if (!targetUser) {
        throw new HttpError(404, 'Target owner user not found.', 'USER_NOT_FOUND');
      }
      if (
        targetUser.accountStatus !== 'ACTIVE' ||
        (targetUser.role !== 'ADMIN' && targetUser.role !== 'INSTRUCTOR')
      ) {
        throw new HttpError(
          400,
          'Partner API keys can only be owned by an active ADMIN or INSTRUCTOR user.',
          'INVALID_KEY_OWNER'
        );
      }
      resolvedOwnerId = targetUser.id;
    } else if (params.viewerUser) {
      resolvedOwnerId = params.viewerUser.id;
    } else {
      const defaultAdmin = await prisma.user.findFirst({
        where: { role: 'ADMIN', accountStatus: 'ACTIVE' },
        orderBy: { createdAt: 'asc' },
        select: { id: true }
      });
      if (!defaultAdmin) {
        throw new HttpError(
          400,
          'No active administrator account found. Specify an explicit ownerId.',
          'OWNER_REQUIRED'
        );
      }
      resolvedOwnerId = defaultAdmin.id;
    }
  } else {
    resolvedOwnerId = params.viewerUser!.id;
  }

  const { plaintextKey, keyPrefix, keyHash } = generatePlaintextPartnerKey();

  const created = await prisma.partnerApiKey.create({
    data: {
      ownerId: resolvedOwnerId,
      name: parsed.name,
      partnerSlug: parsed.partnerSlug ?? null,
      keyPrefix,
      keyHash,
      scopes: [...new Set(parsed.scopes)],
      rateLimitPerMin: parsed.rateLimitPerMin,
      expiresAt: parsed.expiresAt ? new Date(parsed.expiresAt) : null
    },
    include: { owner: { select: KEY_OWNER_SELECT } }
  });

  return {
    key: toPartnerKeyView(created),
    apiKey: plaintextKey
  };
}

export async function updatePartnerApiKey(params: {
  id: string;
  viewerUser?: User | null;
  isAdminScope: boolean;
  rawInput: unknown;
}): Promise<PartnerApiKeyView> {
  if (!params.isAdminScope && !params.viewerUser) {
    throw new HttpError(401, 'Authentication required.', 'AUTH_REQUIRED');
  }

  const existing = await prisma.partnerApiKey.findUnique({
    where: { id: params.id }
  });
  if (!existing) {
    throw new HttpError(404, 'Partner API key not found.', 'NOT_FOUND');
  }
  if (!params.isAdminScope && existing.ownerId !== params.viewerUser!.id) {
    throw new HttpError(403, 'You can only update your own partner API keys.', 'FORBIDDEN');
  }

  const parsed = UpdatePartnerApiKeySchema.parse(params.rawInput ?? {});
  const updated = await prisma.partnerApiKey.update({
    where: { id: existing.id },
    data: {
      ...(parsed.name !== undefined ? { name: parsed.name } : {}),
      ...(parsed.partnerSlug !== undefined ? { partnerSlug: parsed.partnerSlug } : {}),
      ...(parsed.scopes !== undefined ? { scopes: [...new Set(parsed.scopes)] } : {}),
      ...(parsed.rateLimitPerMin !== undefined ? { rateLimitPerMin: parsed.rateLimitPerMin } : {}),
      ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
      ...(parsed.expiresAt !== undefined
        ? { expiresAt: parsed.expiresAt ? new Date(parsed.expiresAt) : null }
        : {})
    },
    include: { owner: { select: KEY_OWNER_SELECT } }
  });

  return toPartnerKeyView(updated);
}

export async function rotatePartnerApiKey(params: {
  id: string;
  viewerUser?: User | null;
  isAdminScope: boolean;
}): Promise<PartnerApiKeySecretResponse> {
  if (!params.isAdminScope && !params.viewerUser) {
    throw new HttpError(401, 'Authentication required.', 'AUTH_REQUIRED');
  }

  const existing = await prisma.partnerApiKey.findUnique({
    where: { id: params.id }
  });
  if (!existing) {
    throw new HttpError(404, 'Partner API key not found.', 'NOT_FOUND');
  }
  if (!params.isAdminScope && existing.ownerId !== params.viewerUser!.id) {
    throw new HttpError(403, 'You can only rotate your own partner API keys.', 'FORBIDDEN');
  }

  const { plaintextKey, keyPrefix, keyHash } = generatePlaintextPartnerKey();
  const updated = await prisma.partnerApiKey.update({
    where: { id: existing.id },
    data: {
      keyPrefix,
      keyHash
    },
    include: { owner: { select: KEY_OWNER_SELECT } }
  });

  return {
    key: toPartnerKeyView(updated),
    apiKey: plaintextKey
  };
}

export async function deletePartnerApiKey(params: {
  id: string;
  viewerUser?: User | null;
  isAdminScope: boolean;
}): Promise<{ deleted: true; id: string }> {
  if (!params.isAdminScope && !params.viewerUser) {
    throw new HttpError(401, 'Authentication required.', 'AUTH_REQUIRED');
  }

  const existing = await prisma.partnerApiKey.findUnique({
    where: { id: params.id }
  });
  if (!existing) {
    throw new HttpError(404, 'Partner API key not found.', 'NOT_FOUND');
  }
  if (!params.isAdminScope && existing.ownerId !== params.viewerUser!.id) {
    throw new HttpError(403, 'You can only delete your own partner API keys.', 'FORBIDDEN');
  }

  await prisma.partnerApiKey.delete({ where: { id: existing.id } });
  return { deleted: true, id: existing.id };
}

async function resolveScopedExerciseForPartner(
  code: string,
  owner: User
): Promise<ResolvedExecutionContext> {
  const resolved = await resolveVersionForExecution(code, { allowDraft: false });
  if (resolved.exercise.isSystemPaperTool) {
    throw new HttpError(404, `Published exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
  }

  if (resolved.exercise.ownerId !== null) {
    if (owner.role !== 'INSTRUCTOR' || resolved.exercise.ownerId !== owner.id) {
      throw new HttpError(
        403,
        'This partner key does not have access to the requested private exercise.',
        'FORBIDDEN'
      );
    }
  }

  return resolved;
}

function sanitizeAiDetectionForPartner(
  view: AiDetectionReportView,
  isAdminOwner: boolean
): AiDetectionReportView {
  if (isAdminOwner) {
    return view;
  }
  return {
    ...view,
    provider: null,
    model: null,
    tokens: null,
    latencyMs: null
  };
}

export async function getPartnerCatalog(owner: User): Promise<PartnerCatalogPayload> {
  const exerciseWhere =
    owner.role === 'INSTRUCTOR'
      ? {
          isSystemPaperTool: false,
          isVisible: true,
          OR: [{ ownerId: null }, { ownerId: owner.id }],
          promptVersions: { some: { status: 'PUBLISHED' as const, isActive: true } }
        }
      : {
          isSystemPaperTool: false,
          isVisible: true,
          ownerId: null,
          promptVersions: { some: { status: 'PUBLISHED' as const, isActive: true } }
        };

  const schemeWhere =
    owner.role === 'INSTRUCTOR'
      ? { isActive: true, OR: [{ ownerId: null }, { ownerId: owner.id }] }
      : { isActive: true, ownerId: null };

  const [exerciseRows, paperExercises, systemPaperRows, markSchemeRows] = await Promise.all([
    prisma.exercise.findMany({
      where: exerciseWhere,
      include: {
        promptVersions: {
          where: { status: 'PUBLISHED', isActive: true },
          orderBy: { version: 'desc' },
          take: 1
        }
      },
      orderBy: [{ ownerId: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }]
    }),
    listUniversalPromptExercises(undefined, { onlyActive: true }),
    prisma.exercise.findMany({
      where: { code: { in: Object.values(SYSTEM_PAPER_EXERCISE_CODES) } },
      select: { code: true, isVisible: true }
    }),
    prisma.readingMarkScheme.findMany({
      where: schemeWhere,
      select: {
        id: true,
        ownerId: true,
        title: true,
        paperCode: true,
        examSession: true,
        totalMarks: true
      },
      orderBy: [{ ownerId: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }]
    })
  ]);

  const hiddenPaperSkills = new Set<UniversalPaperSkill>();
  const codeToSkill = new Map<string, UniversalPaperSkill>([
    [SYSTEM_PAPER_EXERCISE_CODES.WRITING, 'WRITING'],
    [SYSTEM_PAPER_EXERCISE_CODES.READING, 'READING'],
    [SYSTEM_PAPER_EXERCISE_CODES.LISTENING, 'LISTENING']
  ]);
  for (const row of systemPaperRows) {
    if (row.isVisible === false) {
      const skill = codeToSkill.get(row.code);
      if (skill) {
        hiddenPaperSkills.add(skill);
      }
    }
  }

  const exercises = exerciseRows
    .filter((ex) => ex.promptVersions.length > 0)
    .map((ex) => {
      const version = ex.promptVersions[0]!;
      const rawEntries = Array.isArray(version.promptEntries) ? version.promptEntries : [];
      const promptKeys: Array<{ key: string; label: string; taskType: string }> = [];
      for (const item of rawEntries) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        if (typeof rec.key === 'string' && typeof rec.taskType === 'string') {
          promptKeys.push({
            key: rec.key,
            label: typeof rec.label === 'string' ? rec.label : rec.key,
            taskType: rec.taskType
          });
        }
      }

      return {
        code: ex.code,
        skill: ex.skill,
        title: ex.title,
        description: ex.description ?? null,
        totalMarks: ex.totalMarks,
        isOfficial: ex.ownerId === null,
        promptKeys
      };
    });

  return {
    exercises,
    paperExercises: paperExercises
      .filter((pe) => !hiddenPaperSkills.has(pe.skill))
      .map((pe) => ({
        skill: pe.skill,
        code: pe.code,
        title: pe.title,
        subtitle: pe.subtitle ?? null,
        totalMarks: pe.totalMarks,
        contentMax: pe.contentMax ?? null,
        languageMax: pe.languageMax ?? null,
        questionRange: pe.questionRange ?? null
      })),
    markSchemes: markSchemeRows.map((ms) => ({
      id: ms.id,
      title: ms.title,
      paperCode: ms.paperCode,
      examSession: ms.examSession ?? null,
      totalMarks: ms.totalMarks,
      isOfficial: ms.ownerId === null
    }))
  };
}

export async function runPartnerOcr(params: {
  owner: User;
  fileBuffer: Buffer;
  mimeType: string;
  exerciseCode?: string;
  promptKey?: string;
}): Promise<PartnerOcrResponseData> {
  await checkCreditEligibility(params.owner, null);

  let promptEntry: PromptEntry;
  let resolvedCode = params.exerciseCode?.trim() || 'generic';

  if (params.exerciseCode?.trim()) {
    const resolved = await resolveScopedExerciseForPartner(
      params.exerciseCode.trim(),
      params.owner
    );
    resolvedCode = resolved.exercise.code;
    const requestedKey = params.promptKey?.trim();
    const matched = requestedKey
      ? resolved.promptEntries.find((e) => e.key === requestedKey)
      : resolved.promptEntries.find((e) => e.taskType === 'vision');

    if (!matched) {
      throw new HttpError(
        404,
        requestedKey
          ? `Prompt entry "${requestedKey}" not found in exercise "${resolved.exercise.code}".`
          : `No vision OCR prompt entry found in exercise "${resolved.exercise.code}".`,
        'PROMPT_NOT_FOUND'
      );
    }
    promptEntry = matched;
  } else {
    promptEntry = {
      key: 'transcription_prompt',
      label: 'Handwriting OCR',
      taskType: 'vision',
      content:
        'Transcribe all handwritten or printed student text in this document verbatim, preserving authentic spelling, punctuation, and layout while omitting crossed-out text.'
    };
  }

  const routeOverride = await resolveInstructorModelOverride(
    params.owner.role === 'INSTRUCTOR' ? params.owner.id : null,
    'vision'
  );

  const ocrResult = await runDynamicOcr({
    fileBuffer: params.fileBuffer,
    mimeType: params.mimeType,
    promptEntry,
    routeOverride
  });

  const deduction = await deductCreditsForAiUsage({
    studentUser: params.owner,
    directBilledUserId: params.owner.id,
    submissionId: null,
    provider: ocrResult.provider,
    model: ocrResult.model,
    promptTokens: ocrResult.usage?.promptTokens ?? null,
    completionTokens: ocrResult.usage?.completionTokens ?? null,
    tokensUsed: ocrResult.usage?.totalTokens ?? 0,
    operation: 'partner_api:ocr'
  });

  const credits: PartnerCreditsSummary = {
    creditsDeducted: deduction.creditsDeducted,
    balanceAfter: deduction.balanceAfter,
    isLowCredit: deduction.isLowCredit
  };

  return {
    exerciseCode: resolvedCode,
    promptKey: promptEntry.key,
    mimeType: params.mimeType,
    text: ocrResult.text,
    transcriptionMeta: ocrResult.transcriptionMeta ?? null,
    credits,
    ...(params.owner.role === 'ADMIN'
      ? {
          usage: {
            provider: ocrResult.provider,
            model: ocrResult.model,
            promptTokens: ocrResult.usage.promptTokens,
            completionTokens: ocrResult.usage.completionTokens,
            totalTokens: ocrResult.usage.totalTokens,
            latencyMs: ocrResult.usage.latencyMs
          }
        }
      : {})
  };
}

function parseDataUrlToAiPayload(dataUrl: string, fileName: string): AiFilePayload | null {
  const match = dataUrl.match(/^data:([a-zA-Z0-9.+/-]+);base64,(.+)$/);
  if (!match) return null;
  return {
    base64: match[2],
    mimeType: match[1].toLowerCase(),
    filename: fileName || 'stimulus.jpg'
  };
}

export async function runPartnerGradeSingle(params: {
  owner: User;
  rawInput: unknown;
  stimulusFile?: { buffer: Buffer; mimeType: string; originalname: string } | null;
}): Promise<PartnerGradeSingleResponseData> {
  const parsed = PartnerGradeSingleRequestSchema.parse(params.rawInput ?? {});
  await checkCreditEligibility(params.owner, null);

  const resolved = await resolveScopedExerciseForPartner(parsed.exerciseCode, params.owner);
  const evalEntries = resolved.promptEntries.filter((e) => e.taskType === 'evaluation');
  const systemPrompts = evalEntries.map((e) => e.content).filter((c) => c.trim().length > 0);
  const entrySchema = evalEntries.find(
    (e) => e.outputSchema && typeof e.outputSchema === 'object'
  )?.outputSchema;
  const versionSchema =
    resolved.version.markingSchema &&
    typeof resolved.version.markingSchema === 'object' &&
    !Array.isArray(resolved.version.markingSchema)
      ? (resolved.version.markingSchema as Record<string, unknown>)
      : undefined;
  const markingSchema = entrySchema ?? versionSchema;

  const evalBlock = resolved.templateSchema.blocks.find(
    (b) => b.type === 'examiner_evaluation'
  );
  const evalProps = (evalBlock?.props ?? {}) as Record<string, unknown>;
  const toPosInt = (v: unknown): number | undefined => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
  };
  const contentMax = toPosInt(evalProps.contentMax);
  const languageMax = toPosInt(evalProps.languageMax);
  const evalTotal = toPosInt(evalProps.totalMarks);
  const marksLimits: Partial<MarkingMarksLimits> = {
    ...(contentMax !== undefined ? { contentMax } : {}),
    ...(languageMax !== undefined ? { languageMax } : {}),
    totalMax: evalTotal ?? resolved.exercise.totalMarks
  };

  const aiFiles: AiFilePayload[] = [];
  if (params.stimulusFile) {
    aiFiles.push({
      base64: params.stimulusFile.buffer.toString('base64'),
      mimeType: params.stimulusFile.mimeType || 'image/jpeg',
      filename: params.stimulusFile.originalname || 'stimulus.jpg'
    });
  } else {
    for (const block of resolved.templateSchema.blocks) {
      if (block.type !== 'media_upload') continue;
      const props = (block.props ?? {}) as Record<string, unknown>;
      const presetDataUrl =
        typeof props.presetImageDataUrl === 'string' ? props.presetImageDataUrl.trim() : '';
      if (!presetDataUrl) continue;
      const attachmentName =
        typeof props.presetImageName === 'string' && props.presetImageName.trim()
          ? props.presetImageName.trim()
          : 'stimulus.jpg';
      const parsedAttachment: MediaAttachment | null = presetDataUrl
        ? {
            source: 'preset',
            dataUrl: presetDataUrl,
            fileName: attachmentName,
            mimeType:
              typeof props.presetImageMimeType === 'string' && props.presetImageMimeType.trim()
                ? props.presetImageMimeType.trim()
                : 'image/jpeg'
          }
        : null;
      if (parsedAttachment?.dataUrl) {
        const payload = parseDataUrlToAiPayload(parsedAttachment.dataUrl, parsedAttachment.fileName);
        if (payload) {
          aiFiles.push(payload);
        }
      }
    }
  }

  if (!parsed.taskPrompt.trim() && aiFiles.length === 0) {
    throw new HttpError(
      400,
      'Either taskPrompt or a stimulus file is required for grading.',
      'VALIDATION_ERROR'
    );
  }

  const routeOverride = await resolveInstructorModelOverride(
    params.owner.role === 'INSTRUCTOR' ? params.owner.id : null,
    'evaluation'
  );

  const evaluationResult = await evaluateAssessment({
    studentName: parsed.studentFirstName || 'Student',
    taskPrompt: parsed.taskPrompt,
    studentText: parsed.studentText,
    ...(systemPrompts.length > 0 ? { systemPrompts } : {}),
    ...(markingSchema ? { markingSchema } : {}),
    marksLimits,
    ...(aiFiles.length > 0 ? { files: aiFiles } : {}),
    routeOverride
  });

  const deduction = await deductCreditsForAiUsage({
    studentUser: params.owner,
    directBilledUserId: params.owner.id,
    submissionId: null,
    provider: evaluationResult.provider,
    model: evaluationResult.model,
    promptTokens: evaluationResult.usage?.promptTokens ?? null,
    completionTokens: evaluationResult.usage?.completionTokens ?? null,
    tokensUsed: evaluationResult.usage?.totalTokens ?? 0,
    operation: 'partner_api:grade_single'
  });

  let totalCreditsDeducted = deduction.creditsDeducted;
  let balanceAfter = deduction.balanceAfter;
  let isLowCredit = deduction.isLowCredit;
  let aiDetection: AiDetectionReportView | null | undefined = undefined;

  if (parsed.includeIntegrity && resolved.exercise.skill === 'WRITING') {
    if (resolved.exercise.integrityEnabled === false) {
      const skippedView = await buildSkippedStatelessAiDetection({
        studentText: parsed.studentText,
        summary: 'Academic Integrity AI screening is disabled for this exercise.'
      });
      aiDetection = sanitizeAiDetectionForPartner(skippedView, params.owner.role === 'ADMIN');
    } else {
      const aiRes = await runStatelessAiDetection({
        studentText: parsed.studentText,
        taskPrompt: parsed.taskPrompt,
        exerciseTitle: resolved.exercise.title,
        billableUser: params.owner,
        bypassGlobalDisable: params.owner.role === 'INSTRUCTOR'
      });
      totalCreditsDeducted += aiRes.creditsDeducted;
      balanceAfter = aiRes.balanceAfter;
      isLowCredit = isLowCredit || aiRes.isLowCredit;
      aiDetection = sanitizeAiDetectionForPartner(
        aiRes.aiDetection,
        params.owner.role === 'ADMIN'
      );
    }
  }

  return {
    exerciseCode: resolved.exercise.code,
    report: evaluationResult.report,
    ...(aiDetection !== undefined ? { aiDetection } : {}),
    credits: {
      creditsDeducted: totalCreditsDeducted,
      balanceAfter,
      isLowCredit
    },
    ...(params.owner.role === 'ADMIN'
      ? {
          usage: {
            provider: evaluationResult.provider,
            model: evaluationResult.model,
            promptTokens: evaluationResult.usage.promptTokens,
            completionTokens: evaluationResult.usage.completionTokens,
            totalTokens: evaluationResult.usage.totalTokens,
            latencyMs: evaluationResult.usage.latencyMs
          }
        }
      : {})
  };
}

export async function runPartnerGradePaper(params: {
  owner: User;
  pdfBuffer: Buffer;
  fileName: string;
  skill: UniversalPaperSkill;
  selectedExerciseCodes: string[];
  markSchemeId?: string | null;
  confirmUnreadablePaperCode?: boolean;
  includeIntegrity?: boolean;
}): Promise<{
  result: GradeUniversalPaperStatelessOutput['paperGradingResult'];
  report: GradeUniversalPaperStatelessOutput['evaluationReport'];
  aiDetection?: AiDetectionReportView | null;
  credits?: GradeUniversalPaperStatelessOutput['credits'];
  usage?: GradeUniversalPaperStatelessOutput['usage'];
}> {
  const systemPaperExercise = await prisma.exercise.findUnique({
    where: { code: SYSTEM_PAPER_EXERCISE_CODES[params.skill] },
    select: { isVisible: true }
  });
  if (systemPaperExercise && systemPaperExercise.isVisible === false) {
    throw new HttpError(
      403,
      `The ${params.skill} Full Paper Grader is currently hidden by the administrator.`,
      'PAPER_GRADER_HIDDEN'
    );
  }

  const stateless = await gradeUniversalPaperStateless({
    user: params.owner,
    skill: params.skill,
    selectedExerciseCodes: params.selectedExerciseCodes,
    pdfBuffer: params.pdfBuffer,
    fileName: params.fileName,
    instructorId: params.owner.role === 'INSTRUCTOR' ? params.owner.id : null,
    markSchemeId: params.markSchemeId ?? null,
    confirmUnreadablePaperCode: Boolean(params.confirmUnreadablePaperCode),
    isAdminOverride: false,
    includeIntegrity: Boolean(params.includeIntegrity)
  });

  const isAdmin = params.owner.role === 'ADMIN';
  return {
    result: stateless.paperGradingResult,
    report: stateless.evaluationReport,
    ...(stateless.aiDetection
      ? { aiDetection: sanitizeAiDetectionForPartner(stateless.aiDetection, isAdmin) }
      : {}),
    ...(stateless.credits ? { credits: stateless.credits } : {}),
    ...(isAdmin ? { usage: stateless.usage } : {})
  };
}

export function buildPartnerOpenApiSpec(baseUrl: string): Record<string, unknown> {
  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');
  return {
    openapi: '3.1.0',
    info: {
      title: 'EdumenAI Stateless Partner Grading API',
      version: '1.0.0',
      description:
        'Stateless ESL & Academic Assessment API for external LMS and course partners. Zero student essays, names, or reports are stored in EdumenAI. Available scopes: catalog:read, ocr, grade:single, grade:paper, integrity (required when includeIntegrity: true).'
    },
    servers: [{ url: `${cleanBaseUrl}/api/v1/partner` }],
    security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description:
            'Pass your partner API key: Authorization: Bearer edai_live_... (scopes: catalog:read, ocr, grade:single, grade:paper, integrity)'
        },
        apiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description:
            'Alternative header: X-API-Key: edai_live_... (scopes: catalog:read, ocr, grade:single, grade:paper, integrity)'
        }
      },
      'x-scopes': [...PARTNER_API_SCOPES]
    },
    paths: {
      '/catalog': {
        get: {
          summary: 'List exercises, paper modules, and mark schemes accessible to this key',
          responses: {
            '200': { description: 'Catalog payload' },
            '401': { description: 'Missing or invalid partner API key' },
            '403': { description: 'Insufficient scope (requires catalog:read)' }
          }
        }
      },
      '/ocr': {
        post: {
          summary: 'Run stateless handwriting OCR on an image or PDF',
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['file'],
                  properties: {
                    file: { type: 'string', format: 'binary' },
                    exerciseCode: { type: 'string' },
                    promptKey: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: {
            '200': { description: 'Transcribed text and credit deduction summary' },
            '402': { description: 'Insufficient credits' }
          }
        }
      },
      '/grade/single': {
        post: {
          summary: 'Grade a single student response synchronously without storing student data',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['exerciseCode', 'studentText'],
                  properties: {
                    exerciseCode: { type: 'string' },
                    studentText: { type: 'string' },
                    taskPrompt: { type: 'string' },
                    studentFirstName: { type: 'string' },
                    includeIntegrity: {
                      type: 'boolean',
                      description:
                        'Run AI content screening on Writing responses (requires "integrity" scope and honors the key owner exercise integrity setting).'
                    }
                  }
                }
              },
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['exerciseCode', 'studentText'],
                  properties: {
                    exerciseCode: { type: 'string' },
                    studentText: { type: 'string' },
                    taskPrompt: { type: 'string' },
                    studentFirstName: { type: 'string' },
                    includeIntegrity: {
                      type: 'boolean',
                      description:
                        'Run AI content screening on Writing responses (requires "integrity" scope and honors the key owner exercise integrity setting).'
                    },
                    stimulus: { type: 'string', format: 'binary' }
                  }
                }
              }
            }
          },
          responses: {
            '200': { description: 'Marking report, optional AI detection, and credit summary' },
            '402': { description: 'Insufficient credits' },
            '403': {
              description:
                'Insufficient scope (requires "grade:single", and "integrity" when includeIntegrity is true)'
            }
          }
        }
      },
      '/grade/paper': {
        post: {
          summary: 'Grade a multi-page Writing or Reading exam PDF without storing student data',
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['pdf', 'skill', 'selectedExerciseCodes'],
                  properties: {
                    pdf: { type: 'string', format: 'binary' },
                    skill: { type: 'string', enum: ['WRITING', 'READING'] },
                    selectedExerciseCodes: {
                      type: 'string',
                      description: 'JSON array or comma-separated codes e.g. ex1,ex2'
                    },
                    markSchemeId: { type: 'string' },
                    includeIntegrity: {
                      type: 'boolean',
                      description:
                        'Run AI content screening on Writing papers (requires "integrity" scope and honors the key owner Writing Paper Grader integrity setting).'
                    }
                  }
                }
              }
            }
          },
          responses: {
            '200': { description: 'Full-paper structured breakdown and credit summary' },
            '402': { description: 'Insufficient credits' },
            '403': {
              description:
                'Insufficient scope (requires "grade:paper", and "integrity" when includeIntegrity is true) or Paper Grader skill globally hidden'
            }
          }
        }
      },
      '/openapi.json': {
        get: {
          summary: 'OpenAPI 3.1.0 specification',
          security: [],
          responses: {
            '200': { description: 'OpenAPI JSON document' }
          }
        }
      }
    }
  };
}
