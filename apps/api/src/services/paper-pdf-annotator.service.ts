import { PDFDocument, PDFFont, rgb, StandardFonts, type RGB } from 'pdf-lib';
import {
  SOW_AI_DETECTION_DISCLAIMER,
  type PdfAudienceRole,
  type PersistedReport,
  type UniversalPaperGradingResult
} from '@edumenai/shared';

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

/**
 * EdumenAI Monochrome Editorial Palette (zero navy, zero gold, zero cream).
 * Semantic accents are reserved strictly for score pills and thin 2.5pt left accent stripes.
 */
const COLORS = {
  charcoal: rgb(0.094, 0.094, 0.106), // #18181B
  ink: rgb(0.059, 0.067, 0.082), // #0F1115
  graphite: rgb(0.322, 0.322, 0.357), // #52525B
  muted: rgb(0.443, 0.443, 0.478), // #71717A
  silverLight: rgb(0.831, 0.831, 0.847), // #D4D4D8
  border: rgb(0.894, 0.894, 0.906), // #E4E4E7
  alabaster: rgb(0.957, 0.961, 0.969), // #F4F5F7
  surfaceSoft: rgb(0.976, 0.98, 0.984), // #F9FAFB
  white: rgb(1, 1, 1), // #FFFFFF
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
 * 2) Selected original script pages embedded untouched in a 3-zone wide layout with a slim Top Charcoal Strip
 *    (Numbered Score Rail | Original Exam Script | Typographic Examiner Notes)
 * 3) Academic Integrity Audit page (exclusively for Parent & Instructor copies when enabled; NEVER Students)
 */
