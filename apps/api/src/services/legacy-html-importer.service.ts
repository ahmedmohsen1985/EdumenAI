import type { ExerciseSkill } from '@prisma/client';
import { parseJsDataLiteral } from '../lib/safe-js-literal.js';
import {
  ComprehensionPartSchema,
  ComprehensionQuestionSchema,
  ComprehensionSectionPropsSchema,
  ListeningAudioPlayerPropsSchema,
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

export async function parseLegacyComprehensionHtml(
  html: string,
  options?: { createdById?: string | null; targetCode?: string }
): Promise<ParsedLegacyHtmlResult> {
  if (!html || typeof html !== 'string' || !html.trim()) {
    throw new HttpError(400, 'HTML content is empty.', 'EMPTY_HTML');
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
