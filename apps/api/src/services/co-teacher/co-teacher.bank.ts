import { appCache } from '../../lib/cache.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';

export const CO_TEACHER_EXTRACTS_CACHE_KEY = 'co-teacher:extracts:active';

const TOPIC_MAP: Record<string, readonly string[]> = {
  technology: [
    'phone', 'mobile', 'tablet', 'computer', 'laptop', 'app', 'apps',
    'social media', 'internet', 'online', 'screen', 'streaming', 'device', 'game', 'website'
  ],
  music: ['music', 'song', 'band', 'concert', 'guitar', 'playlist', 'album', 'melody', 'singer'],
  'cinema and TV': ['film', 'movie', 'cinema', 'television', 'series', 'actor', 'episode'],
  sport: [
    'football', 'basketball', 'tennis', 'swimming', 'gym', 'match', 'team',
    'coach', 'tournament', 'athlete', 'sport', 'running', 'cycling', 'fitness'
  ],
  'family and friends': ['family', 'friend', 'brother', 'sister', 'parents', 'neighbour', 'cousin'],
  'customs and festivals': ['festival', 'tradition', 'custom', 'celebration', 'celebrate', 'birthday', 'party', 'wedding'],
  'home, town and region': ['town', 'city', 'village', 'neighbourhood', 'community', 'area', 'house', 'apartment', 'local'],
  'charity and volunteering': ['charity', 'volunteer', 'donate', 'fundraising', 'raise money'],
  'healthy living': ['health', 'healthy', 'diet', 'fitness', 'exercise', 'nutrition', 'sleep', 'wellbeing', 'doctor'],
  'the environment': ['environment', 'pollution', 'recycling', 'recycle', 'climate', 'plastic', 'waste', 'renewable', 'nature', 'planet', 'carbon'],
  poverty: ['poverty', 'homeless', 'hunger', 'poor'],
  'travel and tourism': ['travel', 'trip', 'holiday', 'tourist', 'flight', 'airport', 'hotel', 'journey', 'abroad', 'beach', 'destination', 'excursion'],
  'school and studies': ['school', 'college', 'class', 'lesson', 'teacher', 'subject', 'homework', 'exam', 'revision', 'study', 'university', 'education', 'student', 'grade'],
  'jobs and careers': ['job', 'career', 'work', 'employer', 'interview', 'internship', 'profession', 'ambition', 'salary', 'business']
};

const STOP_WORDS = new Set(
  'the a an and or but of to in on for with your you my is are was were be been it this that they them their we our as at by from about into over more most also can will would should could not no do does have has had them then than'.split(
    ' '
  )
);

const COMPILED_TOPIC_PATTERNS: ReadonlyArray<{ topic: string; patterns: RegExp[] }> =
  Object.entries(TOPIC_MAP).map(([topic, keywords]) => ({
    topic,
    patterns: keywords.map(
      (k) => new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
    )
  }));

function detectTopics(text: string): string[] {
  const source = text || '';
  const found: string[] = [];
  for (const { topic, patterns } of COMPILED_TOPIC_PATTERNS) {
    if (patterns.some((re) => re.test(source))) {
      found.push(topic);
    }
  }
  return found;
}

interface CachedExtractRow {
  id: string;
  externalKey: string;
  source: string;
  topics: unknown;
  text: string;
}

async function getActiveExtractsCached(): Promise<CachedExtractRow[]> {
  try {
    return await appCache.getOrSet(
      CO_TEACHER_EXTRACTS_CACHE_KEY,
      () =>
        prisma.coTeacherPastPaperExtract.findMany({
          where: { isActive: true },
          select: { id: true, externalKey: true, source: true, topics: true, text: true }
        }),
      5 * 60_000
    );
  } catch (err) {
    logger.warn({ err }, '[CoTeacherBank] Failed loading active extracts; skipping bank');
    return [];
  }
}

function contentWords(text: string): string[] {
  return ((text || '').toLowerCase().match(/[a-z']{4,}/g) || []).filter(
    (w) => !STOP_WORDS.has(w)
  );
}

export interface GroundedExtractsResult {
  block: string;
  newlyOfferedIds: string[];
}

export async function retrieveGroundedExtractsBlock(params: {
  exerciseType: string;
  questionText?: string | null;
  bullets?: string[] | null;
  customExtract?: string | null;
  lastStudentMessage?: string | null;
  alreadyOfferedIds: string[];
}): Promise<GroundedExtractsResult> {
  if (params.exerciseType === 'EX1_PHOTO') {
    return { block: '', newlyOfferedIds: [] };
  }

  const excluded = new Set(params.alreadyOfferedIds);
  const query = [
    params.questionText || '',
    Array.isArray(params.bullets) ? params.bullets.join(' ') : '',
    params.lastStudentMessage || ''
  ].join(' ');

  const qTopics = new Set(detectTopics(query));
  const newlyOfferedIds: string[] = [];
  const all: Array<{ source: string; text: string }> = [];

  if (params.customExtract && params.customExtract.trim()) {
    all.push({
      source: 'a past Oxford AQA paper (added by the teacher)',
      text: params.customExtract.trim()
    });
  }

  if (qTopics.size > 0) {
    const records = await getActiveExtractsCached();

    if (records.length > 0) {
      const qWords = new Set(contentWords(query));
      const scored: Array<{ id: string; source: string; text: string; score: number }> = [];

      for (const rec of records) {
        if (excluded.has(rec.id) || excluded.has(rec.externalKey)) continue;
        const recTopics = Array.isArray(rec.topics)
          ? rec.topics.filter((t): t is string => typeof t === 'string')
          : [];
        let topicHits = 0;
        for (const tp of recTopics) {
          if (qTopics.has(tp)) topicHits++;
        }
        if (topicHits === 0) continue;

        const seen = new Set<string>();
        let overlap = 0;
        for (const w of contentWords(rec.text)) {
          if (qWords.has(w) && !seen.has(w)) {
            overlap++;
            seen.add(w);
          }
        }
        const score = topicHits * 2 + overlap;
        if (score >= 5) {
          scored.push({ id: rec.id, source: rec.source, text: rec.text, score });
        }
      }

      scored.sort((a, b) => b.score - a.score);
      for (const hit of scored.slice(0, 2)) {
        newlyOfferedIds.push(hit.id);
        all.push({ source: hit.source || 'past paper', text: hit.text });
      }
    }
  }

  if (all.length === 0) {
    return { block: '', newlyOfferedIds: [] };
  }

  const block =
    "GROUNDED PAST-PAPER EXTRACTS available to you this turn. These are REAL text from the named Oxford AQA papers. You MAY show at most ONE short sentence from ONE of them to spark the student's ideas, and you MUST name its source in plain words (for example, 'from the June 2020 listening'). Do this ONLY when it genuinely fits what the student is writing, and not more than once every few turns. Never quote more than a sentence, never change the words, and always connect it to the student's own idea. If this list is empty on a later turn, say nothing about past papers. EXTRACTS:\n" +
    all.map((e, i) => `${i + 1}) Source: ${e.source}\n"${e.text}"`).join('\n\n');

  return { block, newlyOfferedIds };
}
