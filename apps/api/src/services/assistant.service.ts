import type { AssistantProfile, ExerciseSkill, User } from '@prisma/client';
import {
  AiProviderIdSchema,
  type AiProviderId,
  type AssistantAdminConfig,
  type AssistantChatMessage,
  type AssistantChatResponse,
  type AssistantProfileAdmin,
  type AssistantProfilePublic,
  type AssistantPublicConfig,
  type CreateAssistantProfile,
  type UpdateAssistantConfig,
  type UpdateAssistantProfile
} from '@edumenai/shared';
import { invokeAiModel } from '../ai-gateway/index.js';
import { DEFAULT_READING_LISTENING_CORE_PROMPT } from '../data/assistant-defaults/reading-listening-prompt.js';
import { DEFAULT_WRITING_SYSTEM_PROMPT } from '../data/assistant-defaults/writing-prompt.js';
import { appCache } from '../lib/cache.js';
import { clampText, sanitizeAssistantReply } from '../lib/ai-reply-guard.js';
import { logger } from '../lib/logger.js';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import {
  retrieveAssistantKnowledge,
  seedDefaultKnowledgeForProfile
} from './assistant-knowledge.service.js';
import { checkCreditEligibility, deductCreditsForAiUsage } from './credits.service.js';
import { HttpError } from './exercise.service.js';

const ASSISTANT_CONFIG_CACHE_KEY = 'assistant:config';
const ASSISTANT_PROFILES_CACHE_KEY = 'assistant:profiles';

export const DEFAULT_ASSISTANT_TITLE = 'Ask EdumenAI Writing Assistant';
export const DEFAULT_ASSISTANT_SUBTITLE =
  'Your personal assistant for Oxford AQA IGCSE ESL Writing — Exercises 1, 2, 3, 4 & Report Writing. Ask about mark schemes, grammar, punctuation, writing techniques, and exam strategy.';
export const DEFAULT_ASSISTANT_SCOPE_NOTICE =
  'I cover Oxford AQA IGCSE ESL Writing (Exercises 1–4 & Report Writing). Switch tabs above for Reading & Listening or other skills!';
export const DEFAULT_ASSISTANT_WELCOME_MESSAGE =
  'Hello! I am your **Ask EdumenAI Writing Assistant** for Oxford AQA IGCSE ESL Writing.\n\nAsk me about mark schemes, grammar & punctuation rules, writing techniques (**Short Narrative**, **Layering**, **Ramping**), how to develop your ideas, or how to fix common mistakes.';

export const DEFAULT_ASSISTANT_QUICK_QUESTIONS: readonly string[] = [
  'How does the Exercise 4 Article mark scheme work?',
  'Explain the Short Narrative technique with an example',
  'How do I use Layering and Ramping to improve my ideas?',
  'What are the most common grammar mistakes in IGCSE ESL Writing?'
];

export const DEFAULT_WRITING_HIGHLIGHT_TAGS: readonly string[] = [
  'PROBLEM',
  'MOMENT',
  'FEELING',
  'MEANING',
  'STATE',
  'EXPLAIN',
  'EXAMPLE',
  'IMPACT',
  'LAYERING',
  'RAMPING',
  'SHORT NARRATIVE',
  'PILAR',
  'TITCHY'
];

export const DEFAULT_ASSISTANT_SYSTEM_PROMPT = DEFAULT_WRITING_SYSTEM_PROMPT;

export const DEFAULT_READING_LISTENING_TITLE = 'Ask EdumenAI Reading & Listening Assistant';
export const DEFAULT_READING_LISTENING_SUBTITLE =
  'Your personal examiner for Oxford AQA IGCSE ESL Reading (9280/R) and Listening (9280/L) Papers — multiple choice, detail-finding, tick boxes, gap fills, purpose, and inference.';
export const DEFAULT_READING_LISTENING_SCOPE_NOTICE =
  'I cover the Oxford AQA ESL Reading (9280/R) and Listening (9280/L) Papers. Switch tabs above for Writing!';
export const DEFAULT_READING_LISTENING_WELCOME =
  "Welcome! I'm the **Ask EdumenAI Reading & Listening Assistant**, your personal examiner for the Oxford AQA IGCSE ESL Reading Paper (9280/R) and Listening Paper (9280/L).\n\nTell me the paper (Reading or Listening), the session or question you are working on, and what you answered so I can guide you straight back to the key clue in the text or recording.";

