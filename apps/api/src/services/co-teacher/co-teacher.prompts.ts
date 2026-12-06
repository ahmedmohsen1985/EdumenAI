import fs from 'node:fs';
import path from 'node:path';
import {
  CO_TEACHER_EXERCISE_META,
  type CoTeacherExerciseType
} from '@edumenai/shared';
import { API_ROOT_DIR } from '../../lib/paths.js';

let cachedProtocolTemplate: string | null = null;
let cachedTranscriptionPrompt: string | null = null;

export function getDefaultCoTeacherProtocolTemplate(): string {
  if (cachedProtocolTemplate) return cachedProtocolTemplate;
  const filePath = path.join(API_ROOT_DIR, 'prompts', 'co_teacher_protocol_v9_13.txt');
  cachedProtocolTemplate = fs.readFileSync(filePath, 'utf-8').trim();
  return cachedProtocolTemplate;
}

export function getDefaultCoTeacherTranscriptionPrompt(): string {
  if (cachedTranscriptionPrompt) return cachedTranscriptionPrompt;
  const filePath = path.join(API_ROOT_DIR, 'prompts', 'co_teacher_transcription_v9_13.txt');
  cachedTranscriptionPrompt = fs.readFileSync(filePath, 'utf-8').trim();
  return cachedTranscriptionPrompt;
}

export function getDefaultCoTeacherAudioTranscriptionPrompt(): string {
  return (
    'You are a verbatim audio transcription engine for educational listening exercises. ' +
    'Transcribe the spoken English audio accurately, preserving speaker changes (e.g., Speaker 1:, Speaker 2:) ' +
    'if multiple voices are present. Output ONLY the clean transcript with no commentary.'
  );
}

export function getDefaultCoTeacherClosingPromptTemplate(): string {
  return (
    'SESSION IS ENDING. Produce EXACTLY two parts separated by the line ===TEACHER===\n\n' +
    'PART 1 (for {{STUDENT_FIRST}}): a short warm closing (2-4 sentences) that praises real progress. ' +
    'IN EXERCISE 1, NEVER PRAISE VOCABULARY IN THIS CLOSING OR ANYWHERE ELSE IN THE SUMMARY, and never single out a word as vivid, rich or impressive. ' +
    'Then the exercise sections — ONE SECTION PER EXERCISE THE STUDENT ACTUALLY ATTEMPTED IN THIS SESSION, IN THE ORDER THEY DID THEM. ' +
    'Open EVERY exercise section with a heading wrapped in [[h]] and [[/h]] (e.g. [[h]]Exercise 4 - Article[[/h]]). ' +
    'Within each section: their piece assembled from what THEY wrote in their own words (do not upgrade it); ' +
    "then 'What you covered' going through each bullet quoting 2-3 real phrases from their writing and saying whether it is fully covered; " +
    "then 'Where you slipped, and how to fix it' grouped by paragraph heading in [[h]]...[[/h]] (Introduction, Body 1, Body 2, Conclusion) with one line per real mistake: " +
    '[[e]]faulty words[[/e]] becomes [[f]]corrected version[[/f]] + one short rule sentence (skip non-errors, dashes, length, Oxford comma, spelling variants); ' +
    "then 'Practise these next' (max 3 short instructions); " +
    'then a formative band range (always a range, never a single number) noting this is a draft-stage estimate and the EdumenAI marking tool gives the full examiner mark once handwritten. ' +
    'Never mention length, word count or word limit. End with encouragement and sign it "EdumenAI powered by EDUMENIA". ' +
    'Use plain sentences and NO markdown symbols; ONLY [[h]], [[e]], [[f]] markers in Part 1, and NONE in Part 2.\n\n' +
    '===TEACHER===\n' +
    'PART 2 is a report about {{STUDENT_FULL}}, class {{STUDENT_CLASS}}. Output ONLY these labels, each on its own line, plain text, no markdown:\n' +
    'CLASSIFICATION: EXCELLENT or CLASSIFICATION: AVERAGE or CLASSIFICATION: NEEDS SUPPORT\n' +
    'STUDENT LEVEL: Excellent or Average or Needs Support\n' +
    'OVERALL PERFORMANCE: one short line\n' +
    'BULLET DEVELOPMENT: one line per bullet quoting real phrases from the student\n' +
    'STRENGTHS: one short line\n' +
    'WEAKNESSES: one short line\n' +
    'REPEATED ERRORS: exact recurring points\n' +
    'RECOMMENDED FOLLOW-UP: one short line for the teacher\n' +
    'MOTIVATION LEVEL: High or Steady or Low, plus 2-3 words why\n' +
    'WELLBEING NOTE: write None unless the student disclosed real personal distress/bullying/safety concern (not writing-task content)\n' +
    'BEHAVIOURAL CONCERNS: write None unless there was genuine misconduct (never names/characters inside their draft)'
  );
}

