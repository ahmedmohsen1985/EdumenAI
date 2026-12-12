import { PDFDocument, type PDFFont, type PDFPage, type RGB, StandardFonts, rgb } from 'pdf-lib';

export interface CoTeacherPdfTurn {
  role: 'user' | 'assistant';
  speakerLabel: string;
  content: string;
  origin?: string;
  timestamp?: string;
}

export interface CoTeacherPdfDiagnosticField {
  label: string;
  value: string;
}

export type CoTeacherPdfBadgeTone = 'emerald' | 'amber' | 'rose' | 'indigo' | 'orange';

export interface CoTeacherPdfBadge {
  label: string;
  tone: CoTeacherPdfBadgeTone;
}

export interface CoTeacherPdfDocumentSpec {
  audience: 'student' | 'teacher';
  mode: 'WRITING' | 'READING' | 'LISTENING';
  subtitle: string;
  studentName: string;
  studentClass?: string | null;
  taskOrPaperLabel: string;
  subjectLabel?: string | null;
  generatedAt: string;
  statusBadge?: CoTeacherPdfBadge | null;
  extraBadges?: CoTeacherPdfBadge[];
  wellbeingAlert?: string | null;
  conductAlert?: string | null;
  diagnosticFields?: CoTeacherPdfDiagnosticField[] | null;
  diagnosticRaw?: string | null;
  reteachNote?: string | null;
  rlContextRows?: Array<{ label: string; value: string }>;
  summaryHeading?: string;
  summaryBody?: string | null;
  transcript?: CoTeacherPdfTurn[] | null;
}

type TokenKind = 'p' | 'h' | 'e' | 'f' | 'arrow';

interface StyledToken {
  kind: TokenKind;
  text: string;
}

interface WrappedSegment {
  kind: TokenKind;
  text: string;
  font: PDFFont;
  color: RGB;
  width: number;
}

interface BadgeStyle {
  bg: RGB;
  border: RGB;
  text: RGB;
}

const PW = 595;
const PH = 842;
const M = 40;
const CW = PW - M * 2; // 515pt printable width
const BOTTOM_Y = 56;
const CONT_TOP_Y = PH - 52;

const C = {
  white: rgb(1, 1, 1),
  navy: rgb(0.118, 0.106, 0.294), // #1E1B4B
  navyText: rgb(15 / 255, 23 / 255, 42 / 255), // #0F172A
  indigo: rgb(79 / 255, 70 / 255, 229 / 255), // #4F46E5
  indigoDark: rgb(55 / 255, 48 / 255, 163 / 255), // #3730A3
  indigoDeep: rgb(49 / 255, 46 / 255, 129 / 255), // #312E81
  indigoTint: rgb(238 / 255, 242 / 255, 255 / 255), // #EEF2FF
  indigoBorder: rgb(199 / 255, 210 / 255, 254 / 255), // #C7D2FE
  indigoMuted: rgb(199 / 255, 210 / 255, 254 / 255),
  slateBg: rgb(248 / 255, 250 / 255, 252 / 255), // #F8FAFC
  slateInset: rgb(241 / 255, 245 / 255, 249 / 255), // #F1F5F9
  slateBorder: rgb(226 / 255, 232 / 255, 240 / 255), // #E2E8F0
  slateAccent: rgb(148 / 255, 163 / 255, 184 / 255), // #94A3B8
  slateMuted: rgb(100 / 255, 116 / 255, 139 / 255), // #64748B
  slateSubtle: rgb(71 / 255, 85 / 255, 105 / 255), // #475569
  bodyInk: rgb(30 / 255, 41 / 255, 59 / 255), // #1E293B
  rose: rgb(190 / 255, 18 / 255, 60 / 255), // #BE123C
  roseBg: rgb(255 / 255, 228 / 255, 230 / 255), // #FFE4E6
  roseBorder: rgb(254 / 255, 205 / 255, 211 / 255), // #FECDD3
  roseDark: rgb(136 / 255, 19 / 255, 55 / 255), // #881337
  emerald: rgb(4 / 255, 120 / 255, 87 / 255), // #047857
  amberBg: rgb(254 / 255, 243 / 255, 199 / 255), // #FEF3C7
  amberAccent: rgb(180 / 255, 83 / 255, 9 / 255), // #B45309
  amberBorder: rgb(253 / 255, 230 / 255, 138 / 255), // #FDE68A
  amberDark: rgb(120 / 255, 53 / 255, 15 / 255) // #78350F
};

const BADGE_STYLES: Record<CoTeacherPdfBadgeTone, BadgeStyle> = {
  emerald: {
    bg: rgb(209 / 255, 250 / 255, 229 / 255),
    border: rgb(110 / 255, 231 / 255, 183 / 255),
    text: rgb(6 / 255, 95 / 255, 70 / 255)
  },
  amber: {
    bg: rgb(254 / 255, 243 / 255, 199 / 255),
    border: rgb(252 / 255, 211 / 255, 77 / 255),
    text: rgb(146 / 255, 64 / 255, 14 / 255)
  },
  rose: {
    bg: rgb(255 / 255, 228 / 255, 230 / 255),
    border: rgb(253 / 255, 164 / 255, 175 / 255),
    text: rgb(159 / 255, 18 / 255, 57 / 255)
  },
  indigo: {
    bg: rgb(224 / 255, 231 / 255, 255 / 255),
    border: rgb(165 / 255, 180 / 255, 252 / 255),
    text: rgb(55 / 255, 48 / 255, 163 / 255)
  },
  orange: {
    bg: rgb(255 / 255, 237 / 255, 213 / 255),
    border: rgb(253 / 255, 186 / 255, 116 / 255),
    text: rgb(154 / 255, 52 / 255, 18 / 255)
  }
};

