import { PDFDocument, PDFFont, rgb, StandardFonts, type RGB } from 'pdf-lib';
import {
  SOW_AI_DETECTION_DISCLAIMER,
  type PdfAudienceRole,
  type PersistedReport,
  type UniversalPaperGradingResult
} from '@edumenai/shared';
import { logger } from '../lib/logger.js';
import { HttpError } from './exercise.service.js';

const MAX_CONCURRENT_PDF_ANNOTATIONS = 2;
const MAX_QUEUED_PDF_ANNOTATIONS = 20;
let activePdfAnnotations = 0;
const pdfAnnotationWaitQueue: Array<() => void> = [];

async function withPdfAnnotationSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activePdfAnnotations >= MAX_CONCURRENT_PDF_ANNOTATIONS) {
    if (pdfAnnotationWaitQueue.length >= MAX_QUEUED_PDF_ANNOTATIONS) {
      throw new HttpError(
        503,
        'PDF renderer is temporarily busy. Please retry your download in a moment.',
        'PDF_RENDERER_BUSY'
      );
    }
    await new Promise<void>((resolve) => {
      pdfAnnotationWaitQueue.push(resolve);
    });
  }
  activePdfAnnotations += 1;
  try {
    return await fn();
  } finally {
    activePdfAnnotations = Math.max(0, activePdfAnnotations - 1);
    const next = pdfAnnotationWaitQueue.shift();
    if (next) next();
  }
}

const ASCII_MAP: Record<string, string> = {
  '\u2192': '->',
  '\u2190': '<-',
  '\u21D2': '=>',
  '\u2794': '->',
  '\u2013': '-',
  '\u2014': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u2026': '...',
  '\u00A0': ' ',
  '\u2022': '-',
  '\u25B6': '>',
  '\u25BC': 'v',
  '\u2713': '-',
  '\u2714': '-',
  '\u2717': '-',
  '\u2718': '-',
  '\u00B7': '|'
};

function pdfLibSafe(text: string | null | undefined): string {
  if (!text) return '';
  let out = String(text);
  for (const [k, v] of Object.entries(ASCII_MAP)) {
    out = out.split(k).join(v);
  }
  return out
    .replace(/[\r\n]+/g, ' ')
    .replace(/[^\x20-\x7E\u00A1-\u00FF]/g, '')
    .trim();
}

function wrapTextLines(
  font: PDFFont,
  text: string,
  fontSize: number,
  maxWidth: number
): string[] {
  const safe = pdfLibSafe(text);
  if (!safe || maxWidth <= 8) return [];
  const words = safe.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = '';
    }

    if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
      current = word;
    } else {
      let chunk = '';
      for (const ch of word) {
        if (font.widthOfTextAtSize(chunk + ch, fontSize) <= maxWidth) {
          chunk += ch;
        } else {
          if (chunk) lines.push(chunk);
          chunk = ch;
        }
      }
      current = chunk;
    }
  }

  if (current) lines.push(current);
  return lines;
}

const GENERIC_WRITING_WRAPPERS =
  /^(?:extended\s+structured\s+writing|structured\s+writing|descriptive\s+writing|transactional\s+writing|functional\s+writing|persuasive\s+writing|discursive\s+writing|argumentative\s+writing|creative\s+writing|writing\s+task\s*\d*)$/i;

/**
 * Simplifies legacy verbose topic strings into direct 1-3 word task/skill labels
 * with NO parenthetical topic subtitles.
 */
function cleanTopicLabel(raw: string | null | undefined): string {
  const safe = pdfLibSafe(raw);
  if (!safe) return 'Task';

  const parenMatch = /^([^(]+?)\s*\(([^)]+)\)\s*$/.exec(safe);
  if (parenMatch) {
    const outer = parenMatch[1]!.trim();
    const inner = parenMatch[2]!.trim();
    if (GENERIC_WRITING_WRAPPERS.test(outer) && inner) {
      const primaryInner = inner
        .split(/[:–—-]/)[0]!
        .replace(/\s+(?:to|about|on|for)\s+.+$/i, '')
        .trim();
      if (primaryInner) {
        return primaryInner.length > 34 ? primaryInner.slice(0, 34).trim() : primaryInner;
      }
    }
    if (outer) {
      return outer.length > 34 ? outer.slice(0, 34).trim() : outer;
    }
  }

  const stripped = safe.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  if (!stripped) return safe.slice(0, 34).trim();
  return stripped.length > 34 ? stripped.slice(0, 34).trim() : stripped;
}

function formatCompactLevel(level: string | null | undefined): string {
  const safe = pdfLibSafe(level);
  if (!safe) return '';
  const lvlMatch = /^Level\s+(\d+)$/i.exec(safe);
  if (lvlMatch) return `L${lvlMatch[1]}`;
  const bandMatch = /^Band\s+(\d+)$/i.exec(safe);
  if (bandMatch) return `B${bandMatch[1]}`;
  return safe;
}

const ABBREV_SENTINEL = '\uE000';

