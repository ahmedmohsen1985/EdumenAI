import type { AssistantKnowledgeEntry as PrismaKnowledgeRow } from '@prisma/client';
import type {
  AssistantKnowledgeCategory,
  AssistantKnowledgeEntry,
  AssistantChatMessage,
  CreateAssistantKnowledgeEntry,
  UpdateAssistantKnowledgeEntry
} from '@edumenai/shared';
import {
  DEFAULT_READING_LISTENING_KNOWLEDGE_ENTRIES,
  type SeedAssistantKnowledgeEntry
} from '../data/assistant-defaults/reading-listening-knowledge.js';
import { DEFAULT_WRITING_KNOWLEDGE_ENTRIES } from '../data/assistant-defaults/writing-knowledge.js';
import { appCache } from '../lib/cache.js';
import { logger } from '../lib/logger.js';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { HttpError } from './exercise.service.js';

const KB_CACHE_PREFIX = 'assistant:kb:';
const KB_COMPILED_CACHE_PREFIX = 'assistant:kb:compiled:';

interface CompiledKeywordMatcher {
  kw: string;
  isMultiWord: boolean;
  regex: RegExp;
}

interface CompiledKnowledgeEntry {
  entry: AssistantKnowledgeEntry;
  isWritingEntry: boolean;
  codeRegex: RegExp | null;
  entrySessionCodeLower: string;
  keywordsLowerSet: Set<string>;
  titleRegex: RegExp | null;
  compiledKeywords: CompiledKeywordMatcher[];
}

const GENERIC_STOP_KEYWORDS = new Set([
  'reading',
  'listening',
  'email',
  'e-mail',
  'text',
  'task',
  'paper',
  'exam',
  'question',
  'questions',
  'answer',
  'answers',
  'specimen',
  'june',
  'may',
  'november',
  'nov',
  'jun',
  'emol',
  'asfs'
]);

interface SessionDetection {
  shortCode: string; // e.g. 'Jun22', 'Nov25', 'Spec18'
  fromLatest: boolean;
}

const MONTH_MAP: Record<string, string> = {
  jan: 'Jan',
  january: 'Jan',
  feb: 'Feb',
  february: 'Feb',
  mar: 'Mar',
  march: 'Mar',
  apr: 'Apr',
  april: 'Apr',
  may: 'Jun', // May/June series share JunXX code in bank
  jun: 'Jun',
  june: 'Jun',
  jul: 'Jul',
  july: 'Jul',
  aug: 'Aug',
  august: 'Aug',
  sep: 'Sep',
  sept: 'Sep',
  september: 'Sep',
  oct: 'Oct',
  october: 'Oct',
  nov: 'Nov',
  november: 'Nov',
  dec: 'Dec',
  december: 'Dec'
};