export const DEFAULT_READING_LISTENING_QUICK_QUESTIONS: readonly string[] = [
  'How do I approach inference questions?',
  'How is the Reading Paper structured?',
  'What mistakes cost students marks?',
  "How do I answer 'select the correct statements' questions?",
  'How is the Listening Paper structured?',
  'How do I avoid traps in Listening Task 1?'
];

export const DEFAULT_READING_LISTENING_HIGHLIGHT_TAGS: readonly string[] = [
  'ECHO',
  'MIRROR',
  'OPPOSITE',
  'LOGIC',
  'ACTION',
  'SIZE',
  'FEELING',
  'STATE'
];

export const DEFAULT_READING_LISTENING_SYSTEM_PROMPT = DEFAULT_READING_LISTENING_CORE_PROMPT;

export const DEFAULT_ASSISTANT_MAX_HISTORY = 16;

function normalizeStringArray(raw: unknown, maxItems: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

function parseProviderOverride(raw: string | null | undefined): AiProviderId | null {
  if (!raw || !raw.trim()) return null;
  const parsed = AiProviderIdSchema.safeParse(raw.trim().toLowerCase());
  return parsed.success ? parsed.data : null;
}

function toProfileAdminView(
  row: AssistantProfile & { _count?: { knowledgeEntries: number } }
): AssistantProfileAdmin {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    skill: row.skill ?? null,
    title: row.title,
    subtitle: row.subtitle,
    scopeNotice: row.scopeNotice,
    welcomeMessage: row.welcomeMessage,
    systemPrompt: row.systemPrompt,
    quickQuestions: normalizeStringArray(row.quickQuestions, 8),
    highlightTags: normalizeStringArray(row.highlightTags, 30),
    providerOverride: parseProviderOverride(row.providerOverride),
    modelOverride: row.modelOverride?.trim() || null,
    isEnabled: row.isEnabled,
    isDefault: row.isDefault,
    sortOrder: row.sortOrder,
    knowledgeCount: row._count?.knowledgeEntries ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function toProfilePublicView(profile: AssistantProfileAdmin): AssistantProfilePublic {
  return {
    id: profile.id,
    slug: profile.slug,
    name: profile.name,
    skill: profile.skill,
    title: profile.title,
    subtitle: profile.subtitle,
    scopeNotice: profile.scopeNotice,
    welcomeMessage: profile.welcomeMessage,
    quickQuestions: profile.quickQuestions,
    highlightTags: profile.highlightTags,
    isDefault: profile.isDefault,
    sortOrder: profile.sortOrder
  };
}

function toAdminConfigView(row: {
  isEnabled: boolean;
  title: string;
  subtitle: string;
  scopeNotice: string;
  welcomeMessage: string;
  systemPrompt: string;
  quickQuestions: unknown;
  maxHistoryMessages: number;
  updatedAt: Date;
} | null): AssistantAdminConfig {
  if (!row) {
    return {
      isEnabled: true,
      title: DEFAULT_ASSISTANT_TITLE,
      subtitle: DEFAULT_ASSISTANT_SUBTITLE,
      scopeNotice: DEFAULT_ASSISTANT_SCOPE_NOTICE,
      welcomeMessage: DEFAULT_ASSISTANT_WELCOME_MESSAGE,
      systemPrompt: DEFAULT_ASSISTANT_SYSTEM_PROMPT,
      quickQuestions: [...DEFAULT_ASSISTANT_QUICK_QUESTIONS],
      maxHistoryMessages: DEFAULT_ASSISTANT_MAX_HISTORY,
      updatedAt: null
    };
  }

  return {
    isEnabled: row.isEnabled,
    title: row.title || DEFAULT_ASSISTANT_TITLE,
    subtitle: row.subtitle || DEFAULT_ASSISTANT_SUBTITLE,
    scopeNotice: row.scopeNotice ?? DEFAULT_ASSISTANT_SCOPE_NOTICE,
    welcomeMessage: row.welcomeMessage || DEFAULT_ASSISTANT_WELCOME_MESSAGE,
    systemPrompt: row.systemPrompt || DEFAULT_ASSISTANT_SYSTEM_PROMPT,
    quickQuestions: normalizeStringArray(row.quickQuestions, 8),
    maxHistoryMessages: Math.min(30, Math.max(4, row.maxHistoryMessages || DEFAULT_ASSISTANT_MAX_HISTORY)),
    updatedAt: row.updatedAt.toISOString()
  };
}

function buildFallbackInMemoryProfiles(baseCfg: AssistantAdminConfig): AssistantProfileAdmin[] {
  const nowIso = new Date().toISOString();
  return [
    {
      id: 'default-writing',
      slug: 'writing',
      name: 'Writing',
      skill: 'WRITING',
      title: baseCfg.title || DEFAULT_ASSISTANT_TITLE,
      subtitle: baseCfg.subtitle || DEFAULT_ASSISTANT_SUBTITLE,
      scopeNotice: baseCfg.scopeNotice || DEFAULT_ASSISTANT_SCOPE_NOTICE,
      welcomeMessage: baseCfg.welcomeMessage || DEFAULT_ASSISTANT_WELCOME_MESSAGE,
      systemPrompt: baseCfg.systemPrompt || DEFAULT_ASSISTANT_SYSTEM_PROMPT,
      quickQuestions:
        baseCfg.quickQuestions.length > 0
          ? baseCfg.quickQuestions
          : [...DEFAULT_ASSISTANT_QUICK_QUESTIONS],
      highlightTags: [...DEFAULT_WRITING_HIGHLIGHT_TAGS],
      providerOverride: null,
      modelOverride: null,
      isEnabled: true,
      isDefault: true,
      sortOrder: 0,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'default-reading-listening',
      slug: 'reading-listening',
      name: 'Reading & Listening',
      skill: 'READING',
      title: DEFAULT_READING_LISTENING_TITLE,
      subtitle: DEFAULT_READING_LISTENING_SUBTITLE,
      scopeNotice: DEFAULT_READING_LISTENING_SCOPE_NOTICE,
      welcomeMessage: DEFAULT_READING_LISTENING_WELCOME,
      systemPrompt: DEFAULT_READING_LISTENING_SYSTEM_PROMPT,
      quickQuestions: [...DEFAULT_READING_LISTENING_QUICK_QUESTIONS],
      highlightTags: [...DEFAULT_READING_LISTENING_HIGHLIGHT_TAGS],
      providerOverride: null,
      modelOverride: null,
      isEnabled: true,
      isDefault: false,
      sortOrder: 1,
      createdAt: nowIso,
      updatedAt: nowIso
    }
  ];
}

async function ensureDefaultProfilesExist(): Promise<
  Array<AssistantProfile & { _count: { knowledgeEntries: number } }>
> {
  const existing = await prisma.assistantProfile.findMany({
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: { _count: { select: { knowledgeEntries: true } } }
  });
  if (existing.length > 0) {
    return existing;
  }

  // Idempotently seed the 2 starter profiles (inheriting any saved Writing config from AssistantConfig)
  const legacyCfg = await prisma.assistantConfig.findUnique({ where: { key: 'default' } });
  const writingQuick =
    legacyCfg && normalizeStringArray(legacyCfg.quickQuestions, 8).length > 0
      ? normalizeStringArray(legacyCfg.quickQuestions, 8)
      : [...DEFAULT_ASSISTANT_QUICK_QUESTIONS];

  try {
    await prisma.$transaction(async (tx) => {
      await tx.assistantProfile.upsert({
        where: { slug: 'writing' },
        create: {
          slug: 'writing',
          name: 'Writing',
          skill: 'WRITING',
          title: legacyCfg?.title || DEFAULT_ASSISTANT_TITLE,
          subtitle: legacyCfg?.subtitle || DEFAULT_ASSISTANT_SUBTITLE,
          scopeNotice: legacyCfg?.scopeNotice || DEFAULT_ASSISTANT_SCOPE_NOTICE,
          welcomeMessage: legacyCfg?.welcomeMessage || DEFAULT_ASSISTANT_WELCOME_MESSAGE,
          systemPrompt: legacyCfg?.systemPrompt || DEFAULT_ASSISTANT_SYSTEM_PROMPT,
          quickQuestions: writingQuick,
          highlightTags: [...DEFAULT_WRITING_HIGHLIGHT_TAGS],
          isEnabled: true,
          isDefault: true,
          sortOrder: 0
        },
        update: {}
      });

      await tx.assistantProfile.upsert({
        where: { slug: 'reading-listening' },
        create: {
          slug: 'reading-listening',
          name: 'Reading & Listening',
          skill: 'READING',
          title: DEFAULT_READING_LISTENING_TITLE,
          subtitle: DEFAULT_READING_LISTENING_SUBTITLE,
          scopeNotice: DEFAULT_READING_LISTENING_SCOPE_NOTICE,
          welcomeMessage: DEFAULT_READING_LISTENING_WELCOME,
          systemPrompt: DEFAULT_READING_LISTENING_SYSTEM_PROMPT,
          quickQuestions: [...DEFAULT_READING_LISTENING_QUICK_QUESTIONS],
          highlightTags: [...DEFAULT_READING_LISTENING_HIGHLIGHT_TAGS],
          isEnabled: true,
          isDefault: false,
          sortOrder: 1
        },
        update: {}
      });
    }, TX_OPTIONS);

    const [writingProfile, rlProfile] = await Promise.all([
      prisma.assistantProfile.findUnique({
        where: { slug: 'writing' },
        select: { id: true }
      }),
      prisma.assistantProfile.findUnique({
        where: { slug: 'reading-listening' },
        select: { id: true }
      })
    ]);
    if (writingProfile) {
      await seedDefaultKnowledgeForProfile(writingProfile.id, 'writing');
    }
    if (rlProfile) {
      await seedDefaultKnowledgeForProfile(rlProfile.id, 'reading-listening');
    }
  } catch (err) {
    logger.warn({ err }, '[Assistant] Concurrent default profile seed ignored');
  }

  return prisma.assistantProfile.findMany({
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: { _count: { select: { knowledgeEntries: true } } }
  });
}

export async function listAssistantProfilesAdmin(): Promise<AssistantProfileAdmin[]> {
  try {
    return await appCache.getOrSet(ASSISTANT_PROFILES_CACHE_KEY, async () => {
      const rows = await ensureDefaultProfilesExist();
      return rows.map(toProfileAdminView);
    });
  } catch (err) {
    logger.warn({ err }, '[Assistant] Failed reading AssistantProfile from DB; using uncached defaults');
    const baseCfg = await getAssistantAdminConfig();
    return buildFallbackInMemoryProfiles(baseCfg);
  }
}

export async function createAssistantProfile(
  input: CreateAssistantProfile
): Promise<AssistantProfileAdmin> {
  const existingSlug = await prisma.assistantProfile.findUnique({
    where: { slug: input.slug },
    select: { id: true }
  });
  if (existingSlug) {
    throw new HttpError(
      409,
      `An assistant profile with slug '${input.slug}' already exists.`,
      'DUPLICATE_PROFILE_SLUG'
    );
  }

  const providerOverride = input.providerOverride ?? null;
  const modelOverride = input.modelOverride?.trim() || null;

  const created = await prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.assistantProfile.updateMany({
        where: { isDefault: true },
        data: { isDefault: false }
      });
    }

    return tx.assistantProfile.create({
      data: {
        slug: input.slug,
        name: input.name,
        skill: (input.skill ?? null) as ExerciseSkill | null,
        title: input.title,
        subtitle: input.subtitle,
        scopeNotice: input.scopeNotice ?? '',
        welcomeMessage: input.welcomeMessage,
        systemPrompt: input.systemPrompt,
        quickQuestions: input.quickQuestions,
        highlightTags: input.highlightTags,
        providerOverride,
        modelOverride: providerOverride ? modelOverride : null,
        isEnabled: input.isEnabled,
        isDefault: input.isDefault,
        sortOrder: input.sortOrder
      }
    });
  }, TX_OPTIONS);

  appCache.delPrefix('assistant:');
  return toProfileAdminView(created);
}