function splitIntoSentences(text: string): string[] {
  const cleaned = pdfLibSafe(text);
  if (!cleaned) return [];

  const protectedText = cleaned
    .replace(/\b(e\.g|i\.e|etc|Mr|Mrs|Ms|Dr|Prof|vs|No|pp|p|Fig|St)\./gi, `$1${ABBREV_SENTINEL}`)
    .replace(/(\d)\.(\d)/g, `$1${ABBREV_SENTINEL}$2`);

  const parts = protectedText
    .split(/(?<=[.!?]["']?)\s+(?=[A-Z0-9"'(])/)
    .map((s) => s.split(ABBREV_SENTINEL).join('.').trim())
    .filter((s) => s.length > 1);

  return parts;
}

interface StructuredExaminerNote {
  contentPoints: string[];
  languagePoints: string[];
  nextStepPoints: string[];
  generalPoints: string[];
}

const NEXT_STEP_LEAD_RE =
  /^(?:To move up|To reach the next|To improve|To push|To gain|The (?:two |main |key )?biggest upgrade|Next step|Focus on|Try to)\b/i;

const BARE_LEVEL_ONLY_RE =
  /^(?:(?:Content|Language)\s*:?\s*)?(?:is\s+)?(?:Level\s*\d+(?:\s*\(\d+\/\d+\))?|\d+\/\d+(?:\s*\(Level\s*\d+\))?)\.?$/i;

function parseStructuredExaminerNote(note: string | null | undefined): StructuredExaminerNote {
  const result: StructuredExaminerNote = {
    contentPoints: [],
    languagePoints: [],
    nextStepPoints: [],
    generalPoints: []
  };
  const safe = pdfLibSafe(note);
  if (!safe) return result;

  const sectionRe =
    /(?:^|\s)(Content(?:\s+is\s+Level|\s*\(|\s+\d+\/\d+|\s*:)|Language(?:\s+is\s+Level|\s*\(|\s+\d+\/\d+|\s*:))/gi;

  interface RawChunk {
    kind: 'content' | 'language' | 'general';
    text: string;
  }

  const matches: Array<{ index: number; kind: 'content' | 'language'; rawPrefix: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = sectionRe.exec(safe)) !== null) {
    const token = m[1]!;
    const offset = m.index + (m[0].length - token.length);
    matches.push({
      index: offset,
      kind: /^content/i.test(token) ? 'content' : 'language',
      rawPrefix: token
    });
  }

  const chunks: RawChunk[] = [];
  if (matches.length === 0) {
    chunks.push({ kind: 'general', text: safe });
  } else {
    const leading = safe.slice(0, matches[0]!.index).trim();
    if (leading) {
      chunks.push({ kind: 'general', text: leading });
    }
    for (let i = 0; i < matches.length; i++) {
      const start = matches[i]!.index;
      const end = i + 1 < matches.length ? matches[i + 1]!.index : safe.length;
      const body = safe.slice(start, end).trim();
      if (body) {
        chunks.push({ kind: matches[i]!.kind, text: body });
      }
    }
  }

  for (const chunk of chunks) {
    const strippedLead =
      chunk.kind === 'content'
        ? chunk.text.replace(/^Content(?:\s*\([^)]+\))?(?:\s+\d+\/\d+)?\s*:\s*/i, '').trim()
        : chunk.kind === 'language'
          ? chunk.text.replace(/^Language(?:\s*\([^)]+\))?(?:\s+\d+\/\d+)?\s*:\s*/i, '').trim()
          : chunk.text;

    const rawSentences = splitIntoSentences(strippedLead);
    const filtered =
      rawSentences.length > 1
        ? rawSentences.filter((s, idx) => !(idx === 0 && BARE_LEVEL_ONLY_RE.test(s)))
        : rawSentences;

    for (const sentence of filtered) {
      if (NEXT_STEP_LEAD_RE.test(sentence)) {
        result.nextStepPoints.push(sentence);
      } else if (chunk.kind === 'content') {
        result.contentPoints.push(sentence);
      } else if (chunk.kind === 'language') {
        result.languagePoints.push(sentence);
      } else {
        result.generalPoints.push(sentence);
      }
    }
  }

  return result;
}

function dedupeNextStepText(
  revisionTip: string | null | undefined,
  nextStepPoints: readonly string[]
): string | null {
  const tip = pdfLibSafe(revisionTip);
  const extra = nextStepPoints
    .map((p) => pdfLibSafe(p))
    .filter((p) => {
      if (!p) return false;
      if (!tip) return true;
      const normTip = tip.toLowerCase();
      const normP = p.toLowerCase();
      return !normTip.includes(normP.slice(0, Math.min(36, normP.length))) &&
        !normP.includes(normTip.slice(0, Math.min(36, normTip.length)));
    });

  const combined = [tip, ...extra].filter(Boolean).join(' ');
  return combined || null;
}

/**
 * EdumenAI Monochrome Editorial Palette (zero navy, zero gold, zero cream).
 * Subtle academic section colors for Content (Slate-Blue), Language (Violet),
 * Earned (Emerald), Missed (Rose), and Next Step (Amber).
 */
const COLORS = {
  charcoal: rgb(0.094, 0.094, 0.106), // #18181B
  ink: rgb(0.059, 0.067, 0.082), // #0F1115
  bodyInk: rgb(0.247, 0.247, 0.275), // #3F3F46
  graphite: rgb(0.322, 0.322, 0.357), // #52525B
  muted: rgb(0.443, 0.443, 0.478), // #71717A
  silverLight: rgb(0.831, 0.831, 0.847), // #D4D4D8
  border: rgb(0.894, 0.894, 0.906), // #E4E4E7
  alabaster: rgb(0.957, 0.961, 0.969), // #F4F5F7
  surfaceSoft: rgb(0.976, 0.98, 0.984), // #F9FAFB
  white: rgb(1, 1, 1), // #FFFFFF
  blue: rgb(0.114, 0.306, 0.847), // #1D4ED8
  blueBg: rgb(0.937, 0.965, 1), // #EFF6FF
  blueBorder: rgb(0.749, 0.859, 0.996), // #BFDBFE
  violet: rgb(0.427, 0.157, 0.851), // #6D28D9
  violetBg: rgb(0.961, 0.953, 1), // #F5F3FF
  violetBorder: rgb(0.867, 0.839, 0.996), // #DDD6FE
  emerald: rgb(0.016, 0.471, 0.341), // #047857
  emeraldBg: rgb(0.925, 0.992, 0.961), // #ECFDF5
  emeraldBorder: rgb(0.655, 0.953, 0.816), // #A7F3D0
  amber: rgb(0.706, 0.325, 0.035), // #B45309
  amberBg: rgb(1, 0.984, 0.922), // #FFFBEB
  amberBorder: rgb(0.992, 0.902, 0.541), // #FDE68A
  rose: rgb(0.745, 0.071, 0.235), // #BE123C
  roseBg: rgb(1, 0.945, 0.949), // #FFF1F2
  roseBorder: rgb(0.996, 0.804, 0.827) // #FECDD3
};

interface SemanticPalette {
  ink: RGB;
  bg: RGB;
  border: RGB;
}

function scoreBandColor(awarded: number, max: number): SemanticPalette {
  const ratio = max > 0 ? awarded / max : 0;
  if (ratio >= 0.75) {
    return { ink: COLORS.emerald, bg: COLORS.emeraldBg, border: COLORS.emeraldBorder };
  }
  if (ratio >= 0.45) {
    return { ink: COLORS.amber, bg: COLORS.amberBg, border: COLORS.amberBorder };
  }
  return { ink: COLORS.rose, bg: COLORS.roseBg, border: COLORS.roseBorder };
}

export interface GenerateMarkedPaperPdfParams {
  report: PersistedReport;
  grading: UniversalPaperGradingResult;
  sourcePdfBytes: Uint8Array | Buffer;
  includeIntegrity?: boolean;
  audience?: PdfAudienceRole;
}

/**
 * Generates an EdumenAI Monochrome Editorial multi-page PDF combining:
 * 1) Cover Performance Report, full-width Revision Focus rows & Question Breakdown table
 * 2) Selected original script pages embedded untouched in a clean 2-zone editorial layout with a slim Top Charcoal Strip
 *    (Original Exam Script | Structured Examiner Notes / Cover Marks Summary)
 * 3) Academic Integrity Audit page (exclusively for Parent & Instructor copies when enabled; NEVER Students)
 */
export async function generateMarkedPaperPdfBuffer(
  params: GenerateMarkedPaperPdfParams
): Promise<{ buffer: Buffer; fileName: string }> {
  return withPdfAnnotationSlot(() => generateMarkedPaperPdfBufferInternal(params));
}

async function generateMarkedPaperPdfBufferInternal(
  params: GenerateMarkedPaperPdfParams
): Promise<{ buffer: Buffer; fileName: string }> {
  const { report, grading, sourcePdfBytes } = params;
  const audience: PdfAudienceRole =
    params.audience ?? (params.includeIntegrity ? 'instructor' : 'student');
  const shouldIncludeIntegrity = Boolean(
    params.includeIntegrity === true && audience !== 'student'
  );

  const srcDoc = await PDFDocument.load(sourcePdfBytes, { ignoreEncryption: true });
  const outDoc = await PDFDocument.create();

  const fontRegular = await outDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await outDoc.embedFont(StandardFonts.HelveticaBold);

  // ==================== PART 1: COVER PERFORMANCE REPORT (A4) ====================
  const A4_W = 595.28;
  const A4_H = 841.89;
  const M_L = 36;
  const M_R = 36;
  const CONTENT_W = A4_W - M_L - M_R;
  const BOTTOM_LIMIT = 46;

  let page = outDoc.addPage([A4_W, A4_H]);
  let cursorY = A4_H;

  const ensureCoverSpace = (neededH: number): void => {
    if (cursorY - neededH < BOTTOM_LIMIT) {
      page = outDoc.addPage([A4_W, A4_H]);
      cursorY = A4_H - 36;
    }
  };

  // Monochrome Obsidian Header Bar (NO gold stripe)
  const HEADER_H = 66;
  page.drawRectangle({
    x: 0,
    y: A4_H - HEADER_H,
    width: A4_W,
    height: HEADER_H,
    color: COLORS.charcoal
  });

  page.drawText('EDUMENAI', {
    x: M_L,
    y: A4_H - 22,
    size: 8,
    font: fontBold,
    color: COLORS.silverLight
  });

  page.drawText('EXAMINER PERFORMANCE REPORT', {
    x: M_L,
    y: A4_H - 42,
    size: 16,
    font: fontBold,
    color: COLORS.white
  });

  const skillFullLabel =
    grading.skill === 'WRITING'
      ? '9280/W Writing'
      : grading.skill === 'LISTENING'
        ? '9280/L Listening'
        : '9280/R Reading';

  const audienceSubtitle = shouldIncludeIntegrity
    ? audience === 'parent'
      ? 'Parent / Guardian Copy (Includes Academic Integrity Audit)'
      : 'Instructor Audit Copy (Includes Academic Integrity Audit)'
    : `Oxford AQA ${skillFullLabel} Assessment`;

  page.drawText(pdfLibSafe(audienceSubtitle), {
    x: M_L,
    y: A4_H - 56,
    size: 8.2,
    font: fontRegular,
    color: COLORS.silverLight
  });

  const dateText = pdfLibSafe(
    new Date(report.createdAt).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    })
  );
  page.drawText(dateText, {
    x: A4_W - M_R - fontRegular.widthOfTextAtSize(dateText, 8.5),
    y: A4_H - 24,
    size: 8.5,
    font: fontRegular,
    color: COLORS.silverLight
  });

  const skillTag =
    grading.skill === 'WRITING'
      ? 'WRITING'
      : grading.skill === 'LISTENING'
        ? 'LISTENING'
        : 'READING';
  const skillTagW = fontBold.widthOfTextAtSize(skillTag, 7.5) + 14;
  page.drawRectangle({
    x: A4_W - M_R - skillTagW,
    y: A4_H - 48,
    width: skillTagW,
    height: 15,
    color: COLORS.ink,
    borderColor: COLORS.graphite,
    borderWidth: 0.6
  });
  page.drawText(skillTag, {
    x: A4_W - M_R - skillTagW + 7,
    y: A4_H - 43.2,
    size: 7.5,
    font: fontBold,
    color: COLORS.white
  });

  cursorY = A4_H - HEADER_H - 14;

  // Student / Session / Paper-Code Metadata Strip
  const metaSegments = [
    `Student: ${report.studentName || 'Student'}`,
    `Group: ${report.studentClass || report.studentSchool || 'General'}`,
    grading.detectedPaperCode ? `Paper Code: ${grading.detectedPaperCode}` : null,
    grading.markSchemeTitle ? `Scheme: ${grading.markSchemeTitle}` : null
  ].filter((s): s is string => Boolean(s));
  const studentMeta = pdfLibSafe(metaSegments.join('   |   '));

  const metaLines = wrapTextLines(fontRegular, studentMeta, 8.2, CONTENT_W - 20);
  const metaH = Math.max(22, metaLines.length * 11 + 10);
  page.drawRectangle({
    x: M_L,
    y: cursorY - metaH,
    width: CONTENT_W,
    height: metaH,
    color: COLORS.alabaster,
    borderColor: COLORS.border,
    borderWidth: 0.75
  });
  let my = cursorY - 14;
  for (const ml of metaLines) {
    page.drawText(ml, {
      x: M_L + 10,
      y: my,
      size: 8.2,
      font: fontBold,
      color: COLORS.ink
    });
    my -= 11;
  }
  cursorY -= metaH + 12;

  // Single Horizontal KPI Strip: Total Score | Percentage | Performance Band | Selected Scope
  const scorePalette = scoreBandColor(grading.totalAwarded, grading.totalMax);
  const KPI_H = 62;
  const col1W = Math.round(CONTENT_W * 0.24);
  const col2W = Math.round(CONTENT_W * 0.21);
  const col3W = Math.round(CONTENT_W * 0.28);
  const col4W = CONTENT_W - col1W - col2W - col3W;

  page.drawRectangle({
    x: M_L,
    y: cursorY - KPI_H,
    width: CONTENT_W,
    height: KPI_H,
    color: COLORS.white,
    borderColor: COLORS.border,
    borderWidth: 0.85
  });
  // Thin 2.5pt left semantic accent stripe
  page.drawRectangle({
    x: M_L,
    y: cursorY - KPI_H,
    width: 2.5,
    height: KPI_H,
    color: scorePalette.ink
  });

  // Vertical hairline dividers between KPI cells
  const divXs = [M_L + col1W, M_L + col1W + col2W, M_L + col1W + col2W + col3W];
  for (const dx of divXs) {
    page.drawLine({
      start: { x: dx, y: cursorY - KPI_H + 8 },
      end: { x: dx, y: cursorY - 8 },
      thickness: 0.6,
      color: COLORS.border
    });
  }

  // KPI 1: Total Score
  page.drawText('TOTAL SCORE', {
    x: M_L + 12,
    y: cursorY - 16,
    size: 7,
    font: fontBold,
    color: COLORS.muted
  });
  page.drawText(pdfLibSafe(`${grading.totalAwarded} / ${grading.totalMax}`), {
    x: M_L + 12,
    y: cursorY - 40,
    size: 19,
    font: fontBold,
    color: scorePalette.ink
  });
  page.drawText('marks awarded', {
    x: M_L + 12,
    y: cursorY - 53,
    size: 7.2,
    font: fontRegular,
    color: COLORS.muted
  });

  // KPI 2: Percentage + Slim Track
  const k2X = M_L + col1W + 12;
  page.drawText('PERCENTAGE', {
    x: k2X,
    y: cursorY - 16,
    size: 7,
    font: fontBold,
    color: COLORS.muted
  });
  page.drawText(`${Math.round(grading.percentage)}%`, {
    x: k2X,
    y: cursorY - 39,
    size: 18,
    font: fontBold,
    color: COLORS.ink
  });
  const trackW = col2W - 24;
  const trackY = cursorY - 51;
  page.drawRectangle({
    x: k2X,
    y: trackY,
    width: trackW,
    height: 4.5,
    color: COLORS.alabaster
  });
  const fillW = Math.max(
    3,
    (trackW * Math.min(100, Math.max(0, grading.percentage))) / 100
  );
  page.drawRectangle({
    x: k2X,
    y: trackY,
    width: fillW,
    height: 4.5,
    color: scorePalette.ink
  });

  // KPI 3: Performance Band
  const k3X = M_L + col1W + col2W + 12;
  page.drawText('PERFORMANCE BAND', {
    x: k3X,
    y: cursorY - 16,
    size: 7,
    font: fontBold,
    color: COLORS.muted
  });
  const bandLines = wrapTextLines(fontBold, grading.performanceBand, 9.2, col3W - 30);
  const bandLabel = bandLines[0] || pdfLibSafe(grading.performanceBand);
  const pillW = Math.min(col3W - 20, fontBold.widthOfTextAtSize(bandLabel, 8.8) + 14);
  page.drawRectangle({
    x: k3X,
    y: cursorY - 43,
    width: pillW,
    height: 18,
    color: scorePalette.bg,
    borderColor: scorePalette.border,
    borderWidth: 0.7
  });
  page.drawText(bandLabel, {
    x: k3X + 7,
    y: cursorY - 37.2,
    size: 8.8,
    font: fontBold,
    color: scorePalette.ink
  });
  if (bandLines[1]) {
    page.drawText(bandLines[1], {
      x: k3X,
      y: cursorY - 54,
      size: 7.5,
      font: fontRegular,
      color: COLORS.graphite
    });
  }

  // KPI 4: Selected Scope
  const k4X = M_L + col1W + col2W + col3W + 12;
  page.drawText('SELECTED SCOPE', {
    x: k4X,
    y: cursorY - 16,
    size: 7,
    font: fontBold,
    color: COLORS.muted
  });
  const scopeStr =
    grading.selectedExerciseCodes.length > 0
      ? grading.selectedExerciseCodes.map((c) => c.toUpperCase()).join(', ')
      : 'Full Paper';
  const scopeLines = wrapTextLines(fontBold, scopeStr, 9, col4W - 20);
  let sy = cursorY - 33;
  for (const sl of scopeLines.slice(0, 2)) {
    page.drawText(sl, {
      x: k4X,
      y: sy,
      size: 9,
      font: fontBold,
      color: COLORS.ink
    });
    sy -= 11;
  }
  page.drawText(`${grading.questions.length} graded items`, {
    x: k4X,
    y: cursorY - 54,
    size: 7.2,
    font: fontRegular,
    color: COLORS.muted
  });

  cursorY -= KPI_H + 14;

  // Paper Mismatch Warning Banner if triggered
  if (grading.paperMismatchWarning) {
    const warnLines = wrapTextLines(fontRegular, grading.paperMismatchWarning, 8.2, CONTENT_W - 26);
    const warnH = Math.max(28, warnLines.length * 11.5 + 12);
    ensureCoverSpace(warnH + 10);
    page.drawRectangle({
      x: M_L,
      y: cursorY - warnH,
      width: CONTENT_W,
      height: warnH,
      color: COLORS.amberBg,
      borderColor: COLORS.amberBorder,
      borderWidth: 0.75
    });
    page.drawRectangle({
      x: M_L,
      y: cursorY - warnH,
      width: 2.5,
      height: warnH,
      color: COLORS.amber
    });
    let wy = cursorY - 14;
    for (const line of warnLines) {
      page.drawText(line, {
        x: M_L + 12,
        y: wy,
        size: 8.2,
        font: fontRegular,
        color: COLORS.amber
      });
      wy -= 11.5;
    }
    cursorY -= warnH + 12;
  }

  // Overall Examiner Summary (Full-Width Clean Editorial Bullets)
  if (grading.overallSummary.length > 0) {
    ensureCoverSpace(40);
    page.drawText('OVERALL EXAMINER SUMMARY', {
      x: M_L,
      y: cursorY - 10,
      size: 8.5,
      font: fontBold,
      color: COLORS.charcoal
    });
    page.drawLine({
      start: { x: M_L, y: cursorY - 15 },
      end: { x: M_L + CONTENT_W, y: cursorY - 15 },
      thickness: 0.7,
      color: COLORS.border
    });
    cursorY -= 24;

    for (const summaryLine of grading.overallSummary) {
      const lines = wrapTextLines(fontRegular, summaryLine, 8.6, CONTENT_W - 14);
      if (lines.length === 0) continue;
      ensureCoverSpace(lines.length * 12 + 6);

      // Subtle monochrome square bullet dot
      page.drawRectangle({
        x: M_L + 2,
        y: cursorY - 5.5,
        width: 3,
        height: 3,
        color: COLORS.charcoal
      });

      for (const l of lines) {
        page.drawText(l, {
          x: M_L + 12,
          y: cursorY - 7,
          size: 8.6,
          font: fontRegular,
          color: COLORS.graphite
        });
        cursorY -= 12;
      }
      cursorY -= 3;
    }
    cursorY -= 8;
  }

  // Time to Focus Your Revision — FULL-WIDTH Stacked Editorial Rows
  if (grading.revisionFocus.length > 0) {
    ensureCoverSpace(48);
    page.drawText('TIME TO FOCUS YOUR REVISION', {
      x: M_L,
      y: cursorY - 10,
      size: 8.5,
      font: fontBold,
      color: COLORS.charcoal
    });
    page.drawLine({
      start: { x: M_L, y: cursorY - 15 },
      end: { x: M_L + CONTENT_W, y: cursorY - 15 },
      thickness: 0.7,
      color: COLORS.border
    });
    cursorY -= 23;

    for (const focus of grading.revisionFocus) {
      const adviceLines = wrapTextLines(fontRegular, focus.advice, 8.3, CONTENT_W - 26);
      const rowH = Math.max(40, 26 + adviceLines.length * 11.5 + 8);
      ensureCoverSpace(rowH + 8);

      const accentPalette =
        focus.marksLost >= 3
          ? { ink: COLORS.rose, bg: COLORS.roseBg, border: COLORS.roseBorder }
          : { ink: COLORS.amber, bg: COLORS.amberBg, border: COLORS.amberBorder };

      // Full-width subtle editorial row with hairline border & 2.5pt semantic left stripe
      page.drawRectangle({
        x: M_L,
        y: cursorY - rowH,
        width: CONTENT_W,
        height: rowH,
        color: COLORS.surfaceSoft,
        borderColor: COLORS.border,
        borderWidth: 0.65
      });
      page.drawRectangle({
        x: M_L,
        y: cursorY - rowH,
        width: 2.5,
        height: rowH,
        color: accentPalette.ink
      });

      const marksPillText = pdfLibSafe(`-${focus.marksLost} marks`);
      const marksPillW = fontBold.widthOfTextAtSize(marksPillText, 7.5) + 12;
      const marksPillX = M_L + CONTENT_W - marksPillW - 10;

      // Topic + Question Ref on top line
      const cleanFocusTopic = cleanTopicLabel(focus.topic);
      const maxTopicW = marksPillX - (M_L + 14) - 8;
      const topicLine =
        wrapTextLines(fontBold, `${cleanFocusTopic}  (${focus.questionRef})`, 9, maxTopicW)[0] ||
        cleanFocusTopic;

      page.drawText(topicLine, {
        x: M_L + 12,
        y: cursorY - 15,
        size: 9,
        font: fontBold,
        color: COLORS.ink
      });

      // Right-aligned semantic marks-lost pill
      page.drawRectangle({
        x: marksPillX,
        y: cursorY - 19,
        width: marksPillW,
        height: 13.5,
        color: accentPalette.bg,
        borderColor: accentPalette.border,
        borderWidth: 0.65
      });
      page.drawText(marksPillText, {
        x: marksPillX + 6,
        y: cursorY - 14.8,
        size: 7.5,
        font: fontBold,
        color: accentPalette.ink
      });

      let ay = cursorY - 29;
      for (const l of adviceLines) {
        page.drawText(l, {
          x: M_L + 12,
          y: ay,
          size: 8.3,
          font: fontRegular,
          color: COLORS.graphite
        });
        ay -= 11.5;
      }

      cursorY -= rowH + 7;
    }
    cursorY -= 8;
  }

  // Question Breakdown — Full-Width Structured Editorial Blocks for Writing, Compact Table for Reading
  ensureCoverSpace(56);
  page.drawText('QUESTION BREAKDOWN', {
    x: M_L,
    y: cursorY - 10,
    size: 8.5,
    font: fontBold,
    color: COLORS.charcoal
  });
  page.drawLine({
    start: { x: M_L, y: cursorY - 15 },
    end: { x: M_L + CONTENT_W, y: cursorY - 15 },
    thickness: 0.7,
    color: COLORS.border
  });
  cursorY -= 23;

  if (grading.skill === 'WRITING') {
    const blockInnerX = M_L + 12;
    const blockInnerW = CONTENT_W - 24;
    const bulletIndent = 8;
    const bulletMaxW = blockInnerW - bulletIndent;
    const bodyFontSize = 8.2;
    const bodyLineStep = 11.4;
    const bulletSpacing = 2.5;

    for (const q of grading.questions) {
      const qPal = scoreBandColor(q.awardedMarks, q.maxMarks);
      const parsed = parseStructuredExaminerNote(q.examinerNote);
      const combinedTip = dedupeNextStepText(q.revisionTip, parsed.nextStepPoints);
      const cleanTopic = cleanTopicLabel(q.topic);

      type CoverSection =
        | { kind: 'bullets'; title: string; accent: RGB; tintBg: RGB; tintBorder: RGB; bullets: string[][] }
        | { kind: 'nextStep'; lines: string[] };

      const sections: CoverSection[] = [];
      if (parsed.contentPoints.length > 0) {
        sections.push({
          kind: 'bullets',
          title: 'CONTENT',
          accent: COLORS.blue,
          tintBg: COLORS.blueBg,
          tintBorder: COLORS.blueBorder,
          bullets: parsed.contentPoints
            .map((p) => wrapTextLines(fontRegular, `- ${p}`, bodyFontSize, bulletMaxW))
            .filter((ls) => ls.length > 0)
        });
      }
      if (parsed.languagePoints.length > 0) {
        sections.push({
          kind: 'bullets',
          title: 'LANGUAGE',
          accent: COLORS.violet,
          tintBg: COLORS.violetBg,
          tintBorder: COLORS.violetBorder,
          bullets: parsed.languagePoints
            .map((p) => wrapTextLines(fontRegular, `- ${p}`, bodyFontSize, bulletMaxW))
            .filter((ls) => ls.length > 0)
        });
      }
      if (parsed.generalPoints.length > 0) {
        sections.push({
          kind: 'bullets',
          title: 'EXAMINER NOTE',
          accent: COLORS.charcoal,
          tintBg: COLORS.alabaster,
          tintBorder: COLORS.border,
          bullets: parsed.generalPoints
            .map((p) => wrapTextLines(fontRegular, `- ${p}`, bodyFontSize, bulletMaxW))
            .filter((ls) => ls.length > 0)
        });
      }
      if (combinedTip) {
        const tipLines = wrapTextLines(fontRegular, combinedTip, 8, blockInnerW - 16);
        if (tipLines.length > 0) {
          sections.push({ kind: 'nextStep', lines: tipLines });
        }
      }

      const measureSectionH = (sec: CoverSection): number => {
        if (sec.kind === 'bullets') {
          const bulletsH = sec.bullets.reduce(
            (sum, ls) => sum + ls.length * bodyLineStep + bulletSpacing,
            0
          );
          return 15 + bulletsH;
        }
        return 22 + sec.lines.length * 10.8;
      };

      const HEADER_BAR_H = 26;
      const firstSecH = sections[0] ? measureSectionH(sections[0]) + 16 : 16;
      ensureCoverSpace(HEADER_BAR_H + Math.min(firstSecH, 110));

      // Header bar (Alabaster #F4F5F7, subtle border, 2.5pt semantic left accent stripe)
      const headerTop = cursorY;
      page.drawRectangle({
        x: M_L,
        y: headerTop - HEADER_BAR_H,
        width: CONTENT_W,
        height: HEADER_BAR_H,
        color: COLORS.alabaster,
        borderColor: COLORS.border,
        borderWidth: 0.7
      });
      page.drawRectangle({
        x: M_L,
        y: headerTop - HEADER_BAR_H,
        width: 2.5,
        height: HEADER_BAR_H,
        color: qPal.ink
      });

      // Right-aligned chips: Score pill + Language chip + Content chip
      const scoreText = pdfLibSafe(`${q.awardedMarks} / ${q.maxMarks}`);
      const scorePillW = Math.max(40, fontBold.widthOfTextAtSize(scoreText, 7.8) + 14);
      let rightEdgeX = M_L + CONTENT_W - 8;

      const scorePillX = rightEdgeX - scorePillW;
      page.drawRectangle({
        x: scorePillX,
        y: headerTop - 19.5,
        width: scorePillW,
        height: 14,
        color: qPal.bg,
        borderColor: qPal.border,
        borderWidth: 0.7
      });
      const sTextW = fontBold.widthOfTextAtSize(scoreText, 7.8);
      page.drawText(scoreText, {
        x: scorePillX + (scorePillW - sTextW) / 2,
        y: headerTop - 15.2,
        size: 7.8,
        font: fontBold,
        color: qPal.ink
      });
      rightEdgeX = scorePillX - 6;

      if (q.languageMax !== undefined && q.languageMax > 0) {
        const lvl = formatCompactLevel(q.levelLanguage);
        const langChipText = pdfLibSafe(
          `Language ${q.languageMarks ?? 0}/${q.languageMax}${lvl ? ` (${lvl})` : ''}`
        );
        const chipW = fontBold.widthOfTextAtSize(langChipText, 7) + 12;
        const chipX = rightEdgeX - chipW;
        page.drawRectangle({
          x: chipX,
          y: headerTop - 19.5,
          width: chipW,
          height: 14,
          color: COLORS.violetBg,
          borderColor: COLORS.violetBorder,
          borderWidth: 0.65
        });
        page.drawText(langChipText, {
          x: chipX + 6,
          y: headerTop - 15,
          size: 7,
          font: fontBold,
          color: COLORS.violet
        });
        rightEdgeX = chipX - 5;
      }

      if (q.contentMax !== undefined && q.contentMax > 0) {
        const lvl = formatCompactLevel(q.levelContent);
        const contChipText = pdfLibSafe(
          `Content ${q.contentMarks ?? 0}/${q.contentMax}${lvl ? ` (${lvl})` : ''}`
        );
        const chipW = fontBold.widthOfTextAtSize(contChipText, 7) + 12;
        const chipX = rightEdgeX - chipW;
        page.drawRectangle({
          x: chipX,
          y: headerTop - 19.5,
          width: chipW,
          height: 14,
          color: COLORS.blueBg,
          borderColor: COLORS.blueBorder,
          borderWidth: 0.65
        });
        page.drawText(contChipText, {
          x: chipX + 6,
          y: headerTop - 15,
          size: 7,
          font: fontBold,
          color: COLORS.blue
        });
        rightEdgeX = chipX - 6;
      }

      // Left side of header bar: Q03 · Blog · Page 4
      const leftTitle = pdfLibSafe(`Q${q.qNum}  |  ${cleanTopic}  |  Page ${q.pageNumber}`);
      const maxLeftW = Math.max(90, rightEdgeX - (M_L + 12));
      const fittedLeft = wrapTextLines(fontBold, leftTitle, 8.6, maxLeftW)[0] || pdfLibSafe(`Q${q.qNum}`);
      page.drawText(fittedLeft, {
        x: M_L + 12,
        y: headerTop - 16,
        size: 8.6,
        font: fontBold,
        color: COLORS.ink
      });

      cursorY -= HEADER_BAR_H;

      // Render structured body sections with smooth cross-page pagination
      if (sections.length > 0) {
        let bodyBandTopY = cursorY;
        const closeBodyBand = (bottomY: number): void => {
          const bandH = bodyBandTopY - bottomY;
          if (bandH <= 2) return;
          page.drawLine({
            start: { x: M_L, y: bodyBandTopY },
            end: { x: M_L, y: bottomY },
            thickness: 0.65,
            color: COLORS.border
          });
          page.drawLine({
            start: { x: M_L + CONTENT_W, y: bodyBandTopY },
            end: { x: M_L + CONTENT_W, y: bottomY },
            thickness: 0.65,
            color: COLORS.border
          });
          page.drawLine({
            start: { x: M_L, y: bottomY },
            end: { x: M_L + CONTENT_W, y: bottomY },
            thickness: 0.65,
            color: COLORS.border
          });
        };

        cursorY -= 10;

        for (let sIdx = 0; sIdx < sections.length; sIdx++) {
          const sec = sections[sIdx]!;
          const secH = measureSectionH(sec);
          const sepH = sIdx > 0 ? 12 : 0;

          if (cursorY - (sepH + secH + 10) < BOTTOM_LIMIT) {
            closeBodyBand(cursorY - 2);
            page = outDoc.addPage([A4_W, A4_H]);
            cursorY = A4_H - 36;
            // Subtle continuation strip on new page
            page.drawLine({
              start: { x: M_L, y: cursorY },
              end: { x: M_L + CONTENT_W, y: cursorY },
              thickness: 0.65,
              color: COLORS.border
            });
            bodyBandTopY = cursorY;
            cursorY -= 10;
          } else if (sIdx > 0) {
            cursorY -= 4;
            page.drawLine({
              start: { x: blockInnerX, y: cursorY },
              end: { x: M_L + CONTENT_W - 12, y: cursorY },
              thickness: 0.5,
              color: COLORS.border
            });
            cursorY -= 8;
          }

          if (sec.kind === 'bullets') {
            // Color-coded academic section pill/heading
            const tagW = fontBold.widthOfTextAtSize(sec.title, 7.2) + 12;
            page.drawRectangle({
              x: blockInnerX,
              y: cursorY - 12,
              width: tagW,
              height: 12,
              color: sec.tintBg,
              borderColor: sec.tintBorder,
              borderWidth: 0.55
            });
            page.drawText(sec.title, {
              x: blockInnerX + 6,
              y: cursorY - 8.6,
              size: 7.2,
              font: fontBold,
              color: sec.accent
            });
            cursorY -= 17;

            for (const bLines of sec.bullets) {
              if (cursorY - bLines.length * bodyLineStep - 8 < BOTTOM_LIMIT) {
                closeBodyBand(cursorY - 2);
                page = outDoc.addPage([A4_W, A4_H]);
                cursorY = A4_H - 36;
                page.drawLine({
                  start: { x: M_L, y: cursorY },
                  end: { x: M_L + CONTENT_W, y: cursorY },
                  thickness: 0.65,
                  color: COLORS.border
                });
                bodyBandTopY = cursorY;
                cursorY -= 12;
              }
              for (const line of bLines) {
                page.drawText(line, {
                  x: blockInnerX + bulletIndent,
                  y: cursorY - 6,
                  size: bodyFontSize,
                  font: fontRegular,
                  color: COLORS.bodyInk
                });
                cursorY -= bodyLineStep;
              }
              cursorY -= bulletSpacing;
            }
          } else {
            // Compact soft-amber NEXT STEP callout
            const boxH = 18 + sec.lines.length * 10.8;
            page.drawRectangle({
              x: blockInnerX,
              y: cursorY - boxH,
              width: blockInnerW,
              height: boxH,
              color: COLORS.amberBg
            });
            page.drawRectangle({
              x: blockInnerX,
              y: cursorY - boxH,
              width: 2,
              height: boxH,
              color: COLORS.amber
            });
            page.drawText('NEXT STEP', {
              x: blockInnerX + 9,
              y: cursorY - 10.5,
              size: 6.8,
              font: fontBold,
              color: COLORS.amber
            });
            let ny = cursorY - 21;
            for (const tl of sec.lines) {
              page.drawText(tl, {
                x: blockInnerX + 9,
                y: ny,
                size: 8,
                font: fontRegular,
                color: COLORS.bodyInk
              });
              ny -= 10.8;
            }
            cursorY -= boxH + 2;
          }
        }

        cursorY -= 8;
        closeBodyBand(cursorY);
      }

      cursorY -= 10;
    }
  } else {
    // Reading: clean compact 5-column table (TOPIC narrowed to 92pt, +36pt given to NOTE)
    const colW = [42, 54, 28, 92, CONTENT_W - 216] as const;
    const drawBreakdownHeader = (): void => {
      ensureCoverSpace(28);
      page.drawRectangle({
        x: M_L,
        y: cursorY - 20,
        width: CONTENT_W,
        height: 20,
        color: COLORS.alabaster
      });
      page.drawLine({
        start: { x: M_L, y: cursorY },
        end: { x: M_L + CONTENT_W, y: cursorY },
        thickness: 0.8,
        color: COLORS.charcoal
      });
      page.drawLine({
        start: { x: M_L, y: cursorY - 20 },
        end: { x: M_L + CONTENT_W, y: cursorY - 20 },
        thickness: 0.7,
        color: COLORS.border
      });

      const headers = ['Q#', 'SCORE', 'PG', 'TOPIC', 'NOTE'];
      let cx = M_L + 8;
      for (let i = 0; i < headers.length; i++) {
        page.drawText(headers[i]!, {
          x: cx,
          y: cursorY - 13,
          size: 7.2,
          font: fontBold,
          color: COLORS.graphite
        });
        cx += colW[i]!;
      }
      cursorY -= 20;
    };

    drawBreakdownHeader();

    for (let rowIdx = 0; rowIdx < grading.questions.length; rowIdx++) {
      const q = grading.questions[rowIdx]!;
      const topicLines = wrapTextLines(fontBold, cleanTopicLabel(q.topic), 7.6, colW[3]! - 10);
      const noteText = q.studentAnswer
        ? `Ans: ${q.studentAnswer}${q.correctAnswer && q.awardedMarks < q.maxMarks ? ` (Expected: ${q.correctAnswer})` : ''}. ${q.examinerNote}`
        : q.examinerNote;
      const noteLines = wrapTextLines(fontRegular, noteText, 7.6, colW[4]! - 10);
      const maxLines = Math.max(topicLines.length, noteLines.length, 1);
      const rowH = Math.max(22, maxLines * 10.2 + 10);

      if (cursorY - rowH < BOTTOM_LIMIT) {
        page = outDoc.addPage([A4_W, A4_H]);
        cursorY = A4_H - 36;
        drawBreakdownHeader();
      }

      if (rowIdx % 2 === 1) {
        page.drawRectangle({
          x: M_L,
          y: cursorY - rowH,
          width: CONTENT_W,
          height: rowH,
          color: COLORS.surfaceSoft
        });
      }

      const qPal = scoreBandColor(q.awardedMarks, q.maxMarks);

      page.drawText(pdfLibSafe(`Q${q.qNum}`), {
        x: M_L + 8,
        y: cursorY - 13,
        size: 7.8,
        font: fontBold,
        color: COLORS.ink
      });

      const pillScore = pdfLibSafe(`${q.awardedMarks} / ${q.maxMarks}`);
      const sPillW = Math.min(colW[1]! - 10, fontBold.widthOfTextAtSize(pillScore, 7.4) + 10);
      const sPillX = M_L + colW[0]! + 6;
      page.drawRectangle({
        x: sPillX,
        y: cursorY - 17,
        width: sPillW,
        height: 13,
        color: qPal.bg,
        borderColor: qPal.border,
        borderWidth: 0.65
      });
      page.drawText(pillScore, {
        x: sPillX + 5,
        y: cursorY - 13,
        size: 7.4,
        font: fontBold,
        color: qPal.ink
      });

      page.drawText(pdfLibSafe(String(q.pageNumber)), {
        x: M_L + colW[0]! + colW[1]! + 8,
        y: cursorY - 13,
        size: 7.8,
        font: fontRegular,
        color: COLORS.muted
      });

      let ty = cursorY - 13;
      for (const tl of topicLines) {
        page.drawText(tl, {
          x: M_L + colW[0]! + colW[1]! + colW[2]! + 6,
          y: ty,
          size: 7.6,
          font: fontBold,
          color: COLORS.ink
        });
        ty -= 10.2;
      }

      let ny = cursorY - 13;
      for (const nl of noteLines) {
        page.drawText(nl, {
          x: M_L + colW[0]! + colW[1]! + colW[2]! + colW[3]! + 6,
          y: ny,
          size: 7.6,
          font: fontRegular,
          color: COLORS.graphite
        });
        ny -= 10.2;
      }

      page.drawLine({
        start: { x: M_L, y: cursorY - rowH },
        end: { x: M_L + CONTENT_W, y: cursorY - rowH },
        thickness: 0.5,
        color: COLORS.border
      });
      cursorY -= rowH;
    }
  }

  // ==================== PART 2: 2-ZONE EDITORIAL ANNOTATED SELECTED SCRIPT PAGES ====================
  const totalSrcPages = srcDoc.getPageCount();
  const pagesToRender =
    grading.includedPageNumbers.length > 0
      ? grading.includedPageNumbers.filter((n) => n >= 1 && n <= totalSrcPages)
      : Array.from({ length: totalSrcPages }, (_, i) => i + 1);

  const LEFT_W = 0;
  const RIGHT_W = 264;
  const TOP_BAR_H = 26;
  const BOTTOM_PAD = 8;

  for (const pageNum of pagesToRender) {
    const srcPage = srcDoc.getPage(pageNum - 1);
    const srcSize = srcPage.getSize();
    let embedded: Awaited<ReturnType<typeof outDoc.embedPage>> | null = null;
    try {
      embedded = await outDoc.embedPage(srcPage);
    } catch (embedErr) {
      logger.warn(
        { pageNum, err: embedErr instanceof Error ? embedErr.message : String(embedErr) },
        '[PaperPdfAnnotator] Blank or unembeddable PDF page encountered; rendering placeholder'
      );
    }
    const origW = Math.max(300, embedded ? embedded.width : srcSize.width || A4_W);
    const origH = Math.max(400, embedded ? embedded.height : srcSize.height || A4_H);

    const canvasW = LEFT_W + origW + RIGHT_W;
    const canvasH = BOTTOM_PAD + origH + TOP_BAR_H;
    const contentTopY = canvasH - TOP_BAR_H;
    const annotatedPage = outDoc.addPage([canvasW, canvasH]);

    // Clean minimal bottom margin surface
    annotatedPage.drawRectangle({
      x: 0,
      y: 0,
      width: canvasW,
      height: BOTTOM_PAD,
      color: COLORS.white
    });

    // Right Zone Background (pure white #FFFFFF)
    annotatedPage.drawRectangle({
      x: origW,
      y: BOTTOM_PAD,
      width: RIGHT_W,
      height: origH,
      color: COLORS.white
    });

    // Left Zone (x = 0): Original student exam script page embedded untouched below Top Charcoal Strip
    if (embedded) {
      annotatedPage.drawPage(embedded, {
        x: 0,
        y: BOTTOM_PAD,
        width: origW,
        height: origH
      });
    } else {
      annotatedPage.drawRectangle({
        x: 0,
        y: BOTTOM_PAD,
        width: origW,
        height: origH,
        color: COLORS.white
      });
      annotatedPage.drawText('(Blank script page)', {
        x: Math.max(24, origW / 2 - 48),
        y: BOTTOM_PAD + origH / 2,
        size: 10,
        font: fontRegular,
        color: COLORS.muted
      });
    }

    // Crisp 1pt #E4E4E7 divider between Original Script and Right Editorial Column
    annotatedPage.drawLine({
      start: { x: origW, y: BOTTOM_PAD },
      end: { x: origW, y: contentTopY },
      thickness: 1,
      color: COLORS.border
    });

    // Subtle hairline at bottom edge of the 2 zones
    annotatedPage.drawLine({
      start: { x: 0, y: BOTTOM_PAD },
      end: { x: canvasW, y: BOTTOM_PAD },
      thickness: 0.5,
      color: COLORS.border
    });

    // Slim Top Charcoal Strip (#18181B, 26pt height) spanning full canvas width (origW + RIGHT_W)
    annotatedPage.drawRectangle({
      x: 0,
      y: contentTopY,
      width: canvasW,
      height: TOP_BAR_H,
      color: COLORS.charcoal
    });

    const topLeftLabel = pdfLibSafe(`EDUMENAI  |  Page ${pageNum} of ${totalSrcPages}`);
    annotatedPage.drawText(topLeftLabel, {
      x: 14,
      y: contentTopY + 9.2,
      size: 8.2,
      font: fontBold,
      color: COLORS.white
    });

    const pMarks = grading.pageMarks[String(pageNum)];
    const pageQuestions = grading.questions
      .filter((q) => q.pageNumber === pageNum)
      .sort((a, b) => (a.yPercent ?? 35) - (b.yPercent ?? 35));

    const isCoverPage =
      grading.coverPageNumber !== undefined && pageNum === grading.coverPageNumber;

    const topRightLabel =
      pMarks && pMarks.max > 0
        ? pdfLibSafe(`Page Score: ${pMarks.awarded} / ${pMarks.max}`)
        : pageQuestions.length > 0
          ? pdfLibSafe(
              `Page Score: ${pageQuestions.reduce((s, q) => s + q.awardedMarks, 0)} / ${pageQuestions.reduce((s, q) => s + q.maxMarks, 0)}`
            )
          : isCoverPage
            ? pdfLibSafe('Cover Sheet · Marks Summary')
            : 'Continuation Page';

    const hasNumericPageScore = Boolean((pMarks && pMarks.max > 0) || pageQuestions.length > 0);
    annotatedPage.drawText(topRightLabel, {
      x: canvasW - 14 - fontBold.widthOfTextAtSize(topRightLabel, 8.2),
      y: contentTopY + 9.2,
      size: 8.2,
      font: fontBold,
      color: hasNumericPageScore ? COLORS.white : COLORS.silverLight
    });

    // Right Editorial Column Metrics (264pt wide, ~236pt inner content width)
    const sideX = origW + 14;
    const sideW = RIGHT_W - 28;
    const headerBaselineY = contentTopY - 20;

    if (pageQuestions.length > 0) {
      // Micro-header: EXAMINER NOTES
      annotatedPage.drawText('EXAMINER NOTES', {
        x: sideX,
        y: headerBaselineY,
        size: 7.5,
        font: fontBold,
        color: COLORS.charcoal
      });
      annotatedPage.drawLine({
        start: { x: sideX, y: headerBaselineY - 6 },
        end: { x: sideX + sideW, y: headerBaselineY - 6 },
        thickness: 0.65,
        color: COLORS.border
      });

      const notesCeilingY = headerBaselineY - 16;
      const availableH = Math.max(160, notesCeilingY - (BOTTOM_PAD + 10));

      type NoteElement =
        | {
            kind: 'header';
            qLabel: string;
            scoreLabel: string;
            pal: SemanticPalette;
            height: number;
          }
        | { kind: 'subscore'; lines: string[]; height: number }
        | { kind: 'divider'; topGap: number; bottomGap: number; height: number }
        | { kind: 'sectionLabel'; label: string; color: RGB; height: number }
        | { kind: 'bullet'; lines: string[]; color: RGB; height: number }
        | {
            kind: 'paragraph';
            boldPrefix?: string;
            firstLineRest?: string;
            restLines: string[];
            color: RGB;
            height: number;
          }
        | { kind: 'tipCallout'; label: string; lines: string[]; height: number };

      interface PreparedNote {
        q: typeof pageQuestions[number];
        desiredTopY: number;
        height: number;
        elements: NoteElement[];
      }

      const innerIndent = 9;
      const innerMaxW = sideW - innerIndent;

      const buildNotesAtScale = (
        baseFontSize: number,
        compact: boolean
      ): {
        notes: PreparedNote[];
        fontSize: number;
        lineStep: number;
        bulletGap: number;
        paraGap: number;
        noteGap: number;
      } => {
        const fontSize = baseFontSize;
        const lineStep = fontSize + (compact ? 2.2 : 2.8);
        const labelSize = Math.max(5.8, Math.min(6.8, fontSize - 0.8));
        const bulletGap = compact ? 1.8 : 2.5;
        const paraGap = compact ? 3.5 : 5;
        const secTopGap = compact ? 4 : 6;
        const secBottomGap = compact ? 4 : 6;
        const noteGap = compact ? 10 : 14;
        const bulletIndent = 6;
        const bulletMaxW = innerMaxW - bulletIndent;
        const maxEarned = compact ? 3 : 5;
        const maxMissed = compact ? 3 : 4;

        const built: PreparedNote[] = pageQuestions.map((q) => {
          const pal = scoreBandColor(q.awardedMarks, q.maxMarks);
          const elements: NoteElement[] = [];

          // 1. Question Header Row (Q01 left + semantic score pill right)
          elements.push({
            kind: 'header',
            qLabel: pdfLibSafe(`Q${q.qNum}`),
            scoreLabel: pdfLibSafe(`${q.awardedMarks} / ${q.maxMarks}`),
            pal,
            height: compact ? 16 : 18
          });

          // 2. Writing sub-score line (Content | Language)
          if (grading.skill === 'WRITING' && (q.contentMax || q.languageMax)) {
            const cStr = `Content ${q.contentMarks ?? 0}/${q.contentMax ?? 0}${q.levelContent ? ` (${q.levelContent})` : ''}`;
            const lStr = `Language ${q.languageMarks ?? 0}/${q.languageMax ?? 0}${q.levelLanguage ? ` (${q.levelLanguage})` : ''}`;
            const subLines = wrapTextLines(
              fontBold,
              `${cStr}  |  ${lStr}`,
              Math.max(6, fontSize - 0.4),
              innerMaxW
            );
            if (subLines.length > 0) {
              elements.push({
                kind: 'subscore',
                lines: subLines,
                height: subLines.length * (fontSize + 1.8) + 2
              });
            }
          }

          // 3. Crisp hairline separator below header + breathing gap
          elements.push({
            kind: 'divider',
            topGap: compact ? 3 : 4,
            bottomGap: secBottomGap,
            height: (compact ? 3 : 4) + secBottomGap + 0.5
          });

          let hasPreviousSection = false;

          // 4. Micro-section EARNED (each earned point on its own bullet line)
          if (q.earnedPoints.length > 0) {
            elements.push({
              kind: 'sectionLabel',
              label: 'EARNED',
              color: COLORS.emerald,
              height: labelSize + 4
            });
            for (const ep of q.earnedPoints.slice(0, maxEarned)) {
              const bLines = wrapTextLines(fontRegular, `- ${ep}`, fontSize, bulletMaxW);
              if (bLines.length === 0) continue;
              elements.push({
                kind: 'bullet',
                lines: bLines,
                color: COLORS.emerald,
                height: bLines.length * lineStep + bulletGap
              });
            }
            hasPreviousSection = true;
          }

          // 5. Micro-section MISSED (or Reading/Listening Mark Scheme comparison)
          if (
            (grading.skill === 'READING' || grading.skill === 'LISTENING') &&
            q.awardedMarks < q.maxMarks &&
            q.correctAnswer
          ) {
            if (hasPreviousSection) {
              elements.push({
                kind: 'divider',
                topGap: secTopGap,
                bottomGap: secBottomGap,
                height: secTopGap + secBottomGap + 0.5
              });
            }
            elements.push({
              kind: 'sectionLabel',
              label: 'MISSED',
              color: COLORS.rose,
              height: labelSize + 4
            });
            if (q.studentAnswer) {
              const aLines = wrapTextLines(
                fontRegular,
                `- Answered: ${q.studentAnswer}`,
                fontSize,
                bulletMaxW
              );
              if (aLines.length > 0) {
                elements.push({
                  kind: 'bullet',
                  lines: aLines,
                  color: COLORS.rose,
                  height: aLines.length * lineStep + bulletGap
                });
              }
            }
            const cLines = wrapTextLines(
              fontRegular,
              `- Expected: ${q.correctAnswer}`,
              fontSize,
              bulletMaxW
            );
            if (cLines.length > 0) {
              elements.push({
                kind: 'bullet',
                lines: cLines,
                color: COLORS.emerald,
                height: cLines.length * lineStep + bulletGap
              });
            }
            hasPreviousSection = true;
          } else if (q.missedPoints.length > 0) {
            if (hasPreviousSection) {
              elements.push({
                kind: 'divider',
                topGap: secTopGap,
                bottomGap: secBottomGap,
                height: secTopGap + secBottomGap + 0.5
              });
            }
            elements.push({
              kind: 'sectionLabel',
              label: 'MISSED',
              color: COLORS.rose,
              height: labelSize + 4
            });
            for (const mp of q.missedPoints.slice(0, maxMissed)) {
              const bLines = wrapTextLines(fontRegular, `- ${mp}`, fontSize, bulletMaxW);
              if (bLines.length === 0) continue;
              elements.push({
                kind: 'bullet',
                lines: bLines,
                color: COLORS.rose,
                height: bLines.length * lineStep + bulletGap
              });
            }
            hasPreviousSection = true;
          }

          // 6. Structured Color-Coded CONTENT (Blue) / LANGUAGE (Violet) / EXAMINER NOTE bullets
          const parsedNote = parseStructuredExaminerNote(q.examinerNote);
          const hasStructuredCols =
            parsedNote.contentPoints.length > 0 || parsedNote.languagePoints.length > 0;

          if (hasStructuredCols) {
            if (parsedNote.contentPoints.length > 0) {
              if (hasPreviousSection) {
                elements.push({
                  kind: 'divider',
                  topGap: secTopGap,
                  bottomGap: secBottomGap,
                  height: secTopGap + secBottomGap + 0.5
                });
              }
              elements.push({
                kind: 'sectionLabel',
                label: 'CONTENT',
                color: COLORS.blue,
                height: labelSize + 4
              });
              for (const cp of parsedNote.contentPoints) {
                const cLines = wrapTextLines(fontRegular, `- ${cp}`, fontSize, bulletMaxW);
                if (cLines.length === 0) continue;
                elements.push({
                  kind: 'bullet',
                  lines: cLines,
                  color: COLORS.bodyInk,
                  height: cLines.length * lineStep + bulletGap
                });
              }
              hasPreviousSection = true;
            }

            if (parsedNote.languagePoints.length > 0) {
              if (hasPreviousSection) {
                elements.push({
                  kind: 'divider',
                  topGap: secTopGap,
                  bottomGap: secBottomGap,
                  height: secTopGap + secBottomGap + 0.5
                });
              }
              elements.push({
                kind: 'sectionLabel',
                label: 'LANGUAGE',
                color: COLORS.violet,
                height: labelSize + 4
              });
              for (const lp of parsedNote.languagePoints) {
                const lLines = wrapTextLines(fontRegular, `- ${lp}`, fontSize, bulletMaxW);
                if (lLines.length === 0) continue;
                elements.push({
                  kind: 'bullet',
                  lines: lLines,
                  color: COLORS.bodyInk,
                  height: lLines.length * lineStep + bulletGap
                });
              }
              hasPreviousSection = true;
            }
          }

          if (parsedNote.generalPoints.length > 0) {
            if (hasPreviousSection) {
              elements.push({
                kind: 'divider',
                topGap: secTopGap,
                bottomGap: secBottomGap,
                height: secTopGap + secBottomGap + 0.5
              });
            }
            elements.push({
              kind: 'sectionLabel',
              label: 'EXAMINER NOTE',
              color: COLORS.charcoal,
              height: labelSize + 4
            });
            for (const gp of parsedNote.generalPoints) {
              const gLines = wrapTextLines(fontRegular, `- ${gp}`, fontSize, bulletMaxW);
              if (gLines.length === 0) continue;
              elements.push({
                kind: 'bullet',
                lines: gLines,
                color: COLORS.bodyInk,
                height: gLines.length * lineStep + bulletGap
              });
            }
            hasPreviousSection = true;
          }

          // 7. Micro-section NEXT STEP (soft amber tinted callout strip, deduplicated with revisionTip)
          const mergedNextStep = dedupeNextStepText(q.revisionTip, parsedNote.nextStepPoints);
          if (mergedNextStep) {
            const tipFontSize = Math.max(6, fontSize - 0.2);
            const tipLines = wrapTextLines(
              fontRegular,
              mergedNextStep,
              tipFontSize,
              innerMaxW - 14
            );
            if (tipLines.length > 0) {
              const tipLineStep = tipFontSize + (compact ? 2 : 2.5);
              const tipLabelSize = Math.max(5.8, Math.min(6.5, tipFontSize - 0.5));
              const padY = compact ? 5 : 6;
              const boxH = padY * 2 + tipLabelSize + 4 + tipLines.length * tipLineStep;
              elements.push({
                kind: 'tipCallout',
                label: 'NEXT STEP',
                lines: tipLines,
                height: (hasPreviousSection ? secTopGap : 2) + boxH
              });
            }
          }

          const totalH = Math.max(
            36,
            elements.reduce((acc, el) => acc + el.height, 0) + 4
          );
          const yFrac = Math.min(0.84, Math.max(0.04, (q.yPercent ?? 35) / 100));
          const desiredTopY =
            pageQuestions.length === 1
              ? notesCeilingY
              : notesCeilingY - yFrac * Math.max(120, origH - 80);

          return { q, desiredTopY, height: totalH, elements };
        });

        return { notes: built, fontSize, lineStep, bulletGap, paraGap, noteGap };
      };

      // Adaptive font scaling so dense multi-question pages never clip or overlap
      const initialFont =
        pageQuestions.length >= 5
          ? 6.4
          : pageQuestions.length === 4
            ? 6.8
            : pageQuestions.length === 3
              ? 7.2
              : 7.7;

      let layout = buildNotesAtScale(initialFont, pageQuestions.length >= 4);
      const totalRequiredH = (): number =>
        layout.notes.reduce((sum, n) => sum + n.height, 0) +
        Math.max(0, layout.notes.length - 1) * layout.noteGap;

      let attemptFont = initialFont;
      while (totalRequiredH() > availableH && attemptFont > 5.8) {
        attemptFont = Math.max(5.8, Number((attemptFont - 0.4).toFixed(1)));
        layout = buildNotesAtScale(attemptFont, true);
      }

      const { notes, fontSize, lineStep, noteGap } = layout;
      const labelSize = Math.max(5.8, Math.min(6.8, fontSize - 0.8));

      // Downward collision avoidance pass
      let prevBottomY = notesCeilingY + noteGap;
      const notePositions: Array<{ note: PreparedNote; topY: number }> = [];
      for (const note of notes) {
        let topY = Math.min(note.desiredTopY, prevBottomY - noteGap);
        const minTopY = BOTTOM_PAD + 10 + note.height;
        if (topY < minTopY) {
          topY = minTopY;
        }
        notePositions.push({ note, topY });
        prevBottomY = topY - note.height;
      }

      // Upward compression pass
      for (let i = notePositions.length - 2; i >= 0; i--) {
        const curr = notePositions[i]!;
        const next = notePositions[i + 1]!;
        const minAllowedBottom = next.topY + noteGap;
        if (curr.topY - curr.note.height < minAllowedBottom) {
          curr.topY = Math.min(notesCeilingY, minAllowedBottom + curr.note.height);
        }
      }

      // Render Structured Editorial Question Blocks
      for (let idx = 0; idx < notePositions.length; idx++) {
        const { note, topY } = notePositions[idx]!;
        const { q } = note;
        const pal = scoreBandColor(q.awardedMarks, q.maxMarks);

        // Crisp hairline divider above 2nd+ questions on the same page
        if (idx > 0) {
          const dividerY = Math.min(notesCeilingY, topY + noteGap / 2);
          annotatedPage.drawLine({
            start: { x: sideX, y: dividerY },
            end: { x: sideX + sideW, y: dividerY },
            thickness: 0.6,
            color: COLORS.border
          });
        }

        const clampedBottomY = Math.max(BOTTOM_PAD + 8, topY - note.height);
        const stripeH = Math.max(16, topY - clampedBottomY - 2);

        // Left 2.5pt Semantic Accent Stripe (Emerald / Amber / Rose)
        annotatedPage.drawRectangle({
          x: sideX,
          y: clampedBottomY + 2,
          width: 2.5,
          height: stripeH,
          color: pal.ink
        });

        let curY = topY;
        const innerX = sideX + innerIndent;

        for (const el of note.elements) {
          if (curY < BOTTOM_PAD + 10) break;

          if (el.kind === 'header') {
            const qSize = Math.max(8, Math.min(9.5, fontSize + 1.8));
            const pillFontSize = Math.max(7, Math.min(8, fontSize + 0.3));
            const pillW = Math.max(36, fontBold.widthOfTextAtSize(el.scoreLabel, pillFontSize) + 14);
            const pillH = Math.max(13, el.height - 3);
            const pillX = sideX + sideW - pillW;
            const pillY = curY - pillH;

            annotatedPage.drawText(el.qLabel, {
              x: innerX,
              y: curY - qSize - 2,
              size: qSize,
              font: fontBold,
              color: COLORS.charcoal
            });

            // Right-aligned semantic score pill (zero ticks / zero crosses)
            annotatedPage.drawRectangle({
              x: pillX,
              y: pillY,
              width: pillW,
              height: pillH,
              color: el.pal.bg,
              borderColor: el.pal.border,
              borderWidth: 0.75
            });
            const scoreW = fontBold.widthOfTextAtSize(el.scoreLabel, pillFontSize);
            annotatedPage.drawText(el.scoreLabel, {
              x: pillX + (pillW - scoreW) / 2,
              y: pillY + (pillH - pillFontSize) / 2 + 1.2,
              size: pillFontSize,
              font: fontBold,
              color: el.pal.ink
            });
          } else if (el.kind === 'subscore') {
            const subSize = Math.max(6, fontSize - 0.4);
            let sy = curY - subSize - 1;
            for (const sl of el.lines) {
              if (sy < BOTTOM_PAD + 8) break;
              annotatedPage.drawText(sl, {
                x: innerX,
                y: sy,
                size: subSize,
                font: fontBold,
                color: COLORS.graphite
              });
              sy -= fontSize + 1.8;
            }
          } else if (el.kind === 'divider') {
            const lineY = curY - el.topGap;
            if (lineY > BOTTOM_PAD + 8) {
              annotatedPage.drawLine({
                start: { x: innerX, y: lineY },
                end: { x: sideX + sideW, y: lineY },
                thickness: 0.5,
                color: COLORS.border
              });
            }
          } else if (el.kind === 'sectionLabel') {
            annotatedPage.drawText(el.label, {
              x: innerX,
              y: curY - labelSize - 1,
              size: labelSize,
              font: fontBold,
              color: el.color
            });
          } else if (el.kind === 'bullet') {
            let by = curY - fontSize - 0.5;
            for (const bl of el.lines) {
              if (by < BOTTOM_PAD + 8) break;
              annotatedPage.drawText(bl, {
                x: innerX + 6,
                y: by,
                size: fontSize,
                font: fontRegular,
                color: el.color
              });
              by -= lineStep;
            }
          } else if (el.kind === 'paragraph') {
            let py = curY - fontSize - 0.5;
            if (el.boldPrefix) {
              if (py >= BOTTOM_PAD + 8) {
                annotatedPage.drawText(el.boldPrefix, {
                  x: innerX,
                  y: py,
                  size: fontSize,
                  font: fontBold,
                  color: COLORS.charcoal
                });
                if (el.firstLineRest) {
                  const prefixW = fontBold.widthOfTextAtSize(el.boldPrefix, fontSize);
                  annotatedPage.drawText(el.firstLineRest, {
                    x: innerX + prefixW,
                    y: py,
                    size: fontSize,
                    font: fontRegular,
                    color: el.color
                  });
                }
              }
              py -= lineStep;
            }
            for (const rl of el.restLines) {
              if (py < BOTTOM_PAD + 8) break;
              annotatedPage.drawText(rl, {
                x: innerX,
                y: py,
                size: fontSize,
                font: fontRegular,
                color: el.color
              });
              py -= lineStep;
            }
          } else if (el.kind === 'tipCallout') {
            const tipFontSize = Math.max(6, fontSize - 0.2);
            const tipLineStep = tipFontSize + (fontSize < 7 ? 2 : 2.5);
            const tipLabelSize = Math.max(5.8, Math.min(6.5, tipFontSize - 0.5));
            const padY = fontSize < 7 ? 5 : 6;
            const boxH = padY * 2 + tipLabelSize + 4 + el.lines.length * tipLineStep;
            const boxTopY = curY - (el.height - boxH);
            const boxBottomY = Math.max(BOTTOM_PAD + 8, boxTopY - boxH);
            const drawH = boxTopY - boxBottomY;

            if (drawH > 14) {
              annotatedPage.drawRectangle({
                x: innerX,
                y: boxBottomY,
                width: innerMaxW,
                height: drawH,
                color: COLORS.amberBg
              });
              annotatedPage.drawRectangle({
                x: innerX,
                y: boxBottomY,
                width: 2,
                height: drawH,
                color: COLORS.amber
              });

              let ty = boxTopY - padY - tipLabelSize;
              annotatedPage.drawText(el.label, {
                x: innerX + 8,
                y: ty,
                size: tipLabelSize,
                font: fontBold,
                color: COLORS.amber
              });
              ty -= tipLineStep + 1;

              for (const tl of el.lines) {
                if (ty < boxBottomY + 3) break;
                annotatedPage.drawText(tl, {
                  x: innerX + 8,
                  y: ty,
                  size: tipFontSize,
                  font: fontRegular,
                  color: COLORS.bodyInk
                });
                ty -= tipLineStep;
              }
            }
          }

          curY -= el.height;
        }
      }
    } else if (isCoverPage) {
      // Elegant MARKS SUMMARY card in the Right Rail mirroring Oxford AQA's "For Examiner's Use" table
      annotatedPage.drawText('MARKS SUMMARY', {
        x: sideX,
        y: headerBaselineY,
        size: 7.8,
        font: fontBold,
        color: COLORS.charcoal
      });
      annotatedPage.drawText("For Examiner's Use", {
        x: sideX + sideW - fontRegular.widthOfTextAtSize("For Examiner's Use", 7),
        y: headerBaselineY,
        size: 7,
        font: fontRegular,
        color: COLORS.muted
      });
      annotatedPage.drawLine({
        start: { x: sideX, y: headerBaselineY - 6 },
        end: { x: sideX + sideW, y: headerBaselineY - 6 },
        thickness: 0.75,
        color: COLORS.charcoal
      });

      let sy = headerBaselineY - 20;
      const availableMarksH = Math.max(120, sy - (BOTTOM_PAD + 74));
      const questionCount = Math.max(1, grading.questions.length);
      const rowH = Math.max(11, Math.min(25, Math.floor(availableMarksH / questionCount)));
      const compact = rowH < 17;
      const qCodeSize = compact ? 7.2 : 8.5;
      const exTagSize = compact ? 6.4 : 7.4;
      const scoreSize = compact ? 6.8 : 7.8;
      const pillH = Math.min(14.5, Math.max(9.5, rowH - 3.5));

      for (const q of grading.questions) {
        if (sy - rowH < BOTTOM_PAD + 68) break;
        const qPal = scoreBandColor(q.awardedMarks, q.maxMarks);
        const qCode = pdfLibSafe(`Q${q.qNum}`);
        const exTag = pdfLibSafe(q.exerciseCode.toUpperCase());
        const scoreStr = pdfLibSafe(`${q.awardedMarks} / ${q.maxMarks}`);
        const textBaselineY = sy - rowH / 2 - qCodeSize * 0.32;

        annotatedPage.drawText(qCode, {
          x: sideX + 2,
          y: textBaselineY,
          size: qCodeSize,
          font: fontBold,
          color: COLORS.ink
        });
        annotatedPage.drawText(exTag, {
          x: sideX + (compact ? 30 : 34),
          y: textBaselineY,
          size: exTagSize,
          font: fontRegular,
          color: COLORS.muted
        });

        const pillW = Math.max(compact ? 34 : 40, fontBold.widthOfTextAtSize(scoreStr, scoreSize) + 12);
        const pillX = sideX + sideW - pillW;
        const pillY = sy - (rowH + pillH) / 2;

        annotatedPage.drawRectangle({
          x: pillX,
          y: pillY,
          width: pillW,
          height: pillH,
          color: qPal.bg,
          borderColor: qPal.border,
          borderWidth: 0.7
        });
        const sW = fontBold.widthOfTextAtSize(scoreStr, scoreSize);
        annotatedPage.drawText(scoreStr, {
          x: pillX + (pillW - sW) / 2,
          y: pillY + (pillH - scoreSize) / 2 + 1.1,
          size: scoreSize,
          font: fontBold,
          color: qPal.ink
        });

        annotatedPage.drawLine({
          start: { x: sideX, y: sy - rowH },
          end: { x: sideX + sideW, y: sy - rowH },
          thickness: 0.5,
          color: COLORS.border
        });
        sy -= rowH;
      }

      // Bold Total Row + Performance Band Pill
      sy -= 8;
      annotatedPage.drawLine({
        start: { x: sideX, y: sy + 8 },
        end: { x: sideX + sideW, y: sy + 8 },
        thickness: 1,
        color: COLORS.charcoal
      });

      const totalSummaryLabel = pdfLibSafe(
        `TOTAL: ${grading.totalAwarded} / ${grading.totalMax} (${Math.round(grading.percentage)}%)`
      );
      annotatedPage.drawRectangle({
        x: sideX,
        y: sy - 24,
        width: sideW,
        height: 26,
        color: COLORS.alabaster,
        borderColor: COLORS.border,
        borderWidth: 0.7
      });
      annotatedPage.drawText(totalSummaryLabel, {
        x: sideX + 10,
        y: sy - 14.5,
        size: 9.5,
        font: fontBold,
        color: COLORS.ink
      });

      const coverBandPal = scoreBandColor(grading.totalAwarded, grading.totalMax);
      const coverBandLabel = pdfLibSafe(grading.performanceBand);
      const coverBandW = Math.min(
        sideW,
        fontBold.widthOfTextAtSize(coverBandLabel, 8.2) + 16
      );
      const bandBoxY = sy - 48;
      annotatedPage.drawRectangle({
        x: sideX,
        y: bandBoxY,
        width: coverBandW,
        height: 18,
        color: coverBandPal.bg,
        borderColor: coverBandPal.border,
        borderWidth: 0.75
      });
      annotatedPage.drawText(coverBandLabel, {
        x: sideX + 8,
        y: bandBoxY + 5.5,
        size: 8.2,
        font: fontBold,
        color: coverBandPal.ink
      });
    } else {
      // Clean Continuation Page editorial notice
      annotatedPage.drawText('EXAMINER NOTES', {
        x: sideX,
        y: headerBaselineY,
        size: 7.5,
        font: fontBold,
        color: COLORS.charcoal
      });
      annotatedPage.drawLine({
        start: { x: sideX, y: headerBaselineY - 6 },
        end: { x: sideX + sideW, y: headerBaselineY - 6 },
        thickness: 0.65,
        color: COLORS.border
      });

      const noticeLines = wrapTextLines(
        fontRegular,
        "Handwritten continuation of an exam response. Full examiner notes and marks appear on the question's main page.",
        8,
        sideW - 22
      );
      const noticeH = 26 + noticeLines.length * 11.5;
      const noticeTopY = headerBaselineY - 20;

      annotatedPage.drawRectangle({
        x: sideX,
        y: noticeTopY - noticeH,
        width: sideW,
        height: noticeH,
        color: COLORS.alabaster,
        borderColor: COLORS.border,
        borderWidth: 0.65
      });
      annotatedPage.drawRectangle({
        x: sideX,
        y: noticeTopY - noticeH,
        width: 2.5,
        height: noticeH,
        color: COLORS.charcoal
      });

      annotatedPage.drawText('CONTINUATION PAGE', {
        x: sideX + 10,
        y: noticeTopY - 14,
        size: 7.2,
        font: fontBold,
        color: COLORS.charcoal
      });

      let ny = noticeTopY - 27;
      for (const nl of noticeLines) {
        annotatedPage.drawText(nl, {
          x: sideX + 10,
          y: ny,
          size: 8,
          font: fontRegular,
          color: COLORS.graphite
        });
        ny -= 11.5;
      }
    }
  }

  // ==================== PART 3: ACADEMIC INTEGRITY AUDIT PAGE (PARENT / INSTRUCTOR ONLY) ====================
  const ai = report.aiDetection;
  const showAiAudit = Boolean(
    shouldIncludeIntegrity &&
      ai &&
      (ai.status === 'COMPLETED' || ai.status === 'SKIPPED') &&
      ai.includeInInstructorPdf !== false
  );
  if (showAiAudit && ai) {
    let auditPage = outDoc.addPage([A4_W, A4_H]);
    const AUDIT_HEADER_H = 60;

    auditPage.drawRectangle({
      x: 0,
      y: A4_H - AUDIT_HEADER_H,
      width: A4_W,
      height: AUDIT_HEADER_H,
      color: COLORS.charcoal
    });
    auditPage.drawText('EDUMENAI', {
      x: M_L,
      y: A4_H - 20,
      size: 7.8,
      font: fontBold,
      color: COLORS.silverLight
    });
    auditPage.drawText(
      audience === 'parent'
        ? 'ACADEMIC INTEGRITY AUDIT (PARENT / GUARDIAN COPY)'
        : 'ACADEMIC INTEGRITY AUDIT (INSTRUCTOR / STAFF COPY)',
      {
        x: M_L,
        y: A4_H - 40,
        size: 12.5,
        font: fontBold,
        color: COLORS.white
      }
    );

    let ay = A4_H - AUDIT_HEADER_H - 22;
    const ensureAuditSpace = (neededH: number): void => {
      if (ay - neededH < BOTTOM_LIMIT) {
        auditPage = outDoc.addPage([A4_W, A4_H]);
        ay = A4_H - 40;
      }
    };
    const aiRes = ai.result;
    const prob = ai.score ?? aiRes?.overallProbability ?? 0;
    const threshold = ai.threshold ?? 65;
    const verdict =
      ai.status === 'SKIPPED'
        ? 'SHORT TEXT (SKIPPED)'
        : ai.flagged || aiRes?.verdict === 'FLAGGED_AI_ASSISTED'
          ? 'FLAGGED AI-ASSISTED'
          : aiRes?.verdict === 'MIXED_SIGNALS'
            ? 'MIXED SIGNALS'
            : 'LIKELY HUMAN';

    const boxPalette: SemanticPalette =
      ai.status === 'SKIPPED'
        ? { ink: COLORS.graphite, bg: COLORS.alabaster, border: COLORS.border }
        : ai.flagged || aiRes?.verdict === 'FLAGGED_AI_ASSISTED'
          ? { ink: COLORS.rose, bg: COLORS.roseBg, border: COLORS.roseBorder }
          : aiRes?.verdict === 'MIXED_SIGNALS'
            ? { ink: COLORS.amber, bg: COLORS.amberBg, border: COLORS.amberBorder }
            : { ink: COLORS.emerald, bg: COLORS.emeraldBg, border: COLORS.emeraldBorder };

    auditPage.drawRectangle({
      x: M_L,
      y: ay - 52,
      width: CONTENT_W,
      height: 52,
      color: boxPalette.bg,
      borderColor: boxPalette.border,
      borderWidth: 0.75
    });
    auditPage.drawRectangle({
      x: M_L,
      y: ay - 52,
      width: 2.5,
      height: 52,
      color: boxPalette.ink
    });

    auditPage.drawText(
      pdfLibSafe(
        ai.status === 'SKIPPED'
          ? `AI Content Screening: ${verdict}`
          : `AI Content Screening: ${prob}% Estimated AI Probability (Threshold: ${threshold}%) - ${verdict}`
      ),
      { x: M_L + 12, y: ay - 21, size: 9.8, font: fontBold, color: boxPalette.ink }
    );

    if (aiRes) {
      const stylo = aiRes.stylometricScore ?? prob;
      const burst = aiRes.burstinessScore ?? prob;
      const perp = aiRes.perplexityScore ?? prob;
      const wc = aiRes.localMetrics?.wordCount;
      const metricsLine =
        typeof wc === 'number'
          ? `Stylometric: ${stylo}%  |  Burstiness: ${burst}%  |  Perplexity: ${perp}%  |  Words: ${wc}`
          : `Stylometric: ${stylo}%  |  Burstiness: ${burst}%  |  Perplexity: ${perp}%`;
      auditPage.drawText(pdfLibSafe(metricsLine), {
        x: M_L + 12,
        y: ay - 38,
        size: 8.5,
        font: fontRegular,
        color: COLORS.ink
      });
    }
    ay -= 70;

    if (aiRes?.summary) {
      ensureAuditSpace(28);
      auditPage.drawText('EDUCATOR SUMMARY', {
        x: M_L,
        y: ay,
        size: 8,
        font: fontBold,
        color: COLORS.charcoal
      });
      ay -= 14;
      const sLines = wrapTextLines(fontRegular, aiRes.summary, 9, CONTENT_W);
      for (const l of sLines) {
        ensureAuditSpace(14);
        auditPage.drawText(l, {
          x: M_L,
          y: ay,
          size: 9,
          font: fontRegular,
          color: COLORS.graphite
        });
        ay -= 13;
      }
      ay -= 12;
    }

    ensureAuditSpace(24);
    auditPage.drawLine({
      start: { x: M_L, y: ay + 4 },
      end: { x: M_L + CONTENT_W, y: ay + 4 },
      thickness: 0.6,
      color: COLORS.border
    });
    ay -= 10;

    const dLines = wrapTextLines(
      fontRegular,
      `Disclaimer: ${aiRes?.disclaimer || SOW_AI_DETECTION_DISCLAIMER}`,
      8,
      CONTENT_W
    );
    for (const l of dLines) {
      ensureAuditSpace(12);
      auditPage.drawText(l, {
        x: M_L,
        y: ay,
        size: 8,
        font: fontRegular,
        color: COLORS.muted
      });
      ay -= 11;
    }
  }

  const outBytes = await outDoc.save();
  const rawSafeName = (report.studentName || 'student')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const safeName = rawSafeName || 'student';
  const suffix = shouldIncludeIntegrity
    ? audience === 'parent'
      ? '_Parent_Integrity'
      : '_Instructor_Integrity'
    : '';
  const fileName = `EdumenAI_Marked_${grading.skill}_${safeName}${suffix}.pdf`;

  return {
    buffer: Buffer.from(outBytes),
    fileName
  };
}
