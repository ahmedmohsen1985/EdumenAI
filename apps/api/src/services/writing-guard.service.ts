import type {
  TemplateConfig,
  WritingExerciseKind,
  WritingMismatchWarning
} from '@edumenai/shared';

export type { WritingExerciseKind, WritingMismatchWarning };

export const WRITING_KIND_LABELS: Record<WritingExerciseKind, string> = {
  EX1_PHOTO: 'Exercise 1 — Photo Description (9 marks)',
  EX2_SHORT: 'Exercise 2 — Short Writing (12 marks)',
  EX3_INFORMAL: 'Exercise 3 — Informal Writing (16 marks)',
  EX3_REPORT: 'Exercise 3 — Report Writing (16 marks)',
  EX4_ARTICLE: 'Exercise 4 — Article / Extended Writing (23 marks)',
  UNKNOWN: 'Writing Exercise'
};

export interface InferWritingKindInput {
  code?: string | null;
  title?: string | null;
  skill?: string | null;
  totalMarks?: number | null;
  templateSchema?: TemplateConfig | null;
}

export function inferExpectedWritingKind(exercise: InferWritingKindInput): WritingExerciseKind {
  if (exercise.skill && exercise.skill !== 'WRITING') {
    return 'UNKNOWN';
  }

  const label = `${exercise.code ?? ''} ${exercise.title ?? ''}`.toLowerCase();
  const hasMediaUpload = Boolean(
    exercise.templateSchema?.blocks?.some((block) => block.type === 'media_upload')
  );
  const totalMarks =
    typeof exercise.totalMarks === 'number' && Number.isFinite(exercise.totalMarks)
      ? Math.round(exercise.totalMarks)
      : null;

  const mentionsReport = /\breport\b/.test(label);
  const mentionsEx1 = /\bex(?:ercise)?[\s_-]*1\b/.test(label);
  const mentionsEx2 = /\bex(?:ercise)?[\s_-]*2\b/.test(label);
  const mentionsEx3 = /\bex(?:ercise)?[\s_-]*3\b/.test(label);
  const mentionsEx4 = /\bex(?:ercise)?[\s_-]*4\b/.test(label);

  if (mentionsReport && (mentionsEx3 || totalMarks === 16 || !mentionsEx4)) {
    return 'EX3_REPORT';
  }

  if (
    mentionsEx1 ||
    /\b(?:photo|photograph|picture)\s+description\b/.test(label) ||
    /\bdescribe\s+(?:a|the)\s+photo\b/.test(label) ||
    (hasMediaUpload && (totalMarks === null || totalMarks === 9))
  ) {
    return 'EX1_PHOTO';
  }

  if (mentionsEx2 || /\bshort\s+writing\b/.test(label)) {
    return 'EX2_SHORT';
  }

  if (mentionsEx3 || /\binformal\s+(?:writing|email|letter|blog)\b/.test(label)) {
    return mentionsReport ? 'EX3_REPORT' : 'EX3_INFORMAL';
  }

  if (
    mentionsEx4 ||
    /\barticle\b/.test(label) ||
    /\bextended\s+writing\b/.test(label) ||
    /\bpersuasive\b/.test(label)
  ) {
    return 'EX4_ARTICLE';
  }

  if (totalMarks === 9 || hasMediaUpload) return 'EX1_PHOTO';
  if (totalMarks === 12) return 'EX2_SHORT';
  if (totalMarks === 16) return mentionsReport ? 'EX3_REPORT' : 'EX3_INFORMAL';
  if (totalMarks === 23) return 'EX4_ARTICLE';

  return 'UNKNOWN';
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
}

function uniqueMatches<T>(values: T[]): T | null {
  const set = new Set(values);
  if (set.size !== 1) return null;
  return values[0] ?? null;
}

function buildWarning(
  expectedKind: WritingExerciseKind,
  detectedKind: WritingExerciseKind,
  source: 'task' | 'response',
  reason: string
): WritingMismatchWarning {
  return {
    expectedKind,
    expectedLabel: WRITING_KIND_LABELS[expectedKind],
    detectedKind,
    detectedLabel: WRITING_KIND_LABELS[detectedKind],
    source,
    reason
  };
}

