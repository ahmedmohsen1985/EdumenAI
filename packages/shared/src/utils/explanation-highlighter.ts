export type ExplanationSegmentKind = 'rule' | 'wrong' | 'correct';

export interface ExplanationSegment {
  kind: ExplanationSegmentKind;
  text: string;
}

interface QuotedSpan {
  start: number;
  end: number;
  fullText: string;
  innerText: string;
}

const OPEN_BEFORE_RE = /[\s([{:,;\-/—–=]/;
const CLOSE_AFTER_RE = /[\s.,;:!?)\]}\-/—–"”]/;
const WORD_CHAR_RE = /[a-z0-9]/i;

const MISTAKE_CONTEXT_RE =
  /\b(?:(?:do\s+not|don['’]t|never|cannot|can['’]t|should\s+not|shouldn['’]t|must\s+not|mustn['’]t)\s+(?:use|say|write|put|add)|wrote|written|used|using|instead\s+of|rather\s+than|not|remove|delete|drop|omit|wrong|avoid|error|mistake|incorrect|replace|missing|change(?!\s+to\b))\b/gi;

const CORRECT_CONTEXT_RE =
  /\b(?:must\s+be|should\s+be|should\s+read|right\s+word\s+is|correct\s+spelling\s+is|correct\s+form\s+is|plural\s+is|change\s+to|corrected\s+to|becomes|mean|meant|say|use|need|passive|phrase|try|better|with|is)\b/gi;

const FOLLOWING_WRONG_RE =
  /^\s*(?:is\s+(?:wrong|incorrect|misspelled|ungrammatical|unnecessary|redundant|not\s+(?:correct|right|a\s+word|used|needed|natural))|should\s+be|needs\s+to\s+be|cannot\s+be\s+used|can['’]t\s+be\s+used|does\s+not\s+exist|doesn['’]t\s+exist)\b/i;

const FOLLOWING_CORRECT_RE =
  /^\s*is\s+(?:correct|right|better|more\s+natural|the\s+correct|the\s+right)\b/i;

function normalizePhrase(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesPhrase(needle: string, haystack: string): boolean {
  if (!needle || !haystack) return false;
  if (needle === haystack) return true;
  if (needle.length < 2) return false;

  const escaped = escapeRegExp(needle);
  const leftBoundary = WORD_CHAR_RE.test(needle[0] ?? '') ? '(?:^|[^a-z0-9])' : '';
  const rightBoundary = WORD_CHAR_RE.test(needle[needle.length - 1] ?? '')
    ? '(?:$|[^a-z0-9])'
    : '';
  const regex = new RegExp(`${leftBoundary}${escaped}${rightBoundary}`, 'i');
  return regex.test(haystack);
}

function findLastMatchEnd(text: string, pattern: RegExp): number {
  pattern.lastIndex = 0;
  let lastEnd = -1;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    lastEnd = match.index + match[0].length;
    if (match[0].length === 0) {
      pattern.lastIndex += 1;
    }
  }
  return lastEnd;
}

function isOpeningQuoteBoundary(text: string, idx: number): boolean {
  if (idx === 0) return true;
  const prev = text[idx - 1] ?? '';
  return OPEN_BEFORE_RE.test(prev);
}

function isClosingQuoteBoundary(text: string, idx: number): boolean {
  if (idx >= text.length - 1) return true;
  const next = text[idx + 1] ?? '';
  return CLOSE_AFTER_RE.test(next);
}

function findQuotedSpans(text: string): QuotedSpan[] {
  const spans: QuotedSpan[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i] ?? '';
    const isSingleOpen = ch === "'" || ch === '\u2018';
    const isDoubleOpen = ch === '"' || ch === '\u201C';

    if ((isSingleOpen || isDoubleOpen) && isOpeningQuoteBoundary(text, i)) {
      const nextCh = text[i + 1] ?? '';
      if (!nextCh || /\s/.test(nextCh)) {
        i += 1;
        continue;
      }

      let foundClose = -1;
      for (let j = i + 1; j < text.length; j += 1) {
        const cur = text[j] ?? '';
        if (cur === '\n' || cur === '\r') break;

        if (isSingleOpen) {
          // Guard against unclosed apostrophe-prefix like `'s` swallowing a later quoted phrase
          if (
            j > i + 1 &&
            (cur === "'" || cur === '\u2018') &&
            /\s/.test(text[j - 1] ?? '') &&
            j + 1 < text.length &&
            !/\s/.test(text[j + 1] ?? '')
          ) {
            break;
          }
          const isSingleClose = cur === "'" || cur === '\u2019';
          if (
            isSingleClose &&
            !/\s/.test(text[j - 1] ?? '') &&
            isClosingQuoteBoundary(text, j)
          ) {
            foundClose = j;
            break;
          }
        } else {
          const isDoubleClose = cur === '"' || cur === '\u201D';
          if (
            isDoubleClose &&
            !/\s/.test(text[j - 1] ?? '') &&
            isClosingQuoteBoundary(text, j)
          ) {
            foundClose = j;
            break;
          }
        }
      }

      if (foundClose > i + 1) {
        const fullText = text.slice(i, foundClose + 1);
        const innerText = text.slice(i + 1, foundClose);
        if (innerText.trim().length > 0) {
          spans.push({
            start: i,
            end: foundClose + 1,
            fullText,
            innerText
          });
          i = foundClose + 1;
          continue;
        }
      }
    }

    i += 1;
  }

  return spans;
}