const ARABIC_TRANSLIT_MAP: Record<string, string> = {
  '\u0621': "'",
  '\u0622': 'a',
  '\u0623': 'a',
  '\u0624': 'w',
  '\u0625': 'i',
  '\u0626': 'y',
  '\u0627': 'a',
  '\u0628': 'b',
  '\u0629': 'a',
  '\u062A': 't',
  '\u062B': 'th',
  '\u062C': 'j',
  '\u062D': 'h',
  '\u062E': 'kh',
  '\u062F': 'd',
  '\u0630': 'dh',
  '\u0631': 'r',
  '\u0632': 'z',
  '\u0633': 's',
  '\u0634': 'sh',
  '\u0635': 's',
  '\u0636': 'd',
  '\u0637': 't',
  '\u0638': 'z',
  '\u0639': 'a',
  '\u063A': 'gh',
  '\u0640': '',
  '\u0641': 'f',
  '\u0642': 'q',
  '\u0643': 'k',
  '\u0644': 'l',
  '\u0645': 'm',
  '\u0646': 'n',
  '\u0647': 'h',
  '\u0648': 'w',
  '\u0649': 'a',
  '\u064A': 'y',
  '\u0660': '0',
  '\u0661': '1',
  '\u0662': '2',
  '\u0663': '3',
  '\u0664': '4',
  '\u0665': '5',
  '\u0666': '6',
  '\u0667': '7',
  '\u0668': '8',
  '\u0669': '9',
  '\u06F0': '0',
  '\u06F1': '1',
  '\u06F2': '2',
  '\u06F3': '3',
  '\u06F4': '4',
  '\u06F5': '5',
  '\u06F6': '6',
  '\u06F7': '7',
  '\u06F8': '8',
  '\u06F9': '9',
  '\u060C': ',',
  '\u061B': ';',
  '\u061F': '?'
};

function transliterateNonWinAnsi(raw: string): string {
  // Replace Arabic letters/digits with readable Latin equivalents and strip diacritics
  let out = raw
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[\u060C\u061B\u061F\u0621-\u064A\u0660-\u0669\u06F0-\u06F9]/g, (ch) =>
      ARABIC_TRANSLIT_MAP[ch] ?? ''
    );
  // Fold Latin-Extended letters (e.g. Turkish/Eastern European accents outside WinAnsi) to ASCII
  out = out.replace(/[\u0100-\u024F\u1E00-\u1EFF]/g, (ch) =>
    ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  );
  return out;
}

function toLatin1Safe(input: string | null | undefined): string {
  return transliterateNonWinAnsi(String(input ?? ''))
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '  ')
    .replace(/[\u2018\u2019\u201A\u2032\u2035]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033\u2036]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2022\u2023\u25E6\u2043\u2219\u25AA\u25CF]/g, '- ')
    .replace(/[\u2192\u2794\u279C\u21D2]/g, '->')
    .replace(/[\u2190\u21D0]/g, '<-')
    .replace(/[\u2194\u21D4]/g, '<->')
    .replace(/[\u2713\u2714]/g, '[OK]')
    .replace(/[\u2717\u2718]/g, '[X]')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, '')
    .replace(/[^\x0A\x20-\x7E\xA1-\xAC\xAE-\xFF]/g, '')
    .replace(/ +\n/g, '\n')
    .replace(/ +$/gm, '');
}

function toSingleLineSafe(input: string | null | undefined): string {
  return toLatin1Safe(input).replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function toSafeDisplayName(input: string | null | undefined, fallback = 'Student'): string {
  const safe = toSingleLineSafe(input);
  return safe.length > 0 ? safe : fallback;
}

function splitWordToFit(word: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
    return [word];
  }
  const chunks: string[] = [];
  let current = '';
  for (const ch of word) {
    const next = current + ch;
    if (current.length > 0 && font.widthOfTextAtSize(next, fontSize) > maxWidth) {
      chunks.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

function wrapPlainText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const safe = toLatin1Safe(text);
  const rawLines = safe.split('\n');
  const out: string[] = [];

  for (const rawLine of rawLines) {
    const trimmedRight = rawLine.replace(/ +$/, '');
    if (!trimmedRight.trim()) {
      out.push('');
      continue;
    }
    const words = trimmedRight.split(/(\s+)/);
    let line = '';
    for (const part of words) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        if (line.length > 0) {
          line += part;
        }
        continue;
      }
      const subParts = splitWordToFit(part, font, fontSize, maxWidth);
      for (const word of subParts) {
        const candidate = line ? `${line}${word}` : word;
        if (line && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
          out.push(line.replace(/ +$/, ''));
          line = word;
        } else {
          line = candidate;
        }
      }
    }
    if (line.trim().length > 0 || line.length > 0) {
      out.push(line.replace(/ +$/, ''));
    }
  }

  return out;
}

function tokeniseMarks(line: string): StyledToken[] {
  const raw: StyledToken[] = [];
  const re = /\[\[([hef])\]\]([\s\S]*?)\[\[\/\1\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) {
      raw.push({ kind: 'p', text: line.slice(last, m.index) });
    }
    raw.push({ kind: m[1] as 'h' | 'e' | 'f', text: m[2] });
    last = m.index + m[0].length;
  }
  if (last < line.length) {
    raw.push({ kind: 'p', text: line.slice(last) });
  }

  const cleaned = raw
    .map((t) => ({
      kind: t.kind,
      text: t.text.replace(/\[\[\/?[a-z]\]\]/g, '')
    }))
    .filter((t) => t.text.length > 0);

  // Format [[e]]wrong[[/e]] + [[f]]fixed[[/f]] inline with crisp [wrong] -> [fixed]
  const out: StyledToken[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const curr = cleaned[i]!;
    if (curr.kind === 'e') {
      const inner = curr.text.trim();
      const label = inner.startsWith('[') && inner.endsWith(']') ? inner : `[${inner}]`;
      out.push({ kind: 'e', text: label });

      const next = cleaned[i + 1];
      const after = cleaned[i + 2];
      if (next && next.kind === 'p' && after && after.kind === 'f') {
        if (/^\s*(?:becomes|->|=>|to|:)\s*$/i.test(next.text) || /^\s*$/.test(next.text)) {
          out.push({ kind: 'arrow', text: ' -> ' });
          i += 1; // skip original connector; loop continues to 'f'
        }
      } else if (next && next.kind === 'f') {
        out.push({ kind: 'arrow', text: ' -> ' });
      }
      continue;
    }
    if (curr.kind === 'f') {
      const inner = curr.text.trim();
      const label = inner.startsWith('[') && inner.endsWith(']') ? inner : `[${inner}]`;
      out.push({ kind: 'f', text: label });
      continue;
    }
    out.push(curr);
  }
  return out;
}

