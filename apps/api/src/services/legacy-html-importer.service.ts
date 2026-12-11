import type { ExerciseSkill } from '@prisma/client';
import { parseJsDataLiteral } from '../lib/safe-js-literal.js';
import {
  ComprehensionPartSchema,
  ComprehensionQuestionSchema,
  ComprehensionSectionPropsSchema,
  DEFAULT_TASK_EXTRACTION_PROMPT,
  ListeningAudioPlayerPropsSchema,
  PromptEntrySchema,
  TemplateSchema,
  type AudioExtractCue,
  type ComprehensionOption,
  type ComprehensionParagraph,
  type ComprehensionPart,
  type ComprehensionQuestion,
  type PromptEntry,
  type TemplateBlock,
  type TemplateConfig
} from '@edumenai/shared';
import { saveAudioAsset } from './audio-asset.service.js';
import {
  HttpError,
  publishExerciseAdmin,
  saveExerciseDraftAdmin,
  type AdminExerciseDetail,
  type AdminPromptVersionView
} from './exercise.service.js';

export interface ParsedLegacyHtmlResult {
  title: string;
  description: string;
  skill: ExerciseSkill;
  totalMarks: number;
  templateSchema: TemplateConfig;
  promptEntries: PromptEntry[];
  audioAssetId: string | null;
  cuesCount: number;
  sectionCount: number;
  questionCount: number;
}

export interface ImportedLegacyHtmlResponse {
  exercise: AdminExerciseDetail;
  draftVersion: AdminPromptVersionView;
  stats: {
    skill: ExerciseSkill;
    totalMarks: number;
    sectionCount: number;
    questionCount: number;
    cuesCount: number;
    audioAssetId: string | null;
  };
}