export async function generateMarkedPaperPdfBuffer(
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

  const audienceSubtitle = shouldIncludeIntegrity
    ? audience === 'parent'
      ? 'Parent / Guardian Copy (Includes Academic Integrity Audit)'
      : 'Instructor Audit Copy (Includes Academic Integrity Audit)'
    : `Oxford AQA ${grading.skill === 'WRITING' ? '9280/W Writing' : '9280/R Reading'} Assessment`;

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

  const skillTag = grading.skill === 'WRITING' ? 'WRITING' : 'READING';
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
      const maxTopicW = marksPillX - (M_L + 14) - 8;
      const topicLine =
        wrapTextLines(fontBold, `${focus.topic}  (${focus.questionRef})`, 9, maxTopicW)[0] ||
        pdfLibSafe(focus.topic);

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

  // Question Breakdown Table — Crisp Monochrome Editorial Table
  ensureCoverSpace(56);
  page.drawText('QUESTION BREAKDOWN', {
    x: M_L,
    y: cursorY - 10,
    size: 8.5,
    font: fontBold,
    color: COLORS.charcoal
  });
  cursorY -= 16;

  const colW = [42, 54, 28, 128, CONTENT_W - 252] as const;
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

    const headers = ['Q#', 'SCORE', 'PG', 'TOPIC', 'EXAMINER NOTE'];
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
    const topicLines = wrapTextLines(fontBold, q.topic, 7.6, colW[3]! - 10);
    const noteText =
      grading.skill === 'READING' && q.studentAnswer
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

    // Q# label
    page.drawText(pdfLibSafe(`Q${q.qNum}`), {
      x: M_L + 8,
      y: cursorY - 13,
      size: 7.8,
      font: fontBold,
      color: COLORS.ink
    });

    // Clean numbered semantic score pill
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

    // Page number
    page.drawText(pdfLibSafe(String(q.pageNumber)), {
      x: M_L + colW[0]! + colW[1]! + 8,
      y: cursorY - 13,
      size: 7.8,
      font: fontRegular,
      color: COLORS.muted
    });

    // Topic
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

    // Examiner Note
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

  // ==================== PART 2: 3-ZONE ANNOTATED SELECTED SCRIPT PAGES ====================
  const totalSrcPages = srcDoc.getPageCount();
  const pagesToRender =
    grading.includedPageNumbers.length > 0
      ? grading.includedPageNumbers.filter((n) => n >= 1 && n <= totalSrcPages)
      : Array.from({ length: totalSrcPages }, (_, i) => i + 1);

  const LEFT_W = 64;
  const RIGHT_W = 224;
  const TOP_BAR_H = 24;
  const BOTTOM_PAD = 8;

  for (const pageNum of pagesToRender) {
    const srcPage = srcDoc.getPage(pageNum - 1);
    const embedded = await outDoc.embedPage(srcPage);
    const origW = Math.max(300, embedded.width);
    const origH = Math.max(400, embedded.height);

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

    // Left Rail Background (soft Alabaster #F4F5F7)
    annotatedPage.drawRectangle({
      x: 0,
      y: BOTTOM_PAD,
      width: LEFT_W,
      height: origH,
      color: COLORS.alabaster
    });

    // Right Rail Background (pure white #FFFFFF)
    annotatedPage.drawRectangle({
      x: LEFT_W + origW,
      y: BOTTOM_PAD,
      width: RIGHT_W,
      height: origH,
      color: COLORS.white
    });

    // Center Zone: Original student exam script page embedded untouched directly below Top Charcoal Strip
    annotatedPage.drawPage(embedded, {
      x: LEFT_W,
      y: BOTTOM_PAD,
      width: origW,
      height: origH
    });

    // Hairline right rule for Left Rail
    annotatedPage.drawLine({
      start: { x: LEFT_W, y: BOTTOM_PAD },
      end: { x: LEFT_W, y: contentTopY },
      thickness: 0.75,
      color: COLORS.border
    });

    // Crisp 1pt divider between Center Zone and Right Rail
    annotatedPage.drawLine({
      start: { x: LEFT_W + origW, y: BOTTOM_PAD },
      end: { x: LEFT_W + origW, y: contentTopY },
      thickness: 1,
      color: COLORS.silverLight
    });

    // Subtle hairline at bottom edge of the 3 zones
    annotatedPage.drawLine({
      start: { x: 0, y: BOTTOM_PAD },
      end: { x: canvasW, y: BOTTOM_PAD },
      thickness: 0.5,
      color: COLORS.border
    });

    // Slim Top Charcoal Strip (#18181B, 24pt height) spanning ALL 3 zones across the TOP
    annotatedPage.drawRectangle({
      x: 0,
      y: contentTopY,
      width: canvasW,
      height: TOP_BAR_H,
      color: COLORS.charcoal
    });

    const topLeftLabel = pdfLibSafe(`EDUMENAI  |  Page ${pageNum} of ${totalSrcPages}`);
    annotatedPage.drawText(topLeftLabel, {
      x: 12,
      y: contentTopY + 8.5,
      size: 8,
      font: fontBold,
      color: COLORS.white
    });

    const pMarks = grading.pageMarks[String(pageNum)];
    const pageQuestions = grading.questions
      .filter((q) => q.pageNumber === pageNum)
      .sort((a, b) => (a.yPercent ?? 35) - (b.yPercent ?? 35));

    const topRightLabel =
      pMarks && pMarks.max > 0
        ? pdfLibSafe(`Page Score: ${pMarks.awarded} / ${pMarks.max}`)
        : pageQuestions.length > 0
          ? pdfLibSafe(
              `Page Score: ${pageQuestions.reduce((s, q) => s + q.awardedMarks, 0)} / ${pageQuestions.reduce((s, q) => s + q.maxMarks, 0)}`
            )
          : 'Reference / Cover Page';

    annotatedPage.drawText(topRightLabel, {
      x: canvasW - 12 - fontBold.widthOfTextAtSize(topRightLabel, 8),
      y: contentTopY + 8.5,
      size: 8,
      font: fontBold,
      color: pMarks && pMarks.max > 0 ? COLORS.white : COLORS.silverLight
    });

    // Right Sidebar Micro-Header (below Top Charcoal Strip)
    const sideX = LEFT_W + origW + 12;
    const sideW = RIGHT_W - 24;
    const headerBaselineY = contentTopY - 18;

    annotatedPage.drawText('EXAMINER NOTES', {
      x: sideX,
      y: headerBaselineY,
      size: 7.5,
      font: fontBold,
      color: COLORS.charcoal
    });
    annotatedPage.drawLine({
      start: { x: sideX, y: headerBaselineY - 6 },
      end: { x: canvasW - 12, y: headerBaselineY - 6 },
      thickness: 0.65,
      color: COLORS.border
    });

    const notesCeilingY = headerBaselineY - 16;

    if (pageQuestions.length > 0) {
      const noteFontSize =
        pageQuestions.length >= 5
          ? 6.3
          : pageQuestions.length === 4
            ? 6.7
            : pageQuestions.length === 3
              ? 7.1
              : 7.5;
      const titleFontSize = noteFontSize + 0.8;
      const lineStep = noteFontSize + 2.3;
      const textMaxW = sideW - 12;

      interface TypographicLine {
        text: string;
        color: RGB;
        bold: boolean;
        size: number;
      }

      interface PreparedNote {
        q: typeof pageQuestions[number];
        desiredTopY: number;
        height: number;
        lines: TypographicLine[];
      }

      const notes: PreparedNote[] = pageQuestions.map((q) => {
        const lines: TypographicLine[] = [];
        const pal = scoreBandColor(q.awardedMarks, q.maxMarks);

        // Bold title line: Q01 - 8/9
        lines.push({
          text: pdfLibSafe(`Q${q.qNum} - ${q.awardedMarks} / ${q.maxMarks}`),
          color: pal.ink,
          bold: true,
          size: titleFontSize
        });

        // Writing C/L sub-score line if applicable
        if (grading.skill === 'WRITING' && (q.contentMax || q.languageMax)) {
          const cStr = `C: ${q.contentMarks ?? 0}/${q.contentMax ?? 0}${q.levelContent ? ` (${q.levelContent})` : ''}`;
          const lStr = `L: ${q.languageMarks ?? 0}/${q.languageMax ?? 0}${q.levelLanguage ? ` (${q.levelLanguage})` : ''}`;
          for (const clLine of wrapTextLines(fontBold, `${cStr} | ${lStr}`, noteFontSize, textMaxW)) {
            lines.push({
              text: clLine,
              color: COLORS.ink,
              bold: true,
              size: noteFontSize
            });
          }
        }

        // Earned points
        if (q.earnedPoints.length > 0) {
          const earnedJoined = q.earnedPoints.slice(0, 4).join('; ');
          for (const el of wrapTextLines(
            fontRegular,
            `Earned: ${earnedJoined}`,
            noteFontSize,
            textMaxW
          )) {
            lines.push({
              text: el,
              color: COLORS.emerald,
              bold: false,
              size: noteFontSize
            });
          }
        }

        // Reading expected answer or missed points
        if (grading.skill === 'READING' && q.awardedMarks < q.maxMarks && q.correctAnswer) {
          if (q.studentAnswer) {
            for (const sl of wrapTextLines(
              fontRegular,
              `Answered: ${q.studentAnswer}`,
              noteFontSize,
              textMaxW
            )) {
              lines.push({
                text: sl,
                color: COLORS.rose,
                bold: false,
                size: noteFontSize
              });
            }
          }
          for (const cl of wrapTextLines(
            fontRegular,
            `Expected: ${q.correctAnswer}`,
            noteFontSize,
            textMaxW
          )) {
            lines.push({
              text: cl,
              color: COLORS.emerald,
              bold: false,
              size: noteFontSize
            });
          }
        } else if (q.missedPoints.length > 0) {
          const missedJoined = q.missedPoints.slice(0, 3).join('; ');
          for (const ml of wrapTextLines(
            fontRegular,
            `Missed: ${missedJoined}`,
            noteFontSize,
            textMaxW
          )) {
            lines.push({
              text: ml,
              color: COLORS.rose,
              bold: false,
              size: noteFontSize
            });
          }
        }

        // Examiner Note
        if (q.examinerNote) {
          for (const nl of wrapTextLines(
            fontRegular,
            `Note: ${q.examinerNote}`,
            noteFontSize,
            textMaxW
          )) {
            lines.push({
              text: nl,
              color: COLORS.graphite,
              bold: false,
              size: noteFontSize
            });
          }
        }

        // Revision Tip
        if (q.revisionTip) {
          for (const tl of wrapTextLines(
            fontRegular,
            `Tip: ${q.revisionTip}`,
            noteFontSize,
            textMaxW
          )) {
            lines.push({
              text: tl,
              color: COLORS.amber,
              bold: false,
              size: noteFontSize
            });
          }
        }

        const height = Math.max(28, lines.length * lineStep + 6);
        const yFrac = Math.min(0.86, Math.max(0.06, (q.yPercent ?? 35) / 100));
        const desiredTopY = notesCeilingY - yFrac * Math.max(120, origH - 72);

        return { q, desiredTopY, height, lines };
      });

      // Downward collision avoidance pass for Right Rail typographic notes
      const noteGap = 11;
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

      // Upward compression pass if the last note pushed upward past earlier notes
      for (let i = notePositions.length - 2; i >= 0; i--) {
        const curr = notePositions[i]!;
        const next = notePositions[i + 1]!;
        const minAllowedBottom = next.topY + noteGap;
        if (curr.topY - curr.note.height < minAllowedBottom) {
          curr.topY = Math.min(notesCeilingY, minAllowedBottom + curr.note.height);
        }
      }

      // Render Right Rail Typographic Notes (NO heavy boxed rectangles!) & Left Rail Numbered Score Pills
      let prevBadgeBottomY = contentTopY - 12;

      for (let idx = 0; idx < notePositions.length; idx++) {
        const { note, topY } = notePositions[idx]!;
        const { q } = note;
        const pal = scoreBandColor(q.awardedMarks, q.maxMarks);

        // Crisp hairline divider above 2nd+ notes in Right Rail
        if (idx > 0) {
          const dividerY = Math.min(notesCeilingY, topY + 5.5);
          annotatedPage.drawLine({
            start: { x: sideX, y: dividerY },
            end: { x: canvasW - 12, y: dividerY },
            thickness: 0.55,
            color: COLORS.border
          });
        }

        // Thin 2.5pt left semantic accent stripe (Emerald / Amber / Rose)
        annotatedPage.drawRectangle({
          x: sideX,
          y: topY - note.height + 2,
          width: 2.5,
          height: Math.max(16, note.height - 4),
          color: pal.ink
        });

        // Clean typographic lines
        let textY = topY - noteFontSize - 1;
        for (const item of note.lines) {
          if (textY < BOTTOM_PAD + 6) break;
          annotatedPage.drawText(item.text, {
            x: sideX + 8,
            y: textY,
            size: item.size,
            font: item.bold ? fontBold : fontRegular,
            color: item.color
          });
          textY -= lineStep;
        }

        // Left Rail: Clean Numbered Score Pill ONLY (ZERO ticks, ZERO crosses!)
        const hasWritingSub =
          grading.skill === 'WRITING' &&
          (q.contentMax !== undefined || q.languageMax !== undefined);
        const badgeH = hasWritingSub ? 38 : 29;
        let badgeTop = Math.min(note.desiredTopY, prevBadgeBottomY - 10);
        if (badgeTop - badgeH < BOTTOM_PAD + 8) {
          badgeTop = BOTTOM_PAD + 8 + badgeH;
        }
        prevBadgeBottomY = badgeTop - badgeH;

        // Dark charcoal Q# micro-label
        annotatedPage.drawText(pdfLibSafe(`Q${q.qNum}`), {
          x: 7,
          y: badgeTop - 8,
          size: 7.4,
          font: fontBold,
          color: COLORS.charcoal
        });

        // Semantic tinted score pill (e.g. "8 / 9")
        const pillX = 7;
        const pillY = badgeTop - 25;
        const pillW = LEFT_W - 16;
        const pillH = 14.5;
        annotatedPage.drawRectangle({
          x: pillX,
          y: pillY,
          width: pillW,
          height: pillH,
          color: pal.bg,
          borderColor: pal.border,
          borderWidth: 0.75
        });

        const scoreLabel = pdfLibSafe(`${q.awardedMarks} / ${q.maxMarks}`);
        const scoreLabelW = fontBold.widthOfTextAtSize(scoreLabel, 7.8);
        annotatedPage.drawText(scoreLabel, {
          x: pillX + Math.max(3, (pillW - scoreLabelW) / 2),
          y: pillY + 4.3,
          size: 7.8,
          font: fontBold,
          color: pal.ink
        });

        // Compact Writing C / L sub-caption underneath pill
        if (hasWritingSub) {
          const clCaption = pdfLibSafe(`C:${q.contentMarks ?? 0} L:${q.languageMarks ?? 0}`);
          annotatedPage.drawText(clCaption, {
            x: 7,
            y: badgeTop - 34.5,
            size: 6.2,
            font: fontRegular,
            color: COLORS.graphite
          });
        }

        // Subtle connector hairline from pill to center exam script border
        annotatedPage.drawLine({
          start: { x: pillX + pillW, y: pillY + pillH / 2 },
          end: { x: LEFT_W, y: pillY + pillH / 2 },
          thickness: 0.75,
          color: pal.ink
        });
      }
    } else {
      // Quiet editorial micro-note on cover / reference pages with no graded questions
      annotatedPage.drawText('No graded questions on this page.', {
        x: sideX,
        y: notesCeilingY - 8,
        size: 7.4,
        font: fontRegular,
        color: COLORS.muted
      });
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
    const auditPage = outDoc.addPage([A4_W, A4_H]);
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
  const safeName = (report.studentName || 'student').replace(/\s+/g, '_');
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