function wrapTokenizedLine(
  tokens: StyledToken[],
  fontRegular: PDFFont,
  fontBold: PDFFont,
  fontSize: number,
  maxWidth: number
): WrappedSegment[][] {
  const tokenColor = (kind: TokenKind): RGB => {
    switch (kind) {
      case 'h':
        return C.navy;
      case 'e':
        return C.rose;
      case 'f':
        return C.emerald;
      case 'arrow':
        return C.slateMuted;
      default:
        return C.bodyInk;
    }
  };

  const lines: WrappedSegment[][] = [];
  let currentLine: WrappedSegment[] = [];
  let currentWidth = 0;

  const flushLine = () => {
    while (currentLine.length > 0 && /^\s+$/.test(currentLine[currentLine.length - 1]!.text)) {
      currentLine.pop();
    }
    lines.push(currentLine);
    currentLine = [];
    currentWidth = 0;
  };

  for (const tk of tokens) {
    const font = tk.kind === 'p' || tk.kind === 'arrow' ? fontRegular : fontBold;
    const color = tokenColor(tk.kind);
    const parts = tk.text.split(/(\s+)/);

    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        if (currentLine.length === 0) continue;
        const w = font.widthOfTextAtSize(part, fontSize);
        if (currentWidth + w <= maxWidth) {
          currentLine.push({ kind: tk.kind, text: part, font, color, width: w });
          currentWidth += w;
        }
        continue;
      }

      const words = splitWordToFit(part, font, fontSize, maxWidth);
      for (const word of words) {
        const w = font.widthOfTextAtSize(word, fontSize);
        if (currentLine.length > 0 && currentWidth + w > maxWidth) {
          flushLine();
        }
        currentLine.push({ kind: tk.kind, text: word, font, color, width: w });
        currentWidth += w;
      }
    }
  }

  if (currentLine.length > 0 || lines.length === 0) {
    flushLine();
  }
  return lines;
}

function drawPill(
  page: PDFPage,
  x: number,
  y: number,
  text: string,
  style: BadgeStyle,
  font: PDFFont,
  fontSize: number,
  height = 17
): number {
  const safeText = toSingleLineSafe(text);
  const padX = 8;
  const textWidth = font.widthOfTextAtSize(safeText, fontSize);
  const totalWidth = Math.max(height, textWidth + padX * 2);
  const r = height / 2;

  // Outer border pill (0.75pt)
  const bPad = 0.75;
  page.drawCircle({ x: x + r, y: y + r, size: r + bPad, color: style.border });
  page.drawCircle({ x: x + totalWidth - r, y: y + r, size: r + bPad, color: style.border });
  page.drawRectangle({
    x: x + r,
    y: y - bPad,
    width: Math.max(0, totalWidth - height),
    height: height + bPad * 2,
    color: style.border
  });

  // Inner fill pill
  page.drawCircle({ x: x + r, y: y + r, size: r, color: style.bg });
  page.drawCircle({ x: x + totalWidth - r, y: y + r, size: r, color: style.bg });
  page.drawRectangle({
    x: x + r,
    y,
    width: Math.max(0, totalWidth - height),
    height,
    color: style.bg
  });

  // Text centered vertically
  page.drawText(safeText, {
    x: x + padX,
    y: y + (height - fontSize) / 2 + 1.2,
    size: fontSize,
    font,
    color: style.text
  });

  return totalWidth;
}

function drawWhitePage(doc: PDFDocument): PDFPage {
  const page = doc.addPage([PW, PH]);
  page.drawRectangle({
    x: 0,
    y: 0,
    width: PW,
    height: PH,
    color: C.white
  });
  return page;
}

function stampFooters(doc: PDFDocument, fontRegular: PDFFont): void {
  const pages = doc.getPages();
  const total = pages.length;
  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: M, y: 42 },
      end: { x: PW - M, y: 42 },
      thickness: 0.6,
      color: C.slateBorder
    });
    p.drawText('EdumenAI powered by EDUMENIA', {
      x: M,
      y: 26,
      size: 8.5,
      font: fontRegular,
      color: C.slateMuted
    });
    const pageLabel = `Page ${idx + 1} of ${total}`;
    const pageLabelW = fontRegular.widthOfTextAtSize(pageLabel, 8.5);
    p.drawText(pageLabel, {
      x: PW - M - pageLabelW,
      y: 26,
      size: 8.5,
      font: fontRegular,
      color: C.slateMuted
    });
  });
}

class PdfLayout {
  readonly doc: PDFDocument;
  readonly fontRegular: PDFFont;
  readonly fontBold: PDFFont;
  page: PDFPage;
  y: number;
  private readonly runningLeft: string;
  private readonly runningRight: string;

  constructor(
    doc: PDFDocument,
    fontRegular: PDFFont,
    fontBold: PDFFont,
    runningLeft: string,
    runningRight: string
  ) {
    this.doc = doc;
    this.fontRegular = fontRegular;
    this.fontBold = fontBold;
    this.runningLeft = toSingleLineSafe(runningLeft);
    this.runningRight = toSingleLineSafe(runningRight);
    this.page = drawWhitePage(doc);
    this.y = PH;
  }

  newPage(): void {
    this.page = drawWhitePage(this.doc);
    // Compact running header on pages 2+
    this.page.drawText(this.runningLeft.slice(0, 70), {
      x: M,
      y: PH - 30,
      size: 8,
      font: this.fontBold,
      color: C.slateMuted
    });
    const rightText = this.runningRight.slice(0, 55);
    const rightW = this.fontRegular.widthOfTextAtSize(rightText, 8);
    this.page.drawText(rightText, {
      x: PW - M - rightW,
      y: PH - 30,
      size: 8,
      font: this.fontRegular,
      color: C.slateMuted
    });
    this.page.drawLine({
      start: { x: M, y: PH - 36 },
      end: { x: PW - M, y: PH - 36 },
      thickness: 0.6,
      color: C.slateBorder
    });
    this.y = CONT_TOP_Y;
  }

  ensureSpace(neededHeight: number): boolean {
    if (this.y - neededHeight < BOTTOM_Y) {
      this.newPage();
      return true;
    }
    return false;
  }

  drawSectionHeading(title: string): void {
    const safeTitle = toSingleLineSafe(title);
    this.ensureSpace(34);
    this.y -= 6;
    this.page.drawText(safeTitle, {
      x: M,
      y: this.y,
      size: 11,
      font: this.fontBold,
      color: C.navy
    });
    this.y -= 6;
    this.page.drawLine({
      start: { x: M, y: this.y },
      end: { x: PW - M, y: this.y },
      thickness: 0.75,
      color: C.slateBorder
    });
    this.page.drawLine({
      start: { x: M, y: this.y },
      end: { x: M + 42, y: this.y },
      thickness: 2,
      color: C.indigo
    });
    this.y -= 14;
  }

