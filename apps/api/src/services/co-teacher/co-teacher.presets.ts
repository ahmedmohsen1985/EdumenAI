import type { CoTeacherPreset, Prisma } from '@prisma/client';
import {
  AiProviderIdSchema,
  type AiProviderId,
  type CoTeacherPresetAdminView,
  type CoTeacherPresetPublicView,
  type CreateCoTeacherPresetInput,
  type UpdateCoTeacherPresetInput
} from '@edumenai/shared';
import { appCache } from '../../lib/cache.js';
import { prisma } from '../../lib/prisma.js';
import { HttpError } from '../exercise.service.js';

const PRESETS_CACHE_KEY = 'co-teacher:presets:all';

function parseProvider(raw: string | null | undefined): AiProviderId | null {
  if (!raw || !raw.trim()) return null;
  const parsed = AiProviderIdSchema.safeParse(raw.trim().toLowerCase());
  return parsed.success ? parsed.data : null;
}

function normalizeStrings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is string => typeof x === 'string');
}

export function toPresetAdminView(row: CoTeacherPreset): CoTeacherPresetAdminView {
  return {
    id: row.id,
    slug: row.slug,
    subject: row.subject,
    skill: row.skill ?? null,
    label: row.label,
    description: row.description ?? null,
    marks: row.marks ?? null,
    wordsRange: row.wordsRange ?? null,
    inputMode: row.inputMode,
    forbidDescribingImage: row.forbidDescribingImage,
    enableHandwritingOcr: row.enableHandwritingOcr,
    defaultRubric: row.defaultRubric ?? null,
    defaultIntroLine: row.defaultIntroLine ?? null,
    defaultWordTarget: row.defaultWordTarget ?? null,
    defaultBullets: normalizeStrings(row.defaultBullets),
    systemPromptOverride: row.systemPromptOverride ?? null,
    openingPromptOverride: row.openingPromptOverride ?? null,
    closingPromptOverride: row.closingPromptOverride ?? null,
    ocrPromptOverride: row.ocrPromptOverride ?? null,
    providerOverride: parseProvider(row.providerOverride),
    modelOverride: row.modelOverride?.trim() || null,
    ocrProviderOverride: parseProvider(row.ocrProviderOverride),
    ocrModelOverride: row.ocrModelOverride?.trim() || null,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export function toPresetPublicView(row: CoTeacherPresetAdminView): CoTeacherPresetPublicView {
  return {
    id: row.id,
    slug: row.slug,
    subject: row.subject,
    skill: row.skill,
    label: row.label,
    description: row.description,
    marks: row.marks,
    wordsRange: row.wordsRange,
    inputMode: row.inputMode,
    forbidDescribingImage: row.forbidDescribingImage,
    enableHandwritingOcr: row.enableHandwritingOcr,
    defaultRubric: row.defaultRubric,
    defaultIntroLine: row.defaultIntroLine,
    defaultWordTarget: row.defaultWordTarget,
    defaultBullets: row.defaultBullets,
    isActive: row.isActive,
    sortOrder: row.sortOrder
  };
}

const DEFAULT_PRESETS: ReadonlyArray<Prisma.CoTeacherPresetCreateInput> = [
  {
    slug: 'writing-ex1',
    subject: 'Oxford AQA IGCSE ESL',
    skill: 'WRITING',
    label: 'Exercise 1 - Photo description',
    description: 'Describe what you see in a photograph (9 marks, 30–50 words).',
    marks: 9,
    wordsRange: '30–50 words',
    inputMode: 'PHOTO_STIMULUS',
    forbidDescribingImage: true,
    enableHandwritingOcr: true,
    defaultRubric: 'Look closely at this photograph. Describe what you see.',
    defaultWordTarget: 'Your description should be between 30 and 50 words.',
    defaultBullets: [],
    sortOrder: 1
  },
  {
    slug: 'writing-ex2',
    subject: 'Oxford AQA IGCSE ESL',
    skill: 'WRITING',
    label: 'Exercise 2 - Email / letter',
    description: 'Guided email or letter writing (12 marks, 50–70 words).',
    marks: 12,
    wordsRange: '50–70 words',
    inputMode: 'TEXT_AND_BULLETS',
    forbidDescribingImage: false,
    enableHandwritingOcr: true,
    defaultIntroLine: 'In your email, you must:',
    defaultWordTarget: 'Your email should be between 50 and 70 words.',
    defaultBullets: ['', '', ''],
    sortOrder: 2
  },
  {
    slug: 'writing-ex3-blog',
    subject: 'Oxford AQA IGCSE ESL',
    skill: 'WRITING',
    label: 'Exercise 3 - Blog / informal',
    description: 'Informal blog or diary writing (16 marks, 70–90 words).',
    marks: 16,
    wordsRange: '70–90 words',
    inputMode: 'TEXT_AND_BULLETS',
    forbidDescribingImage: false,
    enableHandwritingOcr: true,
    defaultIntroLine: 'You must write about:',
    defaultWordTarget: 'Your blog should be between 70 and 90 words.',
    defaultBullets: ['', '', '', ''],
    sortOrder: 3
  },
  {
    slug: 'writing-ex3-report',
    subject: 'Oxford AQA IGCSE ESL',
    skill: 'WRITING',
    label: 'Exercise 3 - Short report',
    description: 'Semi-formal short report writing (16 marks, 70–90 words).',
    marks: 16,
    wordsRange: '70–90 words',
    inputMode: 'TEXT_AND_BULLETS',
    forbidDescribingImage: false,
    enableHandwritingOcr: true,
    defaultIntroLine: 'Your report must include:',
    defaultWordTarget: 'Your report should be between 70 and 90 words.',
    defaultBullets: ['', '', '', ''],
    sortOrder: 4
  },
  {
    slug: 'writing-ex4-article',
    subject: 'Oxford AQA IGCSE ESL',
    skill: 'WRITING',
    label: 'Exercise 4 - Article',
    description: 'Discursive, argumentative, persuasive, or informal article (23 marks, 100–150 words).',
    marks: 23,
    wordsRange: '100–150 words',
    inputMode: 'TEXT_AND_BULLETS',
    forbidDescribingImage: false,
    enableHandwritingOcr: true,
    defaultIntroLine: 'You could argue:',
    defaultWordTarget: 'Your article should be between 100 and 150 words.',
    defaultBullets: ['', ''],
    sortOrder: 5
  },
  {
    slug: 'reading-comprehension',
    subject: 'Oxford AQA IGCSE ESL',
    skill: 'READING',
    label: 'Reading - Comprehension & Inference',
    description: 'Paste a reading passage or upload a screenshot/PDF and practice comprehension questions step by step.',
    marks: null,
    wordsRange: null,
    inputMode: 'OPEN_STUDY',
    forbidDescribingImage: false,
    enableHandwritingOcr: true,
    defaultRubric: 'Read the passage carefully and work through the questions with your Co-Teacher.',
    systemPromptOverride:
      'You are EdumenAI CO-TEACHER for Reading Comprehension & Inference. Coach {{STUDENT_FIRST}} step by step using a Socratic method. NEVER hand over the final answer immediately: guide the student back to the exact clue, paraphrase, or evidence in the passage so they discover the right answer themselves. Explain distractors clearly (ECHO surface traps, MIRROR paraphrases, OPPOSITE contradictions, LOGIC inferences). Keep replies short (2–6 sentences), plain natural sentences without markdown symbols, and ask ONE focused question at a time.',
    sortOrder: 10
  },
  {
    slug: 'listening-audio',
    subject: 'Oxford AQA IGCSE ESL',
    skill: 'LISTENING',
    label: 'Listening - Audio Practice (MP3)',
    description: 'Upload an MP3/audio recording with questions so the student listens and practices with guided coaching.',
    marks: null,
    wordsRange: null,
    inputMode: 'AUDIO_LISTENING',
    forbidDescribingImage: false,
    enableHandwritingOcr: false,
    defaultRubric: 'Listen carefully to the audio recording and answer the questions step by step.',
    systemPromptOverride:
      'You are EdumenAI CO-TEACHER for Listening Comprehension. You have the verified transcript of the audio recording privately below. NEVER reveal the full transcript or give away the final answers directly. Ask {{STUDENT_FIRST}} to listen and attempt one question at a time. When they miss a detail or fall for a distractor (e.g. a speaker changing their mind), give a gentle hint pointing to the moment or clue in the recording and invite them to listen again. Keep replies short (2–6 sentences), plain natural sentences without markdown symbols.',
    sortOrder: 11
  },
  {
    slug: 'speaking-practice',
    subject: 'Oxford AQA IGCSE ESL',
    skill: 'SPEAKING',
    label: 'Speaking - Role-Play & Discussion Prep',
    description: 'Practice speaking prompts, photo cards, or discussion questions with vocabulary and structure coaching.',
    marks: null,
    wordsRange: null,
    inputMode: 'OPEN_STUDY',
    forbidDescribingImage: false,
    enableHandwritingOcr: false,
    defaultRubric: 'Prepare your spoken responses with your Co-Teacher one prompt at a time.',
    systemPromptOverride:
      'You are EdumenAI CO-TEACHER for Speaking Preparation. Coach {{STUDENT_FIRST}} to build confident, natural, well-developed spoken answers. Ask one question at a time, help them expand short answers with reasons and examples, highlight natural spoken expressions, and correct key grammar slips warmly without overwhelming them. Keep replies short (2–6 sentences), plain natural sentences without markdown symbols.',
    sortOrder: 12
  }
];

export async function ensureDefaultCoTeacherPresets(): Promise<void> {
  const count = await prisma.coTeacherPreset.count();
  if (count > 0) return;
  for (const preset of DEFAULT_PRESETS) {
    await prisma.coTeacherPreset.upsert({
      where: { slug: preset.slug },
      create: preset,
      update: {}
    });
  }
  appCache.del(PRESETS_CACHE_KEY);
}

export async function listAdminCoTeacherPresets(): Promise<CoTeacherPresetAdminView[]> {
  return appCache.getOrSet(PRESETS_CACHE_KEY, async () => {
    await ensureDefaultCoTeacherPresets();
    const rows = await prisma.coTeacherPreset.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
    });
    return rows.map(toPresetAdminView);
  });
}

