import type { CoTeacherRLQuestionType, ExerciseSkill, Prisma } from '@prisma/client';
import type {
  CoTeacherAudioCueGroup,
  CoTeacherRLImportResult,
  CoTeacherRLSecret,
  CoTeacherRLSkill,
  ImportCoTeacherRLBankInput
} from '@edumenai/shared';
import { logger } from '../../lib/logger.js';
import { parseJsDataLiteral } from '../../lib/safe-js-literal.js';
import { prisma, TX_OPTIONS } from '../../lib/prisma.js';
import { MAX_AUDIO_BYTES, saveAudioAsset } from '../audio-asset.service.js';
import { HttpError } from '../exercise.service.js';

interface RawBankQuestion {
  id?: string;
  num?: string | number;
  type?: string;
  marks?: number;
  stem?: string;
  options?: Array<[string, string]>;
  answer?: string | string[];
  msText?: string;
  ms?: string[];
  teacherMs?: string;
  guide?: string;
  why?: Record<string, string>;
  reveal?: string;
  ideas?: string[];
  hl?: string;
  model?: string;
  leakBan?: string;
  boxes?: number | string[];
  boxLabels?: string[];
  need?: number;
  fbBan?: string;
}

interface RawBankPart {
  intro?: string;
  paras?: Array<[string | null, string]>;
  questions?: RawBankQuestion[];
}

interface RawBankText {
  n?: number;
  title?: string;
  name?: string;
  parts?: RawBankPart[];
}

interface RawBankPaper {
  skill?: string;
  series?: string;
  subject?: string;
  texts?: RawBankText[];
  audioBase64?: string;
  audioMime?: string;
  audioCues?: CoTeacherAudioCueGroup[];
  audioNote?: string;
}

interface RawEmbeddedBank {
  index?: Record<string, Array<{ series: string; file: string; questions?: number }>>;
  files?: Record<string, RawBankPaper>;
}

function normalizeSkill(raw: string | undefined): CoTeacherRLSkill {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'READING') return 'READING';
  if (s === 'LISTENING') return 'LISTENING';
  throw new HttpError(400, `Unsupported paper skill "${raw}". Expected reading or listening.`, 'INVALID_IMPORT_SKILL');
}

function normalizeQuestionType(raw: string | undefined): CoTeacherRLQuestionType {
  const t = String(raw || 'written').trim().toUpperCase();
  if (t === 'MCQ' || t === 'TRUE_FALSE' || t === 'TF') return 'MCQ';
  if (t === 'PICK') return 'PICK';
  if (t === 'EXPLAIN') return 'EXPLAIN';
  return 'WRITTEN';
}

function computeSeriesSortOrder(series: string, fallbackIndex: number): number {
  const match = series.match(/(Specimen|June|November)\s+(\d{4})/i);
  if (!match) return 1000 + fallbackIndex;
  const session = match[1].toLowerCase();
  const year = Number(match[2]);
  const sessWeight = session === 'specimen' ? 0 : session === 'june' ? 1 : 2;
  return year * 10 + sessWeight;
}

function slugifyFileKey(skill: CoTeacherRLSkill, series: string): string {
  const slug = series
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${skill.toLowerCase()}_${slug || 'paper'}.json`;
}

function sanitizeFileKey(raw: string, fallbackSkill: CoTeacherRLSkill, fallbackSeries: string): string {
  const trimmed = raw.trim();
  if (/^[a-zA-Z0-9._-]+$/.test(trimmed) && !trimmed.includes('..')) {
    return trimmed;
  }
  return slugifyFileKey(fallbackSkill, fallbackSeries);
}

function extractBalancedJsLiteral(
  source: string,
  startIndex: number,
  openChar: '[' | '{',
  closeChar: ']' | '}',
  errorMessage: string
): string {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;

  for (let i = startIndex; i < source.length; i++) {
    const ch = source[i];
    if (inLineComment) {
      if (ch === '\n' || ch === '\r') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && source[i + 1] === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inSingle) {
      if (ch === '\\') escaped = true;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === '\\') escaped = true;
      else if (ch === '`') inTemplate = false;
      continue;
    }

    if (ch === '/' && source[i + 1] === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    else if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return source.slice(startIndex, i + 1);
      }
    }
  }
  throw new HttpError(400, errorMessage, 'INVALID_IMPORT_HTML');
}