  drawAlertBox(title: string, body: string, kind: 'wellbeing' | 'conduct' | 'reteach'): void {
    const cleanBody = toLatin1Safe(body).trim();
    if (!cleanBody) return;

    const palette =
      kind === 'wellbeing'
        ? {
            bg: C.amberBg,
            border: C.amberBorder,
            accent: C.amberAccent,
            title: C.amberAccent,
            body: C.amberDark
          }
        : kind === 'conduct'
          ? {
              bg: C.roseBg,
              border: C.roseBorder,
              accent: C.rose,
              title: C.rose,
              body: C.roseDark
            }
          : {
              bg: C.indigoTint,
              border: C.indigoBorder,
              accent: C.indigo,
              title: C.indigoDark,
              body: C.bodyInk
            };

    const padX = 12;
    const padY = 9;
    const lineH = 13.5;
    const lines = wrapPlainText(cleanBody, this.fontRegular, 9.5, CW - padX * 2 - 4);
    if (lines.length === 0) return;

    // Split across pages gracefully if an alert note is unusually long
    let offset = 0;
    while (offset < lines.length) {
      const showHeader = offset === 0;
      const headerSpace = showHeader ? 14 : 0;
      const available = this.y - BOTTOM_Y - padY * 2 - headerSpace;
      let maxLinesHere = Math.floor(available / lineH);
      if (maxLinesHere < 2) {
        this.newPage();
        maxLinesHere = Math.floor((this.y - BOTTOM_Y - padY * 2 - headerSpace) / lineH);
      }
      const sliceCount = Math.max(1, Math.min(lines.length - offset, maxLinesHere));
      const slice = lines.slice(offset, offset + sliceCount);
      const boxH = padY * 2 + headerSpace + slice.length * lineH - 3;
      const boxBottom = this.y - boxH;

      this.page.drawRectangle({
        x: M,
        y: boxBottom,
        width: CW,
        height: boxH,
        color: palette.bg,
        borderColor: palette.border,
        borderWidth: 0.75
      });
      this.page.drawRectangle({
        x: M,
        y: boxBottom,
        width: 4,
        height: boxH,
        color: palette.accent
      });

      let cursorY = this.y - padY - 8;
      if (showHeader) {
        this.page.drawText(toSingleLineSafe(title), {
          x: M + padX + 2,
          y: cursorY,
          size: 8.5,
          font: this.fontBold,
          color: palette.title
        });
        cursorY -= 14;
      }

      for (const ln of slice) {
        if (ln) {
          this.page.drawText(ln, {
            x: M + padX + 2,
            y: cursorY,
            size: 9.5,
            font: this.fontRegular,
            color: palette.body
          });
        }
        cursorY -= lineH;
      }

      this.y = boxBottom - 10;
      offset += sliceCount;
    }
  }

  drawKeyValueTable(
    rows: Array<{ label: string; value: string }>,
    options?: { labelWidth?: number; headerLabel?: string }
  ): void {
    const cleanRows = rows
      .map((r) => ({
        label: toSingleLineSafe(r.label),
        value: toLatin1Safe(r.value).trim()
      }))
      .filter((r) => r.label.length > 0 && r.value.length > 0);
    if (cleanRows.length === 0) return;

    const labelColW = options?.labelWidth ?? 150;
    const padX = 10;
    const padY = 6.5;
    const lineH = 13;
    const valColW = CW - labelColW - padX * 3;

    if (options?.headerLabel) {
      const hdrH = 22;
      this.ensureSpace(hdrH + 26);
      this.page.drawRectangle({
        x: M,
        y: this.y - hdrH,
        width: CW,
        height: hdrH,
        color: C.slateInset,
        borderColor: C.slateBorder,
        borderWidth: 0.75
      });
      this.page.drawText(toSingleLineSafe(options.headerLabel), {
        x: M + padX,
        y: this.y - 14.5,
        size: 8,
        font: this.fontBold,
        color: C.slateSubtle
      });
      this.y -= hdrH;
    }

    cleanRows.forEach((row, idx) => {
      const labelLines = wrapPlainText(row.label, this.fontBold, 8.5, labelColW);
      const valLines = wrapPlainText(row.value, this.fontRegular, 9.5, valColW);
      const totalLines = Math.max(labelLines.length, valLines.length, 1);
      const fill = idx % 2 === 0 ? C.white : C.slateBg;

      let offset = 0;
      while (offset < totalLines) {
        const available = this.y - BOTTOM_Y - padY * 2;
        let maxLinesHere = Math.floor(available / lineH);
        if (maxLinesHere < 2) {
          this.newPage();
          maxLinesHere = Math.floor((this.y - BOTTOM_Y - padY * 2) / lineH);
        }
        const sliceCount = Math.max(1, Math.min(totalLines - offset, maxLinesHere));
        const rowH = padY * 2 + sliceCount * lineH - 3;
        const rowBottom = this.y - rowH;

        this.page.drawRectangle({
          x: M,
          y: rowBottom,
          width: CW,
          height: rowH,
          color: fill,
          borderColor: C.slateBorder,
          borderWidth: 0.6
        });

        let ly = this.y - padY - 8.5;
        for (let i = offset; i < offset + sliceCount; i++) {
          const ll = labelLines[i];
          if (ll) {
            this.page.drawText(ll, {
              x: M + padX,
              y: ly,
              size: 8.5,
              font: this.fontBold,
              color: C.slateSubtle
            });
          }
          const vl = valLines[i];
          if (vl) {
            this.page.drawText(vl, {
              x: M + padX + labelColW + padX,
              y: ly,
              size: 9.5,
              font: this.fontRegular,
              color: C.navyText
            });
          }
          ly -= lineH;
        }

        this.y = rowBottom;
        offset += sliceCount;
      }
    });

    this.y -= 12;
  }

