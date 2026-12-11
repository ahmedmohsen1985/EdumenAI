import { jsPDF } from 'jspdf';
import type {
  ComprehensionQuestion,
  ComprehensionSectionProps,
  InteractiveAttemptResponse,
  InteractiveQuestionState
} from '../schemas/comprehension.schema.js';
import type { IntegrityLog } from '../schemas/credits.schema.js';
import type { ExerciseSkill } from '../schemas/template.schema.js';
import { EDUMENAI_LOGO_ASPECT_RATIO, EDUMENAI_LOGO_DATA_URL } from './logo-asset.js';

type RgbTuple = readonly [number, number, number];

export interface InteractiveReportPdfInput {
  exerciseTitle: string;
  skill: ExerciseSkill | string;
  paperLabel?: string;
  studentName: string;
  studentClass?: string;
  studentDate?: string;
  state: InteractiveAttemptResponse;
  sections: ComprehensionSectionProps[];
  integrityLog?: IntegrityLog | null;
  includeIntegrity?: boolean;
}

export interface BuiltInteractiveReportPdf {
  doc: jsPDF;
  fileName: string;
}

export interface GeneratedInteractiveReportPdfBytes {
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
  '\u2713': '[ok]',
  '\u2717': '[x]'
};

function pdfSafe(text: string | null | undefined): string {
  if (!text) return '';
  let value = String(text)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:b|strong|i|em|u|sup|sub|mark|p|div|span)(?:\s+[^>]*)?>/gi, '')
    .replace(/<[^>]+>/g, '');
  for (const [k, replacement] of Object.entries(ASCII_MAP)) {
    value = value.split(k).join(replacement);
  }
  return value.replace(/[^\x09\x0A\x0D\x20-\x7E\u00A1-\u00FF]/g, '').trim();
}

function getSectionScore(
  state: InteractiveAttemptResponse,
  section: ComprehensionSectionProps
): { earned: number; max: number } {
  const fromMap =
    state.sectionScores[String(section.sectionNumber)] ?? state.sectionScores[section.title];
  if (fromMap) {
    return { earned: fromMap.earned, max: fromMap.max };
  }

  let earned = 0;
  let max = 0;
  for (const part of section.parts) {
    for (const q of part.questions) {
      max += q.marks;
      const qState = state.questions[q.id];
      if (qState) {
        earned += qState.firstEarned;
      }
    }
  }
  return { earned, max };
}

function resolveQuestionStatusLabel(
  q: ComprehensionQuestion,
  qState: InteractiveQuestionState | undefined
): string {
  if (!qState) return 'Unmarked';
  if (qState.status === 'corrected') {
    return `Corrected (${qState.earnedNow}/${q.marks})`;
  }
  if (qState.status === 'full' || qState.firstEarned >= q.marks) {
    return 'Full Marks';
  }
  if (qState.status === 'open') {
    return `Open Inference (${qState.tries}/${qState.maxTries} tries)`;
  }
  return 'Answer Shown';
}