function normalizeText(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, ' ').trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildWholePhraseRegex(phrase: string): RegExp | null {
  const clean = phrase.trim().toLowerCase();
  if (!clean) return null;
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(clean)}(?=$|[^a-z0-9])`, 'i');
}

function compileKnowledgeEntry(entry: AssistantKnowledgeEntry): CompiledKnowledgeEntry {
  const isWritingEntry = entry.category.startsWith('writing_');
  const codeRegex = buildWholePhraseRegex(entry.code);
  const entrySessionCodeLower = entry.code.replace(/^(?:R-|L-|INF-)/i, '').toLowerCase();
  const keywordsLowerSet = new Set(entry.keywords.map((kw) => kw.trim().toLowerCase()).filter(Boolean));

  const cleanTitle = entry.title.replace(/\[[^\]]+\]/g, '').trim().toLowerCase();
  const titleRegex =
    cleanTitle.length >= 6 && cleanTitle.includes(' ') ? buildWholePhraseRegex(cleanTitle) : null;

  const minKwLen = isWritingEntry ? 3 : 4;
  const compiledKeywords: CompiledKeywordMatcher[] = [];
  for (const rawKw of entry.keywords) {
    const kw = rawKw.trim().toLowerCase();
    if (kw.length < minKwLen) continue;
    if (GENERIC_STOP_KEYWORDS.has(kw) && !(isWritingEntry && kw === 'email')) continue;
    // Skip bare session aliases here since step 2 handles skill-aware session scoring
    if (/^(?:spec(?:imen)?|may|jun(?:e)?|nov(?:ember)?)\s*(?:18|19|20|21|22|23|24|25|26|20\d{2})$/i.test(kw)) {
      continue;
    }
    if (/^(?:[rl]-)?(?:spec|may|jun|nov)\d{2}$/i.test(kw)) {
      continue;
    }
    const regex = buildWholePhraseRegex(kw);
    if (regex) {
      compiledKeywords.push({ kw, isMultiWord: kw.includes(' '), regex });
    }
  }

  return {
    entry,
    isWritingEntry,
    codeRegex,
    entrySessionCodeLower,
    keywordsLowerSet,
    titleRegex,
    compiledKeywords
  };
}

function extractSessionCodes(text: string): string[] {
  const found = new Set<string>();
  const lower = text.toLowerCase();

  // Specimen 2018 / Spec 18 / Spec18
  if (/\b(?:spec(?:imen)?\s*[-/]?\s*(?:20)?18)\b/i.test(lower)) {
    found.add('Spec18');
  }

  // Explicit bracket/code notation e.g. R-Jun22, L-Nov25, Jun22, Nov2024
  const codeMatches = lower.matchAll(
    /\b(?:[rl]-)?(spec|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[-_]?(\d{2}|\d{4})\b/gi
  );
  for (const m of codeMatches) {
    const monRaw = m[1].toLowerCase();
    const yrRaw = m[2].slice(-2);
    if (monRaw === 'spec') {
      found.add(`Spec${yrRaw}`);
    } else if (MONTH_MAP[monRaw]) {
      found.add(`${MONTH_MAP[monRaw]}${yrRaw}`);
    }
  }

  // Natural language e.g. "June 2022", "Nov 24", "May 2019", "November 2025"
  const nlMatches = lower.matchAll(
    /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\s*(?:paper|session|series|exam)?\s*['’]?(?:20)?(\d{2})\b/gi
  );
  for (const m of nlMatches) {
    const mon = MONTH_MAP[m[1].toLowerCase()];
    const yr = m[2].slice(-2);
    if (mon) {
      found.add(`${mon}${yr}`);
    }
  }

  return Array.from(found);
}

function detectSessions(latestText: string, historyText: string): SessionDetection[] {
  const map = new Map<string, boolean>();
  for (const code of extractSessionCodes(historyText)) {
    map.set(code, false);
  }
  for (const code of extractSessionCodes(latestText)) {
    map.set(code, true);
  }
  return Array.from(map.entries()).map(([shortCode, fromLatest]) => ({ shortCode, fromLatest }));
}

function detectSkillIntent(text: string): { wantsReading: boolean; wantsListening: boolean } {
  const wantsReading =
    /\b(reading|9280\/r|text\s*[1-4]|passage|collate|collation|writer'?s?\s+purpose|headline|q(?:uestion)?\s*(?:2[2-9]|3[0-5]))\b/i.test(
      text
    );
  const wantsListening =
    /\b(listening|9280\/l|task\s*[1-5]|audio|recording|speaker|transcript|extract|gap\s*fill|q(?:uestion)?\s*0?[1-4]\.[12])\b/i.test(
      text
    );
  return { wantsReading, wantsListening };
}

function toKnowledgeView(row: PrismaKnowledgeRow): AssistantKnowledgeEntry {
  const validCategories: AssistantKnowledgeCategory[] = [
    'reading_session',
    'listening_session',
    'inference_bank',
    'writing_grammar',
    'writing_technique',
    'writing_exam_bank',
    'writing_vocab',
    'custom'
  ];
  const category = validCategories.includes(row.category as AssistantKnowledgeCategory)
    ? (row.category as AssistantKnowledgeCategory)
    : 'custom';

  return {
    id: row.id,
    profileId: row.profileId,
    category,
    code: row.code,
    title: row.title,
    keywords: Array.isArray(row.keywords) ? row.keywords : [],
    content: row.content,
    isEnabled: row.isEnabled,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

async function getRawEntriesCached(profileId: string): Promise<AssistantKnowledgeEntry[]> {
  return appCache.getOrSet(`${KB_CACHE_PREFIX}${profileId}`, async () => {
    const rows = await prisma.assistantKnowledgeEntry.findMany({
      where: { profileId },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }]
    });
    return rows.map(toKnowledgeView);
  });
}

async function getCompiledEnabledEntriesCached(
  profileId: string
): Promise<CompiledKnowledgeEntry[]> {
  return appCache.getOrSet(`${KB_COMPILED_CACHE_PREFIX}${profileId}`, async () => {
    const entries = await getRawEntriesCached(profileId);
    return entries.filter((e) => e.isEnabled).map(compileKnowledgeEntry);
  });
}

export async function listKnowledgeEntries(profileId: string): Promise<AssistantKnowledgeEntry[]> {
  const profile = await prisma.assistantProfile.findUnique({
    where: { id: profileId },
    select: { id: true }
  });
  if (!profile) {
    throw new HttpError(404, 'Assistant profile not found.', 'PROFILE_NOT_FOUND');
  }
  return getRawEntriesCached(profileId);
}

export async function createKnowledgeEntry(
  profileId: string,
  input: CreateAssistantKnowledgeEntry
): Promise<AssistantKnowledgeEntry> {
  const profile = await prisma.assistantProfile.findUnique({
    where: { id: profileId },
    select: { id: true }
  });
  if (!profile) {
    throw new HttpError(404, 'Assistant profile not found.', 'PROFILE_NOT_FOUND');
  }

  const conflict = await prisma.assistantKnowledgeEntry.findUnique({
    where: { profileId_code: { profileId, code: input.code } },
    select: { id: true }
  });
  if (conflict) {
    throw new HttpError(
      409,
      `Knowledge entry with code '${input.code}' already exists for this assistant.`,
      'DUPLICATE_KNOWLEDGE_CODE'
    );
  }

  const created = await prisma.assistantKnowledgeEntry.create({
    data: {
      profileId,
      category: input.category,
      code: input.code,
      title: input.title,
      keywords: input.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean),
      content: input.content,
      isEnabled: input.isEnabled,
      sortOrder: input.sortOrder
    }
  });

  appCache.delPrefix('assistant:');
  return toKnowledgeView(created);
}

export async function updateKnowledgeEntry(
  profileId: string,
  entryId: string,
  input: UpdateAssistantKnowledgeEntry
): Promise<AssistantKnowledgeEntry> {
  const existing = await prisma.assistantKnowledgeEntry.findFirst({
    where: { id: entryId, profileId }
  });
  if (!existing) {
    throw new HttpError(404, 'Knowledge entry not found.', 'KNOWLEDGE_NOT_FOUND');
  }

  if (input.code && input.code !== existing.code) {
    const conflict = await prisma.assistantKnowledgeEntry.findUnique({
      where: { profileId_code: { profileId, code: input.code } },
      select: { id: true }
    });
    if (conflict) {
      throw new HttpError(
        409,
        `Knowledge entry with code '${input.code}' already exists for this assistant.`,
        'DUPLICATE_KNOWLEDGE_CODE'
      );
    }
  }

  const updated = await prisma.assistantKnowledgeEntry.update({
    where: { id: entryId },
    data: {
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.keywords !== undefined
        ? { keywords: input.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean) }
        : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {})
    }
  });

  appCache.delPrefix('assistant:');
  return toKnowledgeView(updated);
}

export async function deleteKnowledgeEntry(
  profileId: string,
  entryId: string
): Promise<{ deleted: true; id: string }> {
  const existing = await prisma.assistantKnowledgeEntry.findFirst({
    where: { id: entryId, profileId },
    select: { id: true }
  });
  if (!existing) {
    throw new HttpError(404, 'Knowledge entry not found.', 'KNOWLEDGE_NOT_FOUND');
  }

  await prisma.assistantKnowledgeEntry.delete({ where: { id: entryId } });
  appCache.delPrefix('assistant:');
  return { deleted: true, id: entryId };
}

export async function seedDefaultKnowledgeForProfile(
  profileId: string,
  slug: string,
  options?: { upsertExisting?: boolean }
): Promise<number> {
  const seedList: readonly SeedAssistantKnowledgeEntry[] =
    slug === 'reading-listening'
      ? DEFAULT_READING_LISTENING_KNOWLEDGE_ENTRIES
      : slug === 'writing'
        ? DEFAULT_WRITING_KNOWLEDGE_ENTRIES
        : [];

  if (seedList.length === 0) {
    return 0;
  }

  const existingCount = await prisma.assistantKnowledgeEntry.count({ where: { profileId } });
  if (existingCount > 0 && !options?.upsertExisting) {
    return existingCount;
  }

  await prisma.$transaction(async (tx) => {
    for (const item of seedList) {
      await tx.assistantKnowledgeEntry.upsert({
        where: { profileId_code: { profileId, code: item.code } },
        create: {
          profileId,
          category: item.category,
          code: item.code,
          title: item.title,
          keywords: item.keywords,
          content: item.content,
          isEnabled: true,
          sortOrder: item.sortOrder
        },
        update: {
          category: item.category,
          title: item.title,
          keywords: item.keywords,
          content: item.content,
          sortOrder: item.sortOrder
        }
      });
    }
  }, TX_OPTIONS);

  appCache.delPrefix('assistant:');
  return seedList.length;
}

export interface RetrievedKnowledgeResult {
  contextText: string | null;
  matchedCodes: string[];
}

export async function retrieveAssistantKnowledge(
  profileId: string,
  messages: readonly AssistantChatMessage[]
): Promise<RetrievedKnowledgeResult> {
  let compiledEntries: CompiledKnowledgeEntry[];
  try {
    compiledEntries = await getCompiledEnabledEntriesCached(profileId);
  } catch (err) {
    logger.warn({ err, profileId }, '[AssistantKB] Failed loading knowledge entries; skipping retrieval');
    return { contextText: null, matchedCodes: [] };
  }

  if (compiledEntries.length === 0) {
    return { contextText: null, matchedCodes: [] };
  }

  const latestUserMsg = messages[messages.length - 1]?.content ?? '';
  const historyMsgs = messages.slice(Math.max(0, messages.length - 5), messages.length - 1);
  const latestText = normalizeText(latestUserMsg);
  const historyText = normalizeText(historyMsgs.map((m) => m.content).join(' \n '));
  const combinedText = `${historyText} ${latestText}`.trim();

  const sessions = detectSessions(latestText, historyText);
  const skillLatest = detectSkillIntent(latestText);
  const skillCombined = detectSkillIntent(combinedText);
  const wantsReading = skillLatest.wantsReading || (!skillLatest.wantsListening && skillCombined.wantsReading);
  const wantsListening =
    skillLatest.wantsListening || (!skillLatest.wantsReading && skillCombined.wantsListening);
  const mentionsInference =
    /\b(infer|inference|own words|emol|asfs|emlo|eml|elmo|eaml|emoal|bold word|synonym|mean(?:s|ing)?)\b/i.test(
      combinedText
    );
  const mentionsEmolSet =
    /\b(?:emol|practice\s*set|external\s*reading|worksheet)\b/i.test(latestText) ||
    /\b(?:set|worksheet)\s*0?(?:[1-9]|1[0-3])\b/i.test(latestText);
  const looksLikeWritingGrammarCheck =
    /\b(is this|check my|fix my|grammatically|punctuation|comma|semicolon|apostrophe|tense|correct or wrong|what'?s wrong with)\b/i.test(
      latestText
    ) || /"[^"]{15,}"/.test(latestUserMsg);

  const scored = compiledEntries
    .map((compiled) => {
      const { entry, isWritingEntry, codeRegex, entrySessionCodeLower, keywordsLowerSet, titleRegex, compiledKeywords } = compiled;
      let score = 0;

      // 1. Direct entry code match (e.g. R-Jun22, L-Nov25, W-PILAR, INF-EMOL-SETS)
      if (codeRegex) {
        if (codeRegex.test(latestText)) {
          score += 220;
        } else if (codeRegex.test(historyText)) {
          score += 120;
        }
      }

      // 2. Exam session matching
      if (sessions.length > 0 && !isWritingEntry) {
        const matchedSession = sessions.find((s) => {
          const shortLower = s.shortCode.toLowerCase();
          return shortLower === entrySessionCodeLower || keywordsLowerSet.has(shortLower);
        });

        if (matchedSession) {
          const base = matchedSession.fromLatest ? 120 : 75;
          if (entry.category === 'reading_session') {
            if (wantsReading && !wantsListening) score += base + 60;
            else if (wantsListening && !wantsReading) score += 0;
            else score += base;
          } else if (entry.category === 'listening_session') {
            if (wantsListening && !wantsReading) score += base + 60;
            else if (wantsReading && !wantsListening) score += 0;
            else score += base;
          } else if (entry.category === 'inference_bank') {
            if (!wantsListening || wantsReading || mentionsInference) {
              score += base - 15;
            }
          } else {
            score += base;
          }
        }
      }

      // 3. Explicit EMOL practice set trigger
      if (entry.code === 'INF-EMOL-SETS' && mentionsEmolSet) {
        score += 175;
      }

      // 3b. Writing sentence-check / punctuation heuristic for W-GRAMMAR
      if (entry.code === 'W-GRAMMAR' && looksLikeWritingGrammarCheck) {
        score += 80;
      }

      // 4. Title phrase match (strip bracket code)
      if (titleRegex && titleRegex.test(latestText)) {
        score += 90;
      }

      // 5. Tested words / text titles / topic keywords matching (precompiled RegExp)
      for (const { isMultiWord, regex } of compiledKeywords) {
        if (regex.test(latestText)) {
          score += isMultiWord ? 95 : 55;
        } else if ((isMultiWord || isWritingEntry) && regex.test(historyText)) {
          score += isMultiWord ? 35 : 25;
        }
      }

      return { entry, score };
    })
    .filter((item) => item.score >= 50)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return { contextText: null, matchedCodes: [] };
  }

  const MAX_ENTRIES = 3;
  const MAX_CHARS = 42_000;
  const ENTRY_HEADER_OVERHEAD = 120;
  const selected: Array<{ entry: AssistantKnowledgeEntry; content: string }> = [];
  let usedChars = 0;

  for (const item of scored) {
    if (selected.length >= MAX_ENTRIES) break;
    const remainingBudget = MAX_CHARS - usedChars - ENTRY_HEADER_OVERHEAD;
    if (remainingBudget <= 0) break;

    if (item.entry.content.length <= remainingBudget) {
      selected.push({ entry: item.entry, content: item.entry.content });
      usedChars += item.entry.content.length + ENTRY_HEADER_OVERHEAD;
    } else if (selected.length === 0) {
      const truncateNotice = '\n[...truncated to fit context budget]';
      const maxBody = Math.max(0, remainingBudget - truncateNotice.length);
      const clampedContent = `${item.entry.content.slice(0, maxBody).trimEnd()}${truncateNotice}`;
      selected.push({ entry: item.entry, content: clampedContent });
      usedChars = MAX_CHARS;
      break;
    }
  }

  const sections = selected.map(
    ({ entry, content }) => `### ${entry.title} [${entry.code}]\n${content}`
  );

  const contextText = [
    '[VERIFIED REFERENCE BANK — MATCHED FOR THIS QUESTION]',
    'Use the following verified official reference data to ground your answer with 100% accuracy. Follow all Socratic teaching rules from your core instructions (guide the student first rather than dumping raw answer keys unless they already attempted the question).',
    '',
    ...sections
  ].join('\n');

  return {
    contextText,
    matchedCodes: selected.map((s) => s.entry.code)
  };
}
