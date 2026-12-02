import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts, type RGB } from 'pdf-lib';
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
  '\u2713': 'OK',
  '\u2717': 'X',
  '\u00B7': '-'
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
  if (!safe) return [];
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
      // Character split ultra-long tokens safely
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

const COLORS = {
  navy: rgb(0.094, 0.133, 0.216), // #182237
  gold: rgb(0.71, 0.561, 0.325), // #B58F53
  cream: rgb(0.973, 0.965, 0.945),
  slate: rgb(0.22, 0.25, 0.31),
  dark: rgb(0.11, 0.13, 0.17),
  muted: rgb(0.42, 0.46, 0.52),
  white: rgb(1, 1, 1),
  border: rgb(0.84, 0.86, 0.9),
  cardBg: rgb(0.975, 0.98, 0.99),
  green: rgb(0.09, 0.52, 0.25),
  greenBg: rgb(0.91, 0.97, 0.93),
  amber: rgb(0.75, 0.42, 0.04),
  amberBg: rgb(0.99, 0.95, 0.85),
  red: rgb(0.75, 0.16, 0.16),
  redBg: rgb(0.99, 0.91, 0.91)
};

function scoreBandColor(awarded: number, max: number): { ink: RGB; bg: RGB } {
  const ratio = max > 0 ? awarded / max : 0;
  if (ratio >= 0.75) return { ink: COLORS.green, bg: COLORS.greenBg };
  if (ratio >= 0.45) return { ink: COLORS.amber, bg: COLORS.amberBg };
  return { ink: COLORS.red, bg: COLORS.redBg };
}

function drawTickIcon(page: PDFPage, x: number, y: number, color: RGB): void {
  page.drawLine({ start: { x, y: y + 3.5 }, end: { x: x + 3, y }, thickness: 1.5, color });
  page.drawLine({ start: { x: x + 3, y }, end: { x: x + 8, y: y + 7 }, thickness: 1.5, color });
}

function drawCrossIcon(page: PDFPage, x: number, y: number, color: RGB): void {
  page.drawLine({ start: { x, y }, end: { x: x + 6.5, y: y + 6.5 }, thickness: 1.5, color });
  page.drawLine({ start: { x, y: y + 6.5 }, end: { x: x + 6.5, y }, thickness: 1.5, color });
}

export interface GenerateMarkedPaperPdfParams {
  report: PersistedReport;
  grading: UniversalPaperGradingResult;
  sourcePdfBytes: Uint8Array | Buffer;
  includeIntegrity?: boolean;
  audience?: PdfAudienceRole;
}

