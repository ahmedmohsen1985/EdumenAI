import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

interface StyledToken {
  kind: 'p' | 'h' | 'e' | 'f';
  text: string;
}

function toLatin1Safe(input: string): string {
  return String(input ?? '')
    .replace(/\t/g, '  ')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, '')
    .replace(/ +\n/g, '\n')
    .replace(/ +$/gm, '');
}

function tokeniseMarks(line: string): StyledToken[] {
  const out: StyledToken[] = [];
  const re = /\[\[([hef])\]\]([\s\S]*?)\[\[\/\1\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) {
      out.push({ kind: 'p', text: line.slice(last, m.index) });
    }
    out.push({ kind: m[1] as 'h' | 'e' | 'f', text: m[2] });
    last = m.index + m[0].length;
  }
  if (last < line.length) {
    out.push({ kind: 'p', text: line.slice(last) });
  }
  return out
    .filter((t) => t.text.length > 0)
    .map((t) => ({
      kind: t.kind,
      text: t.text.replace(/\[\[\/?[a-z]\]\]/g, '')
    }));
}

export async function buildCoTeacherPdfBuffer(
  subtitle: string,
  bodyText: string
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const PW = 595;
  const PH = 842;
  const M = 48;
  const maxWidth = PW - M * 2;
  const fontSize = 11;
  const lineHeight = 16;

  const safeSubtitle = toLatin1Safe(subtitle);
  const safeBody = toLatin1Safe(bodyText);

  let page = doc.addPage([PW, PH]);

  // Branded Navy Header
  page.drawRectangle({
    x: 0,
    y: PH - 72,
    width: PW,
    height: 72,
    color: rgb(24 / 255, 34 / 255, 55 / 255)
  });
  page.drawText('EdumenAI CO-TEACHER', {
    x: M,
    y: PH - 34,
    size: 16,
    font: fontBold,
    color: rgb(1, 1, 1)
  });
  page.drawText(safeSubtitle.slice(0, 95), {
    x: M,
    y: PH - 54,
    size: 10,
    font: fontRegular,
    color: rgb(0.85, 0.88, 0.96)
  });

  const colors = {
    p: rgb(30 / 255, 30 / 255, 30 / 255),
    e: rgb(176 / 255, 32 / 255, 42 / 255),
    f: rgb(20 / 255, 102 / 255, 58 / 255),
    h: rgb(24 / 255, 34 / 255, 55 / 255)
  };

  let y = PH - 104;
  const ensureSpace = () => {
    if (y < 70) {
      page = doc.addPage([PW, PH]);
      y = PH - M - 20;
    }
  };

  const lines = safeBody.split('\n');
  for (const rawLine of lines) {
    const tokens = tokeniseMarks(rawLine);
    if (tokens.length === 0) {
      y -= 9;
      ensureSpace();
      continue;
    }

    const isHeading = tokens.some((t) => t.kind === 'h');
    if (isHeading && y < PH - 110) {
      y -= 6;
      ensureSpace();
    }

    let x = M;
    for (const tk of tokens) {
      const font = tk.kind === 'p' ? fontRegular : fontBold;
      const color = colors[tk.kind];
      const words = tk.text.split(/(\s+)/);

      for (const word of words) {
        if (!word) continue;
        const width = font.widthOfTextAtSize(word, fontSize);
        if (x + width > M + maxWidth && /\S/.test(word)) {
          x = M;
          y -= lineHeight;
          ensureSpace();
        }
        if (x === M && !/\S/.test(word)) continue;
        page.drawText(word, { x, y, size: fontSize, font, color });
        x += width;
      }
    }

    y -= lineHeight;
    ensureSpace();
  }

  // Page numbers & footer
  const allPages = doc.getPages();
  const total = allPages.length;
  allPages.forEach((p, idx) => {
    p.drawText('EdumenAI powered by EDUMENIA', {
      x: M,
      y: 30,
      size: 9,
      font: fontRegular,
      color: rgb(0.55, 0.55, 0.55)
    });
    p.drawText(`${idx + 1} / ${total}`, {
      x: PW - M - 30,
      y: 30,
      size: 9,
      font: fontRegular,
      color: rgb(0.55, 0.55, 0.55)
    });
  });

  const bytes = await doc.save();
  return Buffer.from(bytes);
}