export async function updateAssistantProfile(
  id: string,
  input: UpdateAssistantProfile
): Promise<AssistantProfileAdmin> {
  const existing = await prisma.assistantProfile.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, 'Assistant profile not found.', 'PROFILE_NOT_FOUND');
  }

  if (input.slug && input.slug !== existing.slug) {
    const conflict = await prisma.assistantProfile.findUnique({
      where: { slug: input.slug },
      select: { id: true }
    });
    if (conflict) {
      throw new HttpError(
        409,
        `An assistant profile with slug '${input.slug}' already exists.`,
        'DUPLICATE_PROFILE_SLUG'
      );
    }
  }

  const nextProvider =
    input.providerOverride !== undefined ? input.providerOverride : parseProviderOverride(existing.providerOverride);
  const nextModel =
    input.modelOverride !== undefined
      ? input.modelOverride?.trim() || null
      : existing.modelOverride;

  const updated = await prisma.$transaction(async (tx) => {
    if (input.isDefault === true) {
      await tx.assistantProfile.updateMany({
        where: { id: { not: id }, isDefault: true },
        data: { isDefault: false }
      });
    }

    return tx.assistantProfile.update({
      where: { id },
      data: {
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.skill !== undefined ? { skill: input.skill as ExerciseSkill | null } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
        ...(input.scopeNotice !== undefined ? { scopeNotice: input.scopeNotice } : {}),
        ...(input.welcomeMessage !== undefined ? { welcomeMessage: input.welcomeMessage } : {}),
        ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
        ...(input.quickQuestions !== undefined ? { quickQuestions: input.quickQuestions } : {}),
        ...(input.highlightTags !== undefined ? { highlightTags: input.highlightTags } : {}),
        ...(input.providerOverride !== undefined ? { providerOverride: nextProvider } : {}),
        ...(input.modelOverride !== undefined || input.providerOverride !== undefined
          ? { modelOverride: nextProvider ? nextModel : null }
          : {}),
        ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {})
      }
    });
  }, TX_OPTIONS);

  appCache.delPrefix('assistant:');
  return toProfileAdminView(updated);
}