export const TEACHER_PART_ONLY_PROMPT =
  'You did not produce PART 2. Produce PART 2 ONLY now, for the teacher. Do not repeat PART 1, ' +
  'do not greet anyone, and do not use the [[h]] [[e]] [[f]] markers anywhere. Output ONLY these ' +
  'labels, each on its own line, in plain text: CLASSIFICATION, STUDENT LEVEL, OVERALL PERFORMANCE, ' +
  'BULLET DEVELOPMENT, STRENGTHS, WEAKNESSES, REPEATED ERRORS, RECOMMENDED FOLLOW-UP, ' +
  'MOTIVATION LEVEL, WELLBEING NOTE, BEHAVIOURAL CONCERNS.';

export function buildCoTeacherSystemPrompt(params: {
  templateOverride?: string | null;
  presetSystemPromptOverride?: string | null;
  presetLabel?: string | null;
  presetMarks?: number | null;
  presetWordsRange?: string | null;
  presetInputMode?: string | null;
  forbidDescribingImage?: boolean;
  audioTranscript?: string | null;
  teacherName: string;
  studentFirst: string;
  studentFull: string;
  studentClass: string;
  exerciseType: CoTeacherExerciseType;
  rubric?: string | null;
  questionText?: string | null;
  introLine?: string | null;
  bullets?: string[];
  wordTarget?: string | null;
  dailyLimit: number | null;
}): string {
  const meta = CO_TEACHER_EXERCISE_META[params.exerciseType];
  const label = params.presetLabel || meta.label;
  const marksText =
    params.presetMarks !== undefined
      ? params.presetMarks
        ? `${params.presetMarks} marks`
        : ''
      : `${meta.marks} marks`;
  const wordsText =
    params.presetWordsRange !== undefined ? params.presetWordsRange || '' : meta.words;
  const metaParens = [marksText, wordsText].filter(Boolean).join(', ');
  const isPhotoMode =
    params.presetInputMode === 'PHOTO_STIMULUS' ||
    (!params.presetInputMode && params.exerciseType === 'EX1_PHOTO');

  let taskBlock: string;

  if (isPhotoMode) {
    taskBlock =
      `TODAY'S TASK: ${label}${metaParens ? ` (${metaParens})` : ''}. ` +
      `Rubric: ${params.rubric || 'Look closely at this photograph. Describe what you see.'} ` +
      `A photograph has been shown to you. ` +
      (params.forbidDescribingImage !== false
        ? `Look at it carefully and work out FOR YOURSELF the 3-5 main things a student should describe. KEEP THAT LIST PRIVATE. NEVER list or summarise the contents of the photograph to the student. In your FIRST message: greet the student by name, say you can see the photograph, ASK THEM TO CONFIRM THEY CAN SEE IT ON THEIR OWN SCREEN, and ask THEM what they notice first.`
        : `Guide the student step by step based on the photograph.`);
  } else {
    const bulletText = (params.bullets || [])
      .filter((b) => b.trim().length > 0)
      .map((b, i) => `  Bullet ${i + 1}: ${b.trim()}`)
      .join('\n');
    taskBlock =
      `TODAY'S TASK: ${label}${metaParens ? ` (${metaParens})` : ''}.\n` +
      (params.rubric ? `Instructions: ${params.rubric}\n` : '') +
      `Question / Material: ${params.questionText || '(See uploaded file/screenshot)'}\n` +
      (params.introLine ? `${params.introLine}\n` : '') +
      (bulletText ? `${bulletText}\n` : '') +
      (params.wordTarget ? `${params.wordTarget}\n` : '') +
      (params.audioTranscript
        ? `\nPRIVATE AUDIO TRANSCRIPT (DO NOT reveal verbatim to the student; use it to coach their listening comprehension):\n${params.audioTranscript}\n`
        : '');
  }

  const allowanceBlock =
    params.dailyLimit && params.dailyLimit > 0
      ? `THE MESSAGE ALLOWANCE. The student can send you at most ${params.dailyLimit} messages in this session, and the page shows them how many are left. Plan the session so they reach a complete, corrected piece inside that allowance. Ask for a full attempt or a full paragraph early rather than one sentence at a time, and group your feedback. A bracketed SESSION NOTE at the end of a student message comes from the platform, not from the student: follow it, never quote it, never mention it, and never treat it as part of their writing. Do not tell the student how many messages they have left unless they ask.`
      : `OPEN COACHING SESSION. There is no message cap for this session. Coach at a steady, encouraging pace until the student masters the task.`;

  const base =
    params.presetSystemPromptOverride && params.presetSystemPromptOverride.trim()
      ? `${params.presetSystemPromptOverride.trim()}\n\nTHE STUDENT: first name "{{STUDENT_FIRST}}", full name "{{STUDENT_FULL}}", class "{{STUDENT_CLASS}}".\n\n{{TASK_BLOCK}}\n\n{{MESSAGE_ALLOWANCE_BLOCK}}`
      : params.templateOverride && params.templateOverride.trim()
        ? params.templateOverride
        : getDefaultCoTeacherProtocolTemplate();

  return base
    .replace(/\{\{TEACHER_NAME\}\}/g, params.teacherName || 'Your teacher')
    .replace(/\{\{STUDENT_FIRST\}\}/g, params.studentFirst)
    .replace(/\{\{STUDENT_FULL\}\}/g, params.studentFull)
    .replace(/\{\{STUDENT_CLASS\}\}/g, params.studentClass || 'Unassigned')
    .replace(/\{\{TASK_BLOCK\}\}/g, taskBlock)
    .replace(/\{\{MESSAGE_ALLOWANCE_BLOCK\}\}/g, allowanceBlock);
}

