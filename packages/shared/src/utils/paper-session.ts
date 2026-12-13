export type ParsedPaperSession =
  | { kind: 'exact'; month: string; year: string; token: string }
  | { kind: 'month_only'; month: string }
  | { kind: 'specimen' };

export type PaperSessionMatchResult =
  | 'exact_match'
  | 'month_only_match'
  | 'mismatch'
  | 'unreadable';

const MONTH_CANONICAL_MAP: Record<string, string> = {
  JAN: 'JAN',
  JANUARY: 'JAN',
  FEB: 'FEB',
  FEBRUARY: 'FEB',
  MAR: 'MAR',
  MARCH: 'MAR',
  APR: 'APR',
  APRIL: 'APR',
  MAY: 'MAY',
  JUN: 'JUN',
  JUNE: 'JUN',
  JUL: 'JUL',
  JULY: 'JUL',
  AUG: 'AUG',
  AUGUST: 'AUG',
  SEP: 'SEP',
  SEPT: 'SEP',
  SEPTEMBER: 'SEP',
  OCT: 'OCT',
  OCTOBER: 'OCT',
  NOV: 'NOV',
  NOVEMBER: 'NOV',
  DEC: 'DEC',
  DECEMBER: 'DEC'
};

const MONTH_PATTERN =
  'JANUARY|JAN|FEBRUARY|FEB|MARCH|MAR|APRIL|APR|MAY|JUNE|JUN|JULY|JUL|AUGUST|AUG|SEPTEMBER|SEPT|SEP|OCTOBER|OCT|NOVEMBER|NOV|DECEMBER|DEC';

const MONTH_THEN_YEAR_RE = new RegExp(
  `(?:^|[^A-Z])(${MONTH_PATTERN})[\\s\\-_\\/,]*(?:20(\\d{2})|(\\d{2})(?![0-9]))`,
  'i'
);

const YEAR_THEN_MONTH_RE = new RegExp(
  `(?:^|[^0-9])20(\\d{2})[\\s\\-_\\/,]*(${MONTH_PATTERN})(?=$|[^A-Z])`,
  'i'
);

const SPECIMEN_RE = /(?:^|[^A-Z])(?:SPECIMEN|SAMPLE)(?=$|[^A-Z])/i;

const MONTH_ONLY_RE = new RegExp(
  `(?:^|[^A-Z])(${MONTH_PATTERN})(?=$|[^A-Z])`,
  'i'
);

export function normalizePaperCode(raw: string | null | undefined): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function extractPaperSkillFromCode(
  rawCode: string | null | undefined
): 'WRITING' | 'READING' | 'LISTENING' | null {
  const norm = normalizePaperCode(rawCode);
  if (!norm) return null;
  const match = norm.match(/9280([WRL])/);
  if (!match) return null;
  if (match[1] === 'W') return 'WRITING';
  if (match[1] === 'R') return 'READING';
  if (match[1] === 'L') return 'LISTENING';
  return null;
}

function toCanonicalMonth(rawMonth: string): string | null {
  return MONTH_CANONICAL_MAP[rawMonth.toUpperCase()] ?? null;
}

function sanitizeForYearExtraction(candidate: string): string {
  // Neutralize the 9280 syllabus code so "92" is never misread as a 2-digit year
  // and compact codes like "Jun269280R" expose "26" cleanly as a 2-digit year.
  return candidate.toUpperCase().replace(/9280/g, ' ');
}

function matchExactMonthYear(candidate: string): ParsedPaperSession | null {
  const cleaned = sanitizeForYearExtraction(candidate);

  const monthFirst = cleaned.match(MONTH_THEN_YEAR_RE);
  if (monthFirst) {
    const month = toCanonicalMonth(monthFirst[1]);
    const year = monthFirst[2] ?? monthFirst[3];
    if (month && year) {
      return { kind: 'exact', month, year, token: `${month}${year}` };
    }
  }

  const yearFirst = cleaned.match(YEAR_THEN_MONTH_RE);
  if (yearFirst) {
    const year = yearFirst[1];
    const month = toCanonicalMonth(yearFirst[2]);
    if (month && year) {
      return { kind: 'exact', month, year, token: `${month}${year}` };
    }
  }

  return null;
}

export function parsePaperSession(
  rawCode: string | null | undefined,
  examSession?: string | null,
  title?: string | null
): ParsedPaperSession | null {
  const candidates = [rawCode, examSession, title]
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter((value) => value.length > 0);

  if (candidates.length === 0) return null;

  for (const candidate of candidates) {
    const exact = matchExactMonthYear(candidate);
    if (exact) return exact;
  }

  for (const candidate of candidates) {
    if (SPECIMEN_RE.test(candidate.toUpperCase())) {
      return { kind: 'specimen' };
    }
  }

  for (const candidate of candidates) {
    const cleaned = sanitizeForYearExtraction(candidate);
    const monthOnly = cleaned.match(MONTH_ONLY_RE);
    if (monthOnly) {
      const month = toCanonicalMonth(monthOnly[1]);
      if (month) {
        return { kind: 'month_only', month };
      }
    }
  }

  return null;
}

export function comparePaperSessionToMarkScheme(
  detectedPaperCode: string | null | undefined,
  ms: { paperCode: string; examSession?: string | null; title?: string | null }
): PaperSessionMatchResult {
  const det = parsePaperSession(detectedPaperCode);
  const msSession = parsePaperSession(ms.paperCode, ms.examSession, ms.title);

  if (!det || !msSession) {
    const detNorm = normalizePaperCode(detectedPaperCode);
    const msNorm = normalizePaperCode(ms.paperCode);
    if (detNorm && msNorm && detNorm === msNorm) {
      return 'exact_match';
    }
    return 'unreadable';
  }

  if (det.kind === 'specimen' && msSession.kind === 'specimen') {
    return 'exact_match';
  }
  if (det.kind === 'specimen' || msSession.kind === 'specimen') {
    return 'mismatch';
  }

  if (det.kind === 'exact' && msSession.kind === 'exact') {
    return det.token === msSession.token ? 'exact_match' : 'mismatch';
  }

  return det.month === msSession.month ? 'month_only_match' : 'mismatch';
}