function detectTaskMismatch(
  expectedKind: WritingExerciseKind,
  text: string
): WritingMismatchWarning | null {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (normalized.length < 15) return null;

  // 1. Explicit Exercise number (only trust if a single unique exercise number appears)
  const exNums: number[] = [];
  for (const m of normalized.matchAll(/\bexercise\s*([1-4])\b/gi)) {
    const n = Number.parseInt(m[1] ?? '', 10);
    if (n >= 1 && n <= 4) exNums.push(n);
  }
  const uniqueExNum = uniqueMatches(exNums);

  // 2. Explicit mark totals (Oxford AQA 9280/W: 9, 12, 16, 23)
  const markTotals: number[] = [];
  for (const m of normalized.matchAll(/(?:\[\s*|\b)(9|12|16|23)\s*marks?(?:\s*\]|\b)/gi)) {
    const n = Number.parseInt(m[1] ?? '', 10);
    if (n === 9 || n === 12 || n === 16 || n === 23) markTotals.push(n);
  }
  const uniqueMarks = uniqueMatches(markTotals);

  // 3. Explicit target word ranges
  const wordRangeKinds: number[] = [];
  if (/\b30\s*(?:-|–|—|to)\s*50\s*words?\b/i.test(normalized)) wordRangeKinds.push(1);
  if (/\b50\s*(?:-|–|—|to)\s*70\s*words?\b/i.test(normalized)) wordRangeKinds.push(2);
  if (/\b70\s*(?:-|–|—|to)\s*90\s*words?\b/i.test(normalized)) wordRangeKinds.push(3);
  if (/\b100\s*(?:-|–|—|to)\s*150\s*words?\b/i.test(normalized)) wordRangeKinds.push(4);
  const uniqueWordRange = uniqueMatches(wordRangeKinds);

  // 4. Genre and bullet-structure cues
  const isPhotoCue =
    /\b(?:describe\s+(?:the|this)\s+(?:photo|photograph|picture)|what\s+is\s+in\s+the\s+(?:photo|photograph|picture)|look\s+at\s+the\s+(?:photo|photograph|picture))\b/i.test(
      normalized
    );
  const isReportCue =
    /\b(?:write\s+a\s+report|your\s+report|this\s+report|formal\s+report|include\s+(?:suitable\s+)?headings)\b/i.test(
      normalized
    );
  const isInformalGenreCue =
    /\b(?:write\s+(?:a\s+blog(?:\s+post)?|a\s+diary(?:\s+entry)?|a\s+review|an\s+informal\s+(?:email|e-mail|letter))|blog\s+post|diary\s+entry)\b/i.test(
      normalized
    );
  const isShortMessageCue =
    /\b(?:write\s+(?:an?\s+)?(?:email|e-mail|letter|message|note|postcard)|reply\s+to\s+(?:your\s+)?(?:friend|penfriend|pen\s+friend)|email\s+to\s+(?:your\s+)?friend|letter\s+to\s+(?:your\s+)?friend)\b/i.test(
      normalized
    );
  const isArticleCue =
    /\b(?:write\s+an\s+article|your\s+article|school\s+magazine|local\s+newspaper|persuade|argue\s+(?:for|against)|give\s+your\s+views|do\s+you\s+agree|to\s+what\s+extent)\b/i.test(
      normalized
    );

  const bulletLines = normalized
    .split('\n')
    .filter((line) => /^\s*(?:[-*•▪▫●○—]|\d+[.)])\s+\S/.test(line));
  const bulletCount = bulletLines.length;

  const resolveEx3Variant = (): WritingExerciseKind | null => {
    if (isReportCue) return 'EX3_REPORT';
    if (isInformalGenreCue || isShortMessageCue) return 'EX3_INFORMAL';
    // No explicit genre cue: if expecting EX3_REPORT or EX3_INFORMAL, avoid false positive between the two
    if (expectedKind === 'EX3_REPORT') return 'EX3_REPORT';
    return 'EX3_INFORMAL';
  };

  let detectedKind: WritingExerciseKind | null = null;
  let signalDetail = '';

  if (uniqueExNum !== null) {
    if (uniqueExNum === 1) {
      detectedKind = 'EX1_PHOTO';
      signalDetail = 'the task states Exercise 1';
    } else if (uniqueExNum === 2) {
      detectedKind = 'EX2_SHORT';
      signalDetail = 'the task states Exercise 2';
    } else if (uniqueExNum === 3) {
      detectedKind = resolveEx3Variant();
      signalDetail = isReportCue
        ? 'the task states Exercise 3 and asks to write a report'
        : 'the task states Exercise 3';
    } else if (uniqueExNum === 4) {
      detectedKind = 'EX4_ARTICLE';
      signalDetail = 'the task states Exercise 4';
    }
  } else if (uniqueMarks !== null) {
    if (uniqueMarks === 9) {
      detectedKind = 'EX1_PHOTO';
      signalDetail = 'the task is worth 9 marks';
    } else if (uniqueMarks === 12) {
      detectedKind = 'EX2_SHORT';
      signalDetail = 'the task is worth 12 marks';
    } else if (uniqueMarks === 16) {
      detectedKind = resolveEx3Variant();
      signalDetail = isReportCue
        ? 'the task is worth 16 marks and asks to write a report'
        : 'the task is worth 16 marks';
    } else if (uniqueMarks === 23) {
      detectedKind = 'EX4_ARTICLE';
      signalDetail = 'the task is worth 23 marks';
    }
  } else if (uniqueWordRange !== null) {
    if (uniqueWordRange === 1) {
      detectedKind = 'EX1_PHOTO';
      signalDetail = 'the task specifies 30–50 words';
    } else if (uniqueWordRange === 2) {
      detectedKind = 'EX2_SHORT';
      signalDetail = 'the task specifies 50–70 words';
    } else if (uniqueWordRange === 3) {
      detectedKind = resolveEx3Variant();
      signalDetail = isReportCue
        ? 'the task specifies 70–90 words and asks to write a report'
        : 'the task specifies 70–90 words';
    } else if (uniqueWordRange === 4) {
      detectedKind = 'EX4_ARTICLE';
      signalDetail = 'the task specifies 100–150 words';
    }
  } else {
    // Pure structural / genre fallback (high-confidence cues only)
    if (isPhotoCue) {
      detectedKind = 'EX1_PHOTO';
      signalDetail = 'the task asks to describe a photo/picture';
    } else if (isReportCue) {
      detectedKind = 'EX3_REPORT';
      signalDetail = 'the task asks to write a report';
    } else if (isArticleCue && bulletCount <= 2) {
      detectedKind = 'EX4_ARTICLE';
      signalDetail = 'the task asks for an article/persuasive piece';
    } else if (bulletCount === 3 && isShortMessageCue && !isArticleCue) {
      detectedKind = 'EX2_SHORT';
      signalDetail = 'the task has 3 bullet points for a short letter/email/message';
    } else if (bulletCount === 4 && (isInformalGenreCue || isShortMessageCue)) {
      detectedKind = 'EX3_INFORMAL';
      signalDetail = 'the task has 4 bullet points for informal writing';
    }
  }

  if (!detectedKind || detectedKind === expectedKind) {
    return null;
  }

  // Extra guard: if expected is EX3_REPORT and detected is EX3_INFORMAL without explicit informal cues, skip
  if (
    expectedKind === 'EX3_REPORT' &&
    detectedKind === 'EX3_INFORMAL' &&
    !isInformalGenreCue &&
    !isShortMessageCue
  ) {
    return null;
  }

  return buildWarning(
    expectedKind,
    detectedKind,
    'task',
    `The uploaded task question appears to be ${WRITING_KIND_LABELS[detectedKind]} (${signalDetail}), but this page is set up for ${WRITING_KIND_LABELS[expectedKind]}.`
  );
}