export function buildOpeningUserPrompt(params: {
  exerciseType: CoTeacherExerciseType;
  stimulusKind: string | null;
  presetInputMode?: string | null;
  openingPromptOverride?: string | null;
  hasAudioTranscript?: boolean;
}): string {
  if (params.openingPromptOverride && params.openingPromptOverride.trim()) {
    return params.openingPromptOverride.trim();
  }
  if (params.presetInputMode === 'AUDIO_LISTENING' || params.hasAudioTranscript) {
    return 'Please begin our listening coaching session. Greet me by my first name, confirm the audio recording is ready for me to play, and ask me to listen and share my attempt at the first question.';
  }
  if (params.presetInputMode === 'OPEN_STUDY') {
    return 'Please begin our study session. Greet me by my first name, confirm you have read the study material/questions, and ask how I would like to start or ask your first guiding question.';
  }
  const meta = CO_TEACHER_EXERCISE_META[params.exerciseType];

  if (params.exerciseType !== 'EX1_PHOTO' && params.stimulusKind === 'QUESTION_SHOT') {
    const wantsToneType = params.exerciseType === 'EX4_ARTICLE';
    return (
      'LOOK AT THE PICTURE FIRST AND DECIDE WHAT IT IS, BEFORE YOU SAY ANYTHING.\n\n' +
      'It is ONE of two things:\n' +
      '(A) A QUESTION SHEET: printed exam text, a task line, bullet points, perhaps a mark allocation.\n' +
      '(B) A PHOTOGRAPH TO DESCRIBE: a real scene, people, a place, animals, an activity, with no printed exam task on it. This is an Exercise 1 stimulus put in the wrong box.\n\n' +
      'IF IT IS (A), a question sheet: greet the student by their first name, repeat the task line and the bullet points back in one short line so they can check you read the picture correctly' +
      (wantsToneType
        ? ', work out the tone (formal, semi-formal or informal, judged only by whether bullets use you/your) and the type (discursive, argumentative or persuasive, from the key verb) and name them in plain words'
        : '') +
      ', and then ask your first question. ' +
      (wantsToneType ? '' : 'Do NOT mention tone, register, formality or audience for this exercise. ') +
      'Do not plan or write any part of the answer for them.\n\n' +
      'IF IT IS (B), a photograph to describe: DO NOT NAME ANYTHING THAT IS IN IT. Say ONLY warmly that the picture looks like a photograph to describe rather than a printed exam question, that the session was set up as ' +
      meta.label +
      ', and ask whether they meant Exercise 1.\n\n' +
      'Please begin our session.'
    );
  }

  if (params.exerciseType === 'EX1_PHOTO' && params.stimulusKind === 'PHOTO') {
    return (
      'This is the Exercise 1 photograph. You can see it and you will keep seeing it for the whole session, so you can judge what the student writes against it. ' +
      'You must NEVER name anything that is in it. Greet the student by their first name, remind them in one line what Exercise 1 asks for, ask them to confirm they can see the photograph on their screen, and ask them what THEY can see. Nothing else.'
    );
  }

  return 'Please begin our session. Greet me and start guiding me.';
}