function classifyQuotedSpan(params: {
  explanation: string;
  span: QuotedSpan;
  prevSpanEnd: number;
  prevSpanKind: ExplanationSegmentKind | null;
  nextSpanStart: number;
  origNorm: string;
  corrNorm: string;
}): ExplanationSegmentKind {
  const {
    explanation,
    span,
    prevSpanEnd,
    prevSpanKind,
    nextSpanStart,
    origNorm,
    corrNorm
  } = params;

  const innerNorm = normalizePhrase(span.innerText);
  if (!innerNorm) return 'rule';

  // 1. Exact match against original or correction (unique winner)
  const exactOrig = Boolean(origNorm) && innerNorm === origNorm;
  const exactCorr = Boolean(corrNorm) && innerNorm === corrNorm;
  if (exactOrig && !exactCorr) return 'wrong';
  if (exactCorr && !exactOrig) return 'correct';

  // 2. Word-bounded phrase match against original or correction (skip shared unchanged context)
  const inOrig = Boolean(origNorm) && matchesPhrase(innerNorm, origNorm);
  const inCorr = Boolean(corrNorm) && matchesPhrase(innerNorm, corrNorm);
  if (inOrig && !inCorr) return 'wrong';
  if (inCorr && !inOrig) return 'correct';

  // 3. Local preceding context since previous quoted span
  const betweenPrev = explanation.slice(prevSpanEnd, span.start);

  if (prevSpanKind === 'wrong' && /^\s*(?:to|into|->|=>|with)\s*$/i.test(betweenPrev)) {
    return 'correct';
  }
  if (
    (prevSpanKind === 'wrong' || prevSpanKind === 'correct') &&
    /^\s*(?:or|\/|and)\s*$/i.test(betweenPrev)
  ) {
    return prevSpanKind;
  }

  const clauseParts = betweenPrev.split(/[.;!?]/);
  const latestClause = clauseParts[clauseParts.length - 1] ?? betweenPrev;
  const localPrev = latestClause.slice(-36);

  const lastWrongEnd = findLastMatchEnd(localPrev, MISTAKE_CONTEXT_RE);
  const lastCorrectEnd = findLastMatchEnd(localPrev, CORRECT_CONTEXT_RE);

  if (lastWrongEnd > -1 && lastWrongEnd >= lastCorrectEnd) {
    return 'wrong';
  }
  if (lastCorrectEnd > -1 && lastCorrectEnd > lastWrongEnd) {
    return 'correct';
  }

  // 4. Immediate following context fallback (e.g. `'peoples' is incorrect`)
  const afterRaw = explanation.slice(span.end, nextSpanStart);
  const afterClause = (afterRaw.split(/[.;!?,]/)[0] ?? '').slice(0, 32);
  if (FOLLOWING_WRONG_RE.test(afterClause)) {
    return 'wrong';
  }
  if (FOLLOWING_CORRECT_RE.test(afterClause)) {
    return 'correct';
  }

  return 'rule';
}

export function tokenizeExplanation(
  explanation: string,
  original?: string,
  correction?: string
): ExplanationSegment[] {
  const source = String(explanation ?? '');
  if (!source) return [];

  const spans = findQuotedSpans(source);
  if (spans.length === 0) {
    return [{ kind: 'rule', text: source }];
  }

  const origNorm = original ? normalizePhrase(original) : '';
  const corrNorm = correction ? normalizePhrase(correction) : '';

  const segments: ExplanationSegment[] = [];
  const pushSegment = (kind: ExplanationSegmentKind, text: string): void => {
    if (!text) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.kind === kind && kind === 'rule') {
      prev.text += text;
    } else {
      segments.push({ kind, text });
    }
  };

  let cursor = 0;
  let prevSpanEnd = 0;
  let prevSpanKind: ExplanationSegmentKind | null = null;

  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i]!;
    const nextSpanStart = spans[i + 1]?.start ?? source.length;

    if (span.start > cursor) {
      pushSegment('rule', source.slice(cursor, span.start));
    }

    const kind = classifyQuotedSpan({
      explanation: source,
      span,
      prevSpanEnd,
      prevSpanKind,
      nextSpanStart,
      origNorm,
      corrNorm
    });

    pushSegment(kind, span.fullText);

    cursor = span.end;
    prevSpanEnd = span.end;
    prevSpanKind = kind;
  }

  if (cursor < source.length) {
    pushSegment('rule', source.slice(cursor));
  }

  return segments;
}