  drawInsetBoxedLines(lines: string[], tone: 'slate' | 'indigo'): void {
    const padX = 12;
    const padY = 8;
    const lineH = 13.5;
    const fill = tone === 'indigo' ? C.indigoTint : C.slateBg;
    const border = tone === 'indigo' ? C.indigoBorder : C.slateBorder;
    const accent = tone === 'indigo' ? C.indigo : C.slateAccent;
    const textColor = tone === 'indigo' ? C.indigoDeep : C.bodyInk;

    const wrapped: string[] = [];
    for (const raw of lines) {
      const w = wrapPlainText(raw, this.fontRegular, 9.5, CW - padX * 2 - 4);
      if (w.length === 0) {
        wrapped.push('');
      } else {
        wrapped.push(...w);
      }
    }

    // Trim leading/trailing empty lines inside the box
    while (wrapped.length > 0 && wrapped[0] === '') wrapped.shift();
    while (wrapped.length > 0 && wrapped[wrapped.length - 1] === '') wrapped.pop();
    if (wrapped.length === 0) return;

    let offset = 0;
    while (offset < wrapped.length) {
      const available = this.y - BOTTOM_Y - padY * 2;
      let maxHere = Math.floor(available / lineH);
      if (maxHere < 2) {
        this.newPage();
        maxHere = Math.floor((this.y - BOTTOM_Y - padY * 2) / lineH);
      }
      const sliceCount = Math.max(1, Math.min(wrapped.length - offset, maxHere));
      const slice = wrapped.slice(offset, offset + sliceCount);
      const boxH = padY * 2 + slice.length * lineH - 3;
      const boxBottom = this.y - boxH;

      this.page.drawRectangle({
        x: M,
        y: boxBottom,
        width: CW,
        height: boxH,
        color: fill,
        borderColor: border,
        borderWidth: 0.6
      });
      this.page.drawRectangle({
        x: M,
        y: boxBottom,
        width: 3,
        height: boxH,
        color: accent
      });

      let cy = this.y - padY - 8.5;
      for (const ln of slice) {
        if (ln) {
          this.page.drawText(ln, {
            x: M + padX + 2,
            y: cy,
            size: 9.5,
            font: tone === 'indigo' ? this.fontBold : this.fontRegular,
            color: textColor
          });
        }
        cy -= lineH;
      }

      this.y = boxBottom - 8;
      offset += sliceCount;
    }
  }
}

function drawHeaderBanner(
  layout: PdfLayout,
  audienceLabel: string,
  audienceTone: 'student' | 'teacher',
  modeLabel: string,
  subtitle: string
): void {
  const { page, fontBold } = layout;
  const bannerH = 62;
  const bannerY = PH - bannerH;

  // Dark navy-indigo banner (#1E1B4B)
  page.drawRectangle({
    x: 0,
    y: bannerY,
    width: PW,
    height: bannerH,
    color: C.navy
  });
  // Crisp indigo bottom accent stripe
  page.drawRectangle({
    x: 0,
    y: bannerY - 3,
    width: PW,
    height: 3,
    color: C.indigo
  });

  // Left wordmark
  const brandMain = 'EdumenAI';
  const brandW = fontBold.widthOfTextAtSize(brandMain, 17);
  page.drawText(brandMain, {
    x: M,
    y: PH - 36,
    size: 17,
    font: fontBold,
    color: C.white
  });
  page.drawText('CO-TEACHER', {
    x: M + brandW + 7,
    y: PH - 35,
    size: 10.5,
    font: fontBold,
    color: C.indigoMuted
  });

  // Right pills: Mode pill + Audience pill
  const audStyle: BadgeStyle =
    audienceTone === 'teacher'
      ? { bg: C.indigoTint, border: C.indigoBorder, text: C.navy }
      : { bg: C.indigo, border: rgb(129 / 255, 140 / 255, 248 / 255), text: C.white };

  const audW = fontBold.widthOfTextAtSize(audienceLabel, 8) + 16;
  const audX = PW - M - audW;
  drawPill(page, audX, PH - 40, audienceLabel, audStyle, fontBold, 8, 19);

  if (modeLabel) {
    const modeStyle: BadgeStyle = {
      bg: rgb(49 / 255, 46 / 255, 129 / 255),
      border: rgb(99 / 255, 102 / 255, 241 / 255),
      text: C.indigoMuted
    };
    const modeW = fontBold.widthOfTextAtSize(modeLabel, 7.5) + 16;
    drawPill(page, audX - modeW - 8, PH - 39.5, modeLabel, modeStyle, fontBold, 7.5, 18);
  }

  // Clean subtitle bar below header banner
  const safeSub = toSingleLineSafe(subtitle);
  const subLines = wrapPlainText(safeSub, fontBold, 10, CW);
  const subLineH = 14;
  const subBarH = Math.max(28, subLines.length * subLineH + 12);
  const subBarY = bannerY - 3 - subBarH;

  page.drawRectangle({
    x: 0,
    y: subBarY,
    width: PW,
    height: subBarH,
    color: C.slateBg
  });
  page.drawLine({
    start: { x: 0, y: subBarY },
    end: { x: PW, y: subBarY },
    thickness: 0.75,
    color: C.slateBorder
  });

  let sy = bannerY - 3 - 17;
  for (const sl of subLines) {
    if (sl) {
      page.drawText(sl, {
        x: M,
        y: sy,
        size: 10,
        font: fontBold,
        color: C.navyText
      });
    }
    sy -= subLineH;
  }

  layout.y = subBarY - 14;
}

