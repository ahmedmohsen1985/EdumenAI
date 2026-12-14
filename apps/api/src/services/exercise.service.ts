import { Prisma, type Exercise, type PromptVersion, type User } from '@prisma/client';
import { z } from 'zod';
import {
  buildMarkingJsonSchema,
  CloneOfficialExerciseSchema,
  type ClonedPromptSlotView,
  ExerciseSkillSchema,
  MARKING_JSON_SCHEMA,
  PromptEntrySchema,
  SaveClonedExerciseConfigSchema,
  TemplateSchema,
  type ExerciseSkill,
  type PromptEntry,
  type TemplateConfig
} from '@edumenai/shared';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { appCache } from '../lib/cache.js';

export class HttpError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, message: string, code = 'HTTP_ERROR') {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface PublishedExerciseOwner {
  id: string;
  name: string | null;
  school: string | null;
}

export interface PublishedExerciseSummary {
  id: string;
  code: string;
  skill: ExerciseSkill;
  title: string;
  description: string | null;
  totalMarks: number;
  integrityEnabled: boolean;
  sortOrder: number;
  owner: PublishedExerciseOwner | null;
  activeVersion: {
    id: string;
    version: number;
    publishedAt: string | null;
  };
}

export interface PublicPromptMeta {
  key: string;
  label: string;
  description?: string;
  taskType: PromptEntry['taskType'];
}

export interface PublishedExerciseDetail {
  id: string;
  code: string;
  skill: ExerciseSkill;
  title: string;
  description: string | null;
  totalMarks: number;
  integrityEnabled: boolean;
  sortOrder: number;
  owner: PublishedExerciseOwner | null;
  activeVersion: {
    id: string;
    version: number;
    publishedAt: string | null;
  };
  templateSchema: TemplateConfig;
  promptMeta: PublicPromptMeta[];
}

export interface ResolvedExecutionContext {
  exercise: Exercise;
  version: PromptVersion;
  promptEntries: PromptEntry[];
  templateSchema: TemplateConfig;
}

export interface SourceExerciseRef {
  id: string;
  code: string;
  title: string;
  skill: ExerciseSkill;
}

export interface AdminExerciseSummary {
  id: string;
  code: string;
  ownerId: string | null;
  owner: PublishedExerciseOwner | null;
  sourceExerciseId: string | null;
  sourceExercise: SourceExerciseRef | null;
  skill: ExerciseSkill;
  title: string;
  description: string | null;
  totalMarks: number;
  integrityEnabled: boolean;
  isVisible: boolean;
  sortOrder: number;
  versionCount: number;
  activeVersion: {
    id: string;
    version: number;
    publishedAt: string | null;
  } | null;
  latestDraft: {
    id: string;
    version: number;
    updatedAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPromptVersionView {
  id: string;
  version: number;
  status: PromptVersion['status'];
  isActive: boolean;
  templateSchema: TemplateConfig;
  promptEntries: PromptEntry[];
  markingSchema: Record<string, unknown>;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminExerciseDetail {
  id: string;
  code: string;
  ownerId: string | null;
  owner: PublishedExerciseOwner | null;
  sourceExerciseId: string | null;
  sourceExercise: SourceExerciseRef | null;
  skill: ExerciseSkill;
  title: string;
  description: string | null;
  totalMarks: number;
  integrityEnabled: boolean;
  isVisible: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  versions: AdminPromptVersionView[];
  clonePromptSlots?: ClonedPromptSlotView[];
  cloneTelegramTargetIds?: string[];
  cloneMarksSplit?: {
    contentMax?: number;
    languageMax?: number;
  };
}

export interface InstructorExercisesList {
  myExercises: AdminExerciseSummary[];
  platformExercises: PublishedExerciseSummary[];
}

export const CreateExerciseAdminSchema = z.object({
  code: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Exercise code must be a lowercase slug (a-z, 0-9, -).'),
  skill: ExerciseSkillSchema.default('WRITING'),
  title: z.string().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  totalMarks: z.number().int().positive().max(500).default(23),
  integrityEnabled: z.boolean().default(true),
  isVisible: z.boolean().default(true)
});

export type CreateExerciseAdminInput = z.input<typeof CreateExerciseAdminSchema>;
export type ParsedCreateExerciseAdminInput = z.infer<typeof CreateExerciseAdminSchema>;

export const SaveExerciseDraftAdminSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  skill: ExerciseSkillSchema.optional(),
  totalMarks: z.number().int().positive().max(500).optional(),
  integrityEnabled: z.boolean().optional(),
  isVisible: z.boolean().optional(),
  templateSchema: TemplateSchema.optional(),
  promptEntries: z.array(PromptEntrySchema).optional(),
  markingSchema: z.record(z.unknown()).optional()
});

export type SaveExerciseDraftAdminInput = z.infer<typeof SaveExerciseDraftAdminSchema>;

export const DuplicateExerciseAdminSchema = z.object({
  code: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Exercise code must be a lowercase slug (a-z, 0-9, -).'),
  title: z.string().min(1).max(200)
});

export const UpdateExerciseVisibilitySchema = z.object({
  isVisible: z.boolean()
});

export const ReorderExercisesSchema = z.object({
  orderedIds: z.array(z.string().min(1)).min(1).max(500)
});

export type DuplicateExerciseAdminInput = z.infer<typeof DuplicateExerciseAdminSchema>;

function parseTemplateSchema(raw: Prisma.JsonValue | null): TemplateConfig {
  if (raw !== null && raw !== undefined) {
    const parsed = TemplateSchema.safeParse(raw);
    if (parsed.success) {
      return parsed.data;
    }
  }
  return TemplateSchema.parse({
    schemaVersion: 1,
    settings: {
      showHeaderBadges: true,
      badges: [],
      submitRedirectMode: 'report_page'
    },
    blocks: []
  });
}

function parsePromptEntries(version: PromptVersion): PromptEntry[] {
  if (Array.isArray(version.promptEntries)) {
    const parsed = z.array(PromptEntrySchema).safeParse(version.promptEntries);
    if (parsed.success) {
      return parsed.data;
    }
  }
  return [];
}

function toPositiveInt(value: unknown): number | undefined {
  const num = Number(value);
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : undefined;
}

function stripAdminTelegramTargetsFromTemplate(template: TemplateConfig): TemplateConfig {
  return {
    ...template,
    settings: { ...template.settings, badges: [...(template.settings.badges ?? [])] },
    blocks: template.blocks.map((block) => {
      if (block.type !== 'examiner_evaluation') {
        return {
          ...block,
          props: { ...block.props },
          ...(block.bindings ? { bindings: { ...block.bindings } } : {})
        };
      }
      return {
        ...block,
        props: { ...block.props },
        bindings: {
          ...(block.bindings ?? {}),
          telegramTargetIds: []
        }
      };
    })
  };
}

function extractCloneSettingsFromTemplate(template: TemplateConfig): {
  telegramTargetIds: string[];
  marksSplit: { contentMax?: number; languageMax?: number };
} {
  const evalBlock = template.blocks.find((b) => b.type === 'examiner_evaluation');
  const rawTargets = evalBlock?.bindings?.telegramTargetIds;
  const telegramTargetIds = Array.isArray(rawTargets)
    ? Array.from(new Set(rawTargets.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)))
    : [];
  const props = (evalBlock?.props ?? {}) as Record<string, unknown>;
  const contentMax = toPositiveInt(props.contentMax);
  const languageMax = toPositiveInt(props.languageMax);
  return {
    telegramTargetIds,
    marksSplit: {
      ...(contentMax !== undefined ? { contentMax } : {}),
      ...(languageMax !== undefined ? { languageMax } : {})
    }
  };
}

function applyCloneOverlayToTemplate(
  baseTemplate: TemplateConfig,
  options: {
    totalMarks: number;
    contentMax?: number;
    languageMax?: number;
    telegramTargetIds?: string[];
  }
): TemplateConfig {
  return {
    ...baseTemplate,
    settings: { ...baseTemplate.settings, badges: [...(baseTemplate.settings.badges ?? [])] },
    blocks: baseTemplate.blocks.map((block) => {
      if (block.type !== 'examiner_evaluation') {
        return {
          ...block,
          props: { ...block.props },
          ...(block.bindings ? { bindings: { ...block.bindings } } : {})
        };
      }

      const nextProps: Record<string, unknown> = {
        ...block.props,
        totalMarks: options.totalMarks
      };
      if (options.contentMax !== undefined) {
        nextProps.contentMax = options.contentMax;
      }
      if (options.languageMax !== undefined) {
        nextProps.languageMax = options.languageMax;
      }

      return {
        ...block,
        props: nextProps,
        bindings: {
          ...(block.bindings ?? {}),
          telegramTargetIds: options.telegramTargetIds ?? []
        }
      };
    })
  };
}

interface SourcePublishedSnapshot {
  sourceExercise: SourceExerciseRef;
  version: PromptVersion;
  templateSchema: TemplateConfig;
  promptEntries: PromptEntry[];
}

async function loadSourcePublishedSnapshot(
  sourceExerciseId: string
): Promise<SourcePublishedSnapshot | null> {
  const source = await prisma.exercise.findUnique({
    where: { id: sourceExerciseId },
    select: {
      id: true,
      code: true,
      title: true,
      skill: true,
      promptVersions: {
        orderBy: { version: 'desc' }
      }
    }
  });

  if (!source || source.promptVersions.length === 0) {
    return null;
  }

  const chosenVersion =
    source.promptVersions.find((v) => v.status === 'PUBLISHED' && v.isActive) ??
    source.promptVersions.find((v) => v.status === 'PUBLISHED') ??
    source.promptVersions[0]!;

  return {
    sourceExercise: {
      id: source.id,
      code: source.code,
      title: source.title,
      skill: source.skill
    },
    version: chosenVersion,
    templateSchema: parseTemplateSchema(chosenVersion.templateSchema),
    promptEntries: parsePromptEntries(chosenVersion)
  };
}

async function mergeClonedExecutionState(params: {
  exercise: Pick<Exercise, 'sourceExerciseId' | 'totalMarks'>;
  cloneVersion: PromptVersion;
}): Promise<{ templateSchema: TemplateConfig; promptEntries: PromptEntry[] }> {
  const cloneTemplate = parseTemplateSchema(params.cloneVersion.templateSchema);
  const cloneEntries = parsePromptEntries(params.cloneVersion);

  if (!params.exercise.sourceExerciseId) {
    return { templateSchema: cloneTemplate, promptEntries: cloneEntries };
  }

  const sourceSnapshot = await loadSourcePublishedSnapshot(params.exercise.sourceExerciseId);
  if (!sourceSnapshot) {
    return {
      templateSchema: stripAdminTelegramTargetsFromTemplate(cloneTemplate),
      promptEntries: cloneEntries
    };
  }

  const overlaySettings = extractCloneSettingsFromTemplate(cloneTemplate);
  const effectiveTemplate = applyCloneOverlayToTemplate(
    stripAdminTelegramTargetsFromTemplate(sourceSnapshot.templateSchema),
    {
      totalMarks: params.exercise.totalMarks,
      ...(overlaySettings.marksSplit.contentMax !== undefined
        ? { contentMax: overlaySettings.marksSplit.contentMax }
        : {}),
      ...(overlaySettings.marksSplit.languageMax !== undefined
        ? { languageMax: overlaySettings.marksSplit.languageMax }
        : {}),
      telegramTargetIds: overlaySettings.telegramTargetIds
    }
  );

  const overrideMap = new Map<string, PromptEntry>();
  for (const entry of cloneEntries) {
    if (entry.content.trim().length > 0) {
      overrideMap.set(entry.key, entry);
    }
  }

  const effectivePrompts: PromptEntry[] = sourceSnapshot.promptEntries.map((src) => {
    const custom = overrideMap.get(src.key);
    if (custom) {
      return {
        ...src,
        content: custom.content
      };
    }
    return src;
  });

  return {
    templateSchema: effectiveTemplate,
    promptEntries: effectivePrompts
  };
}

async function buildSanitizedClonedDetail(detail: AdminExerciseDetail): Promise<AdminExerciseDetail> {
  if (!detail.sourceExerciseId) {
    return detail;
  }

  const sourceSnapshot = await loadSourcePublishedSnapshot(detail.sourceExerciseId);
  const primaryVersion =
    detail.versions.find((v) => v.status === 'DRAFT') ??
    detail.versions.find((v) => v.status === 'PUBLISHED' && v.isActive) ??
    detail.versions[0] ??
    null;

  const cloneTemplate = primaryVersion
    ? primaryVersion.templateSchema
    : buildDefaultTemplateForNewExercise(detail.title, detail.totalMarks);
  const effectiveTemplate = sourceSnapshot
    ? applyCloneOverlayToTemplate(
        stripAdminTelegramTargetsFromTemplate(sourceSnapshot.templateSchema),
        {
          totalMarks: detail.totalMarks,
          ...extractCloneSettingsFromTemplate(cloneTemplate).marksSplit,
          telegramTargetIds: extractCloneSettingsFromTemplate(cloneTemplate).telegramTargetIds
        }
      )
    : stripAdminTelegramTargetsFromTemplate(cloneTemplate);

  const { telegramTargetIds, marksSplit } = extractCloneSettingsFromTemplate(effectiveTemplate);

  const overrideMap = new Map<string, PromptEntry>();
  if (primaryVersion) {
    for (const entry of primaryVersion.promptEntries) {
      if (entry.content.trim().length > 0) {
        overrideMap.set(entry.key, entry);
      }
    }
  }

  const allowedKeys = new Set(sourceSnapshot?.promptEntries.map((p) => p.key) ?? []);
  const clonePromptSlots: ClonedPromptSlotView[] = (sourceSnapshot?.promptEntries ?? []).map((src) => {
    const custom = overrideMap.get(src.key);
    return {
      key: src.key,
      label: src.label,
      ...(src.description ? { description: src.description } : {}),
      taskType: src.taskType,
      isOverridden: Boolean(custom),
      // IP Guard: never expose protected platform prompt content to instructors.
      customContent: custom ? custom.content : ''
    };
  });

  const scrubbedVersions: AdminPromptVersionView[] = detail.versions.map((v) => {
    const versionOverrides =
      allowedKeys.size > 0
        ? v.promptEntries.filter((e) => allowedKeys.has(e.key) && e.content.trim().length > 0)
        : [];
    const vSettings = extractCloneSettingsFromTemplate(v.templateSchema);
    const vTemplate = sourceSnapshot
      ? applyCloneOverlayToTemplate(
          stripAdminTelegramTargetsFromTemplate(sourceSnapshot.templateSchema),
          {
            totalMarks: detail.totalMarks,
            ...vSettings.marksSplit,
            telegramTargetIds: vSettings.telegramTargetIds
          }
        )
      : stripAdminTelegramTargetsFromTemplate(v.templateSchema);

    return {
      ...v,
      templateSchema: vTemplate,
      promptEntries: versionOverrides
    };
  });

  return {
    ...detail,
    sourceExercise: detail.sourceExercise ?? sourceSnapshot?.sourceExercise ?? null,
    versions: scrubbedVersions,
    clonePromptSlots,
    cloneTelegramTargetIds: telegramTargetIds,
    cloneMarksSplit: marksSplit
  };
}

function mapAdminVersion(version: PromptVersion): AdminPromptVersionView {
  const markingSchema =
    version.markingSchema && typeof version.markingSchema === 'object' && !Array.isArray(version.markingSchema)
      ? (version.markingSchema as Record<string, unknown>)
      : (MARKING_JSON_SCHEMA as unknown as Record<string, unknown>);

  return {
    id: version.id,
    version: version.version,
    status: version.status,
    isActive: version.isActive,
    templateSchema: parseTemplateSchema(version.templateSchema),
    promptEntries: parsePromptEntries(version),
    markingSchema,
    publishedAt: version.publishedAt ? version.publishedAt.toISOString() : null,
    createdAt: version.createdAt.toISOString(),
    updatedAt: version.updatedAt.toISOString()
  };
}

function buildDefaultTemplateForNewExercise(_title: string, _totalMarks: number): TemplateConfig {
  return TemplateSchema.parse({
    schemaVersion: 1,
    settings: {
      showHeaderBadges: true,
      badges: [],
      submitRedirectMode: 'report_page'
    },
    blocks: []
  });
}

function buildDefaultPromptEntriesForNewExercise(): PromptEntry[] {
  return [];
}

export async function listPublishedExercises(options?: {
  viewerUser?: User | null;
}): Promise<PublishedExerciseSummary[]> {
  const viewerUser = options?.viewerUser ?? null;

  let scopeKey = 'public';
  let ownerWhere: Prisma.ExerciseWhereInput = { ownerId: null };

  if (viewerUser) {
    if (viewerUser.role === 'ADMIN' && viewerUser.accountStatus === 'ACTIVE') {
      scopeKey = 'admin';
      ownerWhere = {};
    } else if (viewerUser.role === 'INSTRUCTOR' && viewerUser.accountStatus === 'ACTIVE') {
      scopeKey = `instructor:${viewerUser.id}`;
      ownerWhere = {
        OR: [{ ownerId: null }, { ownerId: viewerUser.id }]
      };
    } else {
      const approved = await prisma.studentInstructor.findMany({
        where: {
          studentId: viewerUser.id,
          status: 'APPROVED'
        },
        select: { instructorId: true }
      });
      const approvedIds = approved.map((row) => row.instructorId).sort();
      scopeKey = `student:${approvedIds.join(',') || 'none'}`;
      ownerWhere =
        approvedIds.length > 0
          ? { OR: [{ ownerId: null }, { ownerId: { in: approvedIds } }] }
          : { ownerId: null };
    }
  }

  return appCache.getOrSet(`exercises:published:list:${scopeKey}`, async () => {
    const exercises = await prisma.exercise.findMany({
      where: {
        ...ownerWhere,
        isSystemPaperTool: false,
        isVisible: true,
        promptVersions: {
          some: {
            status: 'PUBLISHED',
            isActive: true
          }
        }
      },
      include: {
        owner: {
          select: {
            id: true,
            name: true,
            school: true
          }
        },
        promptVersions: {
          where: {
            status: 'PUBLISHED',
            isActive: true
          },
          select: {
            id: true,
            version: true,
            publishedAt: true
          },
          orderBy: { version: 'desc' },
          take: 1
        }
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
    });

    return exercises
      .filter((ex) => ex.promptVersions.length > 0)
      .map((ex) => {
        const active = ex.promptVersions[0]!;
        return {
          id: ex.id,
          code: ex.code,
          skill: ex.skill,
          title: ex.title,
          description: ex.description,
          totalMarks: ex.totalMarks,
          integrityEnabled: ex.integrityEnabled,
          sortOrder: ex.sortOrder,
          owner: ex.owner
            ? {
                id: ex.owner.id,
                name: ex.owner.name,
                school: ex.owner.school
              }
            : null,
          activeVersion: {
            id: active.id,
            version: active.version,
            publishedAt: active.publishedAt ? active.publishedAt.toISOString() : null
          }
        };
      });
  });
}

export async function getPublishedExerciseByCode(
  code: string,
  viewerUser?: User | null
): Promise<PublishedExerciseDetail> {
  const detail = await appCache.getOrSet(`exercises:published:code:${code}`, async () => {
    const exercise = await prisma.exercise.findUnique({
      where: { code },
      include: {
        owner: {
          select: {
            id: true,
            name: true,
            school: true
          }
        },
        promptVersions: {
          where: {
            status: 'PUBLISHED',
            isActive: true
          },
          orderBy: { version: 'desc' },
          take: 1
        }
      }
    });

    if (!exercise || exercise.isSystemPaperTool || !exercise.isVisible || exercise.promptVersions.length === 0) {
      throw new HttpError(404, `Published exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
    }

    const active = exercise.promptVersions[0]!;
    const { templateSchema, promptEntries } = await mergeClonedExecutionState({
      exercise,
      cloneVersion: active
    });

    const promptMeta: PublicPromptMeta[] = promptEntries.map((entry) => ({
      key: entry.key,
      label: entry.label,
      ...(entry.description ? { description: entry.description } : {}),
      taskType: entry.taskType
    }));

    return {
      id: exercise.id,
      code: exercise.code,
      skill: exercise.skill,
      title: exercise.title,
      description: exercise.description,
      totalMarks: exercise.totalMarks,
      integrityEnabled: exercise.integrityEnabled,
      sortOrder: exercise.sortOrder,
      owner: exercise.owner
        ? {
            id: exercise.owner.id,
            name: exercise.owner.name,
            school: exercise.owner.school
          }
        : null,
      activeVersion: {
        id: active.id,
        version: active.version,
        publishedAt: active.publishedAt ? active.publishedAt.toISOString() : null
      },
      templateSchema,
      promptMeta
    };
  });

  if (detail.owner) {
    if (!viewerUser) {
      throw new HttpError(
        401,
        'Authentication required to access this instructor exercise.',
        'AUTH_REQUIRED'
      );
    }

    const isOwnerOrAdmin =
      viewerUser.accountStatus === 'ACTIVE' &&
      (viewerUser.role === 'ADMIN' || detail.owner.id === viewerUser.id);
    if (!isOwnerOrAdmin) {
      if (viewerUser.role !== 'STUDENT') {
        throw new HttpError(
          403,
          'You are not authorized to access this instructor exercise.',
          'FORBIDDEN'
        );
      }

      const approved = await prisma.studentInstructor.findFirst({
        where: {
          studentId: viewerUser.id,
          instructorId: detail.owner.id,
          status: 'APPROVED'
        },
        select: { id: true }
      });

      if (!approved) {
        throw new HttpError(
          403,
          'You must be an approved student of this instructor to access this exercise.',
          'FORBIDDEN'
        );
      }
    }
  }

  return detail;
}

export async function resolveVersionForExecution(
  code: string,
  options: { versionId?: string; allowDraft?: boolean; allowHidden?: boolean } = {}
): Promise<ResolvedExecutionContext> {
  const exercise = await prisma.exercise.findUnique({
    where: { code }
  });

  if (!exercise) {
    throw new HttpError(404, `Exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
  }

  if (!exercise.isVisible && !options.allowHidden) {
    throw new HttpError(404, `Published exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
  }

  let version: PromptVersion | null = null;

  if (options.versionId) {
    version = await prisma.promptVersion.findFirst({
      where: {
        id: options.versionId,
        exerciseId: exercise.id
      }
    });

    if (!version) {
      throw new HttpError(
        404,
        `Prompt version "${options.versionId}" not found for exercise "${code}".`,
        'PROMPT_VERSION_NOT_FOUND'
      );
    }

    if (version.status === 'DRAFT' && !options.allowDraft) {
      throw new HttpError(
        403,
        'Draft prompt versions can only be executed by an authorized administrator.',
        'DRAFT_FORBIDDEN'
      );
    }
  } else {
    version = await prisma.promptVersion.findFirst({
      where: {
        exerciseId: exercise.id,
        status: 'PUBLISHED',
        isActive: true
      },
      orderBy: { version: 'desc' }
    });

    if (!version) {
      throw new HttpError(
        404,
        `No active published version found for exercise "${code}".`,
        'PUBLISHED_VERSION_NOT_FOUND'
      );
    }
  }

  const { templateSchema, promptEntries } = await mergeClonedExecutionState({
    exercise,
    cloneVersion: version
  });

  return {
    exercise,
    version,
    promptEntries,
    templateSchema
  };
}

const OWNER_SELECT = {
  id: true,
  name: true,
  school: true
} as const;

const SOURCE_EXERCISE_SELECT = {
  id: true,
  code: true,
  title: true,
  skill: true
} as const;

type ExerciseWithOwnerAndVersions = Prisma.ExerciseGetPayload<{
  include: {
    owner: { select: typeof OWNER_SELECT };
    sourceExercise: { select: typeof SOURCE_EXERCISE_SELECT };
    promptVersions: true;
  };
}>;

type ExerciseSummaryRow = Prisma.ExerciseGetPayload<{
  include: {
    owner: { select: typeof OWNER_SELECT };
    sourceExercise: { select: typeof SOURCE_EXERCISE_SELECT };
    promptVersions: {
      select: {
        id: true;
        version: true;
        status: true;
        isActive: true;
        publishedAt: true;
        updatedAt: true;
      };
    };
  };
}>;

function mapOwner(
  owner: { id: string; name: string | null; school: string | null } | null
): PublishedExerciseOwner | null {
  return owner
    ? {
        id: owner.id,
        name: owner.name,
        school: owner.school
      }
    : null;
}

function mapSourceExercise(source: SourceExerciseRef | null | undefined): SourceExerciseRef | null {
  return source
    ? {
        id: source.id,
        code: source.code,
        title: source.title,
        skill: source.skill
      }
    : null;
}

function mapAdminExerciseSummary(ex: ExerciseSummaryRow): AdminExerciseSummary {
  const active = ex.promptVersions.find((v) => v.status === 'PUBLISHED' && v.isActive) ?? null;
  const latestDraft = ex.promptVersions.find((v) => v.status === 'DRAFT') ?? null;

  return {
    id: ex.id,
    code: ex.code,
    ownerId: ex.ownerId ?? null,
    owner: mapOwner(ex.owner),
    sourceExerciseId: ex.sourceExerciseId ?? null,
    sourceExercise: mapSourceExercise(ex.sourceExercise),
    skill: ex.skill,
    title: ex.title,
    description: ex.description,
    totalMarks: ex.totalMarks,
    integrityEnabled: ex.integrityEnabled,
    isVisible: ex.isVisible,
    sortOrder: ex.sortOrder,
    versionCount: ex.promptVersions.length,
    activeVersion: active
      ? {
          id: active.id,
          version: active.version,
          publishedAt: active.publishedAt ? active.publishedAt.toISOString() : null
        }
      : null,
    latestDraft: latestDraft
      ? {
          id: latestDraft.id,
          version: latestDraft.version,
          updatedAt: latestDraft.updatedAt.toISOString()
        }
      : null,
    createdAt: ex.createdAt.toISOString(),
    updatedAt: ex.updatedAt.toISOString()
  };
}

function mapAdminExerciseDetail(ex: ExerciseWithOwnerAndVersions): AdminExerciseDetail {
  return {
    id: ex.id,
    code: ex.code,
    ownerId: ex.ownerId ?? null,
    owner: mapOwner(ex.owner),
    sourceExerciseId: ex.sourceExerciseId ?? null,
    sourceExercise: mapSourceExercise(ex.sourceExercise),
    skill: ex.skill,
    title: ex.title,
    description: ex.description,
    totalMarks: ex.totalMarks,
    integrityEnabled: ex.integrityEnabled,
    isVisible: ex.isVisible,
    sortOrder: ex.sortOrder,
    createdAt: ex.createdAt.toISOString(),
    updatedAt: ex.updatedAt.toISOString(),
    versions: ex.promptVersions.map((v) => mapAdminVersion(v))
  };
}

export function buildInstructorScopedCode(instructorId: string, rawCode: string): string {
  const idSuffix =
    instructorId
      .slice(-6)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '') || 'inst';
  const prefix = `inst-${idSuffix}-`;
  const slug =
    rawCode
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'exercise';
  const combined = slug.startsWith(prefix) ? slug : `${prefix}${slug}`;
  return combined.slice(0, 64).replace(/-+$/, '') || `${prefix}exercise`.slice(0, 64);
}

export async function listAllExercisesAdmin(): Promise<AdminExerciseSummary[]> {
  return appCache.getOrSet('exercises:admin:list', async () => {
    const exercises = await prisma.exercise.findMany({
      where: { isSystemPaperTool: false },
      include: {
        owner: { select: OWNER_SELECT },
        sourceExercise: { select: SOURCE_EXERCISE_SELECT },
        promptVersions: {
          select: {
            id: true,
            version: true,
            status: true,
            isActive: true,
            publishedAt: true,
            updatedAt: true
          },
          orderBy: { version: 'desc' }
        }
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
    });

    return exercises.map(mapAdminExerciseSummary);
  });
}

async function createExerciseCore(
  code: string,
  input: Omit<ParsedCreateExerciseAdminInput, 'code'>,
  ownerId: string | null
): Promise<AdminExerciseDetail> {
  const defaultTemplate = buildDefaultTemplateForNewExercise(input.title, input.totalMarks);
  const defaultPrompts = buildDefaultPromptEntriesForNewExercise();
  const defaultMarkingSchema = buildMarkingJsonSchema({
    totalMax: input.totalMarks
  }) as unknown as Prisma.InputJsonValue;

  const created = await prisma.$transaction(async (tx) => {
    const maxOrder = await tx.exercise.aggregate({
      where: { isSystemPaperTool: false },
      _max: { sortOrder: true }
    });

    const exercise = await tx.exercise.create({
      data: {
        ownerId,
        code,
        skill: input.skill,
        title: input.title,
        description: input.description ?? null,
        totalMarks: input.totalMarks,
        integrityEnabled: input.integrityEnabled,
        isVisible: input.isVisible,
        sortOrder: (maxOrder._max.sortOrder ?? 0) + 1
      },
      include: {
        owner: { select: OWNER_SELECT },
        sourceExercise: { select: SOURCE_EXERCISE_SELECT }
      }
    });

    const draftVersion = await tx.promptVersion.create({
      data: {
        exerciseId: exercise.id,
        version: 1,
        status: 'DRAFT',
        isActive: false,
        transcriptionPrompt: '',
        evaluationPrompt: defaultPrompts[0]?.content ?? '',
        rubricPrompt: '',
        markingSchema: defaultMarkingSchema,
        templateSchema: defaultTemplate as unknown as Prisma.InputJsonValue,
        promptEntries: defaultPrompts as unknown as Prisma.InputJsonValue
      }
    });

    return mapAdminExerciseDetail({ ...exercise, promptVersions: [draftVersion] });
  }, TX_OPTIONS);

  appCache.delPrefix('exercises:');
  if (ownerId === null) {
    appCache.set(`exercises:admin:code:${created.code}`, created, 60_000);
  }

  return created;
}

export async function createExerciseAdmin(
  rawInput: CreateExerciseAdminInput
): Promise<AdminExerciseDetail> {
  const input = CreateExerciseAdminSchema.parse(rawInput);
  return createExerciseCore(input.code, input, null);
}

export async function getExerciseAdmin(code: string): Promise<AdminExerciseDetail> {
  return appCache.getOrSet(`exercises:admin:code:${code}`, async () => {
    const exercise = await prisma.exercise.findUnique({
      where: { code },
      include: {
        owner: { select: OWNER_SELECT },
        sourceExercise: { select: SOURCE_EXERCISE_SELECT },
        promptVersions: {
          orderBy: { version: 'desc' },
          take: 3
        }
      }
    });

    if (!exercise || exercise.isSystemPaperTool) {
      throw new HttpError(404, `Exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
    }

    const detail = mapAdminExerciseDetail(exercise);
    return detail.sourceExerciseId ? await buildSanitizedClonedDetail(detail) : detail;
  });
}

async function saveExerciseDraftCore(
  code: string,
  rawInput: SaveExerciseDraftAdminInput,
  expectedOwnerId?: string
): Promise<{ exercise: AdminExerciseDetail; draftVersion: AdminPromptVersionView }> {
  const input = SaveExerciseDraftAdminSchema.parse(rawInput);

  const validatedTemplate =
    input.templateSchema !== undefined ? TemplateSchema.parse(input.templateSchema) : undefined;
  const validatedPromptEntries =
    input.promptEntries !== undefined ? z.array(PromptEntrySchema).parse(input.promptEntries) : undefined;

  const result = await prisma.$transaction(async (tx) => {
    let exercise = await tx.exercise.findUnique({
      where: { code },
      include: {
        promptVersions: {
          orderBy: { version: 'desc' }
        }
      }
    });

    if (!exercise || exercise.isSystemPaperTool) {
      throw new HttpError(404, `Exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
    }

    if (expectedOwnerId !== undefined && exercise.ownerId !== expectedOwnerId) {
      throw new HttpError(403, 'You can only access your own exercises.', 'FORBIDDEN');
    }

    if (
      expectedOwnerId !== undefined &&
      exercise.sourceExerciseId !== null &&
      validatedTemplate !== undefined
    ) {
      throw new HttpError(
        400,
        'Cloned official exercises have a locked block structure. Use the cloned exercise configuration editor instead.',
        'CLONED_STRUCTURE_LOCKED'
      );
    }

    if (
      input.title !== undefined ||
      input.description !== undefined ||
      input.skill !== undefined ||
      input.totalMarks !== undefined ||
      input.integrityEnabled !== undefined ||
      input.isVisible !== undefined
    ) {
      exercise = await tx.exercise.update({
        where: { id: exercise.id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.skill !== undefined ? { skill: input.skill } : {}),
          ...(input.totalMarks !== undefined ? { totalMarks: input.totalMarks } : {}),
          ...(input.integrityEnabled !== undefined
            ? { integrityEnabled: input.integrityEnabled }
            : {}),
          ...(input.isVisible !== undefined ? { isVisible: input.isVisible } : {})
        },
        include: {
          promptVersions: {
            orderBy: { version: 'desc' }
          }
        }
      });
    }

    const existingDraft = exercise.promptVersions.find((v) => v.status === 'DRAFT');
    const activePublished =
      exercise.promptVersions.find((v) => v.status === 'PUBLISHED' && v.isActive) ??
      exercise.promptVersions[0];

    let draftVersion: PromptVersion;

    if (existingDraft) {
      const nextPromptEntries =
        validatedPromptEntries ?? parsePromptEntries(existingDraft);
      const nextTemplateSchema =
        validatedTemplate ?? parseTemplateSchema(existingDraft.templateSchema);

      draftVersion = await tx.promptVersion.update({
        where: { id: existingDraft.id },
        data: {
          ...(validatedTemplate !== undefined
            ? { templateSchema: nextTemplateSchema as unknown as Prisma.InputJsonValue }
            : {}),
          ...(validatedPromptEntries !== undefined
            ? { promptEntries: nextPromptEntries as unknown as Prisma.InputJsonValue }
            : {}),
          ...(input.markingSchema !== undefined
            ? { markingSchema: input.markingSchema as Prisma.InputJsonValue }
            : {})
        }
      });
    } else {
      const maxVersion = exercise.promptVersions.reduce(
        (max, v) => (v.version > max ? v.version : max),
        0
      );

      const basePromptEntries =
        validatedPromptEntries ??
        (activePublished ? parsePromptEntries(activePublished) : buildDefaultPromptEntriesForNewExercise());
      const baseTemplateSchema =
        validatedTemplate ??
        (activePublished
          ? parseTemplateSchema(activePublished.templateSchema)
          : buildDefaultTemplateForNewExercise(exercise.title, exercise.totalMarks));
      const baseMarkingSchema =
        input.markingSchema ??
        (activePublished?.markingSchema ?? MARKING_JSON_SCHEMA);

      draftVersion = await tx.promptVersion.create({
        data: {
          exerciseId: exercise.id,
          version: maxVersion + 1,
          status: 'DRAFT',
          isActive: false,
          transcriptionPrompt: activePublished?.transcriptionPrompt ?? '',
          evaluationPrompt: activePublished?.evaluationPrompt ?? '',
          rubricPrompt: activePublished?.rubricPrompt ?? '',
          markingSchema: baseMarkingSchema as Prisma.InputJsonValue,
          templateSchema: baseTemplateSchema as unknown as Prisma.InputJsonValue,
          promptEntries: basePromptEntries as unknown as Prisma.InputJsonValue
        }
      });
    }

    const refreshed = await tx.exercise.findUniqueOrThrow({
      where: { id: exercise.id },
      include: {
        owner: { select: OWNER_SELECT },
        sourceExercise: { select: SOURCE_EXERCISE_SELECT },
        promptVersions: {
          orderBy: { version: 'desc' },
          take: 3
        }
      }
    });

    return { refreshed, draftVersion };
  }, TX_OPTIONS);

  const rawDetail = mapAdminExerciseDetail(result.refreshed);
  const exerciseDetail = rawDetail.sourceExerciseId
    ? await buildSanitizedClonedDetail(rawDetail)
    : rawDetail;

  appCache.delPrefix('exercises:');
  appCache.delPrefix('audio:');
  if (expectedOwnerId === undefined) {
    appCache.set(`exercises:admin:code:${code}`, exerciseDetail, 60_000);
  }

  return {
    exercise: exerciseDetail,
    draftVersion: mapAdminVersion(result.draftVersion)
  };
}

export async function saveExerciseDraftAdmin(
  code: string,
  rawInput: SaveExerciseDraftAdminInput
): Promise<{ exercise: AdminExerciseDetail; draftVersion: AdminPromptVersionView }> {
  return saveExerciseDraftCore(code, rawInput);
}

async function publishExerciseCore(
  code: string,
  versionId?: string,
  expectedOwnerId?: string
): Promise<{ exercise: AdminExerciseDetail; publishedVersion: AdminPromptVersionView }> {
  const result = await prisma.$transaction(async (tx) => {
    const exercise = await tx.exercise.findUnique({
      where: { code },
      include: {
        promptVersions: {
          orderBy: { version: 'desc' }
        }
      }
    });

    if (!exercise || exercise.isSystemPaperTool) {
      throw new HttpError(404, `Exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
    }

    if (expectedOwnerId !== undefined && exercise.ownerId !== expectedOwnerId) {
      throw new HttpError(403, 'You can only access your own exercises.', 'FORBIDDEN');
    }

    const target = versionId
      ? exercise.promptVersions.find((v) => v.id === versionId)
      : exercise.promptVersions.find((v) => v.status === 'DRAFT');

    if (!target) {
      throw new HttpError(
        404,
        versionId
          ? `Version "${versionId}" not found for exercise "${code}".`
          : `No draft version found to publish for exercise "${code}".`,
        'VERSION_NOT_FOUND'
      );
    }

    await tx.promptVersion.updateMany({
      where: {
        exerciseId: exercise.id,
        id: { not: target.id },
        isActive: true
      },
      data: {
        isActive: false
      }
    });

    const entries = parsePromptEntries(target);
    const findPromptContent = (key: string): string | undefined =>
      entries.find((e) => e.key === key)?.content;

    const syncedTranscription = findPromptContent('transcription_prompt');
    const syncedEvaluation = findPromptContent('marking_protocol');
    const syncedRubric = findPromptContent('rubric_and_anchors');

    const published = await tx.promptVersion.update({
      where: { id: target.id },
      data: {
        status: 'PUBLISHED',
        isActive: true,
        publishedAt: new Date(),
        ...(syncedTranscription !== undefined ? { transcriptionPrompt: syncedTranscription } : {}),
        ...(syncedEvaluation !== undefined ? { evaluationPrompt: syncedEvaluation } : {}),
        ...(syncedRubric !== undefined ? { rubricPrompt: syncedRubric } : {})
      }
    });

    const refreshed = await tx.exercise.findUniqueOrThrow({
      where: { id: exercise.id },
      include: {
        owner: { select: OWNER_SELECT },
        sourceExercise: { select: SOURCE_EXERCISE_SELECT },
        promptVersions: {
          orderBy: { version: 'desc' },
          take: 3
        }
      }
    });

    return { refreshed, published };
  }, TX_OPTIONS);

  const rawDetail = mapAdminExerciseDetail(result.refreshed);
  const exerciseDetail = rawDetail.sourceExerciseId
    ? await buildSanitizedClonedDetail(rawDetail)
    : rawDetail;

  appCache.delPrefix('exercises:');
  appCache.delPrefix('audio:');
  if (expectedOwnerId === undefined) {
    appCache.set(`exercises:admin:code:${code}`, exerciseDetail, 60_000);
  }

  return {
    exercise: exerciseDetail,
    publishedVersion: mapAdminVersion(result.published)
  };
}

export async function publishExerciseAdmin(
  code: string,
  versionId?: string
): Promise<{ exercise: AdminExerciseDetail; publishedVersion: AdminPromptVersionView }> {
  return publishExerciseCore(code, versionId);
}

async function deleteExerciseCore(
  code: string,
  expectedOwnerId?: string
): Promise<{ deleted: true; code: string }> {
  await prisma.$transaction(async (tx) => {
    const exercise = await tx.exercise.findUnique({
      where: { code },
      select: { id: true, ownerId: true, isSystemPaperTool: true }
    });

    if (!exercise || exercise.isSystemPaperTool) {
      throw new HttpError(404, `Exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
    }

    if (expectedOwnerId !== undefined && exercise.ownerId !== expectedOwnerId) {
      throw new HttpError(403, 'You can only access your own exercises.', 'FORBIDDEN');
    }

    await tx.submission.deleteMany({ where: { exerciseId: exercise.id } });
    await tx.promptVersion.deleteMany({ where: { exerciseId: exercise.id } });
    await tx.exercise.delete({ where: { id: exercise.id } });
  }, TX_OPTIONS);

  appCache.delPrefix('exercises:');
  return { deleted: true, code };
}

export async function deleteExerciseAdmin(
  code: string
): Promise<{ deleted: true; code: string }> {
  return deleteExerciseCore(code);
}

async function duplicateExerciseCore(
  sourceCode: string,
  targetCode: string,
  title: string,
  options: { expectedSourceOwnerId?: string; newOwnerId: string | null }
): Promise<AdminExerciseDetail> {
  const source = await prisma.exercise.findUnique({
    where: { code: sourceCode },
    include: {
      promptVersions: {
        orderBy: { version: 'desc' },
        take: 1
      }
    }
  });

  if (!source) {
    throw new HttpError(404, `Exercise "${sourceCode}" not found.`, 'EXERCISE_NOT_FOUND');
  }

  if (
    options.expectedSourceOwnerId !== undefined &&
    source.ownerId !== options.expectedSourceOwnerId
  ) {
    throw new HttpError(403, 'You can only duplicate your own exercises.', 'FORBIDDEN');
  }

  const latestVersion = source.promptVersions[0] ?? null;
  const isClonedSource = source.sourceExerciseId !== null;
  const rawClonedTemplate = latestVersion
    ? parseTemplateSchema(latestVersion.templateSchema)
    : buildDefaultTemplateForNewExercise(title, source.totalMarks);
  const clonedTemplate = isClonedSource
    ? stripAdminTelegramTargetsFromTemplate(rawClonedTemplate)
    : rawClonedTemplate;
  const clonedPrompts = latestVersion
    ? parsePromptEntries(latestVersion)
    : buildDefaultPromptEntriesForNewExercise();
  const clonedMarkingSchema =
    latestVersion?.markingSchema ??
    (buildMarkingJsonSchema({ totalMax: source.totalMarks }) as unknown as Prisma.InputJsonValue);

  const created = await prisma.$transaction(async (tx) => {
    const maxOrder = await tx.exercise.aggregate({
      where: { isSystemPaperTool: false },
      _max: { sortOrder: true }
    });

    const exercise = await tx.exercise.create({
      data: {
        ownerId: options.newOwnerId,
        sourceExerciseId: isClonedSource ? source.sourceExerciseId : null,
        code: targetCode,
        skill: source.skill,
        title: title.trim(),
        description: source.description,
        totalMarks: source.totalMarks,
        integrityEnabled: source.integrityEnabled,
        sortOrder: (maxOrder._max.sortOrder ?? 0) + 1
      },
      include: {
        owner: { select: OWNER_SELECT },
        sourceExercise: { select: SOURCE_EXERCISE_SELECT }
      }
    });

    const draftVersion = await tx.promptVersion.create({
      data: {
        exerciseId: exercise.id,
        version: 1,
        status: 'DRAFT',
        isActive: false,
        transcriptionPrompt: isClonedSource ? '' : (latestVersion?.transcriptionPrompt ?? ''),
        evaluationPrompt: isClonedSource ? '' : (latestVersion?.evaluationPrompt ?? ''),
        rubricPrompt: isClonedSource ? '' : (latestVersion?.rubricPrompt ?? ''),
        markingSchema: clonedMarkingSchema as Prisma.InputJsonValue,
        templateSchema: clonedTemplate as unknown as Prisma.InputJsonValue,
        promptEntries: clonedPrompts as unknown as Prisma.InputJsonValue
      }
    });

    return mapAdminExerciseDetail({ ...exercise, promptVersions: [draftVersion] });
  }, TX_OPTIONS);

  const finalDetail = created.sourceExerciseId
    ? await buildSanitizedClonedDetail(created)
    : created;

  appCache.delPrefix('exercises:');
  if (options.newOwnerId === null) {
    appCache.set(`exercises:admin:code:${finalDetail.code}`, finalDetail, 60_000);
  }

  return finalDetail;
}

export async function duplicateExerciseAdmin(
  sourceCode: string,
  rawInput: DuplicateExerciseAdminInput
): Promise<AdminExerciseDetail> {
  const input = DuplicateExerciseAdminSchema.parse(rawInput);
  return duplicateExerciseCore(sourceCode, input.code, input.title, { newOwnerId: null });
}

export async function listExercisesForInstructor(
  instructorId: string
): Promise<InstructorExercisesList> {
  const [ownRows, platformRows] = await Promise.all([
    prisma.exercise.findMany({
      where: { ownerId: instructorId, isSystemPaperTool: false },
      include: {
        owner: { select: OWNER_SELECT },
        sourceExercise: { select: SOURCE_EXERCISE_SELECT },
        promptVersions: {
          select: {
            id: true,
            version: true,
            status: true,
            isActive: true,
            publishedAt: true,
            updatedAt: true
          },
          orderBy: { version: 'desc' }
        }
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.exercise.findMany({
      where: {
        ownerId: null,
        isSystemPaperTool: false,
        isVisible: true,
        promptVersions: {
          some: {
            status: 'PUBLISHED',
            isActive: true
          }
        }
      },
      include: {
        owner: { select: OWNER_SELECT },
        promptVersions: {
          where: {
            status: 'PUBLISHED',
            isActive: true
          },
          select: {
            id: true,
            version: true,
            publishedAt: true
          },
          orderBy: { version: 'desc' },
          take: 1
        }
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
    })
  ]);

  return {
    myExercises: ownRows.map(mapAdminExerciseSummary),
    platformExercises: platformRows
      .filter((ex) => ex.promptVersions.length > 0)
      .map((ex) => {
        const active = ex.promptVersions[0]!;
        return {
          id: ex.id,
          code: ex.code,
          skill: ex.skill,
          title: ex.title,
          description: ex.description,
          totalMarks: ex.totalMarks,
          integrityEnabled: ex.integrityEnabled,
          sortOrder: ex.sortOrder,
          owner: mapOwner(ex.owner),
          activeVersion: {
            id: active.id,
            version: active.version,
            publishedAt: active.publishedAt ? active.publishedAt.toISOString() : null
          }
        };
      })
  };
}

export async function createExerciseInstructor(
  instructorId: string,
  rawInput: unknown
): Promise<AdminExerciseDetail> {
  const input = CreateExerciseAdminSchema.parse(rawInput);
  const scopedCode = buildInstructorScopedCode(instructorId, input.code);
  return createExerciseCore(scopedCode, input, instructorId);
}

export async function getExerciseInstructor(
  instructorId: string,
  code: string
): Promise<AdminExerciseDetail> {
  const exercise = await prisma.exercise.findUnique({
    where: { code },
    include: {
      owner: { select: OWNER_SELECT },
      sourceExercise: { select: SOURCE_EXERCISE_SELECT },
      promptVersions: {
        orderBy: { version: 'desc' },
        take: 3
      }
    }
  });

  if (!exercise) {
    throw new HttpError(404, `Exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
  }

  if (exercise.ownerId !== instructorId) {
    throw new HttpError(403, 'You can only access your own exercises.', 'FORBIDDEN');
  }

  const detail = mapAdminExerciseDetail(exercise);
  return detail.sourceExerciseId ? await buildSanitizedClonedDetail(detail) : detail;
}

export async function cloneOfficialExerciseInstructor(
  instructorId: string,
  sourceCode: string,
  rawInput: unknown
): Promise<AdminExerciseDetail> {
  const input = CloneOfficialExerciseSchema.parse(rawInput);

  const source = await prisma.exercise.findUnique({
    where: { code: sourceCode },
    include: {
      promptVersions: {
        where: {
          status: 'PUBLISHED',
          isActive: true
        },
        orderBy: { version: 'desc' },
        take: 1
      }
    }
  });

  if (!source || !source.isVisible) {
    throw new HttpError(404, `Official exercise "${sourceCode}" not found.`, 'EXERCISE_NOT_FOUND');
  }

  if (source.ownerId !== null) {
    throw new HttpError(
      403,
      'Only official EdumenAI platform exercises can be cloned as templates.',
      'ONLY_OFFICIAL_CLONEABLE'
    );
  }

  const activeVersion = source.promptVersions[0];
  if (!activeVersion) {
    throw new HttpError(
      400,
      `Official exercise "${sourceCode}" has no active published version to clone.`,
      'NO_PUBLISHED_VERSION'
    );
  }

  const scopedCode = buildInstructorScopedCode(instructorId, input.code);
  const existingCode = await prisma.exercise.findUnique({
    where: { code: scopedCode },
    select: { id: true }
  });
  if (existingCode) {
    throw new HttpError(
      409,
      `You already have an exercise with code "${scopedCode}". Please choose a different slug.`,
      'EXERCISE_CODE_EXISTS'
    );
  }

  const sourceTemplate = parseTemplateSchema(activeVersion.templateSchema);
  const clonedTemplate = stripAdminTelegramTargetsFromTemplate(sourceTemplate);
  const sourceMarks = extractCloneSettingsFromTemplate(sourceTemplate).marksSplit;
  const markingSchema = buildMarkingJsonSchema({
    ...(sourceMarks.contentMax !== undefined ? { contentMax: sourceMarks.contentMax } : {}),
    ...(sourceMarks.languageMax !== undefined ? { languageMax: sourceMarks.languageMax } : {}),
    totalMax: source.totalMarks
  });

  const created = await prisma.$transaction(async (tx) => {
    const maxOrder = await tx.exercise.aggregate({
      where: { isSystemPaperTool: false },
      _max: { sortOrder: true }
    });

    const exercise = await tx.exercise.create({
      data: {
        ownerId: instructorId,
        sourceExerciseId: source.id,
        code: scopedCode,
        skill: source.skill,
        title: input.title,
        description: source.description,
        totalMarks: source.totalMarks,
        integrityEnabled: source.integrityEnabled,
        sortOrder: (maxOrder._max.sortOrder ?? 0) + 1
      },
      include: {
        owner: { select: OWNER_SELECT },
        sourceExercise: { select: SOURCE_EXERCISE_SELECT }
      }
    });

    const draftVersion = await tx.promptVersion.create({
      data: {
        exerciseId: exercise.id,
        version: 1,
        status: 'DRAFT',
        isActive: false,
        // IP Guard: zero platform prompt text is copied into the clone.
        transcriptionPrompt: '',
        evaluationPrompt: '',
        rubricPrompt: '',
        markingSchema: markingSchema as unknown as Prisma.InputJsonValue,
        templateSchema: clonedTemplate as unknown as Prisma.InputJsonValue,
        promptEntries: [] as unknown as Prisma.InputJsonValue
      }
    });

    return mapAdminExerciseDetail({ ...exercise, promptVersions: [draftVersion] });
  }, TX_OPTIONS);

  appCache.delPrefix('exercises:');
  return buildSanitizedClonedDetail(created);
}

export async function saveClonedExerciseConfigInstructor(
  instructorId: string,
  code: string,
  rawInput: unknown
): Promise<{ exercise: AdminExerciseDetail; draftVersion: AdminPromptVersionView }> {
  const input = SaveClonedExerciseConfigSchema.parse(rawInput);

  const exerciseRow = await prisma.exercise.findUnique({
    where: { code },
    include: {
      promptVersions: {
        orderBy: { version: 'desc' }
      }
    }
  });

  if (!exerciseRow) {
    throw new HttpError(404, `Exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
  }

  if (exerciseRow.ownerId !== instructorId) {
    throw new HttpError(403, 'You can only access your own exercises.', 'FORBIDDEN');
  }

  if (!exerciseRow.sourceExerciseId) {
    throw new HttpError(
      400,
      'This endpoint only supports cloned official exercises.',
      'NOT_CLONED_EXERCISE'
    );
  }

  const sourceSnapshot = await loadSourcePublishedSnapshot(exerciseRow.sourceExerciseId);
  const existingDraft = exerciseRow.promptVersions.find((v) => v.status === 'DRAFT');
  const activePublished =
    exerciseRow.promptVersions.find((v) => v.status === 'PUBLISHED' && v.isActive) ??
    exerciseRow.promptVersions[0] ??
    null;

  const baseCloneVersion = existingDraft ?? activePublished;
  const existingCloneTemplate = baseCloneVersion
    ? parseTemplateSchema(baseCloneVersion.templateSchema)
    : buildDefaultTemplateForNewExercise(exerciseRow.title, exerciseRow.totalMarks);
  const existingCloneSettings = extractCloneSettingsFromTemplate(existingCloneTemplate);
  const sourcePromptList = sourceSnapshot?.promptEntries ?? [];
  const sourcePromptMap = new Map(sourcePromptList.map((entry) => [entry.key, entry]));

  let validatedTelegramIds = existingCloneSettings.telegramTargetIds;
  if (input.telegramTargetIds !== undefined) {
    const requestedIds = Array.from(new Set(input.telegramTargetIds.map((id) => id.trim()).filter(Boolean)));
    if (requestedIds.length > 0) {
      const ownedTargets = await prisma.telegramTarget.findMany({
        where: {
          id: { in: requestedIds },
          ownerId: instructorId,
          isActive: true
        },
        select: { id: true }
      });
      const ownedSet = new Set(ownedTargets.map((t) => t.id));
      const invalidIds = requestedIds.filter((id) => !ownedSet.has(id));
      if (invalidIds.length > 0) {
        throw new HttpError(
          400,
          'One or more selected Telegram targets do not belong to your instructor account.',
          'INVALID_TELEGRAM_TARGETS'
        );
      }
      validatedTelegramIds = requestedIds;
    } else {
      validatedTelegramIds = [];
    }
  }

  let nextOverrideEntries: PromptEntry[] = baseCloneVersion
    ? parsePromptEntries(baseCloneVersion)
    : [];
  if (input.promptOverrides !== undefined) {
    const deduped = new Map<string, string>();
    for (const ov of input.promptOverrides) {
      if (!sourcePromptMap.has(ov.key)) {
        throw new HttpError(
          400,
          `Prompt key "${ov.key}" does not exist on the source official template.`,
          'UNKNOWN_PROMPT_KEY'
        );
      }
      const trimmed = ov.content.trim();
      if (trimmed.length > 0) {
        deduped.set(ov.key, trimmed);
      }
    }

    nextOverrideEntries = Array.from(deduped.entries()).map(([key, content]) => {
      const src = sourcePromptMap.get(key)!;
      return {
        key: src.key,
        label: src.label,
        ...(src.description ? { description: src.description } : {}),
        taskType: src.taskType,
        content,
        outputSchema: src.outputSchema ?? null
      };
    });
  }

  const splitMarksUpdated = input.contentMax !== undefined || input.languageMax !== undefined;

  const nextContentMax =
    input.contentMax !== undefined
      ? (input.contentMax ?? undefined)
      : existingCloneSettings.marksSplit.contentMax;
  const nextLanguageMax =
    input.languageMax !== undefined
      ? (input.languageMax ?? undefined)
      : existingCloneSettings.marksSplit.languageMax;

  let nextTotalMarks = input.totalMarks ?? exerciseRow.totalMarks;
  if (
    splitMarksUpdated &&
    input.totalMarks === undefined &&
    nextContentMax !== undefined &&
    nextLanguageMax !== undefined
  ) {
    nextTotalMarks = nextContentMax + nextLanguageMax;
  }

  const baseLiveTemplate = sourceSnapshot
    ? stripAdminTelegramTargetsFromTemplate(sourceSnapshot.templateSchema)
    : stripAdminTelegramTargetsFromTemplate(existingCloneTemplate);

  const nextTemplateSchema = applyCloneOverlayToTemplate(baseLiveTemplate, {
    totalMarks: nextTotalMarks,
    ...(nextContentMax !== undefined ? { contentMax: nextContentMax } : {}),
    ...(nextLanguageMax !== undefined ? { languageMax: nextLanguageMax } : {}),
    telegramTargetIds: validatedTelegramIds
  });

  const nextMarkingSchema = buildMarkingJsonSchema({
    ...(nextContentMax !== undefined ? { contentMax: nextContentMax } : {}),
    ...(nextLanguageMax !== undefined ? { languageMax: nextLanguageMax } : {}),
    totalMax: nextTotalMarks
  });

  const result = await prisma.$transaction(async (tx) => {
    await tx.exercise.update({
      where: { id: exerciseRow.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        totalMarks: nextTotalMarks,
        ...(input.integrityEnabled !== undefined
          ? { integrityEnabled: input.integrityEnabled }
          : {}),
        ...(input.isVisible !== undefined ? { isVisible: input.isVisible } : {})
      }
    });

    let draftVersion: PromptVersion;
    if (existingDraft) {
      draftVersion = await tx.promptVersion.update({
        where: { id: existingDraft.id },
        data: {
          markingSchema: nextMarkingSchema as unknown as Prisma.InputJsonValue,
          templateSchema: nextTemplateSchema as unknown as Prisma.InputJsonValue,
          promptEntries: nextOverrideEntries as unknown as Prisma.InputJsonValue
        }
      });
    } else {
      const maxVersion = exerciseRow.promptVersions.reduce(
        (max, v) => (v.version > max ? v.version : max),
        0
      );
      draftVersion = await tx.promptVersion.create({
        data: {
          exerciseId: exerciseRow.id,
          version: maxVersion + 1,
          status: 'DRAFT',
          isActive: false,
          transcriptionPrompt: '',
          evaluationPrompt: '',
          rubricPrompt: '',
          markingSchema: nextMarkingSchema as unknown as Prisma.InputJsonValue,
          templateSchema: nextTemplateSchema as unknown as Prisma.InputJsonValue,
          promptEntries: nextOverrideEntries as unknown as Prisma.InputJsonValue
        }
      });
    }

    const refreshed = await tx.exercise.findUniqueOrThrow({
      where: { id: exerciseRow.id },
      include: {
        owner: { select: OWNER_SELECT },
        sourceExercise: { select: SOURCE_EXERCISE_SELECT },
        promptVersions: {
          orderBy: { version: 'desc' },
          take: 3
        }
      }
    });

    return { refreshed, draftVersion };
  }, TX_OPTIONS);

  appCache.delPrefix('exercises:');
  const sanitizedExercise = await buildSanitizedClonedDetail(
    mapAdminExerciseDetail(result.refreshed)
  );

  return {
    exercise: sanitizedExercise,
    draftVersion: mapAdminVersion(result.draftVersion)
  };
}

export async function saveExerciseDraftInstructor(
  instructorId: string,
  code: string,
  rawInput: unknown
): Promise<{ exercise: AdminExerciseDetail; draftVersion: AdminPromptVersionView }> {
  const input = SaveExerciseDraftAdminSchema.parse(rawInput);
  return saveExerciseDraftCore(code, input, instructorId);
}

export async function publishExerciseInstructor(
  instructorId: string,
  code: string,
  versionId?: string
): Promise<{ exercise: AdminExerciseDetail; publishedVersion: AdminPromptVersionView }> {
  return publishExerciseCore(code, versionId, instructorId);
}

export async function duplicateExerciseInstructor(
  instructorId: string,
  sourceCode: string,
  rawInput: unknown
): Promise<AdminExerciseDetail> {
  const input = DuplicateExerciseAdminSchema.parse(rawInput);
  const scopedCode = buildInstructorScopedCode(instructorId, input.code);
  return duplicateExerciseCore(sourceCode, scopedCode, input.title, {
    expectedSourceOwnerId: instructorId,
    newOwnerId: instructorId
  });
}

export async function deleteExerciseInstructor(
  instructorId: string,
  code: string
): Promise<{ deleted: true; code: string }> {
  return deleteExerciseCore(code, instructorId);
}

async function setExerciseVisibilityCore(
  code: string,
  isVisible: boolean,
  expectedOwnerId?: string
): Promise<AdminExerciseDetail> {
  const existing = await prisma.exercise.findUnique({
    where: { code },
    select: { id: true, ownerId: true, isSystemPaperTool: true }
  });

  if (!existing || existing.isSystemPaperTool) {
    throw new HttpError(404, `Exercise "${code}" not found.`, 'EXERCISE_NOT_FOUND');
  }

  if (expectedOwnerId !== undefined && existing.ownerId !== expectedOwnerId) {
    throw new HttpError(403, 'You can only update visibility for your own exercises.', 'FORBIDDEN');
  }

  const updated = await prisma.exercise.update({
    where: { id: existing.id },
    data: { isVisible },
    include: {
      owner: { select: OWNER_SELECT },
      sourceExercise: { select: SOURCE_EXERCISE_SELECT },
      promptVersions: {
        orderBy: { version: 'desc' },
        take: 3
      }
    }
  });

  const rawDetail = mapAdminExerciseDetail(updated);
  const detail = rawDetail.sourceExerciseId
    ? await buildSanitizedClonedDetail(rawDetail)
    : rawDetail;

  appCache.delPrefix('exercises:');
  appCache.delPrefix('audio:');
  if (expectedOwnerId === undefined) {
    appCache.set(`exercises:admin:code:${code}`, detail, 60_000);
  }

  return detail;
}

export async function setExerciseVisibilityAdmin(
  code: string,
  rawInput: unknown
): Promise<AdminExerciseDetail> {
  const input = UpdateExerciseVisibilitySchema.parse(rawInput ?? {});
  return setExerciseVisibilityCore(code, input.isVisible);
}

export async function setExerciseVisibilityInstructor(
  instructorId: string,
  code: string,
  rawInput: unknown
): Promise<AdminExerciseDetail> {
  const input = UpdateExerciseVisibilitySchema.parse(rawInput ?? {});
  return setExerciseVisibilityCore(code, input.isVisible, instructorId);
}

export async function reorderExercisesAdmin(rawInput: unknown): Promise<AdminExerciseSummary[]> {
  const input = ReorderExercisesSchema.parse(rawInput ?? {});
  const uniqueIds = Array.from(new Set(input.orderedIds));

  await prisma.$transaction(async (tx) => {
    const existing = await tx.exercise.findMany({
      where: { id: { in: uniqueIds }, isSystemPaperTool: false },
      select: { id: true }
    });
    const existingSet = new Set(existing.map((item) => item.id));
    const validIds = uniqueIds.filter((id) => existingSet.has(id));

    if (validIds.length === 0) {
      throw new HttpError(400, 'No valid exercises provided for reordering.', 'INVALID_EXERCISE_ORDER');
    }

    await Promise.all(
      validIds.map((id, idx) =>
        tx.exercise.update({
          where: { id },
          data: { sortOrder: idx + 1 }
        })
      )
    );
  }, TX_OPTIONS);

  appCache.delPrefix('exercises:');
  return listAllExercisesAdmin();
}