export async function deleteAssistantProfile(id: string): Promise<{ deleted: true; id: string }> {
  const all = await prisma.assistantProfile.findMany({
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
  });
  const target = all.find((p) => p.id === id);
  if (!target) {
    throw new HttpError(404, 'Assistant profile not found.', 'PROFILE_NOT_FOUND');
  }
  if (all.length <= 1) {
    throw new HttpError(
      400,
      'At least one assistant profile must remain. Disable the widget globally instead.',
      'LAST_PROFILE_CANNOT_DELETE'
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.assistantProfile.delete({ where: { id } });
    if (target.isDefault) {
      const replacement = all.find((p) => p.id !== id && p.isEnabled) ?? all.find((p) => p.id !== id);
      if (replacement) {
        await tx.assistantProfile.update({
          where: { id: replacement.id },
          data: { isDefault: true }
        });
      }
    }
  }, TX_OPTIONS);

  appCache.delPrefix('assistant:');
  return { deleted: true, id };
}

export async function getAssistantAdminConfig(): Promise<AssistantAdminConfig> {
  try {
    return await appCache.getOrSet(ASSISTANT_CONFIG_CACHE_KEY, async () => {
      const row = await prisma.assistantConfig.findUnique({
        where: { key: 'default' }
      });
      return toAdminConfigView(row);
    });
  } catch (err) {
    logger.warn({ err }, '[Assistant] Failed reading AssistantConfig from DB; using uncached defaults');
    return toAdminConfigView(null);
  }
}