function detectResponseMismatch(
  expectedKind: WritingExerciseKind,
  text: string
): WritingMismatchWarning | null {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  const words = countWords(normalized);
  if (words < 12) return null;

  const lines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const headLines = lines.slice(0, 2);
  const tailLines = lines.slice(-3);

  // Salutation / sign-off (letter or email)
  const hasSalutation =
    headLines.some((line) => /^(?:dear|hi|hello|hey)\s+[a-z][a-z\s.'-]{0,35}[,!:]*$/i.test(line)) ||
    /^\s*(?:dear|hi|hello)\s+[a-z][a-z.'-]{1,25}(?:\s+[a-z.'-]{1,25})?\s*[,!]/i.test(normalized);

  const hasSignOff =
    tailLines.some((line) =>
      /^(?:yours\s+(?:sincerely|faithfully|truly)|best\s+(?:wishes|regards)|kind\s+regards|warm\s+regards|see\s+you\s+soon|write\s+back\s+soon|take\s+care|lots\s+of\s+love|love|all\s+the\s+best|bye(?:\s+for\s+now)?)[,!\s]*$/i.test(
        line
      )
    ) ||
    /\b(?:yours\s+(?:sincerely|faithfully)|best\s+wishes|kind\s+regards|see\s+you\s+soon|write\s+back\s+soon)\b/i.test(
      tailLines.join(' ')
    );

  const hasPersonalLetterBody =
    /\b(?:how\s+are\s+you|hope\s+you(?:'re|\s+are)\s+(?:well|doing\s+well|fine)|thanks\s+for\s+your\s+(?:email|letter)|sorry\s+i\s+haven'?t\s+written)\b/i.test(
      normalized
    );

  // Formal report cues
  const hasExplicitReportPhrase =
    /\b(?:the\s+(?:aim|purpose)\s+of\s+this\s+report\s+is|this\s+report\s+(?:aims|examines|outlines|describes|presents|looks\s+at)|report\s+on\s+[a-z]|to\s+conclude,\s+this\s+report)\b/i.test(
      normalized
    );
  const reportHeadingLines = lines.filter((line) =>
    /^(?:introduction|background|current\s+situation|findings|problems|advantages|disadvantages|suggestions|recommendations|solutions|conclusion):?$/i.test(
      line
    )
  );
  const looksLikeReport = hasExplicitReportPhrase || reportHeadingLines.length >= 2;

  // Photo description cues
  const hasStrongPhotoOpener =
    /\b(?:in\s+(?:this|the)\s+(?:photo|photograph|picture)|(?:this|the)\s+(?:photo|photograph|picture)\s+shows)\b/i.test(
      normalized
    );
  const hasVisualSpatialCue =
    /\b(?:i\s+can\s+see|there\s+(?:is|are)|foreground|background|on\s+the\s+left|on\s+the\s+right|in\s+the\s+middle|in\s+the\s+cent(?:re|er)|wearing\s+a|holding\s+a|smiling\s+at)\b/i.test(
      normalized
    );
  const looksLikePhotoDescription =
    hasStrongPhotoOpener && hasVisualSpatialCue && !hasSalutation && !looksLikeReport;

  // Argumentative essay / article cues (primarily for detecting wrong upload in EX1_PHOTO)
  const hasAnyPhotoCue =
    /\b(?:photo|photograph|picture|foreground|background|i\s+can\s+see|on\s+the\s+left|on\s+the\s+right)\b/i.test(
      normalized
    );
  let argumentDiscourseGroups = 0;
  if (/\b(?:firstly|first\s+of\s+all|to\s+begin\s+with)\b/i.test(normalized)) {
    argumentDiscourseGroups += 1;
  }
  if (/\b(?:secondly|furthermore|moreover|in\s+addition|on\s+the\s+other\s+hand|however)\b/i.test(normalized)) {
    argumentDiscourseGroups += 1;
  }
  if (/\b(?:in\s+conclusion|to\s+conclude|to\s+sum\s+up|overall,\s+i\s+believe)\b/i.test(normalized)) {
    argumentDiscourseGroups += 1;
  }
  const looksLikeArgumentativeArticle =
    words > 120 &&
    !hasAnyPhotoCue &&
    (argumentDiscourseGroups >= 2 || (paragraphs.length >= 3 && argumentDiscourseGroups >= 1));

  if (expectedKind === 'EX1_PHOTO') {
    if (looksLikeReport) {
      return buildWarning(
        expectedKind,
        'EX3_REPORT',
        'response',
        'This student response reads like a formal report rather than a Photo Description (Exercise 1). Please check that you uploaded the right handwriting or opened the right exercise.'
      );
    }
    if ((hasSalutation || hasSignOff) && !hasStrongPhotoOpener) {
      const detected: WritingExerciseKind = words >= 75 ? 'EX3_INFORMAL' : 'EX2_SHORT';
      return buildWarning(
        expectedKind,
        detected,
        'response',
        'This student response contains a letter/email greeting or sign-off rather than a Photo Description (Exercise 1). Please check that you uploaded the right handwriting or opened the right exercise.'
      );
    }
    if (looksLikeArgumentativeArticle) {
      return buildWarning(
        expectedKind,
        'EX4_ARTICLE',
        'response',
        `This student response looks like a multi-paragraph essay or article (${words} words with no photo description cues) rather than a Photo Description (Exercise 1).`
      );
    }
    return null;
  }

  if (expectedKind === 'EX3_REPORT') {
    if (looksLikePhotoDescription) {
      return buildWarning(
        expectedKind,
        'EX1_PHOTO',
        'response',
        'This student response looks like a Photo Description (Exercise 1) rather than a formal Report (Exercise 3).'
      );
    }
    if (hasSalutation && (hasSignOff || hasPersonalLetterBody) && !looksLikeReport) {
      const detected: WritingExerciseKind = words <= 65 ? 'EX2_SHORT' : 'EX3_INFORMAL';
      return buildWarning(
        expectedKind,
        detected,
        'response',
        'This student response is formatted as a personal letter or email rather than a formal Report (Exercise 3).'
      );
    }
    return null;
  }

  // EX2_SHORT | EX3_INFORMAL | EX4_ARTICLE
  if (looksLikePhotoDescription) {
    return buildWarning(
      expectedKind,
      'EX1_PHOTO',
      'response',
      `This student response looks like a Photo Description (Exercise 1) rather than ${WRITING_KIND_LABELS[expectedKind]}.`
    );
  }

  if (hasExplicitReportPhrase) {
    return buildWarning(
      expectedKind,
      'EX3_REPORT',
      'response',
      `This student response reads like a formal Report (Exercise 3) rather than ${WRITING_KIND_LABELS[expectedKind]}.`
    );
  }

  return null;
}

export function detectWritingMismatch(params: {
  expectedKind: WritingExerciseKind;
  source: 'task' | 'response';
  text: string;
}): WritingMismatchWarning | null {
  const { expectedKind, source, text } = params;
  if (expectedKind === 'UNKNOWN' || !text || !text.trim()) {
    return null;
  }

  return source === 'task'
    ? detectTaskMismatch(expectedKind, text)
    : detectResponseMismatch(expectedKind, text);
}
