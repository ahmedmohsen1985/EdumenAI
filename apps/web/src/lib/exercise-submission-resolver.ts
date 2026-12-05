import type { TemplateBlock } from '@edumenai/shared';

const BASE_IDENTITY_KEYS = new Set<string>([
  'student_name',
  'name',
  'full_name',
  'student_class',
  'class_name',
  'class',
  'student_school',
  'school',
  'student_telegram',
  'telegram'
]);

const WELL_KNOWN_STUDENT_TEXT_KEYS = [
  'student_article',
  'student_response',
  'final_text',
  'student_answer',
  'answer',
  'essay'
];

const WELL_KNOWN_TASK_PROMPT_KEYS = [
  'task_question',
  'task_prompt',
  'prompt',
  'question'
];

const STUDENT_ANSWER_HINT_RE =
  /answer|response|article|essay|writing|submission|script|letter|email|report|story|review/i;

const TASK_PROMPT_HINT_RE = /prompt|question|task|topic|instruction/i;

function readNonEmptyString(values: Record<string, unknown>, key: string | undefined): string {
  if (!key) return '';
  const raw = values[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

function buildIdentityKeySet(fieldMap: Record<string, string>): Set<string> {
  const keys = new Set<string>(BASE_IDENTITY_KEYS);
  const mappedIdentity = [
    fieldMap.studentName,
    fieldMap.studentClass,
    fieldMap.studentSchool,
    fieldMap.studentTelegram
  ];
  for (const k of mappedIdentity) {
    if (typeof k === 'string' && k.trim()) {
      keys.add(k.trim());
    }
  }
  return keys;
}

function blockMatchesHint(block: TemplateBlock, pattern: RegExp): boolean {
  const hay = `${block.fieldKey ?? ''} ${block.label ?? ''} ${block.section ?? ''}`;
  return pattern.test(hay);
}

function extractRichTextPrompt(blocks: readonly TemplateBlock[]): string {
  for (const block of blocks) {
    if (block.type !== 'richtext') continue;
    const props = (block.props ?? {}) as Record<string, unknown>;
    const raw =
      (typeof props.content === 'string' && props.content) ||
      (typeof props.body === 'string' && props.body) ||
      '';
    const plain = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (plain.length > 0) {
      return plain;
    }
  }
  return '';
}

export interface ResolvedSubmissionFields {
  taskPromptKey: string;
  taskPrompt: string;
  studentTextKey: string;
  studentText: string;
  staticInstructionsText: string;
}

/**
 * Resolves the active `taskPrompt` and `studentText` field keys and values at submission time.
 * Supports explicit `examiner_evaluation.bindings.inputFieldMap`, legacy literal field keys,
 * and dynamic builder keys (e.g., `file_upload_ocr_4`, `textarea_2`) based on block type/order.
 */
export function resolveSubmissionFields(params: {
  blocks: readonly TemplateBlock[];
  fieldMap: Record<string, string>;
  values: Record<string, unknown>;
}): ResolvedSubmissionFields {
  const { blocks, fieldMap, values } = params;
  const sortedBlocks = [...blocks].sort((a, b) => a.order - b.order);
  const identityKeys = buildIdentityKeySet(fieldMap);

  const textCapableBlocks = sortedBlocks.filter(
    (b): b is TemplateBlock & { fieldKey: string } =>
      (b.type === 'file_upload_ocr' || b.type === 'textarea') &&
      typeof b.fieldKey === 'string' &&
      b.fieldKey.trim().length > 0 &&
      !identityKeys.has(b.fieldKey.trim())
  );

  const shortTextBlocks = sortedBlocks.filter(
    (b): b is TemplateBlock & { fieldKey: string } =>
      b.type === 'text_input' &&
      typeof b.fieldKey === 'string' &&
      b.fieldKey.trim().length > 0 &&
      !identityKeys.has(b.fieldKey.trim())
  );

  const mappedPromptKey = fieldMap.taskPrompt?.trim() || undefined;
  const mappedStudentKey = fieldMap.studentText?.trim() || undefined;

  // 1. Resolve Student Response Key & Text
  let studentTextKey = '';
  let studentText = '';

  const mappedStudentVal = readNonEmptyString(values, mappedStudentKey);
  if (mappedStudentKey && mappedStudentVal) {
    studentTextKey = mappedStudentKey;
    studentText = mappedStudentVal;
  }

  if (!studentText) {
    for (const candidate of WELL_KNOWN_STUDENT_TEXT_KEYS) {
      if (candidate === mappedPromptKey) continue;
      const val = readNonEmptyString(values, candidate);
      if (val) {
        studentTextKey = candidate;
        studentText = val;
        break;
      }
    }
  }

  if (!studentText) {
    const candidateBlocks = textCapableBlocks.filter(
      (b) => b.fieldKey !== mappedPromptKey && readNonEmptyString(values, b.fieldKey).length > 0
    );
    const hintedAnswer = candidateBlocks.find((b) =>
      blockMatchesHint(b, STUDENT_ANSWER_HINT_RE)
    );
    const picked = hintedAnswer ?? candidateBlocks[candidateBlocks.length - 1];
    if (picked) {
      studentTextKey = picked.fieldKey;
      studentText = readNonEmptyString(values, picked.fieldKey);
    }
  }

  if (!studentText) {
    const fallbackShort = shortTextBlocks.find(
      (b) => b.fieldKey !== mappedPromptKey && readNonEmptyString(values, b.fieldKey).length > 0
    );
    if (fallbackShort) {
      studentTextKey = fallbackShort.fieldKey;
      studentText = readNonEmptyString(values, fallbackShort.fieldKey);
    }
  }

  // 2. Resolve Task Prompt Key & Text
  let taskPromptKey = '';
  let taskPrompt = '';

  const mappedPromptVal = readNonEmptyString(values, mappedPromptKey);
  if (mappedPromptKey && mappedPromptKey !== studentTextKey && mappedPromptVal) {
    taskPromptKey = mappedPromptKey;
    taskPrompt = mappedPromptVal;
  }

  if (!taskPrompt) {
    for (const candidate of WELL_KNOWN_TASK_PROMPT_KEYS) {
      if (candidate === studentTextKey) continue;
      const val = readNonEmptyString(values, candidate);
      if (val) {
        taskPromptKey = candidate;
        taskPrompt = val;
        break;
      }
    }
  }

  if (!taskPrompt) {
    const promptCandidates = [...textCapableBlocks, ...shortTextBlocks].filter(
      (b) => b.fieldKey !== studentTextKey && readNonEmptyString(values, b.fieldKey).length > 0
    );
    const hintedPrompt = promptCandidates.find((b) => blockMatchesHint(b, TASK_PROMPT_HINT_RE));
    const earlierTextBlock = textCapableBlocks.find(
      (b) => b.fieldKey !== studentTextKey && readNonEmptyString(values, b.fieldKey).length > 0
    );
    const picked = hintedPrompt ?? earlierTextBlock;
    if (picked) {
      taskPromptKey = picked.fieldKey;
      taskPrompt = readNonEmptyString(values, picked.fieldKey);
    }
  }

  return {
    taskPromptKey,
    taskPrompt,
    studentTextKey,
    studentText,
    staticInstructionsText: extractRichTextPrompt(sortedBlocks)
  };
}