function drawMetadataCard(layout: PdfLayout, spec: CoTeacherPdfDocumentSpec): void {
  const { fontRegular, fontBold } = layout;
  const padX = 12;
  const padY = 10;
  const colGap = 16;
  const colW = (CW - padX * 2 - colGap) / 2;

  const studentLine = toSafeDisplayName(spec.studentName, 'Student');
  const classLine = toSafeDisplayName(spec.studentClass, 'General');
  const taskLine = toSafeDisplayName(spec.taskOrPaperLabel, '-');
  const subjectLine = toSafeDisplayName(spec.subjectLabel, 'English as a Second Language');
  const generatedLine = toSingleLineSafe(spec.generatedAt || '');

  const studentWrapped = wrapPlainText(studentLine, fontBold, 10, colW);
  const classWrapped = wrapPlainText(classLine, fontRegular, 9, colW);
  const taskWrapped = wrapPlainText(taskLine, fontBold, 10, colW);
  const subjectWrapped = wrapPlainText(subjectLine, fontRegular, 9, colW);

  const row1Lines = Math.max(studentWrapped.length, taskWrapped.length, 1);
  const row2Lines = Math.max(classWrapped.length, subjectWrapped.length, 1);

  const badges: CoTeacherPdfBadge[] = [];
  if (spec.statusBadge?.label) badges.push(spec.statusBadge);
  if (spec.extraBadges?.length) {
    for (const b of spec.extraBadges) {
      if (b?.label) badges.push(b);
    }
  }

  // Compute badge rows layout
  const badgeRows: Array<Array<{ badge: CoTeacherPdfBadge; width: number }>> = [];
  if (badges.length > 0) {
    let curRow: Array<{ badge: CoTeacherPdfBadge; width: number }> = [];
    let curW = 0;
    const maxBadgeRowW = CW - padX * 2;
    for (const b of badges) {
      const text = toSingleLineSafe(b.label);
      const w = Math.max(17, fontBold.widthOfTextAtSize(text, 8) + 16);
      if (curRow.length > 0 && curW + 6 + w > maxBadgeRowW) {
        badgeRows.push(curRow);
        curRow = [{ badge: b, width: w }];
        curW = w;
      } else {
        curRow.push({ badge: b, width: w });
        curW += (curRow.length > 1 ? 6 : 0) + w;
      }
    }
    if (curRow.length > 0) badgeRows.push(curRow);
  }

  const topBlockH = 44 + row1Lines * 13 + row2Lines * 12;
  const badgeBlockH = badgeRows.length > 0 ? 8 + badgeRows.length * 22 : 0;
  const cardH = padY * 2 + topBlockH + badgeBlockH;

  layout.ensureSpace(cardH + 10);
  const cardBottom = layout.y - cardH;

  layout.page.drawRectangle({
    x: M,
    y: cardBottom,
    width: CW,
    height: cardH,
    color: C.slateBg,
    borderColor: C.slateBorder,
    borderWidth: 0.75
  });

  // Subtle vertical divider between columns
  const col2X = M + padX + colW + colGap;
  layout.page.drawLine({
    start: { x: M + padX + colW + colGap / 2, y: layout.y - padY - 2 },
    end: { x: M + padX + colW + colGap / 2, y: cardBottom + padY + badgeBlockH + (badgeRows.length > 0 ? 4 : 18) },
    thickness: 0.5,
    color: C.slateBorder
  });

  let cy = layout.y - padY - 7;

  // Row 1: STUDENT & TASK / PAPER
  layout.page.drawText('STUDENT', {
    x: M + padX,
    y: cy,
    size: 7.5,
    font: fontBold,
    color: C.slateMuted
  });
  layout.page.drawText('TASK / PAPER', {
    x: col2X,
    y: cy,
    size: 7.5,
    font: fontBold,
    color: C.slateMuted
  });
  cy -= 12;

  for (let i = 0; i < row1Lines; i++) {
    const sl = studentWrapped[i];
    if (sl) {
      layout.page.drawText(sl, {
        x: M + padX,
        y: cy,
        size: 10,
        font: fontBold,
        color: C.navyText
      });
    }
    const tl = taskWrapped[i];
    if (tl) {
      layout.page.drawText(tl, {
        x: col2X,
        y: cy,
        size: 10,
        font: fontBold,
        color: C.navyText
      });
    }
    cy -= 13;
  }

  cy -= 5;

  // Row 2: CLASS & SUBJECT
  layout.page.drawText('CLASS', {
    x: M + padX,
    y: cy,
    size: 7.5,
    font: fontBold,
    color: C.slateMuted
  });
  layout.page.drawText('SUBJECT', {
    x: col2X,
    y: cy,
    size: 7.5,
    font: fontBold,
    color: C.slateMuted
  });
  cy -= 11;

  for (let i = 0; i < row2Lines; i++) {
    const cl = classWrapped[i];
    if (cl) {
      layout.page.drawText(cl, {
        x: M + padX,
        y: cy,
        size: 9,
        font: fontRegular,
        color: C.bodyInk
      });
    }
    const subl = subjectWrapped[i];
    if (subl) {
      layout.page.drawText(subl, {
        x: col2X,
        y: cy,
        size: 9,
        font: fontRegular,
        color: C.bodyInk
      });
    }
    cy -= 12;
  }

  cy -= 6;
  // Generated timestamp row
  layout.page.drawText(`Generated: ${generatedLine}`, {
    x: M + padX,
    y: cy,
    size: 8.5,
    font: fontRegular,
    color: C.slateMuted
  });

  // Badges strip
  if (badgeRows.length > 0) {
    cy -= 9;
    layout.page.drawLine({
      start: { x: M + padX, y: cy },
      end: { x: PW - M - padX, y: cy },
      thickness: 0.5,
      color: C.slateBorder
    });
    cy -= 22;

    for (const row of badgeRows) {
      let bx = M + padX;
      for (const item of row) {
        const style = BADGE_STYLES[item.badge.tone] ?? BADGE_STYLES.indigo;
        const drawnW = drawPill(
          layout.page,
          bx,
          cy,
          item.badge.label,
          style,
          fontBold,
          8,
          17
        );
        bx += drawnW + 6;
      }
      cy -= 22;
    }
  }

  layout.y = cardBottom - 14;
}

const RECOGNIZED_SUBHEADING_RE =
  /^(Your writing|What you covered|Where you slipped,\s*and how to fix it|Practise these next|Band range|Estimated band range|Formative band range)\s*:?$/i;

const INSET_WRITING_HEADING_RE = /^Your writing\s*:?$/i;
const INSET_BAND_HEADING_RE = /^(?:Estimated\s+|Formative\s+)?Band range\s*:?$/i;
const INLINE_BAND_RE = /^(?:Estimated\s+|Formative\s+)?Band range\s*:/i;

function drawSubheading(layout: PdfLayout, text: string, major: boolean): void {
  const safe = toSingleLineSafe(text);
  if (!safe) return;
  const fontSize = major ? 10.5 : 9.5;
  const lines = wrapPlainText(safe, layout.fontBold, fontSize, CW - 10);

  layout.ensureSpace(lines.length * 14 + (major ? 16 : 10));
  layout.y -= major ? 6 : 3;

  if (major) {
    // Small indigo accent bar on left of subheading
    layout.page.drawRectangle({
      x: M,
      y: layout.y - 2,
      width: 3,
      height: 11,
      color: C.indigo
    });
  }

  const textX = major ? M + 8 : M;
  for (const ln of lines) {
    layout.ensureSpace(15);
    layout.page.drawText(ln, {
      x: textX,
      y: layout.y,
      size: fontSize,
      font: layout.fontBold,
      color: major ? C.navy : C.indigoDark
    });
    layout.y -= 14;
  }

  if (major) {
    layout.y -= 2;
  }
}

function drawTokenizedLines(
  layout: PdfLayout,
  tokens: StyledToken[],
  fontSize = 10,
  lineHeight = 14.5
): void {
  const wrappedLines = wrapTokenizedLine(
    tokens,
    layout.fontRegular,
    layout.fontBold,
    fontSize,
    CW
  );
  for (const segs of wrappedLines) {
    layout.ensureSpace(lineHeight + 2);
    let x = M;
    for (const seg of segs) {
      layout.page.drawText(seg.text, {
        x,
        y: layout.y,
        size: fontSize,
        font: seg.font,
        color: seg.color
      });
      x += seg.width;
    }
    layout.y -= lineHeight;
  }
}