export function buildInteractiveReportPdf(
  input: InteractiveReportPdfInput
): BuiltInteractiveReportPdf {
  const {
    exerciseTitle,
    skill,
    paperLabel,
    studentName,
    studentClass,
    studentDate,
    state,
    sections,
    integrityLog,
    includeIntegrity
  } = input;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const margin = { left: 15, right: 15, top: 15, bottom: 16 };
  const contentWidth = pageWidth - margin.left - margin.right; // 180mm
  const BOTTOM = pageHeight - margin.bottom - 6;

  const colours = {
    navy: [16, 36, 61] as RgbTuple,           // Brand Navy #10243D
    gold: [183, 144, 67] as RgbTuple,         // Brand Gold #B79043
    goldLight: [212, 179, 106] as RgbTuple,   // Soft Gold #D4B36A
    ink: [16, 36, 61] as RgbTuple,            // Deep Navy Ink #10243D
    graphite: [82, 82, 91] as RgbTuple,       // #52525B
    muted: [113, 113, 122] as RgbTuple,       // #71717A
    surface: [244, 245, 247] as RgbTuple,     // #F4F5F7
    cardBg: [249, 250, 251] as RgbTuple,      // #F9FAFB
    border: [228, 228, 231] as RgbTuple,      // #E4E4E7
    white: [255, 255, 255] as RgbTuple,
    emeraldInk: [4, 120, 87] as RgbTuple,     // #047857
    emeraldBg: [236, 253, 245] as RgbTuple,   // #ECFDF5
    amberInk: [180, 83, 9] as RgbTuple,       // #B45309
    amberBg: [255, 251, 235] as RgbTuple,     // #FFFBEB
    roseInk: [190, 18, 60] as RgbTuple,       // #BE123C
    roseBg: [255, 241, 242] as RgbTuple,      // #FFF1F2
    skyInk: [3, 105, 161] as RgbTuple,        // #0369A1
    skyBg: [240, 249, 255] as RgbTuple        // #F0F9FF
  };

  let y = margin.top;

  const forcePageBreak = (): void => {
    doc.addPage();
    y = margin.top;
  };

  const checkPageBreak = (neededHeight: number): void => {
    if (y + neededHeight > BOTTOM) {
      forcePageBreak();
    }
  };

  const writeLines = (
    text: string,
    x: number,
    maxW: number,
    fontSize: number,
    lineH: number,
    style: 'normal' | 'bold' | 'italic' = 'normal',
    color: RgbTuple = colours.ink
  ): void => {
    const safe = pdfSafe(text);
    if (!safe) return;
    doc.setFontSize(fontSize);
    doc.setFont('helvetica', style);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(safe, maxW) as string[];
    for (const line of lines) {
      checkPageBreak(lineH + 1);
      doc.text(line, x, y);
      y += lineH;
    }
  };

  // --- BRANDED EDITORIAL HEADER (WHITE LOGO SURFACE + NAVY & GOLD ACCENTS) ---
  doc.setFillColor(...colours.white);
  doc.setDrawColor(...colours.border);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin.left, y, contentWidth, 30, 2.5, 2.5, 'FD');

  // Top Navy bar + Bottom Gold accent bar
  doc.setFillColor(...colours.navy);
  doc.rect(margin.left, y, contentWidth, 2.2, 'F');
  doc.setFillColor(...colours.gold);
  doc.rect(margin.left, y + 29.1, contentWidth, 0.9, 'F');

  const logoH = 8.4;
  const logoW = logoH * EDUMENAI_LOGO_ASPECT_RATIO;
  try {
    doc.addImage(
      EDUMENAI_LOGO_DATA_URL,
      'PNG',
      margin.left + 5,
      y + 4.4,
      logoW,
      logoH,
      undefined,
      'FAST'
    );
  } catch {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...colours.navy);
    doc.text('EDUMENAI', margin.left + 5, y + 10.5);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(...colours.navy);
  const titleLines = doc.splitTextToSize(pdfSafe(exerciseTitle), contentWidth - 55) as string[];
  doc.text(titleLines[0] ?? 'Interactive Assessment', margin.left + 5, y + 19.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...colours.gold);
  const metaLine = paperLabel
    ? `${pdfSafe(String(skill).toUpperCase())} ASSESSMENT REPORT  |  ${pdfSafe(paperLabel)}`
    : `${pdfSafe(String(skill).toUpperCase())} ASSESSMENT REPORT`;
  doc.text(metaLine, margin.left + 5, y + 25.2);

  // Exam Mark Summary Pill inside header right (Navy with Gold border)
  const pct = Math.round(state.percentage);
  doc.setFillColor(...colours.navy);
  doc.setDrawColor(...colours.gold);
  doc.setLineWidth(0.55);
  doc.roundedRect(pageWidth - margin.right - 45, y + 5.5, 40, 19, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(...colours.goldLight);
  doc.text('EXAM MARK', pageWidth - margin.right - 25, y + 11, { align: 'center' });
  doc.setFontSize(11.5);
  doc.setTextColor(...colours.white);
  doc.text(`${state.examMark} / ${state.totalMarks} (${pct}%)`, pageWidth - margin.right - 25, y + 19, {
    align: 'center'
  });

  y += 35;

  // --- STUDENT METADATA STRIP ---
  const dateDisplay = studentDate || new Date().toISOString().slice(0, 10);
  doc.setFillColor(...colours.surface);
  doc.setDrawColor(...colours.border);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin.left, y, contentWidth, 16, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(...colours.muted);
  doc.text('STUDENT', margin.left + 5, y + 5.5);
  doc.text('CLASS', margin.left + 68, y + 5.5);
  doc.text('DATE', margin.left + 114, y + 5.5);
  doc.text('STAGE', margin.left + 148, y + 5.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...colours.ink);
  doc.text(pdfSafe(studentName || 'Student').slice(0, 30), margin.left + 5, y + 11.5);
  doc.text(pdfSafe(studentClass || 'Independent').slice(0, 20), margin.left + 68, y + 11.5);
  doc.text(pdfSafe(dateDisplay), margin.left + 114, y + 11.5);
  doc.text(state.stage === 'finished' ? 'Completed' : 'In Progress', margin.left + 148, y + 11.5);

  y += 21;

  // --- PER-TEXT / TASK BREAKDOWN ---
  checkPageBreak(24);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...colours.navy);
  doc.text('SECTION BREAKDOWN', margin.left, y);
  y += 4;

  // Table header
  doc.setFillColor(...colours.surface);
  doc.setDrawColor(...colours.border);
  doc.rect(margin.left, y, contentWidth, 7, 'FD');
  doc.setFontSize(7.5);
  doc.setTextColor(...colours.graphite);
  doc.text('SECTION', margin.left + 4, y + 4.8);
  doc.text('TOPIC / TITLE', margin.left + 36, y + 4.8);
  doc.text('EXAM MARK', pageWidth - margin.right - 4, y + 4.8, { align: 'right' });
  y += 7;

  const sortedSections = [...sections].sort((a, b) => a.sectionNumber - b.sectionNumber);
  for (const sec of sortedSections) {
    checkPageBreak(8);
    const sc = getSectionScore(state, sec);
    doc.setFillColor(...colours.white);
    doc.setDrawColor(...colours.border);
    doc.rect(margin.left, y, contentWidth, 7, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...colours.ink);
    doc.text(pdfSafe(sec.title), margin.left + 4, y + 4.8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...colours.graphite);
    doc.text(pdfSafe(sec.name).slice(0, 62), margin.left + 36, y + 4.8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...colours.navy);
    doc.text(`${sc.earned} / ${sc.max}`, pageWidth - margin.right - 4, y + 4.8, { align: 'right' });
    y += 7;
  }

  y += 7;

  // --- QUESTION-BY-QUESTION BREAKDOWN ---
  for (const sec of sortedSections) {
    const secScore = getSectionScore(state, sec);
    checkPageBreak(16);

    doc.setFillColor(...colours.navy);
    doc.roundedRect(margin.left, y, contentWidth, 8.5, 1.5, 1.5, 'F');
    doc.setFillColor(...colours.gold);
    doc.rect(margin.left, y, 2.2, 8.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...colours.white);
    doc.text(pdfSafe(`${sec.title}: ${sec.name}`), margin.left + 5, y + 5.7);
    doc.text(`${secScore.earned} / ${secScore.max}`, pageWidth - margin.right - 4, y + 5.7, {
      align: 'right'
    });
    y += 12;

    for (const part of sec.parts) {
      for (const q of part.questions) {
        const qState = state.questions[q.id];
        const statusLabel = resolveQuestionStatusLabel(q, qState);

        let accentColor = colours.graphite;
        let badgeBg = colours.surface;
        if (qState) {
          if (qState.status === 'corrected') {
            accentColor = colours.skyInk;
            badgeBg = colours.skyBg;
          } else if (qState.firstEarned >= q.marks) {
            accentColor = colours.emeraldInk;
            badgeBg = colours.emeraldBg;
          } else if (qState.firstEarned > 0) {
            accentColor = colours.amberInk;
            badgeBg = colours.amberBg;
          } else {
            accentColor = colours.roseInk;
            badgeBg = colours.roseBg;
          }
        }

        checkPageBreak(22);

        // Question header strip
        doc.setFillColor(...badgeBg);
        doc.setDrawColor(...colours.border);
        doc.setLineWidth(0.25);
        doc.roundedRect(margin.left, y, contentWidth, 7.5, 1.2, 1.2, 'FD');
        doc.setFillColor(...accentColor);
        doc.rect(margin.left, y, 2, 7.5, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(...colours.navy);
        doc.text(`Question ${pdfSafe(q.num)}`, margin.left + 5, y + 5.1);

        doc.setTextColor(...accentColor);
        const markStr = qState
          ? `Exam mark: ${qState.firstEarned} / ${q.marks}  |  ${statusLabel}`
          : `0 / ${q.marks}`;
        doc.text(pdfSafe(markStr), pageWidth - margin.right - 4, y + 5.1, { align: 'right' });
        y += 10.5;

        // Stem
        writeLines(q.stem, margin.left + 3, contentWidth - 6, 8.5, 4.1, 'bold', colours.ink);
        y += 1;

        // Student answers & per-box feedback
        if (qState) {
          if (q.type === 'mcq' || q.type === 'pick') {
            const chosen = qState.history[0] || '-';
            writeLines(
              `Your answer: ${chosen}`,
              margin.left + 3,
              contentWidth - 6,
              8,
              4,
              'normal',
              colours.ink
            );
            if (qState.why && qState.why.length > 0) {
              for (const reason of qState.why) {
                writeLines(
                  `Why not ${reason}`,
                  margin.left + 5,
                  contentWidth - 10,
                  7.8,
                  3.8,
                  'normal',
                  colours.roseInk
                );
              }
            }
            if (qState.correctAnswer !== undefined) {
              const ansStr = Array.isArray(qState.correctAnswer)
                ? qState.correctAnswer.join(', ')
                : qState.correctAnswer;
              writeLines(
                `Correct answer: ${ansStr}`,
                margin.left + 3,
                contentWidth - 6,
                8,
                4,
                'bold',
                colours.emeraldInk
              );
            }
            if (qState.reveal) {
              writeLines(
                `Evidence: ${qState.reveal}`,
                margin.left + 3,
                contentWidth - 6,
                7.8,
                3.8,
                'italic',
                colours.graphite
              );
            }
          } else {
            for (let bi = 0; bi < qState.boxes.length; bi += 1) {
              const box = qState.boxes[bi]!;
              const label =
                q.type === 'explain'
                  ? 'Your answer'
                  : q.boxLabels?.[bi] ||
                    (qState.boxes.length > 1 ? `Box ${bi + 1}` : 'Your answer');
              const boxInk =
                q.type === 'explain'
                  ? box.mark >= q.marks
                    ? colours.emeraldInk
                    : box.mark > 0
                      ? colours.amberInk
                      : colours.roseInk
                  : box.mark >= 1
                    ? colours.emeraldInk
                    : colours.roseInk;

              writeLines(
                `${label} [${box.mark}/${q.type === 'explain' ? q.marks : 1}]: "${box.answer || '-'}"`,
                margin.left + 3,
                contentWidth - 6,
                8,
                4,
                'bold',
                boxInk
              );
              if (box.feedback) {
                writeLines(
                  `Feedback: ${box.feedback}`,
                  margin.left + 5,
                  contentWidth - 10,
                  7.8,
                  3.8,
                  'normal',
                  colours.graphite
                );
              }
            }

            // Inference retry history
            if (q.type === 'explain' && qState.attempts && qState.attempts.length > 1) {
              writeLines(
                'Inference Retry History:',
                margin.left + 3,
                contentWidth - 6,
                7.8,
                3.8,
                'bold',
                colours.navy
              );
              for (const att of qState.attempts) {
                writeLines(
                  `- ${att.label} [${att.mark}/${q.marks}]: "${att.answer || '-'}"${
                    att.feedback ? ` | ${att.feedback}` : ''
                  }`,
                  margin.left + 5,
                  contentWidth - 10,
                  7.6,
                  3.7,
                  'normal',
                  colours.graphite
                );
              }
            }

            // Mark scheme & Model answer
            if (qState.status !== 'open') {
              const msLine = qState.msText || q.teacherMs || q.msText;
              if (msLine) {
                writeLines(
                  `Mark scheme: ${msLine}`,
                  margin.left + 3,
                  contentWidth - 6,
                  7.8,
                  3.8,
                  'normal',
                  colours.ink
                );
              }
              const modelLine = qState.modelAnswer || q.model;
              if (modelLine) {
                writeLines(
                  `Model answer: ${modelLine}`,
                  margin.left + 3,
                  contentWidth - 6,
                  7.8,
                  3.8,
                  'italic',
                  colours.emeraldInk
                );
              }
            }
          }
        }

        y += 3;
        checkPageBreak(4);
        doc.setDrawColor(...colours.border);
        doc.setLineWidth(0.2);
        doc.line(margin.left, y, pageWidth - margin.right, y);
        y += 4;
      }
    }
  }

  // --- STAFF-ONLY BROWSER EXAM TELEMETRY (never included for students) ---
  if (includeIntegrity && integrityLog) {
    const totalFlags =
      integrityLog.totalViolations ||
      integrityLog.tabSwitchCount +
        integrityLog.windowBlurCount +
        integrityLog.pasteBlockedCount +
        integrityLog.copyBlockedCount +
        integrityLog.rightClickBlockedCount;
    const isClean = totalFlags === 0;

    checkPageBreak(26);
    const cardBg = isClean ? colours.emeraldBg : colours.amberBg;
    const cardInk = isClean ? colours.emeraldInk : colours.amberInk;
    doc.setFillColor(...cardBg);
    doc.setDrawColor(...colours.border);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin.left, y, contentWidth, 21, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...cardInk);
    doc.text(
      isClean
        ? 'Browser Telemetry: Clean Session (0 Integrity Events Recorded)'
        : `Browser Telemetry: ${totalFlags} Integrity Event${totalFlags === 1 ? '' : 's'} Flagged`,
      margin.left + 4,
      y + 5.5
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(...colours.ink);
    doc.text(
      `Tab Switches: ${integrityLog.tabSwitchCount}   |   Window Blurs: ${integrityLog.windowBlurCount}   |   Paste Blocked: ${integrityLog.pasteBlockedCount}   |   Copy Blocked: ${integrityLog.copyBlockedCount}   |   Right-Click Blocked: ${integrityLog.rightClickBlockedCount}`,
      margin.left + 4,
      y + 11.5
    );

    doc.setFontSize(7);
    doc.setTextColor(...colours.muted);
    doc.text(
      'Note: Staff-only browser exam telemetry captured during assessment; review in context alongside student work.',
      margin.left + 4,
      y + 17.5
    );
    y += 26;
  }

  // --- PAGE NUMBERS FOOTER ---
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...colours.gold);
    doc.setLineWidth(0.25);
    doc.line(margin.left, pageHeight - 12.5, pageWidth - margin.right, pageHeight - 12.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...colours.muted);
    doc.text(
      `EdumenAI - ${pdfSafe(paperLabel || exerciseTitle)}`,
      margin.left,
      pageHeight - 8
    );
    doc.setTextColor(...colours.navy);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin.right, pageHeight - 8, {
      align: 'right'
    });
  }

  const safeStudent = pdfSafe(studentName || 'student').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeTitle = pdfSafe(paperLabel || exerciseTitle).replace(/[^a-zA-Z0-9_-]+/g, '_');
  const fileName = `EdumenAI_${safeTitle}_${safeStudent}.pdf`;

  return { doc, fileName };
}

export function generateInteractiveReportPdfBytes(
  input: InteractiveReportPdfInput
): GeneratedInteractiveReportPdfBytes {
  const { doc, fileName } = buildInteractiveReportPdf(input);
  const buffer = doc.output('arraybuffer');
  return {
    bytes: new Uint8Array(buffer),
    fileName
  };
}