function extractBalancedJsArray(source: string, startBracketIndex: number): string {
  return extractBalancedJsLiteral(
    source,
    startBracketIndex,
    '[',
    ']',
    'Unterminated PAPER_TEXTS array in HTML file.'
  );
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function cleanParaHtml(raw: string): string {
  return decodeHtmlEntities(
    String(raw ?? '')
      .replace(/<sup>\s*(\d+)\s*<\/sup>/gi, '($1)')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(?:b|strong|i|em|u|span|mark)[^>]*>/gi, '')
      .replace(/<[^>]+>/g, '')
  ).trim();
}

function extractAudioAndCuesFromHtml(html: string): {
  audioBase64?: string;
  audioMime?: string;
  audioCues?: CoTeacherAudioCueGroup[];
  audioNote?: string;
} {
  let audioMime: string | undefined;
  let audioBase64: string | undefined;

  const srcMatch = html.match(
    /<audio\b[^>]*>[\s\S]*?<source\b[^>]*\bsrc=(['"])data:(audio\/[a-zA-Z0-9.+_-]+);base64,([A-Za-z0-9+/=\s]+)\1/i
  );
  if (srcMatch) {
    audioMime = srcMatch[2].trim().toLowerCase();
    audioBase64 = srcMatch[3].replace(/\s+/g, '');
  }

  const audioCues: CoTeacherAudioCueGroup[] = [];
  const jumpMatch = html.match(/<div\s+class=(['"])jump\1[^>]*>([\s\S]*?)<\/div>/i);
  if (jumpMatch) {
    const jumpInner = jumpMatch[2];
    const grpRegex = /<span\s+class=(['"])grp\1[^>]*>([\s\S]*?)<\/span>/gi;
    let grpMatch: RegExpExecArray | null;
    while ((grpMatch = grpRegex.exec(jumpInner)) !== null) {
      const grpHtml = grpMatch[2];
      const titleMatch = grpHtml.match(/<b>([\s\S]*?)<\/b>/i);
      const group = decodeHtmlEntities((titleMatch?.[1] || 'Track').replace(/<[^>]+>/g, '')).trim();
      const items: Array<{ label: string; seconds: number }> = [];

      const btnRegex = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
      let btnMatch: RegExpExecArray | null;
      while ((btnMatch = btnRegex.exec(grpHtml)) !== null) {
        const attrs = btnMatch[1];
        const label = decodeHtmlEntities(btnMatch[2].replace(/<[^>]+>/g, '')).trim();
        const timeMatch = attrs.match(/currentTime\s*=\s*([0-9]+(?:\.[0-9]+)?)/i);
        if (label && timeMatch) {
          const seconds = Number(timeMatch[1]);
          if (Number.isFinite(seconds) && seconds >= 0) {
            items.push({ label, seconds });
          }
        }
      }

      if (items.length > 0) {
        audioCues.push({ group, items });
      }
    }
  }

  let audioNote: string | undefined;
  const noteMatch = html.match(
    /<div\s+class=(['"])audio-box\1[\s\S]*?<div\s+class=(['"])note\2[^>]*>([\s\S]*?)<\/div>/i
  );
  if (noteMatch) {
    audioNote = decodeHtmlEntities(noteMatch[3].replace(/<[^>]+>/g, '')).trim();
  }

  return {
    ...(audioBase64 && audioMime ? { audioBase64, audioMime } : {}),
    ...(audioCues.length > 0 ? { audioCues } : {}),
    ...(audioNote ? { audioNote } : {})
  };
}

function extractSingleWorksheetFromHtml(
  html: string
): Array<{ fileKey: string; paper: RawBankPaper }> | null {
  const match = html.match(/const\s+(PAPER_TEXTS|TEXTS)\s*=\s*\[/);
  if (!match || match.index === undefined) return null;

  const openBracketIdx = html.indexOf('[', match.index);
  if (openBracketIdx === -1) return null;

  const arrayLiteral = extractBalancedJsArray(html, openBracketIdx);
  let texts: RawBankText[];
  try {
    const evaluated = parseJsDataLiteral(arrayLiteral);
    if (!Array.isArray(evaluated)) {
      throw new Error('PAPER_TEXTS did not parse to an array.');
    }
    texts = evaluated as RawBankText[];
  } catch (err) {
    throw new HttpError(
      400,
      `Failed to parse PAPER_TEXTS from HTML: ${err instanceof Error ? err.message : 'parse error'}`,
      'INVALID_IMPORT_HTML'
    );
  }

  const readConst = (name: string): string => {
    const re = new RegExp(`const\\s+${name}\\s*=\\s*(['"])([^'"]+)\\1`);
    const m = html.match(re);
    return m ? m[2].trim() : '';
  };

  const paperName = readConst('PAPER_NAME') || readConst('PAPER_LABEL');
  const paperTitle = readConst('PAPER_TITLE');
  const subjectLine = readConst('SUBJECT_LINE');
  const htmlTitle = (html.match(/<title>([^<]+)<\/title>/i)?.[1] || '').trim();
  const combinedHeader = `${paperTitle} ${subjectLine} ${htmlTitle}`.toLowerCase();

  const skill: CoTeacherRLSkill = combinedHeader.includes('listening') ? 'LISTENING' : 'READING';
  const series =
    paperName ||
    paperTitle.replace(/^(reading|listening)\s+paper\s*:\s*/i, '').trim() ||
    'Imported Paper';
  const subject = subjectLine || 'Oxford AQA IGCSE ESL (9280)';
  const fileKey = slugifyFileKey(skill, series);
  const audioMeta = extractAudioAndCuesFromHtml(html);

  return [
    {
      fileKey,
      paper: {
        skill: skill.toLowerCase(),
        series,
        subject,
        texts,
        ...audioMeta
      }
    }
  ];
}

export function extractBankPapersFromContent(
  rawContent: string
): Array<{ fileKey: string; paper: RawBankPaper }> {
  const trimmed = rawContent.trim();
  let jsonString = trimmed;

  // Case 1: HTML wrapper
  if (trimmed.startsWith('<') || trimmed.includes('EMBEDDED_BANK') || /const\s+(PAPER_TEXTS|TEXTS)\s*=/.test(trimmed)) {
    const bankMatch = trimmed.match(/\b(?:const|let|var)\s+EMBEDDED_BANK\s*=\s*\{/);
    if (bankMatch && bankMatch.index !== undefined) {
      const openBraceIdx = trimmed.indexOf('{', bankMatch.index);
      jsonString = extractBalancedJsLiteral(
        trimmed,
        openBraceIdx,
        '{',
        '}',
        'Unterminated EMBEDDED_BANK object in HTML file.'
      );
    } else {
      const singlePaper = extractSingleWorksheetFromHtml(trimmed);
      if (singlePaper) {
        return singlePaper;
      }
      throw new HttpError(
        400,
        'Could not find EMBEDDED_BANK or PAPER_TEXTS data inside the uploaded HTML file.',
        'INVALID_IMPORT_HTML'
      );
    }
  }

  let parsed: unknown;
  try {
    parsed = parseJsDataLiteral(jsonString);
  } catch (err) {
    throw new HttpError(
      400,
      `Invalid JSON data in uploaded file: ${err instanceof Error ? err.message : 'parse error'}`,
      'INVALID_IMPORT_JSON'
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new HttpError(400, 'Uploaded data must be a JSON object.', 'INVALID_IMPORT_JSON');
  }

  const record = parsed as Record<string, unknown>;

  // Case A: Full EMBEDDED_BANK format `{ index, files }`
  if (record.files && typeof record.files === 'object' && !Array.isArray(record.files)) {
    const bank = record as RawEmbeddedBank;
    const out: Array<{ fileKey: string; paper: RawBankPaper }> = [];
    for (const [fileKey, paper] of Object.entries(bank.files || {})) {
      if (paper && typeof paper === 'object' && Array.isArray(paper.texts)) {
        out.push({ fileKey, paper });
      }
    }
    if (out.length === 0) {
      throw new HttpError(400, 'No valid papers found inside files object.', 'EMPTY_IMPORT');
    }
    return out;
  }

  // Case B: Single paper JSON `{ skill, series, texts: [...] }`
  if (Array.isArray(record.texts)) {
    const paper = record as RawBankPaper;
    const skill = normalizeSkill(paper.skill);
    const series = String(paper.series || 'Custom Paper').trim();
    const fileKey = slugifyFileKey(skill, series);
    return [{ fileKey, paper }];
  }

  // Case C: Array of papers `[ { skill, series, texts }, ... ]`
  if (Array.isArray(parsed)) {
    const out: Array<{ fileKey: string; paper: RawBankPaper }> = [];
    for (const item of parsed) {
      if (item && typeof item === 'object' && Array.isArray((item as RawBankPaper).texts)) {
        const paper = item as RawBankPaper;
        const skill = normalizeSkill(paper.skill);
        const series = String(paper.series || 'Custom Paper').trim();
        out.push({ fileKey: slugifyFileKey(skill, series), paper });
      }
    }
    if (out.length > 0) return out;
  }

  throw new HttpError(
    400,
    'Unrecognized import format. Upload a CoTeacher HTML file (with EMBEDDED_BANK) or a valid paper JSON.',
    'UNRECOGNIZED_IMPORT_FORMAT'
  );
}

export async function importRLPapersIntoDb(
  input: ImportCoTeacherRLBankInput
): Promise<CoTeacherRLImportResult> {
  const skillFilter = input.skillFilter ?? 'ALL';
  const overwriteExisting = input.overwriteExisting ?? true;
  const extracted = extractBankPapersFromContent(input.content);

  let papersImported = 0;
  let papersUpdated = 0;
  let questionsUpserted = 0;
  let skippedPapers = 0;
  const details: CoTeacherRLImportResult['details'] = [];

  for (let pIdx = 0; pIdx < extracted.length; pIdx++) {
    const { fileKey: rawFileKey, paper } = extracted[pIdx];
    const skill = normalizeSkill(paper.skill);

    if (skillFilter !== 'ALL' && skill !== skillFilter) {
      skippedPapers++;
      continue;
    }

    const series = String(paper.series || rawFileKey).trim();
    const fileKey = sanitizeFileKey(rawFileKey, skill, series);
    const subject = String(paper.subject || 'Oxford AQA IGCSE ESL (9280)').trim();
    const sortOrder = computeSeriesSortOrder(series, pIdx);

    const existing = await prisma.coTeacherPaper.findUnique({
      where: { fileKey },
      select: { id: true, audioAssetId: true }
    });
    if (existing && !overwriteExisting) {
      skippedPapers++;
      continue;
    }

    const maxBase64Chars = Math.ceil((MAX_AUDIO_BYTES * 4) / 3) + 16;
    if (paper.audioBase64 && paper.audioBase64.length > maxBase64Chars) {
      throw new HttpError(
        413,
        `Embedded audio for "${series}" exceeds the 20 MB maximum size limit.`,
        'AUDIO_TOO_LARGE'
      );
    }

    const audioBuffer =
      paper.audioBase64 && paper.audioBase64.length > 32
        ? Buffer.from(paper.audioBase64, 'base64')
        : null;
    const audioMime = audioBuffer ? paper.audioMime || 'audio/mpeg' : null;
    const audioCues =
      Array.isArray(paper.audioCues) && paper.audioCues.length > 0 ? paper.audioCues : null;
    const audioNote = paper.audioNote?.trim() || null;

    let savedAudioAssetId: string | null = null;
    if (audioBuffer) {
      const savedAsset = await saveAudioAsset({
        buffer: audioBuffer,
        fileName: `${fileKey.replace(/\.json$/i, '')}.mp3`,
        mimeType: audioMime || 'audio/mpeg'
      });
      savedAudioAssetId = savedAsset.assetId;
    }

    const texts = Array.isArray(paper.texts) ? paper.texts : [];
    const preparedQuestions: Array<{
      externalId: string;
      num: string;
      textIndex: number;
      textNumber: number;
      textTitle: string;
      textName: string;
      partIndex: number;
      partIntro: string | null;
      parasJson: Prisma.InputJsonValue;
      questionOrder: number;
      type: CoTeacherRLQuestionType;
      marks: number;
      stem: string;
      optionsJson: Prisma.InputJsonValue | undefined;
      boxes: number;
      boxLabelsJson: Prisma.InputJsonValue | undefined;
      need: number | null;
      secretJson: Prisma.InputJsonValue;
    }> = [];

    let qOrder = 0;
    for (let ti = 0; ti < texts.length; ti++) {
      const textObj = texts[ti];
      const textNumber = typeof textObj.n === 'number' ? textObj.n : ti + 1;
      const textTitle = String(textObj.title || (skill === 'LISTENING' ? `Task ${textNumber}` : `Text ${textNumber}`)).trim();
      const textName = String(textObj.name || '').trim();
      const parts = Array.isArray(textObj.parts) ? textObj.parts : [];

      // Collect deduplicated full text paragraphs across all parts (matching original passageHTML)
      const seenParas = new Set<string>();
      const allTextParas: Array<[string | null, string]> = [];
      let firstIntro: string | null = null;

      for (const part of parts) {
        if (!firstIntro && part.intro && part.intro.trim()) {
          firstIntro = part.intro.trim();
        }
        for (const para of part.paras || []) {
          if (!Array.isArray(para) || para.length < 2) continue;
          const pNum = para[0] === null || para[0] === undefined ? null : String(para[0]);
          const pBody = cleanParaHtml(String(para[1] ?? ''));
          const key = `${pNum ?? ''}|${pBody}`;
          if (seenParas.has(key)) continue;
          seenParas.add(key);
          allTextParas.push([pNum, pBody]);
        }
      }

      for (let pi = 0; pi < parts.length; pi++) {
        const part = parts[pi];
        const partIntro = part.intro?.trim() || firstIntro;
        const questions = Array.isArray(part.questions) ? part.questions : [];

        for (let qi = 0; qi < questions.length; qi++) {
          const q = questions[qi];
          const externalId = String(q.id || `q_${ti}_${pi}_${qi}`).trim();
          const num = String(q.num ?? externalId).trim();
          const type = normalizeQuestionType(q.type);
          const marks = typeof q.marks === 'number' && q.marks > 0 ? Math.round(q.marks) : 1;
          const stem = String(q.stem || '').trim();
          if (!stem) continue;

          const options = Array.isArray(q.options)
            ? q.options
                .filter((o) => Array.isArray(o) && o.length >= 2)
                .map((o) => [String(o[0]), String(o[1])] as [string, string])
            : null;

          const secret: CoTeacherRLSecret = {
            answer: q.answer ?? null,
            msText: String(q.msText || ''),
            ms: Array.isArray(q.ms) ? q.ms.map(String) : null,
            teacherMs: q.teacherMs ?? null,
            guide: q.guide ?? null,
            why: q.why && typeof q.why === 'object' ? q.why : null,
            reveal: q.reveal ?? null,
            ideas: Array.isArray(q.ideas) ? q.ideas.map(String) : null,
            hl: q.hl ?? null,
            model: q.model ?? null,
            leakBan: q.leakBan ?? q.fbBan ?? null
          };

          const resolvedBoxes = Array.isArray(q.boxes)
            ? Math.max(1, q.boxes.length)
            : typeof q.boxes === 'number' && q.boxes > 0
              ? Math.round(q.boxes)
              : 1;

          preparedQuestions.push({
            externalId,
            num,
            textIndex: ti,
            textNumber,
            textTitle,
            textName,
            partIndex: pi,
            partIntro,
            parasJson: allTextParas as unknown as Prisma.InputJsonValue,
            questionOrder: qOrder++,
            type,
            marks,
            stem,
            optionsJson: (options ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
            boxes: resolvedBoxes,
            boxLabelsJson: Array.isArray(q.boxLabels)
              ? (q.boxLabels.map(String) as unknown as Prisma.InputJsonValue)
              : undefined,
            need: typeof q.need === 'number' && q.need > 0 ? Math.round(q.need) : null,
            secretJson: secret as unknown as Prisma.InputJsonValue
          });
        }
      }
    }

    try {
      await prisma.$transaction(async (tx) => {
        const savedPaper = existing
          ? await tx.coTeacherPaper.update({
              where: { id: existing.id },
              data: {
                skill: skill as ExerciseSkill,
                series,
                subject,
                sortOrder,
                isActive: true,
                ...(savedAudioAssetId ? { audioAssetId: savedAudioAssetId } : {}),
                ...(audioCues
                  ? { audioCuesJson: audioCues as unknown as Prisma.InputJsonValue }
                  : {}),
                ...(audioNote ? { audioNote } : {})
              },
              select: { id: true }
            })
          : await tx.coTeacherPaper.create({
              data: {
                skill: skill as ExerciseSkill,
                series,
                fileKey,
                subject,
                sortOrder,
                isActive: true,
                ...(savedAudioAssetId ? { audioAssetId: savedAudioAssetId } : {}),
                ...(audioCues
                  ? { audioCuesJson: audioCues as unknown as Prisma.InputJsonValue }
                  : {}),
                ...(audioNote ? { audioNote } : {})
              },
              select: { id: true }
            });

        const importedExternalIds: string[] = [];
        for (const pq of preparedQuestions) {
          importedExternalIds.push(pq.externalId);
          await tx.coTeacherPaperQuestion.upsert({
            where: {
              paperId_externalId: {
                paperId: savedPaper.id,
                externalId: pq.externalId
              }
            },
            create: {
              paperId: savedPaper.id,
              externalId: pq.externalId,
              num: pq.num,
              textIndex: pq.textIndex,
              textNumber: pq.textNumber,
              textTitle: pq.textTitle,
              textName: pq.textName,
              partIndex: pq.partIndex,
              partIntro: pq.partIntro,
              parasJson: pq.parasJson,
              questionOrder: pq.questionOrder,
              type: pq.type,
              marks: pq.marks,
              stem: pq.stem,
              optionsJson: pq.optionsJson,
              boxes: pq.boxes,
              boxLabelsJson: pq.boxLabelsJson,
              need: pq.need,
              secretJson: pq.secretJson,
              isActive: true
            },
            update: {
              num: pq.num,
              textIndex: pq.textIndex,
              textNumber: pq.textNumber,
              textTitle: pq.textTitle,
              textName: pq.textName,
              partIndex: pq.partIndex,
              partIntro: pq.partIntro,
              parasJson: pq.parasJson,
              questionOrder: pq.questionOrder,
              type: pq.type,
              marks: pq.marks,
              stem: pq.stem,
              optionsJson: pq.optionsJson,
              boxes: pq.boxes,
              boxLabelsJson: pq.boxLabelsJson,
              need: pq.need,
              secretJson: pq.secretJson,
              isActive: true
            }
          });
        }

        if (existing) {
          await tx.coTeacherPaperQuestion.updateMany({
            where: {
              paperId: savedPaper.id,
              isActive: true,
              ...(importedExternalIds.length > 0
                ? { externalId: { notIn: importedExternalIds } }
                : {})
            },
            data: { isActive: false }
          });
        }
      }, TX_OPTIONS);
    } catch (err) {
      if (savedAudioAssetId) {
        await prisma.exerciseAudioAsset
          .delete({ where: { id: savedAudioAssetId } })
          .catch((cleanupErr: unknown) => {
            logger.warn(
              { err: cleanupErr, assetId: savedAudioAssetId },
              '[CoTeacher RL Importer] Failed cleaning up orphaned audio asset after import error'
            );
          });
      }
      throw err;
    }

    if (existing?.audioAssetId && savedAudioAssetId && existing.audioAssetId !== savedAudioAssetId) {
      await prisma.exerciseAudioAsset
        .delete({ where: { id: existing.audioAssetId } })
        .catch((cleanupErr: unknown) => {
          logger.warn(
            { err: cleanupErr, assetId: existing.audioAssetId },
            '[CoTeacher RL Importer] Failed deleting replaced audio asset'
          );
        });
    }

    if (existing) papersUpdated++;
    else papersImported++;

    const paperQuestionsCount = preparedQuestions.length;
    questionsUpserted += paperQuestionsCount;

    const cueCount = audioCues
      ? audioCues.reduce((sum, g) => sum + g.items.length, 0)
      : 0;
    details.push({
      fileKey,
      skill,
      series,
      questions: paperQuestionsCount,
      hasAudio: Boolean(audioBuffer),
      cueCount
    });
  }

  return {
    papersImported,
    papersUpdated,
    questionsUpserted,
    skippedPapers,
    details
  };
}