function stripLegacyBranding(input: string): string {
  return String(input || '')
    .replace(/EdumenAI\s+powered\s+by\s+EDUMENIA/gi, 'EdumenAI')
    .replace(/EDUMENIA\s*&\s*EdumenAI/gi, 'EdumenAI')
    .replace(/\bEDUMENIA\b/gi, 'EdumenAI')
    .replace(/https?:\/\/(?:www\.)?theigcourses\.com[^\s"'<>]*/gi, '')
    .replace(/(?:www\.)?theigcourses\.com/gi, '')
    .replace(/Teacher:\s*Mr\.?\s*Mohamed\s+AbdelSalam/gi, '')
    .replace(/Mr\.?\s*Mohamed\s+AbdelSalam/gi, 'Examiner')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function stripLegacyBrandingMultiline(input: string): string {
  return String(input || '')
    .replace(/\r\n/g, '\n')
    .replace(/EdumenAI\s+powered\s+by\s+EDUMENIA/gi, 'EdumenAI')
    .replace(/EDUMENIA\s*&\s*EdumenAI/gi, 'EdumenAI')
    .replace(/\bEDUMENIA\b/gi, 'EdumenAI')
    .replace(/https?:\/\/(?:www\.)?theigcourses\.com[^\s"'<>]*/gi, '')
    .replace(/(?:www\.)?theigcourses\.com/gi, '')
    .replace(/Teacher:\s*Mr\.?\s*Mohamed\s+AbdelSalam/gi, '')
    .replace(/Mr\.?\s*Mohamed\s+AbdelSalam/gi, 'Examiner')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function extractJsStringConst(html: string, constName: string): string | null {
  const rx = new RegExp(`(?:const|let|var)\\s+${constName}\\s*=\\s*(['"])([\\s\\S]*?)\\1\\s*;`);
  const match = rx.exec(html);
  return match?.[2] ? decodeHtmlEntities(match[2].trim()) : null;
}

function extractJsNumberConst(html: string, constName: string): number | null {
  const rx = new RegExp(`(?:const|let|var)\\s+${constName}\\s*=\\s*(\\d+)\\s*;`);
  const match = rx.exec(html);
  if (!match?.[1]) return null;
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function scanQuotedJsStringEnd(source: string, openQuoteIdx: number, quote: "'" | '"' | '`'): number {
  let escaped = false;
  for (let i = openQuoteIdx + 1; i < source.length; i += 1) {
    const ch = source[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (quote === '`' && ch === '$' && source[i + 1] === '{') {
      const exprEnd = scanJsTemplateExprEnd(source, i + 2);
      if (exprEnd === -1) return -1;
      i = exprEnd;
      continue;
    }
    if (ch === quote) {
      return i;
    }
  }
  return -1;
}

function scanJsTemplateExprEnd(source: string, startAfterBraceIdx: number): number {
  let depth = 1;
  for (let i = startAfterBraceIdx; i < source.length; i += 1) {
    const ch = source[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      const end = scanQuotedJsStringEnd(source, i, ch);
      if (end === -1) return -1;
      i = end;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function scanJsTemplateLiteralFrom(
  source: string,
  openBacktickIdx: number
): { raw: string; closeIdx: number } | null {
  if (source[openBacktickIdx] !== '`') return null;
  const closeIdx = scanQuotedJsStringEnd(source, openBacktickIdx, '`');
  if (closeIdx <= openBacktickIdx) return null;
  const raw = source
    .slice(openBacktickIdx + 1, closeIdx)
    .replace(/\\`/g, '`')
    .replace(/\\\$\{/g, '${')
    .replace(/\\\\/g, '\\');
  return { raw, closeIdx };
}

function extractAllJsTemplateLiteralsByPattern(
  html: string,
  declPattern: RegExp
): Array<{ name: string; content: string }> {
  const flags = declPattern.flags.includes('g') ? declPattern.flags : `${declPattern.flags}g`;
  const rx = new RegExp(declPattern.source, flags);
  const results: Array<{ name: string; content: string }> = [];
  let match: RegExpExecArray | null;

  while ((match = rx.exec(html)) !== null) {
    const openBacktickIdx = match.index + match[0].length - 1;
    const scanned = scanJsTemplateLiteralFrom(html, openBacktickIdx);
    if (!scanned) continue;
    results.push({
      name: (match[1] ?? '').trim(),
      content: scanned.raw
    });
    if (scanned.closeIdx + 1 > rx.lastIndex) {
      rx.lastIndex = scanned.closeIdx + 1;
    }
  }

  return results;
}

function extractLongestJsTemplateLiteralByPattern(html: string, declPattern: RegExp): string | null {
  const matches = extractAllJsTemplateLiteralsByPattern(html, declPattern);
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.content.length - a.content.length);
  return matches[0]!.content;
}

function extractBalancedArrayLiteral(source: string, startBracketIdx: number): string | null {
  let depth = 0;
  let inString: '"' | "'" | '`' | null = null;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = startBracketIdx; i < source.length; i += 1) {
    const ch = source[i]!;
    const next = source[i + 1] ?? '';

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inString) {
        inString = null;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      continue;
    }
    if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startBracketIdx, i + 1);
      }
    }
  }

  return null;
}

function extractPaperTextsArray(html: string): Array<Record<string, unknown>> {
  const declMatch = /(?:const|let|var)\s+PAPER_TEXTS\s*=\s*\[/.exec(html);
  if (!declMatch) {
    throw new HttpError(
      400,
      'Could not find PAPER_TEXTS definition in the uploaded HTML file.',
      'INVALID_LEGACY_HTML'
    );
  }

  const bracketIdx = declMatch.index + declMatch[0].length - 1;
  const rawArray = extractBalancedArrayLiteral(html, bracketIdx);
  if (!rawArray) {
    throw new HttpError(
      400,
      'Could not parse PAPER_TEXTS array bounds in the uploaded HTML file.',
      'INVALID_LEGACY_HTML'
    );
  }

  try {
    const parsed = JSON.parse(rawArray) as unknown;
    if (Array.isArray(parsed)) {
      return parsed as Array<Record<string, unknown>>;
    }
  } catch {
    // Fallback to sandboxed JS expression evaluation for non-strict object literals
  }

  try {
    const evaluated = parseJsDataLiteral(rawArray);
    if (Array.isArray(evaluated)) {
      return evaluated as Array<Record<string, unknown>>;
    }
  } catch (err: unknown) {
    throw new HttpError(
      400,
      `Failed to parse PAPER_TEXTS from legacy HTML: ${err instanceof Error ? err.message : 'Invalid syntax'}`,
      'INVALID_LEGACY_HTML'
    );
  }

  throw new HttpError(400, 'PAPER_TEXTS is not a valid array.', 'INVALID_LEGACY_HTML');
}

function extractAudioCuesFromHtml(html: string): {
  cues: AudioExtractCue[];
  note: string | null;
} {
  const cues: AudioExtractCue[] = [];
  const audioBoxStart = html.indexOf('class="audio-box"');
  if (audioBoxStart === -1) {
    return { cues, note: null };
  }

  // Scope search to a bounded window after audio-box to avoid scanning megabytes of base64 unnecessarily
  const paperIdx = html.indexOf('<div id="paper"', audioBoxStart);
  const regionEnd = paperIdx > audioBoxStart ? paperIdx : Math.min(html.length, audioBoxStart + 4_500_000);
  const jumpIdx = html.indexOf('class="jump"', audioBoxStart);
  if (jumpIdx === -1 || jumpIdx > regionEnd) {
    return { cues, note: null };
  }

  const region = html.slice(jumpIdx, regionEnd);
  const noteMatch = /<div\s+class="note"[^>]*>([\s\S]*?)<\/div>/i.exec(region);
  const note = noteMatch?.[1] ? stripLegacyBranding(decodeHtmlEntities(noteMatch[1])) : null;

  const grpRegex = /<span\s+class="grp"[^>]*>([\s\S]*?)<\/span>/gi;
  const btnRegex =
    /<button[^>]*onclick="[^"]*?currentTime\s*=\s*([0-9]+(?:\.[0-9]+)?)[^"]*"[^>]*>([\s\S]*?)<\/button>/gi;

  let grpMatch: RegExpExecArray | null;
  let cueCounter = 0;

  while ((grpMatch = grpRegex.exec(region)) !== null) {
    const grpBody = grpMatch[1] ?? '';
    const taskMatch = /<b>([\s\S]*?)<\/b>/i.exec(grpBody);
    const taskLabel = taskMatch?.[1]
      ? decodeHtmlEntities(taskMatch[1].replace(/<[^>]+>/g, '').trim())
      : 'Task 1';

    btnRegex.lastIndex = 0;
    let btnMatch: RegExpExecArray | null;
    while ((btnMatch = btnRegex.exec(grpBody)) !== null) {
      const startSeconds = Number.parseFloat(btnMatch[1] ?? '0');
      const label = decodeHtmlEntities((btnMatch[2] ?? '').replace(/<[^>]+>/g, '').trim());
      if (Number.isFinite(startSeconds) && label) {
        cueCounter += 1;
        cues.push({
          id: `cue_${cueCounter}`,
          taskLabel,
          label,
          startSeconds
        });
      }
    }
  }

  // Fallback if buttons exist without .grp wrappers
  if (cues.length === 0) {
    btnRegex.lastIndex = 0;
    let btnMatch: RegExpExecArray | null;
    while ((btnMatch = btnRegex.exec(region)) !== null) {
      const startSeconds = Number.parseFloat(btnMatch[1] ?? '0');
      const label = decodeHtmlEntities((btnMatch[2] ?? '').replace(/<[^>]+>/g, '').trim());
      if (Number.isFinite(startSeconds) && label) {
        cueCounter += 1;
        cues.push({
          id: `cue_${cueCounter}`,
          taskLabel: 'Task 1',
          label,
          startSeconds
        });
      }
    }
  }

  return { cues, note };
}

function normalizeParagraph(raw: unknown): ComprehensionParagraph | null {
  if (Array.isArray(raw) && raw.length >= 2) {
    const num = raw[0] === null || raw[0] === undefined ? null : String(raw[0]);
    const html = stripLegacyBranding(String(raw[1] ?? ''));
    return { number: num, html };
  }
  if (raw && typeof raw === 'object' && 'html' in raw) {
    const obj = raw as { number?: unknown; html?: unknown };
    return {
      number: obj.number === null || obj.number === undefined ? null : String(obj.number),
      html: stripLegacyBranding(String(obj.html ?? ''))
    };
  }
  return null;
}

function normalizeOption(raw: unknown): ComprehensionOption | null {
  if (Array.isArray(raw) && raw.length >= 2) {
    return {
      label: String(raw[0] ?? '').trim(),
      text: stripLegacyBranding(String(raw[1] ?? ''))
    };
  }
  if (raw && typeof raw === 'object' && 'label' in raw && 'text' in raw) {
    const obj = raw as { label: unknown; text: unknown };
    return {
      label: String(obj.label ?? '').trim(),
      text: stripLegacyBranding(String(obj.text ?? ''))
    };
  }
  return null;
}

function normalizeQuestion(raw: Record<string, unknown>): ComprehensionQuestion {
  const options = Array.isArray(raw.options)
    ? raw.options.map(normalizeOption).filter((o): o is ComprehensionOption => o !== null)
    : undefined;

  const candidate: Record<string, unknown> = {
    id: String(raw.id ?? ''),
    num: String(raw.num ?? ''),
    type: raw.type,
    marks: Number(raw.marks ?? 1),
    stem: stripLegacyBranding(String(raw.stem ?? '')),
    ...(options && options.length > 0 ? { options } : {}),
    ...(raw.answer !== undefined ? { answer: raw.answer } : {}),
    ...(raw.need !== undefined ? { need: Number(raw.need) } : {}),
    ...(raw.why && typeof raw.why === 'object' ? { why: raw.why } : {}),
    ...(typeof raw.reveal === 'string' ? { reveal: stripLegacyBranding(raw.reveal) } : {}),
    ...(Array.isArray(raw.boxes) ? { boxes: raw.boxes.map(String) } : {}),
    ...(Array.isArray(raw.boxLabels) ? { boxLabels: raw.boxLabels.map(String) } : {}),
    ...(Array.isArray(raw.boxPre) ? { boxPre: raw.boxPre.map(String) } : {}),
    ...(raw.perLine !== undefined ? { perLine: Boolean(raw.perLine) } : {}),
    ...(Array.isArray(raw.ms) ? { ms: raw.ms.map((s) => stripLegacyBranding(String(s))) } : {}),
    ...(typeof raw.msText === 'string' ? { msText: stripLegacyBranding(raw.msText) } : {}),
    ...(typeof raw.teacherMs === 'string'
      ? { teacherMs: stripLegacyBranding(raw.teacherMs) }
      : {}),
    ...(typeof raw.guide === 'string' ? { guide: stripLegacyBranding(raw.guide) } : {}),
    ...(Array.isArray(raw.ideas)
      ? { ideas: raw.ideas.map((s) => stripLegacyBranding(String(s))) }
      : {}),
    ...(typeof raw.model === 'string' ? { model: stripLegacyBranding(raw.model) } : {}),
    ...(typeof raw.hl === 'string' ? { hl: raw.hl } : {}),
    ...(typeof raw.leakBan === 'string' ? { leakBan: raw.leakBan } : {})
  };

  return ComprehensionQuestionSchema.parse(candidate);
}

function normalizePart(
  raw: Record<string, unknown>,
  sectionNumber: number,
  partIndex: number
): ComprehensionPart {
  const paras = Array.isArray(raw.paras)
    ? raw.paras.map(normalizeParagraph).filter((p): p is ComprehensionParagraph => p !== null)
    : [];
  const questions = Array.isArray(raw.questions)
    ? raw.questions
        .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object'))
        .map(normalizeQuestion)
    : [];

  return ComprehensionPartSchema.parse({
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `part_${sectionNumber}_${partIndex + 1}`,
    ...(typeof raw.intro === 'string' && raw.intro.trim()
      ? { intro: stripLegacyBranding(raw.intro) }
      : {}),
    ...(typeof raw.header === 'string' && raw.header.trim()
      ? { header: stripLegacyBranding(raw.header) }
      : {}),
    ...(typeof raw.footer === 'string' && raw.footer.trim()
      ? { footer: stripLegacyBranding(raw.footer) }
      : {}),
    ...(typeof raw.instruction === 'string' && raw.instruction.trim()
      ? { instruction: stripLegacyBranding(raw.instruction) }
      : {}),
    paras,
    questions
  });
}

function slugifyFilePart(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'listening-audio';
}

function extractInlineAudioDataUrl(
  html: string
): { mimeType: string; buffer: Buffer } | null {
  const prefixMatch = /(["'])data:(audio\/[a-zA-Z0-9.+-]+);base64,/i.exec(html);
  if (!prefixMatch || !prefixMatch[1] || !prefixMatch[2]) {
    return null;
  }
  const quoteChar = prefixMatch[1];
  const mimeType = prefixMatch[2].toLowerCase();
  const dataStart = prefixMatch.index + prefixMatch[0].length;
  const dataEnd = html.indexOf(quoteChar, dataStart);
  if (dataEnd <= dataStart) {
    return null;
  }
  const cleanBase64 = html.slice(dataStart, dataEnd).replace(/\s+/g, '');
  if (!cleanBase64) {
    return null;
  }
  const buffer = Buffer.from(cleanBase64, 'base64');
  return buffer.length > 0 ? { mimeType, buffer } : null;
}

// ---------------------------------------------------------------------------
// Writing (Oxford AQA 9280/W Exercise 1-4) legacy worksheet support
// ---------------------------------------------------------------------------

const WRITING_OCR_OVERRIDE = `## EDUMENAI OUTPUT OVERRIDE (this section wins over every earlier rule about markers or output format)
Return the result in the system's structured JSON schema. In the "transcription" field: omit crossed-out text entirely; place student insertions inline in their intended position without markers; do not output [?word?], [?], [case?], [punctuation?], [unclear: ...] or PAGE_TYPE tags, give the most likely visible reading instead; use [illegible] only when no responsible reading is possible. Every other verbatim rule above (spelling, grammar, punctuation, capitalisation preserved exactly, never autocorrect) stays fully in force.`;

const DEFAULT_WRITING_OCR_PROMPT = `You are a strict verbatim handwriting transcription engine for students' English handwritten work.
Reproduce exactly what the student visibly wrote. Transcribe, do not correct.
- Preserve every misspelling, grammar error, punctuation mark and capital letter exactly as written.
- Never autocorrect from context; visual evidence beats linguistic probability.
- Omit crossed-out text.
- Keep paragraph breaks; always keep the space after punctuation.
- Use [illegible] only when a word cannot be read at all.
- Output only the transcription, with no commentary.`;

function isLegacyWritingHtml(html: string): boolean {
  return (
    /(?:const|let|var)\s+[A-Z0-9_]*(?:TRANSCRIPTION_PROMPT|MARKING_CALIBRATION_PROTOCOL|CALIBRATION_OVERRIDE)[A-Z0-9_]*\s*=\s*`/.test(
      html
    ) ||
    /(?:const|let|var)\s+examinerPrompt\s*=\s*`/.test(html) ||
    /id=["'](?:photoSection|photoImageInput|taskImageInput|answerSection|transcribedDraft)["']/i.test(
      html
    )
  );
}

function sanitizeWritingTranscriptionPrompt(raw: string | null): string {
  if (!raw || !raw.trim()) {
    return `${DEFAULT_WRITING_OCR_PROMPT}\n\n${WRITING_OCR_OVERRIDE}`;
  }
  const withoutPageType = raw.replace(
    /##\s*\d+[a-z]?\.\s*ONE PAGE-TYPE TAG[\s\S]*?(?=\n##\s|$)/i,
    ''
  );
  return `${stripLegacyBrandingMultiline(withoutPageType)}\n\n${WRITING_OCR_OVERRIDE}`;
}

function sanitizeWritingCalibrationPrompt(protocol: string | null, overrides: string[]): string {
  const joined = [protocol ?? '', ...overrides]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n\n');
  if (!joined) return '';
  return stripLegacyBrandingMultiline(
    joined
      .replace(/the required HTML structure/gi, 'the required EdumenAI JSON report structure')
      .replace(
        /Return the report in the existing required HTML format\.?/gi,
        'Return the report in the EdumenAI structured JSON format enforced by the system.'
      )
      .replace(/(?:exact |existing |required )*HTML format/gi, 'EdumenAI JSON report format')
  );
}

function buildWritingOutputContract(limits: {
  contentMax: number;
  languageMax: number;
  totalMarks: number;
}): string {
  return `OUTPUT CONTRACT (EdumenAI): Return ONLY valid JSON matching the MarkingReport schema enforced by the system (marks, justification, errors, content_feedback, corrected_version). Content max ${limits.contentMax}, Language max ${limits.languageMax}, Total max ${limits.totalMarks}. In "errors" list every genuine error with the student's text copied verbatim in "original", the minimal fix in "correction", a precise category name (Spelling, Word Boundary, Subject-Verb Agreement, Verb Tense, Article, Preposition, Word Form, Word Choice, Comma Splice, Run-on Sentence, Sentence Fragment, Comma Use, Apostrophe, Capital Letter, etc.) and a one-sentence plain-English explanation that clearly quotes the student's wrong text in single quotes and the correct form in single quotes (e.g., "You wrote 'don't', but 'the city' is singular so use 'doesn't'."). Never flag a mid-sentence capital on an ordinary word, a valid British/American spelling, or correct English worded differently. Never mention word count. Never use em dashes. "corrected_version" must reproduce the complete response with direct error corrections wrapped in <mark>...</mark> tags AND, whenever Content is below ${limits.contentMax} (marks.content < ${limits.contentMax}), must also include 1 to 3 concise, A2-B1 suggested detail or phrasing enhancements wrapped in <ins>...</ins> tags matching your "content_feedback" notes (omit <ins> only when Content earns full marks). Address the student by first name as given in the user message.`;
}

function sanitizeWritingExaminerPrompt(
  raw: string | null,
  limits: { contentMax: number; languageMax: number; totalMarks: number }
): string {
  const contract = buildWritingOutputContract(limits);
  if (!raw || !raw.trim()) {
    return `You are an experienced Oxford AQA IGCSE ESL (9280/W) examiner. Mark the student's response out of ${limits.totalMarks}: Content and Communication out of ${limits.contentMax} and Language out of ${limits.languageMax}.

TWO JOBS, TWO STANDARDS. Job 1 is teaching feedback: list every genuine language error so the student can learn from all of them. Job 2 is mark allocation: apply the official Oxford AQA band descriptors by best fit and never count errors or deduct one mark per error. A long error list does not mean a low Language mark. Credit widely accepted geographical spelling variations. Mark and credit all work produced; the word count is approximate guidance and never affects the mark.

${contract}`;
  }

  let text = raw.replace(/\r\n/g, '\n');

  // a. Cut the legacy HTML output template.
  const outputMatch = /\*\*PROVIDE FEEDBACK IN THIS (?:EXACT )?HTML FORMAT/i.exec(text);
  let cutAt = -1;
  if (outputMatch) {
    cutAt = outputMatch.index;
    const before = text.slice(Math.max(0, outputMatch.index - 300), outputMatch.index);
    if (/OUTPUT FORMAT/i.test(before)) {
      const bannerIdx = text.lastIndexOf('====', outputMatch.index - 1);
      if (bannerIdx !== -1) {
        const bannerStart = text.lastIndexOf('\n', text.lastIndexOf('====', bannerIdx - 1) - 1);
        const candidate = bannerStart === -1 ? 0 : bannerStart;
        if (outputMatch.index - candidate < 400) cutAt = candidate;
      }
    }
  } else {
    const h2 = text.search(/<h2\s+style=/i);
    const tbl = text.search(/<table\s+class=["']etbl["']/i);
    const candidates = [h2, tbl].filter((i) => i >= 0);
    if (candidates.length > 0) cutAt = Math.min(...candidates);
  }
  if (cutAt > 0) text = text.slice(0, cutAt);

  // b. Legacy file headers.
  text = text
    .replace(/^===.*(?:EDUMENIA|EdumenAI).*===\s*$/gim, '')
    .replace(/^\s*(?:Version|File):.*$/gim, '')
    .replace(/^.*Before you change this file.*$/gim, '')
    .replace(/^.*Test a change in.*$/gim, '')
    .replace(/^.*save a copy as edumenai.*$/gim, '')
    .replace(/^.*are inserted where marked below\.?\s*$/gim, '');

  // c. Placeholders and JS interpolations.
  text = text
    .replace(
      /(?:\*\*STUDENT:\*\*\s*)?\[\[EDUM_STUDENT_BLOCK\]\]/g,
      '(Student name, task and response are supplied in the user message.)'
    )
    .replace(/\$\{\s*(?:firstName|studentName)\b[^}]*\}/g, 'the student')
    .replace(/\[FIRST[ _]NAME\]/g, 'the student')
    .replace(/\$\{\s*studentClass\b[^}]*\}/g, '(class supplied separately)')
    .replace(
      /\$\{\s*(?:taskDescription|validatedTask|taskPrompt|taskText|bulletPointsText)\b[^}]*\}/g,
      '[Provided in the TASK PROMPT section of the user message]'
    )
    .replace(
      /\$\{\s*(?:fullResponse|studentText|transcribedText|answerText|studentWriting)\b[^}]*\}/g,
      '[Provided in the STUDENT SUBMITTED DRAFT section of the user message]'
    )
    .replace(/\$\{\s*(?:totalWords|wordCount)\b[^}]*\}/g, 'computed automatically')
    .replace(/\$\{[^}]*\}/g, '');

  // d. Flatten any remaining HTML to plain text.
  text = text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, '');

  // e. Strip branding.
  text = stripLegacyBrandingMultiline(text);

  return `${text}\n\n${contract}`;
}

function extractWritingTitle(html: string): string {
  const containerH1 = /<div[^>]*class=["'][^"']*container[^"']*["'][^>]*>[\s\S]{0,400}?<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(
    html
  )?.[1];
  const anyH1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1];
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const raw = containerH1 ?? anyH1 ?? titleTag ?? '';
  const cleaned = stripLegacyBranding(decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' ')))
    .replace(/\s*\|.*$/, '')
    .replace(/^EdumenAI\s*[-–|:]\s*/i, '')
    .trim()
    .slice(0, 200);
  return cleaned || 'Imported Writing Exercise';
}

function resolveWritingMarks(
  protocol: string | null,
  html: string,
  examiner: string | null,
  exerciseNumber: number | null
): { contentMax: number; languageMax: number } {
  const scalesRx =
    /Content\s+and\s+Communication\s+is\s+marked\s+out\s+of\s+(\d+)\.?\s*Language\s+is\s+marked\s+out\s+of\s+(\d+)/i;
  const toPair = (m: RegExpExecArray | null): { contentMax: number; languageMax: number } | null => {
    if (!m) return null;
    const c = Number.parseInt(m[1] ?? '', 10);
    const l = Number.parseInt(m[2] ?? '', 10);
    return Number.isFinite(c) && Number.isFinite(l) && c > 0 && l > 0
      ? { contentMax: c, languageMax: l }
      : null;
  };

  const fromScales = toPair(scalesRx.exec(protocol ?? '')) ?? toPair(scalesRx.exec(html));
  if (fromScales) return fromScales;

  const fromScheme = toPair(
    /Content\s+(?:and|&)\s+Communication\s*\((\d+)\s*marks?\)[\s\S]{0,200}?Language\s*\((\d+)\s*marks?\)/i.exec(
      examiner ?? ''
    )
  );
  if (fromScheme) return fromScheme;

  switch (exerciseNumber) {
    case 1:
      return { contentMax: 6, languageMax: 3 };
    case 2:
      return { contentMax: 6, languageMax: 6 };
    case 3:
      return { contentMax: 8, languageMax: 8 };
    default:
      return { contentMax: 8, languageMax: 15 };
  }
}

function resolveWritingWordRange(
  html: string,
  examinerText: string,
  exerciseNumber: number | null
): string {
  const rangeRx = /(\d{2,3})\s*[-–]\s*(\d{2,3})\s*words?/i;
  const badge =
    /class=["']total-count["'][^>]*>([\s\S]*?)<\/div>/i.exec(html)?.[1] ??
    /class=["']badge-words["'][^>]*>([\s\S]*?)<\//i.exec(html)?.[1] ??
    '';
  const fromBadge = rangeRx.exec(badge.replace(/<[^>]+>/g, ' '));
  if (fromBadge) return `${fromBadge[1]}-${fromBadge[2]} words`;

  const fromText = /expected to produce\s+(\d+)\s+to\s+(\d+)\s+words/i.exec(examinerText);
  if (fromText) return `${fromText[1]}-${fromText[2]} words`;

  switch (exerciseNumber) {
    case 1:
      return '30-50 words';
    case 2:
      return '50-70 words';
    case 3:
      return '70-90 words';
    default:
      return '100-150 words';
  }
}

function parseLegacyWritingHtml(html: string): ParsedLegacyHtmlResult {
  const title = extractWritingTitle(html);

  const protocol = extractLongestJsTemplateLiteralByPattern(
    html,
    /(?:const|let|var)\s+(MARKING_CALIBRATION_PROTOCOL)\s*=\s*`/
  );
  const overrides = extractAllJsTemplateLiteralsByPattern(
    html,
    /(?:const|let|var)\s+([A-Z0-9_]*CALIBRATION_OVERRIDE[A-Z0-9_]*)\s*=\s*`/
  ).map((o) => o.content);
  const transcription = extractLongestJsTemplateLiteralByPattern(
    html,
    /(?:const|let|var)\s+([A-Z0-9_]*TRANSCRIPTION_PROMPT[A-Z0-9_]*)\s*=\s*`/
  );
  const examiner = extractLongestJsTemplateLiteralByPattern(
    html,
    /(?:const|let|var)\s+(examinerPrompt)\s*=\s*`/
  );

  const exerciseNumberFromTitle = /Exercise\s*(\d)/i.exec(title)?.[1];
  const exerciseNumberFromScales = /SCALES FOR THIS PAPER\.\s*EXERCISE\s*(\d)/i.exec(
    protocol ?? html
  )?.[1];
  const parsedNumber = Number.parseInt(exerciseNumberFromTitle ?? exerciseNumberFromScales ?? '', 10);
  const exerciseNumber = Number.isFinite(parsedNumber) ? parsedNumber : null;

  const isPhotoExercise =
    /id=["'](?:photoSection|photoImageInput)["']/i.test(html) ||
    exerciseNumber === 1 ||
    /Photo\s+Description/i.test(title);

  const { contentMax, languageMax } = resolveWritingMarks(protocol, html, examiner, exerciseNumber);
  const totalMarks = contentMax + languageMax;
  const wordRange = resolveWritingWordRange(
    html,
    `${examiner ?? ''}\n${overrides.join('\n')}`,
    exerciseNumber
  );

  const description = `Oxford AQA IGCSE ESL (9280/W) · ${totalMarks} marks (Content ${contentMax} + Language ${languageMax}) · Target ${wordRange}`;

  const promptEntries: PromptEntry[] = [];
  promptEntries.push(
    PromptEntrySchema.parse({
      key: 'transcription_prompt',
      label: 'Handwriting OCR (Verbatim)',
      description:
        'Forensic verbatim handwriting transcription prompt imported from the legacy Writing worksheet.',
      taskType: 'vision',
      content: sanitizeWritingTranscriptionPrompt(transcription)
    })
  );

  if (!isPhotoExercise) {
    promptEntries.push(
      PromptEntrySchema.parse({
        key: 'task_extraction',
        label: 'Task Question OCR Extraction',
        description: 'Extracts the printed exam task question from an uploaded image or PDF.',
        taskType: 'vision',
        content: DEFAULT_TASK_EXTRACTION_PROMPT
      })
    );
  }

  const evaluationPromptKeys: string[] = [];
  const calibration = sanitizeWritingCalibrationPrompt(protocol, overrides);
  if (calibration) {
    promptEntries.push(
      PromptEntrySchema.parse({
        key: 'marking_calibration',
        label: 'Marking Calibration & Standardisation Anchors',
        description:
          'Calibration protocol and exercise-specific standardisation anchors imported from the legacy worksheet.',
        taskType: 'evaluation',
        content: calibration
      })
    );
    evaluationPromptKeys.push('marking_calibration');
  }

  promptEntries.push(
    PromptEntrySchema.parse({
      key: 'examiner_rubric',
      label: 'Examiner Rubric & Mark Scheme',
      description:
        'Oxford AQA examiner rubric, mark scheme and exercise rules imported from the legacy worksheet (HTML output template removed).',
      taskType: 'evaluation',
      content: sanitizeWritingExaminerPrompt(examiner, { contentMax, languageMax, totalMarks })
    })
  );
  evaluationPromptKeys.push('examiner_rubric');

  const step1Text = isPhotoExercise
    ? 'Step 1: Upload the photograph you are describing.'
    : 'Step 1: Upload the exam task question (image or PDF) and check the extracted text.';

  const blocks: TemplateBlock[] = [
    {
      id: 'writing_instructions_1',
      type: 'richtext',
      label: 'Instructions',
      order: 0,
      width: 'full',
      required: false,
      props: {
        heading: title,
        tone: 'cream',
        content: `Target length: ${wordRange} (approximate guidance; length is never penalised).\n\n- ${step1Text}\n- Step 2: Upload a clear photo or PDF of your handwritten answer and check the transcription word by word.\n- Step 3: Submit for marking (Content ${contentMax} + Language ${languageMax} = ${totalMarks} marks).`
      }
    },
    isPhotoExercise
      ? {
          id: 'photo_stimulus_1',
          type: 'media_upload',
          fieldKey: 'media_stimulus',
          label: 'Step 1 · Photograph to Describe',
          order: 1,
          width: 'full',
          required: true,
          props: {
            description: 'Upload the exam photograph you are describing.',
            accept: ['image/jpeg', 'image/png', 'image/webp'],
            maxSizeMb: 10,
            allowStudentUpload: true
          }
        }
      : {
          id: 'task_prompt_1',
          type: 'file_upload_ocr',
          fieldKey: 'task_prompt',
          label: 'Step 1 · Exam Task Question',
          order: 1,
          width: 'full',
          required: true,
          props: {
            description: 'Upload the printed exam task (image or PDF), then extract and check the text.',
            accept: ['image/*', 'application/pdf'],
            maxSizeMb: 15,
            locked: false,
            allowManualEdit: true,
            extractButtonLabel: 'Extract Task'
          },
          bindings: { promptKey: 'task_extraction' }
        },
    {
      id: 'student_response_1',
      type: 'file_upload_ocr',
      fieldKey: 'student_response',
      label: 'Step 2 · Handwritten Response',
      order: 2,
      width: 'full',
      required: true,
      props: {
        description:
          'Upload your handwritten answer (image or PDF). Check every word of the transcription before submitting.',
        accept: ['image/*', 'application/pdf'],
        maxSizeMb: 15,
        locked: false,
        allowManualEdit: true,
        extractButtonLabel: 'Transcribe Handwriting'
      },
      bindings: { promptKey: 'transcription_prompt' }
    },
    {
      id: 'examiner_eval_1',
      type: 'examiner_evaluation',
      label: 'AI Examiner Evaluation',
      order: 3,
      width: 'full',
      required: false,
      props: { reportTitle: title, totalMarks, contentMax, languageMax },
      bindings: {
        promptKeys: evaluationPromptKeys,
        inputFieldMap: isPhotoExercise
          ? { mediaStimulus: 'media_stimulus', studentText: 'student_response' }
          : { taskPrompt: 'task_prompt', studentText: 'student_response' },
        enablePdfDownload: true,
        enableTelegramSend: true,
        telegramTargetIds: []
      }
    },
    {
      id: 'submit_action_1',
      type: 'action_button',
      label: 'Submit for Marking',
      order: 4,
      width: 'full',
      required: false,
      props: {
        variant: 'primary',
        action: 'run_evaluation',
        loadingLabel: 'AI Examiner Marking Writing...'
      },
      bindings: { targetActionBlockId: 'examiner_eval_1' }
    }
  ];

  const templateSchema = TemplateSchema.parse({
    schemaVersion: 1,
    settings: {
      showHeaderBadges: true,
      badges: ['Oxford AQA IGCSE ESL', 'Writing (9280/W)', `${totalMarks} Marks`],
      submitRedirectMode: 'report_page'
    },
    blocks
  });

  return {
    title,
    description,
    skill: 'WRITING',
    totalMarks,
    templateSchema,
    promptEntries,
    audioAssetId: null,
    cuesCount: 0,
    sectionCount: blocks.length,
    questionCount: promptEntries.length
  };
}

export async function parseLegacyComprehensionHtml(
  html: string,
  options?: { createdById?: string | null; targetCode?: string }
): Promise<ParsedLegacyHtmlResult> {
  if (!html || typeof html !== 'string' || !html.trim()) {
    throw new HttpError(400, 'HTML content is empty.', 'EMPTY_HTML');
  }

  if (!/(?:const|let|var)\s+PAPER_TEXTS\s*=/.test(html)) {
    if (isLegacyWritingHtml(html)) {
      return parseLegacyWritingHtml(html);
    }
    throw new HttpError(
      400,
      'Could not recognize the uploaded HTML file as a Reading/Listening paper (PAPER_TEXTS) or a Writing worksheet (Exercise 1-4).',
      'UNSUPPORTED_LEGACY_HTML'
    );
  }

  const rawPaperTitle =
    extractJsStringConst(html, 'PAPER_TITLE') ??
    (/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1]?.replace(/<[^>]+>/g, '').trim() || null) ??
    (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/<[^>]+>/g, '').trim() || null) ??
    'Imported Comprehension Paper';
  const title = stripLegacyBranding(decodeHtmlEntities(rawPaperTitle)).slice(0, 200);

  const rawSubjectLine =
    extractJsStringConst(html, 'SUBJECT_LINE') ??
    (/<div\s+class="sub"[^>]*>([\s\S]*?)<\/div>/i.exec(html)?.[1]?.replace(/<[^>]+>/g, '').trim() ||
      '');
  const description = stripLegacyBranding(decodeHtmlEntities(rawSubjectLine)).slice(0, 2000);

  const hasAudioBox =
    /class="audio-box"|<audio[\s>]/i.test(html) ||
    /\bListening\b/i.test(title) ||
    /\b9280\/L\b/i.test(description);
  const skill: ExerciseSkill = hasAudioBox ? 'LISTENING' : 'READING';

  const paperTexts = extractPaperTextsArray(html);
  const { cues, note } = extractAudioCuesFromHtml(html);

  let audioAssetId: string | null = null;
  const inlineAudio = extractInlineAudioDataUrl(html);
  if (inlineAudio) {
    const { mimeType, buffer } = inlineAudio;
    const ext = mimeType.includes('wav')
      ? 'wav'
      : mimeType.includes('ogg')
        ? 'ogg'
        : mimeType.includes('webm')
          ? 'webm'
          : mimeType.includes('mp4') || mimeType.includes('m4a')
            ? 'm4a'
            : 'mp3';
    const baseSlug = slugifyFilePart(options?.targetCode || title);
    const saved = await saveAudioAsset({
      buffer,
      fileName: `${baseSlug}.${ext}`,
      mimeType,
      createdById: options?.createdById ?? null
    });
    audioAssetId = saved.assetId;
  }

  const blocks: TemplateBlock[] = [];
  let blockOrder = 0;

  if (skill === 'LISTENING' || audioAssetId || cues.length > 0) {
    const audioProps = ListeningAudioPlayerPropsSchema.parse({
      title: 'Listening Recording',
      note:
        note ||
        'Press an extract number to jump directly to that recording section.',
      audioAssetId,
      audioUrl: audioAssetId ? `/api/exercises/audio/${audioAssetId}` : null,
      cues
    });
    blocks.push({
      id: 'listening_player',
      type: 'listening_audio_player',
      label: 'Listening Recording',
      order: blockOrder,
      width: 'full',
      required: false,
      props: audioProps as unknown as Record<string, unknown>
    });
    blockOrder += 1;
  }

  let computedMarks = 0;
  let questionCount = 0;

  for (let idx = 0; idx < paperTexts.length; idx += 1) {
    const rawSection = paperTexts[idx]!;
    const sectionNumber = Number.isFinite(Number(rawSection.n))
      ? Math.max(1, Math.trunc(Number(rawSection.n)))
      : idx + 1;
    const sectionTitle = stripLegacyBranding(
      String(rawSection.title ?? `${skill === 'LISTENING' ? 'Task' : 'Text'} ${sectionNumber}`)
    ).slice(0, 80);
    const sectionName = stripLegacyBranding(
      String(rawSection.name ?? (skill === 'LISTENING' ? 'Listening Task' : 'Reading Passage'))
    ).slice(0, 200);
    const lead =
      typeof rawSection.lead === 'string' && rawSection.lead.trim()
        ? stripLegacyBranding(rawSection.lead)
        : undefined;

    const rawParts = Array.isArray(rawSection.parts) ? rawSection.parts : [];
    const parts = rawParts
      .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
      .map((p, pIdx) => normalizePart(p, sectionNumber, pIdx));

    for (const part of parts) {
      for (const q of part.questions) {
        computedMarks += q.marks;
        questionCount += 1;
      }
    }

    const sectionProps = ComprehensionSectionPropsSchema.parse({
      sectionNumber,
      title: sectionTitle,
      name: sectionName,
      ...(lead ? { lead } : {}),
      hideTranscriptUntilMarked: skill === 'LISTENING',
      parts
    });

    blocks.push({
      id: `section_${sectionNumber}`,
      type: 'comprehension_section',
      label: `${sectionTitle}: ${sectionName}`.slice(0, 120),
      order: blockOrder,
      width: 'full',
      required: true,
      props: sectionProps as unknown as Record<string, unknown>
    });
    blockOrder += 1;
  }

  const declaredTotalMarks = extractJsNumberConst(html, 'TOTAL_MARKS');
  const totalMarks = declaredTotalMarks ?? (computedMarks > 0 ? computedMarks : skill === 'LISTENING' ? 40 : 60);

  blocks.push({
    id: 'examiner_eval_1',
    type: 'examiner_evaluation',
    label: 'AI Examiner Evaluation',
    order: blockOrder,
    width: 'full',
    required: false,
    props: {
      reportTitle: title,
      totalMarks
    },
    bindings: {
      promptKeys: ['comprehension_examiner_guidance'],
      enablePdfDownload: true,
      enableTelegramSend: true,
      telegramTargetIds: []
    }
  });
  blockOrder += 1;

  blocks.push({
    id: 'submit_action_1',
    type: 'action_button',
    label: 'Submit Answers for Marking',
    order: blockOrder,
    width: 'full',
    required: false,
    props: {
      variant: 'primary',
      action: 'run_evaluation',
      loadingLabel: 'Marking Answers...',
      sticky: true
    },
    bindings: {
      targetActionBlockId: 'examiner_eval_1'
    }
  });
  blockOrder += 1;

  const templateSchema = TemplateSchema.parse({
    schemaVersion: 1,
    settings: {
      showHeaderBadges: true,
      badges: [
        'Oxford AQA IGCSE ESL',
        skill === 'LISTENING' ? 'Listening Comprehension' : 'Reading Comprehension',
        `${totalMarks} Marks`
      ],
      submitRedirectMode: 'inline'
    },
    blocks
  });

  const promptEntries: PromptEntry[] = [
    {
      key: 'comprehension_examiner_guidance',
      label: 'Examiner Guidance & Standardisation',
      description:
        'Additional paper-specific standardisation guidance appended to the EdumenAI Comprehension Examiner prompt.',
      taskType: 'evaluation',
      content:
        skill === 'LISTENING'
          ? 'Apply Oxford AQA IGCSE ESL (9280/L) Listening standardisation: read each full task recording before marking, watch for speaker self-corrections and distractors, accept unambiguous phonetic spellings that are not another real English word, and in feedback always refer to "the speaker" / "the recording" (never "the text" or "paragraph"). For inference items, enforce 2-try guided feedback without leaking target synonyms.'
          : 'Apply Oxford AQA IGCSE ESL (9280/R) Reading standardisation: award marks for contextual semantic and pragmatic equivalence in the student’s own words (never root/word-family repeats), treat harmless true detail charitably while rejecting contradictions, and keep 2-try inference feedback strictly leak-free.'
    }
  ];

  return {
    title,
    description,
    skill,
    totalMarks,
    templateSchema,
    promptEntries,
    audioAssetId,
    cuesCount: cues.length,
    sectionCount: paperTexts.length,
    questionCount
  };
}

export async function importLegacyHtmlIntoExercise(
  code: string,
  html: string,
  options?: { createdById?: string | null; publish?: boolean }
): Promise<ImportedLegacyHtmlResponse> {
  const parsed = await parseLegacyComprehensionHtml(html, {
    createdById: options?.createdById ?? null,
    targetCode: code
  });

  const saved = await saveExerciseDraftAdmin(code, {
    title: parsed.title,
    description: parsed.description || null,
    skill: parsed.skill,
    totalMarks: parsed.totalMarks,
    templateSchema: parsed.templateSchema,
    promptEntries: parsed.promptEntries
  });

  if (options?.publish) {
    const published = await publishExerciseAdmin(code, saved.draftVersion.id);
    return {
      exercise: published.exercise,
      draftVersion: published.publishedVersion,
      stats: {
        skill: parsed.skill,
        totalMarks: parsed.totalMarks,
        sectionCount: parsed.sectionCount,
        questionCount: parsed.questionCount,
        cuesCount: parsed.cuesCount,
        audioAssetId: parsed.audioAssetId
      }
    };
  }

  return {
    exercise: saved.exercise,
    draftVersion: saved.draftVersion,
    stats: {
      skill: parsed.skill,
      totalMarks: parsed.totalMarks,
      sectionCount: parsed.sectionCount,
      questionCount: parsed.questionCount,
      cuesCount: parsed.cuesCount,
      audioAssetId: parsed.audioAssetId
    }
  };
}

export const parseLegacyExerciseHtml = parseLegacyComprehensionHtml;