function drawSummaryBody(layout: PdfLayout, bodyText: string): void {
  const safe = toLatin1Safe(bodyText).trim();
  if (!safe) {
    layout.ensureSpace(16);
    layout.page.drawText('(No summary generated yet.)', {
      x: M,
      y: layout.y,
      size: 9.5,
      font: layout.fontRegular,
      color: C.slateMuted
    });
    layout.y -= 16;
    return;
  }

  const rawLines = safe.split('\n');
  let i = 0;

  while (i < rawLines.length) {
    const rawLine = rawLines[i]!;
    const trimmed = rawLine.trim();

    // Never draw ugly ASCII divider lines
    if (/^[-_=*]{4,}$/.test(trimmed)) {
      i += 1;
      continue;
    }

    if (!trimmed) {
      layout.y -= 6;
      layout.ensureSpace(8);
      i += 1;
      continue;
    }

    const tokens = tokeniseMarks(rawLine);
    const isStandaloneHeadingToken =
      tokens.length === 1 && tokens[0]!.kind === 'h';
    const plainLine = tokens.map((t) => t.text).join('').trim();
    const isRecognizedHeading = RECOGNIZED_SUBHEADING_RE.test(plainLine);

    if (isStandaloneHeadingToken || isRecognizedHeading) {
      const headingText = plainLine;
      const isMajor =
        isStandaloneHeadingToken ||
        /^(Your writing|What you covered|Where you slipped|Practise these next|.*Band range)/i.test(
          headingText
        );
      drawSubheading(layout, headingText, isMajor);
      i += 1;

      // Render "Your writing:" or "Band range:" content inside subtle inset tinted box
      if (INSET_WRITING_HEADING_RE.test(headingText) || INSET_BAND_HEADING_RE.test(headingText)) {
        const boxTone = INSET_BAND_HEADING_RE.test(headingText) ? 'indigo' : 'slate';
        const collected: string[] = [];
        while (i < rawLines.length) {
          const nextRaw = rawLines[i]!;
          const nextTrim = nextRaw.trim();
          if (/^[-_=*]{4,}$/.test(nextTrim)) {
            i += 1;
            continue;
          }
          const nextTokens = tokeniseMarks(nextRaw);
          const nextPlain = nextTokens.map((t) => t.text).join('').trim();
          const nextIsHeading =
            (nextTokens.length === 1 && nextTokens[0]!.kind === 'h') ||
            RECOGNIZED_SUBHEADING_RE.test(nextPlain);
          if (nextIsHeading) break;
          // In Band range inset box, stop on blank line after content so trailing closing encouragement renders outside
          if (boxTone === 'indigo' && nextTrim === '' && collected.some((l) => l.trim().length > 0)) {
            i += 1;
            break;
          }
          collected.push(nextRaw.replace(/\[\[\/?[a-z]\]\]/g, ''));
          i += 1;
        }
        layout.drawInsetBoxedLines(collected, boxTone);
      }
      continue;
    }

    // Inline "Band range: ..." single paragraph -> inset indigo box
    if (INLINE_BAND_RE.test(plainLine)) {
      layout.drawInsetBoxedLines([plainLine], 'indigo');
      i += 1;
      continue;
    }

    // Inline heading followed by text on same line
    if (tokens.some((t) => t.kind === 'h')) {
      layout.y -= 3;
      layout.ensureSpace(16);
      drawTokenizedLines(layout, tokens, 10, 14.5);
      layout.y -= 2;
      i += 1;
      continue;
    }

    drawTokenizedLines(layout, tokens, 10, 14.5);
    i += 1;
  }
}

const MAX_PDF_TRANSCRIPT_TURNS = 200;
const MAX_PDF_TURN_CHARS = 4000;

function drawTranscript(layout: PdfLayout, turns: CoTeacherPdfTurn[]): void {
  const allValidTurns = turns.filter((t) => toLatin1Safe(t.content).trim().length > 0);
  if (allValidTurns.length === 0) return;
  const omittedCount = Math.max(0, allValidTurns.length - MAX_PDF_TRANSCRIPT_TURNS);
  const validTurns =
    omittedCount > 0 ? allValidTurns.slice(-MAX_PDF_TRANSCRIPT_TURNS) : allValidTurns;

  layout.drawSectionHeading('CONVERSATION TRANSCRIPT');

  if (omittedCount > 0) {
    layout.drawInsetBoxedLines(
      [`Showing the most recent ${MAX_PDF_TRANSCRIPT_TURNS} messages (${omittedCount} earlier messages omitted for PDF size).`],
      'slate'
    );
  }

  const padX = 11;
  const padY = 8;
  const lineH = 13.5;

  for (const turn of validTurns) {
    const isStudent = turn.role === 'user';
    const bg = isStudent ? C.indigoTint : C.slateBg;
    const border = isStudent ? C.indigoBorder : C.slateBorder;
    const labelColor = isStudent ? C.indigoDark : C.slateSubtle;
    const speaker = toSafeDisplayName(
      turn.speakerLabel,
      isStudent ? 'STUDENT' : 'CO-TEACHER'
    ).toUpperCase();

    const metaParts: string[] = [];
    if (turn.origin) metaParts.push(toSingleLineSafe(turn.origin));
    if (turn.timestamp) metaParts.push(toSingleLineSafe(turn.timestamp));
    const metaText = metaParts.join(' | ');

    const trimmedTurn = turn.content.trim();
    const boundedTurn =
      trimmedTurn.length > MAX_PDF_TURN_CHARS
        ? `${trimmedTurn.slice(0, MAX_PDF_TURN_CHARS).trimEnd()} [...truncated]`
        : trimmedTurn;
    const bodyLines = wrapPlainText(boundedTurn, layout.fontRegular, 9.5, CW - padX * 2 - 4);
    if (bodyLines.length === 0) continue;

    let offset = 0;
    while (offset < bodyLines.length) {
      const isFirstChunk = offset === 0;
      const headerH = isFirstChunk ? 14 : 11;
      const available = layout.y - BOTTOM_Y - padY * 2 - headerH;
      let maxHere = Math.floor(available / lineH);
      if (maxHere < 2) {
        layout.newPage();
        maxHere = Math.floor((layout.y - BOTTOM_Y - padY * 2 - headerH) / lineH);
      }
      const sliceCount = Math.max(1, Math.min(bodyLines.length - offset, maxHere));
      const slice = bodyLines.slice(offset, offset + sliceCount);
      const boxH = padY * 2 + headerH + slice.length * lineH - 3;
      const boxBottom = layout.y - boxH;

      layout.page.drawRectangle({
        x: M,
        y: boxBottom,
        width: CW,
        height: boxH,
        color: bg,
        borderColor: border,
        borderWidth: 0.65
      });

      if (isStudent) {
        layout.page.drawRectangle({
          x: M,
          y: boxBottom,
          width: 3,
          height: boxH,
          color: C.indigo
        });
      }

      let cy = layout.y - padY - 7.5;
      if (isFirstChunk) {
        layout.page.drawText(speaker, {
          x: M + padX + (isStudent ? 2 : 0),
          y: cy,
          size: 8,
          font: layout.fontBold,
          color: labelColor
        });
        if (metaText) {
          const metaW = layout.fontRegular.widthOfTextAtSize(metaText, 7.5);
          layout.page.drawText(metaText, {
            x: PW - M - padX - metaW,
            y: cy,
            size: 7.5,
            font: layout.fontRegular,
            color: C.slateMuted
          });
        }
        cy -= 14;
      } else {
        layout.page.drawText(`${speaker} (continued)`, {
          x: M + padX + (isStudent ? 2 : 0),
          y: cy,
          size: 7.5,
          font: layout.fontBold,
          color: C.slateMuted
        });
        cy -= 11;
      }

      for (const ln of slice) {
        if (ln) {
          layout.page.drawText(ln, {
            x: M + padX + (isStudent ? 2 : 0),
            y: cy,
            size: 9.5,
            font: layout.fontRegular,
            color: C.bodyInk
          });
        }
        cy -= lineH;
      }

      layout.y = boxBottom - 8;
      offset += sliceCount;
    }
  }
}