export async function getAssistantPublicConfig(): Promise<AssistantPublicConfig> {
  const [full, allProfiles] = await Promise.all([
    getAssistantAdminConfig(),
    listAssistantProfilesAdmin()
  ]);

  const enabledProfiles = allProfiles
    .filter((p) => p.isEnabled)
    .map(toProfilePublicView);

  const primary = enabledProfiles.find((p) => p.isDefault) ?? enabledProfiles[0];

  return {
    isEnabled: full.isEnabled && enabledProfiles.length > 0,
    title: primary?.title ?? full.title,
    subtitle: primary?.subtitle ?? full.subtitle,
    scopeNotice: primary?.scopeNotice ?? full.scopeNotice,
    welcomeMessage: primary?.welcomeMessage ?? full.welcomeMessage,
    quickQuestions: primary?.quickQuestions ?? full.quickQuestions,
    maxHistoryMessages: full.maxHistoryMessages,
    profiles: enabledProfiles
  };
}

export async function updateAssistantConfig(
  input: UpdateAssistantConfig
): Promise<AssistantAdminConfig> {
  const current = await getAssistantAdminConfig();
  const nextQuickQuestions =
    input.quickQuestions !== undefined ? input.quickQuestions : current.quickQuestions;

  const row = await prisma.assistantConfig.upsert({
    where: { key: 'default' },
    create: {
      key: 'default',
      isEnabled: input.isEnabled ?? current.isEnabled,
      title: input.title ?? current.title,
      subtitle: input.subtitle ?? current.subtitle,
      scopeNotice: input.scopeNotice ?? current.scopeNotice,
      welcomeMessage: input.welcomeMessage ?? current.welcomeMessage,
      systemPrompt: input.systemPrompt ?? current.systemPrompt,
      quickQuestions: nextQuickQuestions,
      maxHistoryMessages: input.maxHistoryMessages ?? current.maxHistoryMessages
    },
    update: {
      ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
      ...(input.scopeNotice !== undefined ? { scopeNotice: input.scopeNotice } : {}),
      ...(input.welcomeMessage !== undefined ? { welcomeMessage: input.welcomeMessage } : {}),
      ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
      ...(input.quickQuestions !== undefined ? { quickQuestions: input.quickQuestions } : {}),
      ...(input.maxHistoryMessages !== undefined
        ? { maxHistoryMessages: input.maxHistoryMessages }
        : {})
    }
  });

  appCache.delPrefix('assistant:');
  return toAdminConfigView(row);
}