/**
 * Generates an agency-grade multi-page PDF combining:
 * 1) Cover Performance Report, Revision Focus cards & Question Breakdown table
 * 2) Selected original script pages embedded untouched in a 3-zone wide layout (Score badges | Page | Examiner Notes)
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

  // ==================== PART 1: REPORT SUMMARY PAGES ====================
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

  // Top Header Bar
  const HEADER_H = 62;
  page.drawRectangle({
    x: 0,
    y: A4_H - HEADER_H,
    width: A4_W,
    height: HEADER_H,
    color: COLORS.navy
  });
  page.drawRectangle({
    x: 0,
    y: A4_H - HEADER_H - 3,
    width: A4_W,
    height: 3,
    color: COLORS.gold
  });

  page.drawText('GRADING REPORT', {
    x: M_L,
    y: A4_H - 28,
    size: 18,
    font: fontBold,
    color: COLORS.white
  });

  const audienceSubtitle = shouldIncludeIntegrity
    ? audience === 'parent'
      ? `EdumenAI - Parent / Guardian Copy (Includes Academic Integrity Audit)`
      : `EdumenAI - Instructor Audit Copy (Includes Academic Integrity Audit)`
    : `EdumenAI - Oxford AQA ${grading.skill === 'WRITING' ? '9280/W Writing' : '9280/R Reading'} Performance Report`;

  page.drawText(pdfLibSafe(audienceSubtitle), {
    x: M_L,
    y: A4_H - 46,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.82, 0.86, 0.93)
  });

  const dateText = new Date(report.createdAt).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
  page.drawText(pdfLibSafe(dateText), {
    x: A4_W - M_R - fontRegular.widthOfTextAtSize(dateText, 9.5),
    y: A4_H - 28,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.82, 0.86, 0.93)
  });

  cursorY = A4_H - HEADER_H - 16;

  // Student Metadata Strip
  const studentMeta = `Student: ${report.studentName || 'Student'}   |   Group: ${report.studentClass || report.studentSchool || 'General'}${grading.detectedPaperCode ? `   |   Paper Code: ${grading.detectedPaperCode}` : ''}`;
  page.drawRectangle({
    x: M_L,
    y: cursorY - 22,
    width: CONTENT_W,
    height: 22,
    color: COLORS.cream,
    borderColor: COLORS.gold,
    borderWidth: 0.75
  });
  page.drawText(pdfLibSafe(studentMeta), {
    x: M_L + 10,
    y: cursorY - 14.5,
    size: 8.5,
    font: fontBold,
    color: COLORS.navy
  });
  cursorY -= 32;

  // Big Score Banner
  const scorePalette = scoreBandColor(grading.totalAwarded, grading.totalMax);
  const BANNER_H = 62;
  page.drawRectangle({
    x: M_L,
    y: cursorY - BANNER_H,
    width: CONTENT_W,
    height: BANNER_H,
    color: COLORS.white,
    borderColor: COLORS.border,
    borderWidth: 1
  });
  page.drawRectangle({
    x: M_L,
    y: cursorY - BANNER_H,
    width: 5,
    height: BANNER_H,
    color: scorePalette.ink
  });

  const bigScoreStr = `${grading.totalAwarded} / ${grading.totalMax}`;
  page.drawText(bigScoreStr, {
    x: M_L + 16,
    y: cursorY - 30,
    size: 24,
    font: fontBold,
    color: scorePalette.ink
  });
  page.drawText(`${grading.percentage}%`, {
    x: M_L + 16,
    y: cursorY - 47,
    size: 11,
    font: fontBold,
    color: COLORS.muted
  });

  const bandX = M_L + 145;
  page.drawText(pdfLibSafe(grading.performanceBand), {
    x: bandX,
    y: cursorY - 25,
    size: 13.5,
    font: fontBold,
    color: COLORS.dark
  });

  // Progress Bar
  const barW = CONTENT_W - 165;
  const barY = cursorY - 42;
  page.drawRectangle({
    x: bandX,
    y: barY,
    width: barW,
    height: 8,
    color: rgb(0.91, 0.92, 0.94)
  });
  const fillW = Math.max(4, (barW * Math.min(100, Math.max(0, grading.percentage))) / 100);
  page.drawRectangle({
    x: bandX,
    y: barY,
    width: fillW,
    height: 8,
    color: scorePalette.ink
  });

  cursorY -= BANNER_H + 14;

  // Paper Mismatch Warning Banner if triggered
  if (grading.paperMismatchWarning) {
    const warnLines = wrapTextLines(fontRegular, grading.paperMismatchWarning, 8.5, CONTENT_W - 24);
    const warnH = Math.max(28, warnLines.length * 12 + 12);
    ensureCoverSpace(warnH + 10);
    page.drawRectangle({
      x: M_L,
      y: cursorY - warnH,
      width: CONTENT_W,
      height: warnH,
      color: COLORS.amberBg,
      borderColor: COLORS.amber,
      borderWidth: 0.8
    });
    let wy = cursorY - 14;
    for (const line of warnLines) {
      page.drawText(line, { x: M_L + 10, y: wy, size: 8.5, font: fontRegular, color: COLORS.amber });
      wy -= 11.5;
    }
    cursorY -= warnH + 12;
  }

  // Overall Summary
  ensureCoverSpace(36);
  page.drawText('OVERALL SUMMARY', {
    x: M_L,
    y: cursorY - 10,
    size: 9.5,
    font: fontBold,
    color: COLORS.navy
  });
  cursorY -= 18;
  for (const summaryLine of grading.overallSummary) {
    const lines = wrapTextLines(fontRegular, `* ${summaryLine}`, 8.5, CONTENT_W - 8);
    ensureCoverSpace(lines.length * 11.5 + 4);
    for (const l of lines) {
      page.drawText(l, { x: M_L + 4, y: cursorY - 8, size: 8.5, font: fontRegular, color: COLORS.slate });
      cursorY -= 11.5;
    }
  }
  cursorY -= 10;

  // Time to Focus Your Revision Cards
  if (grading.revisionFocus.length > 0) {
    ensureCoverSpace(40);
    page.drawText('TIME TO FOCUS YOUR REVISION', {
      x: M_L,
      y: cursorY - 10,
      size: 9.5,
      font: fontBold,
      color: COLORS.navy
    });
    cursorY -= 18;

    for (const focus of grading.revisionFocus) {
      const adviceLines = wrapTextLines(fontRegular, focus.advice, 8, CONTENT_W - 24);
      const cardH = Math.max(38, 28 + adviceLines.length * 10.5);
      ensureCoverSpace(cardH + 6);

      page.drawRectangle({
        x: M_L,
        y: cursorY - cardH,
        width: CONTENT_W,
        height: cardH,
        color: COLORS.cardBg,
        borderColor: COLORS.border,
        borderWidth: 0.75
      });
      page.drawRectangle({
        x: M_L,
        y: cursorY - cardH,
        width: 3.5,
        height: cardH,
        color: COLORS.navy
      });

      page.drawText(pdfLibSafe(focus.topic), {
        x: M_L + 12,
        y: cursorY - 13,
        size: 9.5,
        font: fontBold,
        color: COLORS.navy
      });
      page.drawText(pdfLibSafe(`${focus.questionRef} (-${focus.marksLost})`), {
        x: M_L + 12,
        y: cursorY - 24.5,
        size: 8,
        font: fontBold,
        color: COLORS.red
      });

      let ay = cursorY - 36;
      for (const l of adviceLines) {
        page.drawText(l, { x: M_L + 12, y: ay, size: 8, font: fontRegular, color: COLORS.slate });
        ay -= 10.5;
      }
      cursorY -= cardH + 6;
    }
    cursorY -= 8;
  }

  // Question Breakdown Table
  ensureCoverSpace(56);
  page.drawText('QUESTION BREAKDOWN', {
    x: M_L,
    y: cursorY - 10,
    size: 9.5,
    font: fontBold,
    color: COLORS.navy
  });
  cursorY -= 16;

  const colW = [38, 46, 26, 128, CONTENT_W - 238] as const;
  const drawBreakdownHeader = (): void => {
    ensureCoverSpace(28);
    page.drawRectangle({
      x: M_L,
      y: cursorY - 18,
      width: CONTENT_W,
      height: 18,
      color: COLORS.navy
    });
    const headers = ['Q', 'Score', 'Pg', 'Topic', 'Examiner Note'];
    let cx = M_L + 6;
    for (let i = 0; i < headers.length; i++) {
      page.drawText(headers[i]!, {
        x: cx,
        y: cursorY - 12.5,
        size: 8,
        font: fontBold,
        color: COLORS.white
      });
      cx += colW[i]!;
    }
    cursorY -= 18;
  };

  drawBreakdownHeader();

  for (let rowIdx = 0; rowIdx < grading.questions.length; rowIdx++) {
    const q = grading.questions[rowIdx]!;
    const topicLines = wrapTextLines(fontBold, q.topic, 7.5, colW[3]! - 10);
    const noteText =
      grading.skill === 'READING' && q.studentAnswer
        ? `Ans: ${q.studentAnswer}${q.correctAnswer && q.awardedMarks < q.maxMarks ? ` (Expected: ${q.correctAnswer})` : ''}. ${q.examinerNote}`
        : q.examinerNote;
    const noteLines = wrapTextLines(fontRegular, noteText, 7.5, colW[4]! - 10);
    const maxLines = Math.max(topicLines.length, noteLines.length, 1);
    const rowH = Math.max(18, maxLines * 9.8 + 8);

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
        color: rgb(0.985, 0.987, 0.992)
      });
    }

    const qPal = scoreBandColor(q.awardedMarks, q.maxMarks);
    page.drawRectangle({
      x: M_L,
      y: cursorY - rowH,
      width: 2.5,
      height: rowH,
      color: qPal.ink
    });

    page.drawText(pdfLibSafe(`Q${q.qNum}`), {
      x: M_L + 6,
      y: cursorY - 11.5,
      size: 7.8,
      font: fontBold,
      color: COLORS.navy
    });
    page.drawText(pdfLibSafe(`${q.awardedMarks}/${q.maxMarks}`), {
      x: M_L + colW[0]! + 6,
      y: cursorY - 11.5,
      size: 7.8,
      font: fontBold,
      color: qPal.ink
    });
    page.drawText(pdfLibSafe(String(q.pageNumber)), {
      x: M_L + colW[0]! + colW[1]! + 6,
      y: cursorY - 11.5,
      size: 7.8,
      font: fontRegular,
      color: COLORS.muted
    });

    let ty = cursorY - 11.5;
    for (const tl of topicLines) {
      page.drawText(tl, {
        x: M_L + colW[0]! + colW[1]! + colW[2]! + 6,
        y: ty,
        size: 7.5,
        font: fontBold,
        color: COLORS.dark
      });
      ty -= 9.8;
    }

    let ny = cursorY - 11.5;
    for (const nl of noteLines) {
      page.drawText(nl, {
        x: M_L + colW[0]! + colW[1]! + colW[2]! + colW[3]! + 6,
        y: ny,
        size: 7.5,
        font: fontRegular,
        color: COLORS.slate
      });
      ny -= 9.8;
    }

    page.drawLine({
      start: { x: M_L, y: cursorY - rowH },
      end: { x: M_L + CONTENT_W, y: cursorY - rowH },
      thickness: 0.4,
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

  const LEFT_W = 62;
  const RIGHT_W = 218;
  const FOOTER_H = 22;

  for (const pageNum of pagesToRender) {
    const srcPage = srcDoc.getPage(pageNum - 1);
    const embedded = await outDoc.embedPage(srcPage);
    const origW = Math.max(300, embedded.width);
    const origH = Math.max(400, embedded.height);

    const canvasW = LEFT_W + origW + RIGHT_W;
    const canvasH = origH + FOOTER_H;
    const annotatedPage = outDoc.addPage([canvasW, canvasH]);

    // Left & Right margin background panels
    annotatedPage.drawRectangle({
      x: 0,
      y: FOOTER_H,
      width: LEFT_W,
      height: origH,
      color: rgb(0.988, 0.99, 0.995)
    });
    annotatedPage.drawRectangle({
      x: LEFT_W + origW,
      y: FOOTER_H,
      width: RIGHT_W,
      height: origH,
      color: COLORS.white
    });

    // Original page untouched in middle zone
    annotatedPage.drawPage(embedded, {
      x: LEFT_W,
      y: FOOTER_H,
      width: origW,
      height: origH
    });

    // Crisp divider rule between exam page and right sidebar
    annotatedPage.drawLine({
      start: { x: LEFT_W + origW, y: FOOTER_H },
      end: { x: LEFT_W + origW, y: canvasH },
      thickness: 1.5,
      color: COLORS.navy
    });

    // Right Sidebar Header
    const sideX = LEFT_W + origW + 10;
    const sideW = RIGHT_W - 20;
    annotatedPage.drawText('EXAMINER NOTES', {
      x: sideX,
      y: canvasH - 18,
      size: 7.8,
      font: fontBold,
      color: COLORS.navy
    });
    annotatedPage.drawText('Feedback only - not on student work', {
      x: sideX,
      y: canvasH - 28,
      size: 6.5,
      font: fontRegular,
      color: COLORS.muted
    });
    annotatedPage.drawLine({
      start: { x: sideX, y: canvasH - 34 },
      end: { x: canvasW - 10, y: canvasH - 34 },
      thickness: 0.6,
      color: COLORS.border
    });

    // Questions belonging to this page
    const pageQuestions = grading.questions
      .filter((q) => q.pageNumber === pageNum)
      .sort((a, b) => (a.yPercent ?? 35) - (b.yPercent ?? 35));

    if (pageQuestions.length > 0) {
      // Adaptive font size when several questions share a single page
      const cardFontSize = pageQuestions.length >= 4 ? 6.4 : pageQuestions.length === 3 ? 6.8 : 7.2;
      const lineStep = cardFontSize + 2.2;

      interface PreparedCard {
        q: typeof pageQuestions[number];
        desiredTopY: number;
        height: number;
        blocks: Array<{ lines: string[]; color: RGB; bold: boolean }>;
      }

      const cards: PreparedCard[] = pageQuestions.map((q) => {
        const blocks: PreparedCard['blocks'] = [];
        const headerColor = scoreBandColor(q.awardedMarks, q.maxMarks).ink;
        blocks.push({
          lines: [pdfLibSafe(`Q${q.qNum} - ${q.awardedMarks}/${q.maxMarks}`)],
          color: headerColor,
          bold: true
        });

        if (grading.skill === 'WRITING' && (q.levelContent || q.levelLanguage)) {
          blocks.push({
            lines: [
              pdfLibSafe(
                `Content: ${q.contentMarks ?? 0}/${q.contentMax ?? 0} (${q.levelContent || ''}) | Lang: ${q.languageMarks ?? 0}/${q.languageMax ?? 0} (${q.levelLanguage || ''})`
              )
            ],
            color: COLORS.navy,
            bold: true
          });
        }

        if (q.earnedPoints.length > 0) {
          blocks.push({ lines: ['Earned:'], color: COLORS.green, bold: true });
          for (const ep of q.earnedPoints.slice(0, 5)) {
            blocks.push({
              lines: wrapTextLines(fontRegular, ep, cardFontSize, sideW - 14),
              color: COLORS.green,
              bold: false
            });
          }
        }

        if (grading.skill === 'READING' && q.awardedMarks < q.maxMarks && q.correctAnswer) {
          if (q.studentAnswer) {
            blocks.push({
              lines: wrapTextLines(fontRegular, `Wrong: ${q.studentAnswer}`, cardFontSize, sideW - 14),
              color: COLORS.red,
              bold: false
            });
          }
          blocks.push({
            lines: wrapTextLines(fontRegular, `Correct: ${q.correctAnswer}`, cardFontSize, sideW - 14),
            color: COLORS.green,
            bold: false
          });
        } else if (q.missedPoints.length > 0) {
          blocks.push({ lines: ['Missed:'], color: COLORS.red, bold: true });
          for (const mp of q.missedPoints.slice(0, 3)) {
            blocks.push({
              lines: wrapTextLines(fontRegular, mp, cardFontSize, sideW - 14),
              color: COLORS.red,
              bold: false
            });
          }
        }

        if (q.examinerNote) {
          blocks.push({
            lines: wrapTextLines(fontRegular, q.examinerNote, cardFontSize, sideW - 14),
            color: COLORS.slate,
            bold: false
          });
        }

        const totalLines = blocks.reduce((acc, b) => acc + b.lines.length, 0);
        const cardH = Math.max(42, totalLines * lineStep + 14);
        const yFrac = Math.min(0.88, Math.max(0.08, (q.yPercent ?? 35) / 100));
        const desiredTopY = canvasH - 42 - yFrac * (origH - 60);

        return { q, desiredTopY, height: cardH, blocks };
      });

      // Collision avoidance downward pass for right sidebar cards
      let prevBottomY = canvasH - 40;
      const cardPositions: Array<{ card: PreparedCard; topY: number }> = [];
      for (const card of cards) {
        let topY = Math.min(card.desiredTopY, prevBottomY - 6);
        if (topY - card.height < FOOTER_H + 8) {
          topY = Math.max(FOOTER_H + 8 + card.height, topY);
        }
        cardPositions.push({ card, topY });
        prevBottomY = topY - card.height;
      }

      // Draw right sidebar cards & left margin score badges
      let prevBadgeBottomY = canvasH - 20;
      for (const { card, topY } of cardPositions) {
        const { q } = card;
        const pal = scoreBandColor(q.awardedMarks, q.maxMarks);

        // Right Examiner Note Card
        annotatedPage.drawRectangle({
          x: sideX,
          y: topY - card.height,
          width: sideW,
          height: card.height,
          color: COLORS.cardBg,
          borderColor: COLORS.border,
          borderWidth: 0.7
        });

        let textY = topY - 10;
        for (const blk of card.blocks) {
          for (const line of blk.lines) {
            annotatedPage.drawText(line, {
              x: sideX + 7,
              y: textY,
              size: cardFontSize,
              font: blk.bold ? fontBold : fontRegular,
              color: blk.color
            });
            textY -= lineStep;
          }
          textY -= 1.5;
        }

        // Left Margin Score Badge
        const BADGE_H = 38;
        let badgeTop = Math.min(card.desiredTopY, prevBadgeBottomY - 8);
        if (badgeTop - BADGE_H < FOOTER_H + 8) {
          badgeTop = FOOTER_H + 8 + BADGE_H;
        }
        prevBadgeBottomY = badgeTop - BADGE_H;

        annotatedPage.drawText(pdfLibSafe(`Q${q.qNum}`), {
          x: 6,
          y: badgeTop - 9,
          size: 7.5,
          font: fontBold,
          color: COLORS.navy
        });

        annotatedPage.drawRectangle({
          x: 6,
          y: badgeTop - 25,
          width: LEFT_W - 14,
          height: 14,
          color: pal.bg,
          borderColor: pal.ink,
          borderWidth: 0.8
        });
        annotatedPage.drawText(pdfLibSafe(`${q.awardedMarks}/${q.maxMarks}`), {
          x: 11,
          y: badgeTop - 21,
          size: 8,
          font: fontBold,
          color: pal.ink
        });

        // Tick / Cross vector indicator
        if (q.awardedMarks === q.maxMarks) {
          drawTickIcon(annotatedPage, 8, badgeTop - 35, COLORS.green);
        } else if (q.awardedMarks === 0) {
          drawCrossIcon(annotatedPage, 8, badgeTop - 35, COLORS.red);
        } else {
          drawTickIcon(annotatedPage, 8, badgeTop - 35, COLORS.amber);
          drawCrossIcon(annotatedPage, 20, badgeTop - 35, COLORS.red);
        }

        // Dotted-look connector tick to exam box edge
        annotatedPage.drawLine({
          start: { x: LEFT_W - 8, y: badgeTop - 18 },
          end: { x: LEFT_W, y: badgeTop - 18 },
          thickness: 0.75,
          color: pal.ink
        });
      }
    }

    // Bottom Footer Bar
    annotatedPage.drawRectangle({
      x: 0,
      y: 0,
      width: canvasW,
      height: FOOTER_H,
      color: COLORS.navy
    });
    annotatedPage.drawText('MARKED - EdumenAI', {
      x: 10,
      y: 7.5,
      size: 7.5,
      font: fontBold,
      color: COLORS.white
    });

    const pMarks = grading.pageMarks[String(pageNum)];
    if (pMarks && pMarks.max > 0) {
      const pmLabel = `Page marks: ${pMarks.awarded}/${pMarks.max}`;
      annotatedPage.drawText(pmLabel, {
        x: LEFT_W + origW / 2 - fontBold.widthOfTextAtSize(pmLabel, 8) / 2,
        y: 7.5,
        size: 8,
        font: fontBold,
        color: COLORS.white
      });
    }

    const pgLabel = `Exam Page ${pageNum}`;
    annotatedPage.drawText(pgLabel, {
      x: canvasW - 10 - fontRegular.widthOfTextAtSize(pgLabel, 7.5),
      y: 7.5,
      size: 7.5,
      font: fontRegular,
      color: rgb(0.8, 0.85, 0.92)
    });
  }

  // ==================== PART 3: ACADEMIC INTEGRITY AUDIT PAGE (STAFF / PARENT ONLY) ====================
  const ai = report.aiDetection;
  const showAiAudit = Boolean(
    shouldIncludeIntegrity &&
      ai &&
      (ai.status === 'COMPLETED' || ai.status === 'SKIPPED') &&
      ai.includeInInstructorPdf !== false
  );
  if (showAiAudit && ai) {
    const auditPage = outDoc.addPage([A4_W, A4_H]);
    auditPage.drawRectangle({
      x: 0,
      y: A4_H - 52,
      width: A4_W,
      height: 52,
      color: COLORS.navy
    });
    auditPage.drawText(
      audience === 'parent'
        ? 'ACADEMIC INTEGRITY AUDIT (PARENT / GUARDIAN COPY)'
        : 'ACADEMIC INTEGRITY AUDIT (INSTRUCTOR / STAFF COPY)',
      { x: M_L, y: A4_H - 32, size: 12.5, font: fontBold, color: COLORS.white }
    );

    let ay = A4_H - 80;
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

    const boxPalette =
      ai.status === 'SKIPPED'
        ? { ink: COLORS.muted, bg: COLORS.cardBg }
        : ai.flagged || aiRes?.verdict === 'FLAGGED_AI_ASSISTED'
          ? { ink: COLORS.red, bg: COLORS.redBg }
          : { ink: COLORS.green, bg: COLORS.greenBg };

    auditPage.drawRectangle({
      x: M_L,
      y: ay - 48,
      width: CONTENT_W,
      height: 48,
      color: boxPalette.bg,
      borderColor: COLORS.border,
      borderWidth: 0.8
    });
    auditPage.drawText(
      pdfLibSafe(
        ai.status === 'SKIPPED'
          ? `AI Content Screening: ${verdict}`
          : `AI Content Screening: ${prob}% Estimated AI Probability (Threshold: ${threshold}%) - ${verdict}`
      ),
      { x: M_L + 12, y: ay - 20, size: 10, font: fontBold, color: boxPalette.ink }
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
        y: ay - 36,
        size: 8.5,
        font: fontRegular,
        color: COLORS.dark
      });
    }
    ay -= 66;

    if (aiRes?.summary) {
      const sLines = wrapTextLines(fontRegular, `Summary: ${aiRes.summary}`, 9, CONTENT_W);
      for (const l of sLines) {
        auditPage.drawText(l, { x: M_L, y: ay, size: 9, font: fontRegular, color: COLORS.dark });
        ay -= 13;
      }
      ay -= 10;
    }

    const dLines = wrapTextLines(
      fontRegular,
      `Disclaimer: ${aiRes?.disclaimer || SOW_AI_DETECTION_DISCLAIMER}`,
      8,
      CONTENT_W
    );
    for (const l of dLines) {
      auditPage.drawText(l, { x: M_L, y: ay, size: 8, font: fontRegular, color: COLORS.muted });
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
