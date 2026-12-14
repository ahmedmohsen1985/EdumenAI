import { jsPDF } from 'jspdf';
import type { PersistedReport } from '../schemas/assessment.schema.js';
import { SOW_AI_DETECTION_DISCLAIMER } from '../schemas/integrity.schema.js';
import { tokenizeExplanation } from '../utils/explanation-highlighter.js';
import { buildInteractiveReportPdf } from './interactive-report-pdf.js';
import { EDUMENAI_LOGO_ASPECT_RATIO, EDUMENAI_LOGO_DATA_URL } from './logo-asset.js';

type RgbTuple = readonly [number, number, number];
type HighlightKind = 'correction' | 'suggestion' | 'wrong' | 'correct' | false;

interface RichSpan {
  text: string;
  bold?: boolean;
  highlight?: HighlightKind;
  color?: RgbTuple;
}

interface RichToken {
  text: string;
  isSpace: boolean;
  width: number;
  bold: boolean;
  highlight: HighlightKind;
  color: RgbTuple | null;
}

type LayoutLine =
  | { isBlank: true }
  | { isBlank: false; tokens: RichToken[] };

export type PdfAudienceRole = 'student' | 'parent' | 'instructor';

export interface GenerateReportPdfOptions {
  includeIntegrity?: boolean;
  audience?: PdfAudienceRole;
}

export interface BuiltReportPdfDocument {
  doc: jsPDF;
  fileName: string;
}

export interface GeneratedReportPdfBytes {
  bytes: Uint8Array;
  fileName: string;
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
  '\u25B6': '',
  '\u25BC': '',
  '\u2713': 'v',
  '\u2717': 'x'
};

function pdfSafe(text: string | null | undefined): string {
  if (!text) return '';
  let v = String(text);
  for (const [k, replacement] of Object.entries(ASCII_MAP)) {
    v = v.split(k).join(replacement);
  }
  return v.replace(/[^\x09\x0A\x0D\x20-\x7E\u00A1-\u00FF]/g, '');
}

function countWords(str: string): number {
  if (!str) return 0;
  return str.trim().split(/\s+/).filter(Boolean).length;
}