export async function listPublicCoTeacherPresets(): Promise<CoTeacherPresetPublicView[]> {
  const all = await listAdminCoTeacherPresets();
  return all.filter((p) => p.isActive).map(toPresetPublicView);
}

export async function createCoTeacherPreset(
  input: CreateCoTeacherPresetInput
): Promise<CoTeacherPresetAdminView> {
  const existing = await prisma.coTeacherPreset.findUnique({ where: { slug: input.slug } });
  if (existing) {
    throw new HttpError(409, `A preset with slug '${input.slug}' already exists.`, 'PRESET_EXISTS');
  }
  const created = await prisma.coTeacherPreset.create({
    data: {
      slug: input.slug,
      subject: input.subject || 'Oxford AQA IGCSE ESL',
      skill: input.skill ?? null,
      label: input.label,
      description: input.description ?? null,
      marks: input.marks ?? null,
      wordsRange: input.wordsRange ?? null,
      inputMode: input.inputMode ?? 'TEXT_AND_BULLETS',
      forbidDescribingImage: input.forbidDescribingImage ?? false,
      enableHandwritingOcr: input.enableHandwritingOcr ?? true,
      defaultRubric: input.defaultRubric ?? null,
      defaultIntroLine: input.defaultIntroLine ?? null,
      defaultWordTarget: input.defaultWordTarget ?? null,
      defaultBullets: input.defaultBullets ?? undefined,
      systemPromptOverride: input.systemPromptOverride?.trim() || null,
      openingPromptOverride: input.openingPromptOverride?.trim() || null,
      closingPromptOverride: input.closingPromptOverride?.trim() || null,
      ocrPromptOverride: input.ocrPromptOverride?.trim() || null,
      providerOverride: input.providerOverride ?? null,
      modelOverride: input.modelOverride?.trim() || null,
      ocrProviderOverride: input.ocrProviderOverride ?? null,
      ocrModelOverride: input.ocrModelOverride?.trim() || null,
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? 10
    }
  });
  appCache.del(PRESETS_CACHE_KEY);
  return toPresetAdminView(created);
}