export async function buildCoTeacherStructuredPdf(
  spec: CoTeacherPdfDocumentSpec
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const audienceLabel = spec.audience === 'teacher' ? 'TEACHER REPORT' : 'STUDENT COPY';
  const safeStudentHeader = toSafeDisplayName(spec.studentName, 'Student');
  const layout = new PdfLayout(
    doc,
    fontRegular,
    fontBold,
    `EdumenAI CO-TEACHER - ${audienceLabel}`,
    `${safeStudentHeader} | ${toSafeDisplayName(spec.taskOrPaperLabel, 'Session')}`
  );

  // 1. Navy-indigo Header Banner + Audience Pill + Subtitle Bar
  drawHeaderBanner(layout, audienceLabel, spec.audience, spec.mode, spec.subtitle);

  // 2. Summary Metadata Card + Status / Extra Badges
  drawMetadataCard(layout, spec);

  // 3. Wellbeing & Conduct Alert Callout Boxes
  if (spec.wellbeingAlert && spec.wellbeingAlert.trim()) {
    layout.drawAlertBox('WELLBEING ALERT', spec.wellbeingAlert, 'wellbeing');
  }
  if (spec.conductAlert && spec.conductAlert.trim()) {
    layout.drawAlertBox('CONDUCT ALERT', spec.conductAlert, 'conduct');
  }

  // 4. Diagnostic Assessment Card (Writing Teacher)
  if (spec.diagnosticFields && spec.diagnosticFields.length > 0) {
    layout.drawSectionHeading('DIAGNOSTIC ASSESSMENT');
    layout.drawKeyValueTable(spec.diagnosticFields, { labelWidth: 150 });
  } else if (spec.diagnosticRaw && spec.diagnosticRaw.trim()) {
    layout.drawSectionHeading('DIAGNOSTIC ASSESSMENT');
    layout.drawInsetBoxedLines(toLatin1Safe(spec.diagnosticRaw).split('\n'), 'slate');
  }

  // 5. R&L Attempt Details + Recommended Reteach Focus
  if (spec.rlContextRows && spec.rlContextRows.length > 0) {
    layout.drawSectionHeading('ATTEMPT DETAILS');
    layout.drawKeyValueTable(spec.rlContextRows, { labelWidth: 125 });
  }
  if (spec.reteachNote && spec.reteachNote.trim()) {
    layout.drawAlertBox('RECOMMENDED RETEACH FOCUS', spec.reteachNote, 'reteach');
  }

  // 6. Summary Body (with [[h]], [[e]], [[f]] rich rendering)
  if (spec.summaryBody !== undefined && spec.summaryBody !== null) {
    layout.drawSectionHeading(spec.summaryHeading?.trim() || 'Feedback & Summary');
    drawSummaryBody(layout, spec.summaryBody);
    layout.y -= 6;
  } else if (spec.summaryHeading) {
    layout.drawSectionHeading(spec.summaryHeading);
    drawSummaryBody(layout, '');
    layout.y -= 6;
  }

  // 7. Conversation Transcript
  if (spec.transcript && spec.transcript.length > 0) {
    drawTranscript(layout, spec.transcript);
  }

  // 8. Footer on every page
  stampFooters(doc, fontRegular);

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

export async function buildCoTeacherPdfBuffer(
  subtitle: string,
  bodyText: string
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const layout = new PdfLayout(
    doc,
    fontRegular,
    fontBold,
    'EdumenAI CO-TEACHER',
    subtitle
  );

  drawHeaderBanner(layout, 'REPORT', 'teacher', '', subtitle);

  const safeBody = toLatin1Safe(bodyText);
  const lines = safeBody.split('\n');
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^[-_=*]{4,}$/.test(trimmed)) {
      layout.ensureSpace(10);
      layout.y -= 4;
      layout.page.drawLine({
        start: { x: M, y: layout.y },
        end: { x: PW - M, y: layout.y },
        thickness: 0.6,
        color: C.slateBorder
      });
      layout.y -= 8;
      continue;
    }
    if (!trimmed) {
      layout.y -= 7;
      layout.ensureSpace(8);
      continue;
    }

    const tokens = tokeniseMarks(rawLine);
    const isHeading = tokens.some((t) => t.kind === 'h');
    if (isHeading) {
      layout.y -= 4;
      layout.ensureSpace(18);
    }
    drawTokenizedLines(layout, tokens, 10, 14.5);
  }

  stampFooters(doc, fontRegular);

  const bytes = await doc.save();
  return Buffer.from(bytes);
}