function classifyPdfHighlight(tagName: string, attrs: string): 'correction' | 'suggestion' | false {
  const lower = tagName.toLowerCase();
  if (lower === 'ins' || lower === 'suggest') {
    return 'suggestion';
  }
  if (lower === 'span') {
    if (/class\s*=\s*["'][^"']*\b(bl|suggestion|addition)\b[^"']*["']/i.test(attrs)) {
      return 'suggestion';
    }
    if (/class\s*=\s*["'][^"']*\b(y|correction)\b[^"']*["']/i.test(attrs)) {
      return 'correction';
    }
    return false;
  }
  if (/class\s*=\s*["'][^"']*\b(suggestion|addition|bl)\b[^"']*["']/i.test(attrs)) {
    return 'suggestion';
  }
  return 'correction';
}

function parseMarkParagraphs(raw: string): RichSpan[][] {
  const normalized = (raw || '').replace(/\r\n/g, '\n');
  const rawParagraphs = normalized
    .split(/\n{2,}|\n/)
    .filter((p, idx, arr) => p.length > 0 || idx < arr.length - 1);
  const tagRegex = /<(mark|ins|suggest|span)(\s+[^>]*)?>([\s\S]*?)<\/\1>/gi;

  return rawParagraphs.map((para) => {
    const spans: RichSpan[] = [];
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    tagRegex.lastIndex = 0;

    while ((match = tagRegex.exec(para)) !== null) {
      if (match.index > lastIdx) {
        const plain = para.slice(lastIdx, match.index).replace(/<[^>]+>/g, '');
        if (plain) spans.push({ text: plain, highlight: false });
      }
      const tagName = match[1] ?? 'mark';
      const attrs = match[2] ?? '';
      const highlighted = (match[3] ?? '').replace(/<[^>]+>/g, '');
      if (highlighted) {
        spans.push({ text: highlighted, highlight: classifyPdfHighlight(tagName, attrs) });
      }
      lastIdx = match.index + match[0].length;
    }

    if (lastIdx < para.length) {
      const rest = para.slice(lastIdx).replace(/<[^>]+>/g, '');
      if (rest) spans.push({ text: rest, highlight: false });
    }

    return spans;
  });
}

function parseMarkdownParagraphs(text: string, boldColor: RgbTuple): RichSpan[][] {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  return lines.map((line) => {
    const spans: RichSpan[] = [];
    const boldRegex = /\*\*(.+?)\*\*/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = boldRegex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        spans.push({ text: line.slice(lastIndex, match.index), bold: false });
      }
      spans.push({ text: match[1] ?? '', bold: true, color: boldColor });
      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < line.length) {
      spans.push({ text: line.slice(lastIndex), bold: false });
    }

    return spans;
  });
}

/**
 * Pure TypeScript jsPDF report builder usable in both browser and Node.js 22.
 * Never includes Academic Integrity data when `audience === 'student'` or `!includeIntegrity`.
 */
export function buildReportPdfDocument(
  report: PersistedReport,
  options?: GenerateReportPdfOptions
): BuiltReportPdfDocument {
  const audience: PdfAudienceRole =
    options?.audience ?? (options?.includeIntegrity ? 'instructor' : 'student');
  const shouldIncludeIntegrity = Boolean(
    options?.includeIntegrity === true && audience !== 'student'
  );

  if (report.interactiveReport && report.interactiveReport.sections.length > 0) {
    return buildInteractiveReportPdf({
      exerciseTitle: report.exerciseTitle || report.exerciseCode,
      skill: report.interactiveReport.skill,
      paperLabel: report.exerciseCode.toUpperCase(),
      studentName: report.studentName,
      studentClass: report.studentClass || report.studentSchool || undefined,
      studentDate: report.createdAt.slice(0, 10),
      state: {
        submissionId: report.submissionId,
        reportId: report.id,
        stage: report.interactiveReport.stage,
        skill: report.interactiveReport.skill,
        examMark: report.interactiveReport.examMark,
        totalMarks: report.interactiveReport.totalMarks,
        percentage: report.interactiveReport.percentage,
        sectionScores: report.interactiveReport.sectionScores,
        questions: report.interactiveReport.questions,
        correctedCount: report.interactiveReport.correctedCount,
        inferenceNeededCount: report.interactiveReport.inferenceNeededCount,
        openInferenceCount: report.interactiveReport.openInferenceCount
      },
      sections: report.interactiveReport.sections,
      integrityLog: shouldIncludeIntegrity ? (report.integrityLog ?? null) : null,
      includeIntegrity: shouldIncludeIntegrity
    });
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const margin = { left: 15, right: 15, top: 15, bottom: 15 };
  const contentWidth = pageWidth - margin.left - margin.right; // 180 mm
  const BOTTOM = pageHeight - margin.bottom - 10; // 272 mm

  const colours = {
    primary: [16, 36, 61] as RgbTuple,         // Brand Navy #10243D
    secondary: [25, 53, 88] as RgbTuple,       // Slate Navy #193558
    gold: [183, 144, 67] as RgbTuple,          // Brand Gold #B79043
    goldLight: [212, 179, 106] as RgbTuple,    // Soft Gold #D4B36A
    silverLight: [212, 212, 216] as RgbTuple,  // Silver Light #D4D4D8
    surface: [244, 245, 247] as RgbTuple,      // Alabaster Surface #F4F5F7
    dark: [16, 36, 61] as RgbTuple,            // Deep Navy Ink #10243D
    success: [4, 120, 87] as RgbTuple,         // Emerald #047857
    danger: [190, 18, 60] as RgbTuple,         // Rose #BE123C
    wrongInk: [185, 28, 28] as RgbTuple,       // Explanation Wrong Red #B91C1C
    wrongBg: [254, 242, 242] as RgbTuple,      // Explanation Wrong Pill #FEF2F2
    correctInk: [4, 120, 87] as RgbTuple,      // Explanation Correct Emerald #047857
    correctBg: [236, 253, 245] as RgbTuple,    // Explanation Correct Pill #ECFDF5
    amber: [180, 83, 9] as RgbTuple,           // Amber #B45309
    amberBg: [255, 251, 235] as RgbTuple,      // Amber Tint #FFFBEB
    gray: [113, 113, 122] as RgbTuple,         // Muted Graphite #71717A
    white: [255, 255, 255] as RgbTuple,
    lightGreen: [236, 253, 245] as RgbTuple,   // Emerald Tint #ECFDF5
    highlightBg: [254, 240, 138] as RgbTuple,  // Yellow marker #FEF08A
    suggestionBg: [186, 230, 253] as RgbTuple, // Sky blue marker #BAE6FD
    suggestionInk: [12, 74, 110] as RgbTuple,  // Deep sky #0C4A6E
    lightGrayBg: [249, 250, 251] as RgbTuple,  // Card background #F9FAFB
    borderGray: [228, 228, 231] as RgbTuple    // Silver Hairline #E4E4E7
  };

  let y = margin.top;

  function forcePageBreak(): void {
    doc.addPage();
    y = margin.top + 5;
  }

  function checkPageBreak(neededHeight = 0): boolean {
    if (y + neededHeight > BOTTOM) {
      forcePageBreak();
      return true;
    }
    return false;
  }

  function addSectionHeader(title: string, colour: RgbTuple = colours.primary): void {
    checkPageBreak(16);
    doc.setFillColor(...colour);
    doc.roundedRect(margin.left, y, contentWidth, 8, 1.5, 1.5, 'F');
    if (colour === colours.primary || colour === colours.secondary) {
      doc.setFillColor(...colours.gold);
      doc.rect(margin.left, y, 2.2, 8, 'F');
    }
    doc.setTextColor(...colours.white);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(pdfSafe(title), margin.left + 5, y + 5.5);
    y += 12;
    doc.setTextColor(...colours.dark);
    doc.setFont('helvetica', 'normal');
  }

  function addWrappedText(
    text: string,
    x: number,
    maxWidth: number,
    fontSize = 9,
    lineHeight = 4.5,
    isBold = false
  ): void {
    doc.setFontSize(fontSize);
    doc.setFont('helvetica', isBold ? 'bold' : 'normal');
    const safe = pdfSafe(text);
    const lines = doc.splitTextToSize(safe, maxWidth) as string[];
    for (const line of lines) {
      checkPageBreak(lineHeight);
      doc.text(line, x, y);
      y += lineHeight;
    }
  }

  function layoutRichParagraphs(
    paragraphs: RichSpan[][],
    maxWidth: number,
    fontSize: number
  ): LayoutLine[] {
    doc.setFontSize(fontSize);
    const allLines: LayoutLine[] = [];

    for (const spans of paragraphs) {
      if (!spans || spans.length === 0) {
        allLines.push({ isBlank: true });
        continue;
      }

      const tokens: RichToken[] = [];
      for (const span of spans) {
        const safe = pdfSafe(span.text);
        if (!safe) continue;
        const parts = safe.split(/(\s+)/);
        for (const part of parts) {
          if (!part) continue;
          const isSpace = /^\s+$/.test(part);
          const text = isSpace ? ' ' : part;
          doc.setFont('helvetica', span.bold ? 'bold' : 'normal');
          const w = doc.getTextWidth(text);

          if (!isSpace && w > maxWidth) {
            const broken = doc.splitTextToSize(text, maxWidth) as string[];
            for (const chunk of broken) {
              tokens.push({
                text: chunk,
                isSpace: false,
                width: doc.getTextWidth(chunk),
                bold: Boolean(span.bold),
                highlight: span.highlight ?? false,
                color: span.color ?? null
              });
            }
          } else {
            tokens.push({
              text,
              isSpace,
              width: w,
              bold: Boolean(span.bold),
              highlight: span.highlight ?? false,
              color: span.color ?? null
            });
          }
        }
      }

      let currentLine: RichToken[] = [];
      let currentWidth = 0;

      const pushLine = (): void => {
        while (currentLine.length > 0 && currentLine[currentLine.length - 1]?.isSpace) {
          currentLine.pop();
        }
        allLines.push({ isBlank: false, tokens: currentLine });
        currentLine = [];
        currentWidth = 0;
      };

      for (const tok of tokens) {
        if (currentLine.length === 0 && tok.isSpace) continue;
        if (tok.isSpace && currentLine[currentLine.length - 1]?.isSpace) continue;
        if (!tok.isSpace && currentWidth + tok.width > maxWidth && currentLine.length > 0) {
          pushLine();
        }
        currentLine.push(tok);
        currentWidth += tok.width;
      }

      if (currentLine.length > 0) {
        pushLine();
      }
    }

    return allLines;
  }

  function drawRichLineTokens(
    tokens: RichToken[],
    startX: number,
    baselineY: number,
    fontSize: number,
    defaultColor: RgbTuple
  ): void {
    let cursorX = startX;
    let runStartX: number | null = null;
    let runWidth = 0;
    let runKind: Exclude<HighlightKind, false> | null = null;

    const pillTopOffset = fontSize * 0.33;
    const pillHeight = fontSize * 0.45;

    const flushHighlight = (): void => {
      if (runStartX !== null && runWidth > 0 && runKind !== null) {
        const bg =
          runKind === 'suggestion'
            ? colours.suggestionBg
            : runKind === 'wrong'
              ? colours.wrongBg
              : runKind === 'correct'
                ? colours.correctBg
                : colours.highlightBg;
        doc.setFillColor(...bg);
        doc.roundedRect(
          runStartX - 0.45,
          baselineY - pillTopOffset,
          runWidth + 0.9,
          pillHeight,
          0.6,
          0.6,
          'F'
        );
      }
      runStartX = null;
      runWidth = 0;
      runKind = null;
    };

    for (const tok of tokens) {
      if (tok.highlight) {
        if (runKind !== null && runKind !== tok.highlight) {
          flushHighlight();
        }
        if (runStartX === null) {
          runStartX = cursorX;
          runKind = tok.highlight;
        }
        runWidth += tok.width;
      } else {
        flushHighlight();
      }
      cursorX += tok.width;
    }
    flushHighlight();

    cursorX = startX;
    for (const tok of tokens) {
      if (!tok.isSpace) {
        doc.setFont('helvetica', tok.bold ? 'bold' : 'normal');
        doc.setFontSize(fontSize);
        const ink =
          tok.color ?? (tok.highlight === 'suggestion' ? colours.suggestionInk : defaultColor);
        doc.setTextColor(...ink);
        doc.text(tok.text, cursorX, baselineY);
      }
      cursorX += tok.width;
    }
  }

  function drawRichParagraphs(
    paragraphs: RichSpan[][],
    opts: {
      x?: number;
      maxWidth?: number;
      fontSize?: number;
      lineHeight?: number;
      baselineOffset?: number;
      boxX?: number;
      boxWidth?: number;
      boxBg?: RgbTuple;
      boxBorder?: RgbTuple;
      padX?: number;
      padY?: number;
      defaultColor?: RgbTuple;
    } = {}
  ): void {
    const x = opts.x ?? margin.left;
    const maxWidth = opts.maxWidth ?? contentWidth;
    const fontSize = opts.fontSize ?? 8.5;
    const lineHeight = opts.lineHeight ?? 4.6;
    const baselineOffset = opts.baselineOffset ?? 3.2;
    const padX = opts.padX ?? 0;
    const padY = opts.padY ?? 0;
    const defaultColor = opts.defaultColor ?? colours.dark;

    const hasBox = Boolean(opts.boxBg && opts.boxWidth && opts.boxX !== undefined);
    const textX = hasBox ? (opts.boxX ?? x) + padX : x;
    const textMaxW = hasBox ? (opts.boxWidth ?? maxWidth) - padX * 2 : maxWidth;
    const allLines = layoutRichParagraphs(paragraphs, textMaxW, fontSize);

    if (!hasBox) {
      for (const line of allLines) {
        if (line.isBlank) {
          y += lineHeight * 0.65;
          continue;
        }
        checkPageBreak(lineHeight);
        drawRichLineTokens(line.tokens, textX, y, fontSize, defaultColor);
        y += lineHeight;
      }
      return;
    }

    let idx = 0;
    const boxX = opts.boxX ?? margin.left;
    const boxWidth = opts.boxWidth ?? contentWidth;

    while (idx < allLines.length) {
      checkPageBreak(lineHeight + padY * 2);

      const availableHeight = BOTTOM - y;
      const maxLinesHere = Math.max(1, Math.floor((availableHeight - padY * 2) / lineHeight));
      const sliceEnd = Math.min(allLines.length, idx + maxLinesHere);
      const pageSlice = allLines.slice(idx, sliceEnd);
      const sliceHeight = pageSlice.reduce(
        (sum, l) => sum + (l.isBlank ? lineHeight * 0.65 : lineHeight),
        0
      );
      const boxHeight = sliceHeight + padY * 2;

      doc.setFillColor(...(opts.boxBg ?? colours.lightGrayBg));
      if (opts.boxBorder) {
        doc.setDrawColor(...opts.boxBorder);
        doc.setLineWidth(0.3);
        doc.roundedRect(boxX, y, boxWidth, boxHeight, 2, 2, 'FD');
      } else {
        doc.roundedRect(boxX, y, boxWidth, boxHeight, 2, 2, 'F');
      }

      let cursorY = y + padY + baselineOffset;
      for (const line of pageSlice) {
        if (line.isBlank) {
          cursorY += lineHeight * 0.65;
          continue;
        }
        drawRichLineTokens(line.tokens, textX, cursorY, fontSize, defaultColor);
        cursorY += lineHeight;
      }

      y += boxHeight;
      idx = sliceEnd;
      if (idx < allLines.length) {
        forcePageBreak();
      }
    }
  }

  // --- BRANDED HEADER BANNER (CRISP WHITE SURFACE FOR HIGH-CONTRAST PNG LOGO + NAVY/GOLD RULES) ---
  doc.setFillColor(...colours.white);
  doc.rect(0, 0, pageWidth, 33, 'F');
  doc.setFillColor(...colours.primary);
  doc.rect(0, 0, pageWidth, 2.6, 'F');
  doc.setFillColor(...colours.gold);
  doc.rect(0, 32.2, pageWidth, 1.0, 'F');

  const logoH = 11.5;
  const logoW = logoH * EDUMENAI_LOGO_ASPECT_RATIO;
  try {
    doc.addImage(EDUMENAI_LOGO_DATA_URL, 'PNG', margin.left, 10.5, logoW, logoH, undefined, 'FAST');
  } catch {
    doc.setTextColor(...colours.primary);
    doc.setFontSize(15);
    doc.setFont('helvetica', 'bold');
    doc.text('EDUMENAI', margin.left, 18);
  }

  const exerciseLabel =
    report.exerciseTitle || `Assessment: ${report.exerciseCode.toUpperCase()}`;

  const headerSubtitle = shouldIncludeIntegrity
    ? audience === 'parent'
      ? 'Oxford AQA IGCSE ESL - Parent / Guardian Copy (Includes Academic Integrity Audit)'
      : 'Oxford AQA IGCSE ESL - Instructor Audit Copy (Includes Academic Integrity Audit)'
    : 'Oxford AQA IGCSE ESL - Official AI Examiner Report';

  const headerTextMaxW = contentWidth - logoW - 8;
  const safeExerciseLabel = pdfSafe(exerciseLabel);
  doc.setFont('helvetica', 'bold');
  let titleFontSize = 13;
  doc.setFontSize(titleFontSize);
  while (titleFontSize > 9.5 && doc.getTextWidth(safeExerciseLabel) > headerTextMaxW) {
    titleFontSize -= 0.5;
    doc.setFontSize(titleFontSize);
  }
  doc.setTextColor(...colours.primary);
  doc.text(safeExerciseLabel, pageWidth - margin.right, 15.2, { align: 'right' });

  doc.setTextColor(...colours.gray);
  doc.setFontSize(8.2);
  doc.setFont('helvetica', 'normal');
  const subtitleLines = doc.splitTextToSize(pdfSafe(headerSubtitle), headerTextMaxW) as string[];
  subtitleLines.slice(0, 2).forEach((line, idx) => {
    doc.text(line, pageWidth - margin.right, 21.5 + idx * 3.8, { align: 'right' });
  });

  y = 39;

  // --- STUDENT INFO BAR ---
  doc.setFillColor(...colours.surface);
  doc.setDrawColor(...colours.borderGray);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin.left, y, contentWidth, 12, 1.5, 1.5, 'FD');

  const studentName = report.studentName || 'Student';
  const studentClass = report.studentClass || report.studentSchool || 'General';
  const examDate = new Date(report.createdAt).toLocaleDateString('en-GB');

  doc.setTextColor(...colours.dark);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text('Student:', margin.left + 4, y + 7.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...colours.primary);
  doc.text(pdfSafe(studentName), margin.left + 20, y + 7.5);

  doc.setTextColor(...colours.dark);
  doc.setFont('helvetica', 'bold');
  doc.text('Class/Group:', margin.left + 80, y + 7.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...colours.primary);
  doc.text(pdfSafe(studentClass), margin.left + 104, y + 7.5);

  doc.setTextColor(...colours.dark);
  doc.setFont('helvetica', 'bold');
  doc.text('Date:', margin.left + 145, y + 7.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...colours.primary);
  doc.text(pdfSafe(examDate), margin.left + 156, y + 7.5);

  y += 18;

  // --- MARKS OVERVIEW BOXES ---
  const boxW = (contentWidth - 8) / 3;
  const { marks } = report;

  // Total
  doc.setFillColor(...colours.primary);
  doc.setDrawColor(...colours.gold);
  doc.setLineWidth(0.6);
  doc.roundedRect(margin.left, y, boxW, 20, 2, 2, 'FD');
  doc.setTextColor(...colours.goldLight);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.text('TOTAL MARK', margin.left + boxW / 2, y + 6, { align: 'center' });
  doc.setTextColor(...colours.white);
  doc.setFontSize(16);
  doc.text(`${marks.total} / ${marks.total_max}`, margin.left + boxW / 2, y + 15, {
    align: 'center'
  });

  // Content
  doc.setFillColor(...colours.surface);
  doc.setDrawColor(...colours.borderGray);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin.left + boxW + 4, y, boxW, 20, 2, 2, 'FD');
  doc.setTextColor(...colours.gray);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.text('CONTENT & COMM.', margin.left + boxW + 4 + boxW / 2, y + 6, { align: 'center' });
  doc.setTextColor(...colours.dark);
  doc.setFontSize(15);
  doc.text(`${marks.content} / ${marks.content_max}`, margin.left + boxW + 4 + boxW / 2, y + 15, {
    align: 'center'
  });

  // Language
  doc.setFillColor(...colours.surface);
  doc.setDrawColor(...colours.borderGray);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin.left + (boxW + 4) * 2, y, boxW, 20, 2, 2, 'FD');
  doc.setTextColor(...colours.gray);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.text('LANGUAGE', margin.left + (boxW + 4) * 2 + boxW / 2, y + 6, { align: 'center' });
  doc.setTextColor(...colours.dark);
  doc.setFontSize(15);
  doc.text(
    `${marks.language} / ${marks.language_max}`,
    margin.left + (boxW + 4) * 2 + boxW / 2,
    y + 15,
    { align: 'center' }
  );

  y += 26;

  // --- TASK QUESTION ---
  addSectionHeader('TASK QUESTION', colours.primary);
  const questionParagraphs = parseMarkdownParagraphs(
    report.taskPrompt || 'No task question prompt recorded.',
    colours.primary
  );
  drawRichParagraphs(questionParagraphs, {
    x: margin.left + 2,
    maxWidth: contentWidth - 4,
    fontSize: 8.5,
    lineHeight: 4.3
  });
  y += 4;

  // --- STIMULUS MEDIA ---
  const stimulusMedia = Array.isArray(report.mediaAttachments) ? report.mediaAttachments : [];
  if (stimulusMedia.length > 0) {
    addSectionHeader(`STIMULUS MEDIA (${stimulusMedia.length})`, colours.primary);
    for (const media of stimulusMedia) {
      const dataUrl = typeof media.dataUrl === 'string' ? media.dataUrl : '';
      if (dataUrl.startsWith('data:image/')) {
        try {
          const props = doc.getImageProperties(dataUrl);
          const rawW = props.width || 800;
          const rawH = props.height || 600;
          const maxW = 110;
          const maxH = 65;
          const scale = Math.min(maxW / rawW, maxH / rawH);
          const drawW = Math.max(20, rawW * scale);
          const drawH = Math.max(15, rawH * scale);

          checkPageBreak(drawH + 12);
          const imgX = margin.left + (contentWidth - drawW) / 2;
          doc.setFillColor(...colours.lightGrayBg);
          doc.setDrawColor(...colours.borderGray);
          doc.setLineWidth(0.3);
          doc.roundedRect(imgX - 2, y, drawW + 4, drawH + 4, 1.5, 1.5, 'FD');

          const fmt =
            dataUrl.startsWith('data:image/png')
              ? 'PNG'
              : dataUrl.startsWith('data:image/webp')
                ? 'WEBP'
                : 'JPEG';
          doc.addImage(dataUrl, fmt, imgX, y + 2, drawW, drawH);
          y += drawH + 6.5;

          doc.setFontSize(7.5);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(...colours.gray);
          doc.text(
            pdfSafe(`${media.fileName} (${media.source === 'preset' ? 'Fixed Stimulus' : 'Uploaded Media'})`),
            pageWidth / 2,
            y,
            { align: 'center' }
          );
          y += 5;
          continue;
        } catch {
          // Fall through to clean file pill if jsPDF rejects image format (e.g. WEBP in Node)
        }
      }

      checkPageBreak(8);
      doc.setFillColor(...colours.lightGrayBg);
      doc.setDrawColor(...colours.borderGray);
      doc.roundedRect(margin.left + 2, y, contentWidth - 4, 6.5, 1.5, 1.5, 'FD');
      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...colours.dark);
      doc.text(
        pdfSafe(`Attached File: ${media.fileName} (${media.mimeType})`),
        margin.left + 5,
        y + 4.3
      );
      y += 9;
    }
    y += 2;
  }

  // --- STUDENT SUBMITTED ARTICLE ---
  addSectionHeader("STUDENT'S SUBMITTED RESPONSE", colours.primary);
  const words = countWords(report.finalText);
  addWrappedText(report.finalText || '', margin.left + 2, contentWidth - 4, 8.5, 4.2);
  y += 2;

  // Word count pill
  checkPageBreak(8);
  doc.setFillColor(...colours.surface);
  doc.setDrawColor(...colours.borderGray);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin.left + 2, y, 42, 5.5, 1.5, 1.5, 'FD');
  doc.setTextColor(...colours.dark);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`Word Count: ${words} words`, margin.left + 5, y + 3.8);
  y += 10;

  // --- EXAMINER VERDICT ---
  addSectionHeader('EXAMINER VERDICT', colours.secondary);
  if (report.justification?.content) {
    drawRichParagraphs(
      [
        [
          { text: 'Content: ', bold: true, color: colours.primary },
          { text: report.justification.content, bold: false }
        ]
      ],
      { x: margin.left + 2, maxWidth: contentWidth - 4, fontSize: 8.5, lineHeight: 4.3 }
    );
    y += 1.5;
  }
  if (report.justification?.language) {
    drawRichParagraphs(
      [
        [
          { text: 'Language: ', bold: true, color: colours.primary },
          { text: report.justification.language, bold: false }
        ]
      ],
      { x: margin.left + 2, maxWidth: contentWidth - 4, fontSize: 8.5, lineHeight: 4.3 }
    );
    y += 3;
  }

  // --- ERRORS DETECTED TABLE ---
  const errors = Array.isArray(report.errors) ? report.errors : [];
  if (errors.length > 0) checkPageBreak(25);
  addSectionHeader(`ERRORS IDENTIFIED (${errors.length})`, colours.primary);

  if (errors.length === 0) {
    checkPageBreak(8);
    doc.setFillColor(...colours.lightGreen);
    doc.roundedRect(margin.left, y, contentWidth, 7, 1.5, 1.5, 'F');
    doc.setTextColor(...colours.success);
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    doc.text('No significant errors flagged. Excellent control!', margin.left + 5, y + 4.8);
    y += 11;
  } else {
    const colWidths = [36, 46, 30, 68] as const;

    const drawErrorsTableHeader = (): void => {
      checkPageBreak(8);
      doc.setFillColor(...colours.surface);
      doc.rect(margin.left, y, contentWidth, 6, 'F');
      doc.setTextColor(...colours.dark);
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'bold');
      doc.text('Original', margin.left + 2, y + 4.2);
      doc.text('Correction', margin.left + colWidths[0] + 2, y + 4.2);
      doc.text('Type', margin.left + colWidths[0] + colWidths[1] + 2, y + 4.2);
      doc.text(
        'Explanation',
        margin.left + colWidths[0] + colWidths[1] + colWidths[2] + 2,
        y + 4.2
      );
      y += 6.5;
    };

    drawErrorsTableHeader();

    errors.forEach((errItem, idx) => {
      const orig = pdfSafe(errItem.original || '');
      const corr = pdfSafe(errItem.correction || '');
      const cat = pdfSafe(errItem.category || 'Error');
      const explSegments = tokenizeExplanation(
        errItem.explanation || '',
        errItem.original,
        errItem.correction
      );
      const explRichSpans: RichSpan[] = explSegments.map((seg) => {
        if (seg.kind === 'wrong') {
          return {
            text: seg.text,
            bold: true,
            color: colours.wrongInk,
            highlight: 'wrong'
          };
        }
        if (seg.kind === 'correct') {
          return {
            text: seg.text,
            bold: true,
            color: colours.correctInk,
            highlight: 'correct'
          };
        }
        return {
          text: seg.text,
          bold: false,
          color: colours.primary,
          highlight: false
        };
      });

      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'normal');
      const origLines = doc.splitTextToSize(orig, colWidths[0] - 4) as string[];
      doc.setFont('helvetica', 'bold');
      const corrLines = doc.splitTextToSize(corr, colWidths[1] - 4) as string[];
      doc.setFont('helvetica', 'normal');
      const catLines = doc.splitTextToSize(cat, colWidths[2] - 4) as string[];
      const explLayoutLines = layoutRichParagraphs([explRichSpans], colWidths[3] - 4, 7.5).filter(
        (line): line is { isBlank: false; tokens: RichToken[] } => !line.isBlank
      );
      const rowLines = Math.max(
        explLayoutLines.length,
        origLines.length,
        corrLines.length,
        catLines.length,
        1
      );
      const rowHeight = Math.max(rowLines * 3.8 + 2.5, 6.5);

      if (checkPageBreak(rowHeight)) {
        drawErrorsTableHeader();
      }

      if (idx % 2 === 1) {
        doc.setFillColor(...colours.lightGrayBg);
        doc.rect(margin.left, y - 0.5, contentWidth, rowHeight, 'F');
      }

      doc.setFontSize(7.5);
      doc.setTextColor(...colours.danger);
      doc.setFont('helvetica', 'normal');
      origLines.forEach((l, li) => doc.text(l, margin.left + 2, y + 3.5 + li * 3.8));

      doc.setTextColor(...colours.success);
      doc.setFont('helvetica', 'bold');
      corrLines.forEach((l, li) =>
        doc.text(l, margin.left + colWidths[0] + 2, y + 3.5 + li * 3.8)
      );

      doc.setTextColor(...colours.primary);
      doc.setFont('helvetica', 'normal');
      catLines.forEach((l, li) =>
        doc.text(l, margin.left + colWidths[0] + colWidths[1] + 2, y + 3.5 + li * 3.8)
      );

      const explColX = margin.left + colWidths[0] + colWidths[1] + colWidths[2] + 2;
      explLayoutLines.forEach((line, li) => {
        drawRichLineTokens(line.tokens, explColX, y + 3.5 + li * 3.8, 7.5, colours.primary);
      });
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...colours.dark);

      doc.setDrawColor(...colours.borderGray);
      doc.setLineWidth(0.2);
      doc.line(margin.left, y + rowHeight - 0.5, margin.left + contentWidth, y + rowHeight - 0.5);

      y += rowHeight;
    });
    y += 5;
  }

  // --- CONTENT & EXPANSION FEEDBACK ---
  const feedback = Array.isArray(report.contentFeedback) ? report.contentFeedback : [];
  if (feedback.length > 0) {
    addSectionHeader('CONTENT & EXPANSION FEEDBACK', colours.success);
    for (const pt of feedback) {
      const safePt = pdfSafe(pt);
      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'normal');
      const ptLines = doc.splitTextToSize(safePt, contentWidth - 9) as string[];
      const lineH = 4.3;
      checkPageBreak(ptLines.length * lineH + 1.5);

      doc.setFillColor(...colours.success);
      doc.circle(margin.left + 3.5, y - 1.1, 0.9, 'F');
      doc.setTextColor(...colours.dark);
      ptLines.forEach((line, li) => {
        doc.text(line, margin.left + 7, y + li * lineH);
      });
      y += ptLines.length * lineH + 1.5;
    }
    y += 4;
  }

  // --- CORRECTED VERSION ---
  if (report.correctedVersion) {
    checkPageBreak(24);
    addSectionHeader('CORRECTED VERSION (IMPROVED)', colours.primary);

    // Dual-Color Legend
    doc.setFillColor(...colours.highlightBg);
    doc.roundedRect(margin.left + 2, y - 1.5, 4, 3.2, 0.5, 0.5, 'F');
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...colours.gray);
    doc.text('Highlighted Correction', margin.left + 8, y + 1);

    doc.setFillColor(...colours.suggestionBg);
    doc.roundedRect(margin.left + 50, y - 1.5, 4, 3.2, 0.5, 0.5, 'F');
    doc.setTextColor(...colours.gray);
    doc.text('Suggested Enhancement', margin.left + 56, y + 1);
    y += 5.5;

    const correctedParagraphs = parseMarkParagraphs(report.correctedVersion);
    drawRichParagraphs(correctedParagraphs, {
      boxX: margin.left,
      boxWidth: contentWidth,
      boxBg: colours.lightGrayBg,
      boxBorder: colours.borderGray,
      padX: 4,
      padY: 4,
      fontSize: 8.5,
      lineHeight: 4.7,
      baselineOffset: 3.3
    });
    y += 5;
  }

  // --- ACADEMIC INTEGRITY AUDIT (PARENT & INSTRUCTOR / STAFF ONLY; NEVER STUDENT) ---
  const ai = report.aiDetection;
  const showAiScreening = Boolean(
    ai &&
      (ai.status === 'COMPLETED' || ai.status === 'SKIPPED') &&
      ai.includeInInstructorPdf !== false
  );
  if (shouldIncludeIntegrity && (report.integrityLog || showAiScreening)) {
    checkPageBreak(30);
    addSectionHeader(
      audience === 'parent'
        ? 'ACADEMIC INTEGRITY AUDIT (PARENT / GUARDIAN COPY)'
        : 'ACADEMIC INTEGRITY AUDIT (INSTRUCTOR / STAFF COPY)',
      colours.primary
    );

    // 1. AI Content Screening Sub-Block (COMPLETED or SKIPPED, when enabled)
    if (showAiScreening && ai) {
      const aiRes = ai.result;
      const prob = ai.score ?? aiRes?.overallProbability ?? 0;
      const threshold = ai.threshold ?? 65;

      const skippedSummary = (aiRes?.summary ?? '').toLowerCase();
      const skippedLabel = skippedSummary.includes('disabled')
        ? 'DISABLED (SKIPPED)'
        : skippedSummary.includes('credit')
          ? 'SKIPPED (CREDITS)'
          : 'SHORT TEXT (SKIPPED)';

      const verdictLabel =
        ai.status === 'SKIPPED'
          ? skippedLabel
          : ai.flagged || aiRes?.verdict === 'FLAGGED_AI_ASSISTED'
            ? 'FLAGGED AI-ASSISTED'
            : aiRes?.verdict === 'MIXED_SIGNALS'
              ? 'MIXED SIGNALS'
              : 'LIKELY HUMAN';

      const aiBg =
        ai.status === 'SKIPPED'
          ? colours.lightGrayBg
          : ai.flagged || aiRes?.verdict === 'FLAGGED_AI_ASSISTED'
            ? colours.amberBg
            : aiRes?.verdict === 'MIXED_SIGNALS'
              ? colours.amberBg
              : colours.lightGreen;
      const aiInk =
        ai.status === 'SKIPPED'
          ? colours.gray
          : ai.flagged || aiRes?.verdict === 'FLAGGED_AI_ASSISTED'
            ? colours.danger
            : aiRes?.verdict === 'MIXED_SIGNALS'
              ? colours.amber
              : colours.success;

      checkPageBreak(22);
      doc.setFillColor(...aiBg);
      doc.setDrawColor(...colours.borderGray);
      doc.setLineWidth(0.3);
      doc.roundedRect(margin.left, y, contentWidth, aiRes ? 17 : 12, 2, 2, 'FD');

      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...aiInk);
      const headline =
        ai.status === 'SKIPPED'
          ? `AI Content Screening: ${verdictLabel}`
          : `AI Content Screening: ${prob}% Estimated AI Probability (Threshold: ${threshold}%) - ${verdictLabel}`;
      doc.text(pdfSafe(headline), margin.left + 4, y + 5.5);

      if (aiRes) {
        doc.setFontSize(7.6);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...colours.dark);
        doc.text(
          pdfSafe(
            `Stylometric: ${aiRes.stylometricScore}%  |  Burstiness: ${aiRes.burstinessScore}%  |  Perplexity: ${aiRes.perplexityScore}%  |  Words: ${aiRes.localMetrics.wordCount}  |  Burstiness CV: ${aiRes.localMetrics.burstinessIndex.toFixed(2)}`
          ),
          margin.left + 4,
          y + 12.2
        );
      }

      y += (aiRes ? 17 : 12) + 4;

      if (aiRes?.summary) {
        addWrappedText(`Educator Summary: ${aiRes.summary}`, margin.left + 2, contentWidth - 4, 8, 4.1);
        y += 2;
      }

      // Up to 4 Flagged Passages
      const passages = (aiRes?.flaggedSections ?? []).slice(0, 4);
      if (passages.length > 0) {
        checkPageBreak(10);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...colours.primary);
        doc.text(`Flagged Passages (${passages.length})`, margin.left + 2, y);
        y += 4.5;

        for (const sec of passages) {
          const excerptLines = doc.splitTextToSize(
            pdfSafe(`"${sec.excerpt}"`),
            contentWidth - 10
          ) as string[];
          const reasonLines = doc.splitTextToSize(
            pdfSafe(`[${sec.signalType.toUpperCase()} · ${sec.probability}%] ${sec.reason}`),
            contentWidth - 10
          ) as string[];
          const boxH = (excerptLines.length + reasonLines.length) * 3.7 + 6;
          checkPageBreak(boxH + 3);

          doc.setFillColor(...colours.lightGrayBg);
          doc.setDrawColor(...colours.borderGray);
          doc.setLineWidth(0.25);
          doc.roundedRect(margin.left + 2, y, contentWidth - 4, boxH, 1.5, 1.5, 'FD');

          let py = y + 4.2;
          doc.setFontSize(7.5);
          doc.setFont('helvetica', 'italic');
          doc.setTextColor(...colours.dark);
          for (const line of excerptLines) {
            doc.text(line, margin.left + 5, py);
            py += 3.7;
          }
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(...colours.gray);
          for (const line of reasonLines) {
            doc.text(line, margin.left + 5, py);
            py += 3.7;
          }
          y += boxH + 2.5;
        }
      }

      // Mandatory SOW Clause 5 Disclaimer
      doc.setTextColor(...colours.gray);
      addWrappedText(
        `Disclaimer: ${aiRes?.disclaimer || SOW_AI_DETECTION_DISCLAIMER}`,
        margin.left + 2,
        contentWidth - 4,
        7,
        3.5
      );
      y += 4;
    }

    // 2. Client-Side Exam Telemetry Sub-Block
    if (report.integrityLog) {
      const log = report.integrityLog;
      const totalFlags =
        log.totalViolations ||
        log.tabSwitchCount +
          log.windowBlurCount +
          log.pasteBlockedCount +
          log.copyBlockedCount +
          log.rightClickBlockedCount;
      const isClean = totalFlags === 0;

      checkPageBreak(26);
      const cardBg = isClean ? colours.lightGreen : colours.amberBg;
      const cardInk = isClean ? colours.success : colours.amber;
      doc.setFillColor(...cardBg);
      doc.setDrawColor(...colours.borderGray);
      doc.setLineWidth(0.3);
      doc.roundedRect(margin.left, y, contentWidth, 21, 2, 2, 'FD');

      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...cardInk);
      doc.text(
        isClean
          ? 'Browser Telemetry: Clean Session (0 Integrity Events Recorded)'
          : `Browser Telemetry: ${totalFlags} Integrity Event${totalFlags === 1 ? '' : 's'} Flagged`,
        margin.left + 4,
        y + 5.5
      );

      doc.setFontSize(7.8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...colours.dark);
      doc.text(
        `Tab Switches: ${log.tabSwitchCount}   |   Window Blurs: ${log.windowBlurCount}   |   Paste Blocked: ${log.pasteBlockedCount}   |   Copy Blocked: ${log.copyBlockedCount}   |   Right-Click Blocked: ${log.rightClickBlockedCount}`,
        margin.left + 4,
        y + 11.5
      );

      doc.setFontSize(7);
      doc.setTextColor(...colours.gray);
      doc.text(
        'Note: Client-side browser telemetry captured during assessment; review in context alongside student work.',
        margin.left + 4,
        y + 17.5
      );
      y += 26;
    }
  }

  // --- PAGE NUMBERS FOOTER (Page X of Y) ---
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...colours.gold);
    doc.setLineWidth(0.25);
    doc.line(margin.left, 285.5, pageWidth - margin.right, 285.5);
    doc.setFontSize(8);
    doc.setTextColor(...colours.gray);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `EdumenAI powered by EDUMENIA - ${report.exerciseCode.toUpperCase()}`,
      margin.left,
      290
    );
    doc.setTextColor(...colours.primary);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin.right, 290, { align: 'right' });
  }

  const safeName = (report.studentName || 'student').replace(/\s+/g, '_');
  const suffix = shouldIncludeIntegrity
    ? audience === 'parent'
      ? '_Parent_Integrity'
      : '_Instructor_Integrity'
    : '';
  const fileName = `EdumenAI_Report_${safeName}${suffix}.pdf`;

  return { doc, fileName };
}

/** Generate raw PDF bytes in both Node.js and browser environments. */
export function generateReportPdfBytes(
  report: PersistedReport,
  options?: GenerateReportPdfOptions
): GeneratedReportPdfBytes {
  const { doc, fileName } = buildReportPdfDocument(report, options);
  const buffer = doc.output('arraybuffer');
  return {
    bytes: new Uint8Array(buffer),
    fileName
  };
}