const ASSISTANT_MAX_OUTPUT_TOKENS = 1600;
const MAX_NORMALIZED_HISTORY_MSG_CHARS = 4000;

export { sanitizeAssistantReply };

function normalizeConversationWindow(
  messages: readonly AssistantChatMessage[],
  maxMessages: number
): AssistantChatMessage[] {
  const sliced = messages.slice(-Math.max(2, maxMessages));
  const firstUserIdx = sliced.findIndex((m) => m.role === 'user');
  if (firstUserIdx === -1) {
    return [];
  }
  const trimmed = sliced.slice(firstUserIdx);

  const normalized: AssistantChatMessage[] = [];
  for (const msg of trimmed) {
    const content = clampText(msg.content, MAX_NORMALIZED_HISTORY_MSG_CHARS);
    if (!content) continue;
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === msg.role) {
      prev.content = clampText(`${prev.content}\n\n${content}`, MAX_NORMALIZED_HISTORY_MSG_CHARS);
    } else {
      normalized.push({ role: msg.role, content });
    }
  }
  return normalized;
}

export async function runAssistantChat(params: {
  user: User;
  profileSlug?: string;
  messages: readonly AssistantChatMessage[];
}): Promise<AssistantChatResponse> {
  const [config, profiles] = await Promise.all([
    getAssistantAdminConfig(),
    listAssistantProfilesAdmin()
  ]);

  if (!config.isEnabled && params.user.role !== 'ADMIN') {
    throw new HttpError(
      503,
      'Ask EdumenAI Assistant is currently disabled by the administrator.',
      'ASSISTANT_DISABLED'
    );
  }

  let selectedProfile: AssistantProfileAdmin | undefined;
  if (params.profileSlug) {
    selectedProfile = profiles.find((p) => p.slug === params.profileSlug);
    if (!selectedProfile) {
      throw new HttpError(
        404,
        'The requested assistant profile was not found.',
        'ASSISTANT_PROFILE_NOT_FOUND'
      );
    }
    if (!selectedProfile.isEnabled && params.user.role !== 'ADMIN') {
      throw new HttpError(
        403,
        'This assistant is currently unavailable.',
        'ASSISTANT_PROFILE_DISABLED'
      );
    }
  } else {
    selectedProfile =
      profiles.find((p) => p.isEnabled && p.isDefault) ??
      profiles.find((p) => p.isEnabled) ??
      (params.user.role === 'ADMIN' ? profiles[0] : undefined);
  }

  if (!selectedProfile) {
    throw new HttpError(
      503,
      'No active Ask EdumenAI assistant profile is available.',
      'ASSISTANT_DISABLED'
    );
  }

  const normalizedMessages = normalizeConversationWindow(
    params.messages,
    config.maxHistoryMessages
  );
  if (
    normalizedMessages.length === 0 ||
    normalizedMessages[normalizedMessages.length - 1]?.role !== 'user'
  ) {
    throw new HttpError(400, 'Please enter a valid question to send.', 'INVALID_CHAT_MESSAGES');
  }

  // Resolve sponsoring instructor if an enrolled student has an active sponsoring instructor
  let sponsoringInstructorId: string | null = null;
  if (params.user.role === 'STUDENT') {
    const sponsoredEnrollment = await prisma.studentInstructor.findFirst({
      where: {
        studentId: params.user.id,
        status: 'APPROVED',
        instructor: {
          role: 'INSTRUCTOR',
          accountStatus: 'ACTIVE',
          sponsorStudentCredits: true
        }
      },
      orderBy: { respondedAt: 'desc' },
      select: { instructorId: true }
    });
    sponsoringInstructorId = sponsoredEnrollment?.instructorId ?? null;
  }

  // Enforce credit eligibility before invoking AI (admins bypass inside checkCreditEligibility)
  await checkCreditEligibility(params.user, sponsoringInstructorId);

  const latestUserMessage = normalizedMessages[normalizedMessages.length - 1].content;
  const routeOverride =
    selectedProfile.providerOverride && selectedProfile.modelOverride
      ? {
          provider: selectedProfile.providerOverride,
          model: selectedProfile.modelOverride
        }
      : null;

  const kb = await retrieveAssistantKnowledge(selectedProfile.id, normalizedMessages);
  if (kb.matchedCodes.length > 0) {
    logger.info(
      {
        profileSlug: selectedProfile.slug,
        matchedKnowledge: kb.matchedCodes,
        kbChars: kb.contextText?.length ?? 0
      },
      `[AssistantKB] Injected ${kb.matchedCodes.length} verified reference block(s)`
    );
  }

  let aiResult = await invokeAiModel({
    taskType: 'chat',
    operationName: `AskEdumenAiChat:${selectedProfile.slug}`,
    systemPrompt: selectedProfile.systemPrompt,
    dynamicSystemContext: kb.contextText,
    userPrompt: latestUserMessage,
    messages: normalizedMessages,
    jsonSchema: null,
    temperature: 0.4,
    maxOutputTokens: ASSISTANT_MAX_OUTPUT_TOKENS,
    routeOverride
  });

  let totalPromptTokens = aiResult.usage.promptTokens ?? 0;
  let totalCompletionTokens = aiResult.usage.completionTokens ?? 0;
  let totalTokensUsed =
    aiResult.usage.totalTokens ?? totalPromptTokens + totalCompletionTokens;

  let sanitized = sanitizeAssistantReply(aiResult.text);
  if (sanitized.hadRepetitionLoop) {
    logger.warn(
      {
        profileSlug: selectedProfile.slug,
        rawLength: aiResult.text.length,
        cleanedLength: sanitized.reply.length,
        model: aiResult.model
      },
      '[Assistant] Detected LLM repetition loop in assistant reply'
    );

    if (sanitized.reply.length < 40) {
      const retryResult = await invokeAiModel({
        taskType: 'chat',
        operationName: `AskEdumenAiChatRetry:${selectedProfile.slug}`,
        systemPrompt: selectedProfile.systemPrompt,
        dynamicSystemContext: kb.contextText,
        userPrompt: latestUserMessage,
        messages: normalizedMessages,
        jsonSchema: null,
        temperature: 0.6,
        maxOutputTokens: ASSISTANT_MAX_OUTPUT_TOKENS,
        routeOverride
      });
      const retryPrompt = retryResult.usage.promptTokens ?? 0;
      const retryCompletion = retryResult.usage.completionTokens ?? 0;
      totalPromptTokens += retryPrompt;
      totalCompletionTokens += retryCompletion;
      totalTokensUsed += retryResult.usage.totalTokens ?? retryPrompt + retryCompletion;

      const retrySanitized = sanitizeAssistantReply(retryResult.text);
      if (retrySanitized.reply && (!retrySanitized.hadRepetitionLoop || retrySanitized.reply.length >= 40)) {
        aiResult = retryResult;
        sanitized = retrySanitized;
      } else {
        sanitized = {
          reply:
            'I hit a small hiccup generating that answer. Could you please rephrase your question or ask about one specific part?',
          hadRepetitionLoop: true
        };
      }
    }
  }

  const reply = sanitized.reply;
  if (!reply) {
    throw new HttpError(
      502,
      'The assistant returned an empty response. Please try asking again.',
      'EMPTY_ASSISTANT_REPLY'
    );
  }

  // Non-blocking credit deduction so an already-generated reply is not lost
  try {
    await deductCreditsForAiUsage({
      studentUser: params.user,
      instructorId: sponsoringInstructorId,
      provider: aiResult.provider,
      model: aiResult.model,
      promptTokens: totalPromptTokens,
      completionTokens: totalCompletionTokens,
      tokensUsed: totalTokensUsed,
      operation: 'assistant_chat'
    });
  } catch (creditErr) {
    logger.warn(
      { err: creditErr, userId: params.user.id, profileSlug: selectedProfile.slug },
      '[Assistant] Credit deduction failed after chat response'
    );
  }

  // Strictly return only the reply — never expose provider, model, tokens, or latencyMs
  return { reply };
}