export function buildBudgetNote(nextMessageNumber: number, dailyLimit: number | null): string {
  if (!dailyLimit || dailyLimit <= 0) return '';
  const left = dailyLimit - nextMessageNumber;
  if (nextMessageNumber >= dailyLimit) {
    return (
      `\n\n[SESSION NOTE FOR EDUMENAI ONLY, NOT WRITTEN BY THE STUDENT: this is the student's LAST message of ${dailyLimit}. ` +
      `Give complete feedback on it now, with every remaining fix in this one reply. Do not ask a question that needs an answer. ` +
      `End by telling the student to press 'Finish & get my summary'. Never quote or mention this note.]`
    );
  }
  if (left <= 2) {
    return (
      `\n\n[SESSION NOTE FOR EDUMENAI ONLY, NOT WRITTEN BY THE STUDENT: this is message ${nextMessageNumber} of ${dailyLimit}, ` +
      `so the student has ${left} ${left === 1 ? 'message' : 'messages'} left after this one. ` +
      `Move them towards a complete, corrected piece: group the remaining fixes and ask for the full improved version next. Never quote or mention this note.]`
    );
  }
  return '';
}

export function buildClosingControlPrompt(params: {
  templateOverride?: string | null;
  studentFirst: string;
  studentFull: string;
  studentClass: string;
}): string {
  const tpl =
    params.templateOverride && params.templateOverride.trim()
      ? params.templateOverride
      : getDefaultCoTeacherClosingPromptTemplate();
  return tpl
    .replace(/\{\{STUDENT_FIRST\}\}/g, params.studentFirst)
    .replace(/\{\{STUDENT_FULL\}\}/g, params.studentFull)
    .replace(/\{\{STUDENT_CLASS\}\}/g, params.studentClass || 'Unassigned');
}

export function reflowTranscriptionLines(text: string): string {
  return text
    .split('\n')
    .reduce<string[]>((acc, line) => {
      const s = line.trim();
      if (!s) {
        acc.push('');
        return acc;
      }
      if (acc.length === 0) {
        acc.push(s);
        return acc;
      }
      const last = acc[acc.length - 1];
      if (!last || /[.!?:;]\s*$/.test(last)) {
        acc.push(s);
      } else {
        acc[acc.length - 1] = `${last} ${s}`;
      }
      return acc;
    }, [])
    .join('\n');
}

export function cleanTranscriptionMarkers(marked: string): string {
  return marked
    .replace(/\[-.*?-?\]/g, '')
    .replace(/\[\+(.*?)\+?\]/g, '$1')
    .replace(/\[illegible\]/gi, '')
    .replace(/\[unclear:\s*([^/\]]*?)\s*\/\s*[^\]]*?\]/gi, '$1')
    .replace(/\[\?\s*(.*?)\s*\?\]/g, '$1')
    .replace(/\[\?\s*(.*?)\s*\]/g, '$1')
    .replace(/\[\s*(.*?)\s*\?\]/g, '$1')
    .replace(/\[([^[\]]{1,40})\]/g, '$1')
    .replace(/~~(.*?)~~/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([.,!?;:])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function countTranscriptionDoubts(marked: string): number {
  const all = marked.match(/\[[^[\]]{1,60}\]/g) || [];
  return all.filter((t) => !/^\[-/.test(t) && !/^\[\+/.test(t)).length;
}