export async function updateCoTeacherPreset(
  id: string,
  input: UpdateCoTeacherPresetInput
): Promise<CoTeacherPresetAdminView> {
  const updated = await prisma.coTeacherPreset.update({
    where: { id },
    data: {
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      ...(input.subject !== undefined ? { subject: input.subject } : {}),
      ...(input.skill !== undefined ? { skill: input.skill } : {}),
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.marks !== undefined ? { marks: input.marks } : {}),
      ...(input.wordsRange !== undefined ? { wordsRange: input.wordsRange } : {}),
      ...(input.inputMode !== undefined ? { inputMode: input.inputMode } : {}),
      ...(input.forbidDescribingImage !== undefined
        ? { forbidDescribingImage: input.forbidDescribingImage }
        : {}),
      ...(input.enableHandwritingOcr !== undefined
        ? { enableHandwritingOcr: input.enableHandwritingOcr }
        : {}),
      ...(input.defaultRubric !== undefined ? { defaultRubric: input.defaultRubric } : {}),
      ...(input.defaultIntroLine !== undefined ? { defaultIntroLine: input.defaultIntroLine } : {}),
      ...(input.defaultWordTarget !== undefined ? { defaultWordTarget: input.defaultWordTarget } : {}),
      ...(input.defaultBullets !== undefined
        ? { defaultBullets: input.defaultBullets ?? undefined }
        : {}),
      ...(input.systemPromptOverride !== undefined
        ? { systemPromptOverride: input.systemPromptOverride?.trim() || null }
        : {}),
      ...(input.openingPromptOverride !== undefined
        ? { openingPromptOverride: input.openingPromptOverride?.trim() || null }
        : {}),
      ...(input.closingPromptOverride !== undefined
        ? { closingPromptOverride: input.closingPromptOverride?.trim() || null }
        : {}),
      ...(input.ocrPromptOverride !== undefined
        ? { ocrPromptOverride: input.ocrPromptOverride?.trim() || null }
        : {}),
      ...(input.providerOverride !== undefined ? { providerOverride: input.providerOverride } : {}),
      ...(input.modelOverride !== undefined ? { modelOverride: input.modelOverride?.trim() || null } : {}),
      ...(input.ocrProviderOverride !== undefined
        ? { ocrProviderOverride: input.ocrProviderOverride }
        : {}),
      ...(input.ocrModelOverride !== undefined
        ? { ocrModelOverride: input.ocrModelOverride?.trim() || null }
        : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {})
    }
  });
  appCache.del(PRESETS_CACHE_KEY);
  return toPresetAdminView(updated);
}

export async function deleteCoTeacherPreset(id: string): Promise<void> {
  await prisma.coTeacherPreset.delete({ where: { id } });
  appCache.del(PRESETS_CACHE_KEY);
}
