'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  TemplateRenderer,
  type BlockActionHandler,
  type BlockFieldErrors,
  type BlockFormValues,
  type BlockOcrHandler,
  type BlockRuntimeContext
} from '@edumenai/blocks';
import {
  buildInteractiveReportPdf,
  ComprehensionSectionPropsSchema,
  type ComprehensionQuestion,
  type ComprehensionSectionProps,
  type IntegrityEventType,
  type IntegrityLog,
  type InteractiveAttemptResponse,
  type MediaAttachment,
  type TemplateBlock,
  type TemplateConfig,
  type TranscriptionMeta,
  type WritingMismatchWarning
} from '@edumenai/shared';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Building2,
  CheckCircle2,
  Coins,
  Download,
  ExternalLink,
  FileCheck2,
  GraduationCap,
  Loader2,
  Lock,
  LogIn,
  MessageSquare,
  Pencil,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserPlus,
  Users
} from 'lucide-react';
import {
  ApiError,
  fetchPublishedExercise,
  fetchReportById,
  getApiBaseUrl,
  PUBLIC_CACHE_KEYS,
  runExerciseEvaluate,
  runExerciseOcr,
  type PublishedExerciseDetail
} from '../lib/api';
import {
  fetchInteractiveAttemptState,
  finishInteractiveAttempt,
  retryInteractiveInference,
  submitInteractiveAttempt
} from '../lib/interactive-api';
import { resolveSubmissionFields } from '../lib/exercise-submission-resolver';
import { getCached, isCacheFresh } from '../lib/client-cache';
import { useAuth } from './auth/AuthProvider';
import { PageEntrance } from './ui/MotionPrimitives';

interface ExerciseRunnerProps {
  code: string;
}

const LEGACY_IDENTITY_FIELD_KEYS = new Set<string>([
  'student_name',
  'name',
  'student_school',
  'school',
  'student_class',
  'class_name',
  'classname',
  'student_telegram',
  'telegram',
  'student_telegram_id'
]);

function isLegacyIdentityBlock(block: TemplateBlock): boolean {
  if (block.type !== 'input' || !block.fieldKey) return false;
  return LEGACY_IDENTITY_FIELD_KEYS.has(block.fieldKey.trim().toLowerCase());
}

function getStringField(values: BlockFormValues, keys: string[]): string {
  for (const key of keys) {
    const val = values[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

function isTranscriptionMeta(value: unknown): value is TranscriptionMeta {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return typeof record.pages_detected === 'number';
}

function isMediaAttachment(value: unknown): value is MediaAttachment {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.mimeType === 'string' &&
    typeof record.fileName === 'string' &&
    (record.source === 'preset' || record.source === 'student')
  );
}

function collectMediaAttachments(
  blocks: readonly TemplateBlock[],
  values: BlockFormValues
): MediaAttachment[] {
  const attachments: MediaAttachment[] = [];
  for (const b of blocks) {
    if (b.type !== 'media_upload') continue;
    const val = b.fieldKey ? values[b.fieldKey] : undefined;
    if (isMediaAttachment(val)) {
      attachments.push(val);
      continue;
    }
    const presetUrl =
      typeof b.props?.presetImageDataUrl === 'string' ? b.props.presetImageDataUrl.trim() : '';
    if (presetUrl) {
      const presetName =
        typeof b.props?.presetImageName === 'string' && b.props.presetImageName.trim()
          ? b.props.presetImageName.trim()
          : b.label || 'Stimulus Media';
      const presetMime =
        typeof b.props?.presetImageMimeType === 'string' && b.props.presetImageMimeType.trim()
          ? b.props.presetImageMimeType.trim()
          : 'image/jpeg';
      attachments.push({
        dataUrl: presetUrl,
        mimeType: presetMime,
        fileName: presetName,
        source: 'preset',
        presetBlockId: b.id
      });
    }
  }
  return attachments.slice(0, 4);
}

function hasMeaningfulText(value: unknown): boolean {
  return typeof value === 'string' && /[A-Za-z0-9\u00C0-\u024F]/.test(value);
}

function getInteractiveQuestionBoxIds(q: ComprehensionQuestion): string[] {
  return q.boxes && q.boxes.length > 0 ? q.boxes : [q.id];
}

function countInteractiveSpaces(
  questions: readonly ComprehensionQuestion[],
  values: BlockFormValues
): { total: number; done: number; missingNums: string[] } {
  let total = 0;
  let done = 0;
  const missingNums: string[] = [];

  for (const q of questions) {
    if (q.type === 'mcq') {
      total += 1;
      const val = values[q.id];
      if (typeof val === 'string' && val.trim().length > 0) {
        done += 1;
      } else {
        missingNums.push(q.num);
      }
    } else if (q.type === 'pick') {
      total += 1;
      const need = q.need ?? 1;
      const val = values[q.id];
      if (Array.isArray(val) && val.length === need) {
        done += 1;
      } else {
        missingNums.push(q.num);
      }
    } else if (q.type === 'written') {
      const boxIds = getInteractiveQuestionBoxIds(q);
      let qMissing = false;
      for (const boxId of boxIds) {
        total += 1;
        if (hasMeaningfulText(values[boxId])) {
          done += 1;
        } else {
          qMissing = true;
        }
      }
      if (qMissing) missingNums.push(q.num);
    } else {
      total += 1;
      if (hasMeaningfulText(values[q.id])) {
        done += 1;
      } else {
        missingNums.push(q.num);
      }
    }
  }

  return { total, done, missingNums };
}

function collectInteractiveAnswers(
  questions: readonly ComprehensionQuestion[],
  values: BlockFormValues
): Record<string, string | string[]> {
  const answers: Record<string, string | string[]> = {};
  for (const q of questions) {
    if (q.type === 'mcq') {
      const val = values[q.id];
      answers[q.id] = typeof val === 'string' ? val.trim() : '';
    } else if (q.type === 'pick') {
      const val = values[q.id];
      answers[q.id] = Array.isArray(val) ? val.map(String).sort() : [];
    } else if (q.type === 'written') {
      for (const boxId of getInteractiveQuestionBoxIds(q)) {
        const val = values[boxId];
        answers[boxId] = typeof val === 'string' ? val.trim() : '';
      }
    } else {
      const val = values[q.id];
      answers[q.id] = typeof val === 'string' ? val.trim() : '';
    }
  }
  return answers;
}

export function ExerciseRunner({ code }: ExerciseRunnerProps): React.ReactElement {
  const router = useRouter();
  const {
    user,
    approvedInstructors,
    isLoading: authLoading,
    isLowCredit,
    lowCreditThreshold,
    refreshAuth
  } = useAuth();

  const initialExercise = getCached<PublishedExerciseDetail>(
    PUBLIC_CACHE_KEYS.publishedExercise(code)
  );
  const [exercise, setExercise] = useState<PublishedExerciseDetail | null>(initialExercise);
  const [values, setValues] = useState<BlockFormValues>({});
  const [rawOcrTexts, setRawOcrTexts] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<BlockFieldErrors>({});
  const [isLoading, setIsLoading] = useState<boolean>(initialExercise === null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<{ message: string; isQuota?: boolean } | null>(
    null
  );
  const [selectedInstructorId, setSelectedInstructorId] = useState<string | null>(null);
  const [targetInitialized, setTargetInitialized] = useState<boolean>(false);
  const [integrityToast, setIntegrityToast] = useState<string | null>(null);
  const [interactiveState, setInteractiveState] = useState<InteractiveAttemptResponse | null>(null);
  const [retryingQuestionId, setRetryingQuestionId] = useState<string | null>(null);
  const [isFinishingInteractive, setIsFinishingInteractive] = useState<boolean>(false);
  const [confirmInteractiveSubmit, setConfirmInteractiveSubmit] = useState<boolean>(false);
  const [writingMismatch, setWritingMismatch] = useState<WritingMismatchWarning | null>(null);
  const [confirmWritingMismatch, setConfirmWritingMismatch] = useState<boolean>(false);
  const [isOcrRunning, setIsOcrRunning] = useState<boolean>(false);
  const [isResumingInteractive, setIsResumingInteractive] = useState<boolean>(false);
  const draftRestoredRef = useRef<boolean>(false);
  const writingDraftRestoredRef = useRef<boolean>(false);
  const resumedTargetRef = useRef<string | null>(null);
  const submitInFlightRef = useRef<boolean>(false);
  const retryInFlightRef = useRef<boolean>(false);
  const finishInFlightRef = useRef<boolean>(false);
  const ocrInFlightCountRef = useRef<number>(0);
  const valuesRef = useRef<BlockFormValues>(values);
  valuesRef.current = values;
  const lastSubmitBlockRef = useRef<TemplateBlock | null>(null);
  const mismatchBannerRef = useRef<HTMLDivElement | null>(null);

  const isIntegrityActive = Boolean(user && exercise && exercise.integrityEnabled !== false);
  const integrityRef = useRef<IntegrityLog>({
    enabled: true,
    tabSwitchCount: 0,
    windowBlurCount: 0,
    pasteBlockedCount: 0,
    copyBlockedCount: 0,
    rightClickBlockedCount: 0,
    totalViolations: 0,
    events: []
  });
  const lastFocusLossMsRef = useRef<number>(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showIntegrityNotice = useCallback((message: string) => {
    setIntegrityToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setIntegrityToast(null);
    }, 4000);
  }, []);

  const recordIntegrityEvent = useCallback(
    (type: IntegrityEventType, detail?: string, notice?: string) => {
      const log = integrityRef.current;
      if (type === 'tab_switch') log.tabSwitchCount += 1;
      else if (type === 'window_blur') log.windowBlurCount += 1;
      else if (type === 'paste_blocked') log.pasteBlockedCount += 1;
      else if (type === 'copy_blocked' || type === 'cut_blocked') log.copyBlockedCount += 1;
      else if (type === 'right_click_blocked') log.rightClickBlockedCount += 1;

      log.totalViolations =
        log.tabSwitchCount +
        log.windowBlurCount +
        log.pasteBlockedCount +
        log.copyBlockedCount +
        log.rightClickBlockedCount;

      if (log.events.length < 100) {
        log.events.push({
          type,
          timestamp: new Date().toISOString(),
          ...(detail ? { detail: detail.slice(0, 200) } : {})
        });
      }

      if (notice) {
        showIntegrityNotice(notice);
      }
    },
    [showIntegrityNotice]
  );

  // Client-side Exam Integrity listeners (debounced visibilitychange + window blur)
  useEffect(() => {
    if (!isIntegrityActive) return undefined;

    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        const now = Date.now();
        if (now - lastFocusLossMsRef.current < 400) return;
        lastFocusLossMsRef.current = now;
        recordIntegrityEvent(
          'tab_switch',
          'Browser tab became hidden',
          'Tab switch recorded by Exam Integrity Protection.'
        );
      }
    };

    const handleWindowBlur = (): void => {
      if (document.hidden) return;
      const now = Date.now();
      if (now - lastFocusLossMsRef.current < 400) return;
      lastFocusLossMsRef.current = now;
      recordIntegrityEvent(
        'window_blur',
        'Browser window lost focus',
        'Window focus loss recorded by Exam Integrity Protection.'
      );
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [isIntegrityActive, recordIntegrityEvent]);

  // Sync default submission target when approved instructors arrive
  useEffect(() => {
    if (authLoading) return;
    if (approvedInstructors.length === 0) {
      setSelectedInstructorId(null);
      setTargetInitialized(true);
      return;
    }
    if (!targetInitialized) {
      setSelectedInstructorId(approvedInstructors[0]?.id ?? null);
      setTargetInitialized(true);
      return;
    }
    if (
      selectedInstructorId !== null &&
      !approvedInstructors.some((inst) => inst.id === selectedInstructorId)
    ) {
      setSelectedInstructorId(approvedInstructors[0]?.id ?? null);
    }
  }, [approvedInstructors, authLoading, selectedInstructorId, targetInitialized]);

  // Fetch published exercise once authenticated
  useEffect(() => {
    if (authLoading || !user?.id) return;

    const cacheKey = PUBLIC_CACHE_KEYS.publishedExercise(code);
    const cached = getCached<PublishedExerciseDetail>(cacheKey);
    if (cached) {
      setExercise(cached);
      setIsLoading(false);
      if (isCacheFresh(cacheKey, 30_000)) {
        return;
      }
    }

    let cancelled = false;
    if (!cached) {
      setIsLoading(true);
    }
    setLoadError(null);

    void fetchPublishedExercise(code)
      .then((detail) => {
        if (cancelled) return;
        setExercise(detail);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (!cached) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load exercise.');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authLoading, code, user?.id]);

  const filteredTemplateSchema = useMemo<TemplateConfig | null>(() => {
    if (!exercise) return null;
    return {
      ...exercise.templateSchema,
      blocks: exercise.templateSchema.blocks.filter((b) => !isLegacyIdentityBlock(b))
    };
  }, [exercise]);

  const comprehensionSections = useMemo<ComprehensionSectionProps[]>(() => {
    if (!filteredTemplateSchema) return [];
    const sections: ComprehensionSectionProps[] = [];
    const sorted = [...filteredTemplateSchema.blocks].sort((a, b) => a.order - b.order);
    for (const b of sorted) {
      if (b.type !== 'comprehension_section') continue;
      const parsed = ComprehensionSectionPropsSchema.safeParse(b.props ?? {});
      if (parsed.success) {
        sections.push(parsed.data);
      }
    }
    return sections;
  }, [filteredTemplateSchema]);

  const isComprehensionExercise = comprehensionSections.length > 0;

  const comprehensionQuestions = useMemo<ComprehensionQuestion[]>(() => {
    const questions: ComprehensionQuestion[] = [];
    for (const sec of comprehensionSections) {
      for (const part of sec.parts) {
        for (const q of part.questions) {
          questions.push(q);
        }
      }
    }
    return questions;
  }, [comprehensionSections]);

  const interactiveProgress = useMemo(
    () => countInteractiveSpaces(comprehensionQuestions, values),
    [comprehensionQuestions, values]
  );

  const hasActionButtonBlock = useMemo(
    () => Boolean(filteredTemplateSchema?.blocks.some((b) => b.type === 'action_button')),
    [filteredTemplateSchema]
  );

  const interactivePdfEnabled = useMemo(() => {
    const evalBlock = filteredTemplateSchema?.blocks.find(
      (b) => b.type === 'examiner_evaluation'
    );
    return evalBlock?.bindings?.enablePdfDownload !== false;
  }, [filteredTemplateSchema]);

  const draftStorageKey = useMemo(() => {
    if (!user?.id) return null;
    return `edumenai_interactive_draft_${code}_${user.id}`;
  }, [code, user?.id]);

  const writingDraftStorageKey = useMemo(() => {
    if (!user?.id) return null;
    return `edumenai_writing_draft_${code}_${user.id}`;
  }, [code, user?.id]);

  // Hydrate an in-progress interactive attempt when arriving via "Resume Corrections"
  useEffect(() => {
    if (!isComprehensionExercise || !user?.id || interactiveState || typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const resumeSubId = params.get('resumeSubmissionId')?.trim() || null;
    const resumeRepId = params.get('resumeReportId')?.trim() || null;
    const resumeTarget = resumeSubId ? `sub:${resumeSubId}` : resumeRepId ? `rep:${resumeRepId}` : null;
    if (!resumeTarget || resumedTargetRef.current === resumeTarget) return;

    resumedTargetRef.current = resumeTarget;
    let cancelled = false;
    setIsResumingInteractive(true);
    setSubmitError(null);

    const loadResumedAttempt = async (): Promise<void> => {
      let targetSubmissionId = resumeSubId;
      if (!targetSubmissionId && resumeRepId) {
        const rep = await fetchReportById(resumeRepId);
        targetSubmissionId = rep.submissionId;
      }
      if (!targetSubmissionId) return;
      const resumed = await fetchInteractiveAttemptState(code, targetSubmissionId);
      if (!cancelled) {
        setInteractiveState(resumed);
      }
    };

    void loadResumedAttempt()
      .catch((err: unknown) => {
        if (cancelled) return;
        const message =
          err instanceof Error
            ? err.message
            : 'Could not resume your previous attempt. Please check your Reports page.';
        setSubmitError({ message });
      })
      .finally(() => {
        if (!cancelled) setIsResumingInteractive(false);
      });

    return () => {
      cancelled = true;
    };
  }, [code, interactiveState, isComprehensionExercise, user?.id]);

  // Restore comprehension draft from localStorage once per exercise/user session
  useEffect(() => {
    if (!isComprehensionExercise || !draftStorageKey || interactiveState || draftRestoredRef.current) {
      return;
    }
    draftRestoredRef.current = true;
    try {
      const raw = window.localStorage.getItem(draftStorageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      const restored: BlockFormValues = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string') {
          restored[k] = v;
        } else if (Array.isArray(v)) {
          restored[k] = v.map(String);
        }
      }
      if (Object.keys(restored).length > 0) {
        setValues((prev) => ({ ...restored, ...prev }));
      }
    } catch {
      // Ignore corrupt or unavailable localStorage drafts
    }
  }, [draftStorageKey, interactiveState, isComprehensionExercise]);

  // Save comprehension draft to localStorage while answering
  useEffect(() => {
    if (!isComprehensionExercise || !draftStorageKey || interactiveState || !draftRestoredRef.current) {
      return;
    }
    try {
      const answers = collectInteractiveAnswers(comprehensionQuestions, values);
      window.localStorage.setItem(draftStorageKey, JSON.stringify(answers));
    } catch {
      // Ignore storage quota errors
    }
  }, [comprehensionQuestions, draftStorageKey, interactiveState, isComprehensionExercise, values]);

  // Restore writing draft from localStorage once per exercise/user session
  useEffect(() => {
    if (
      isComprehensionExercise ||
      !exercise ||
      !writingDraftStorageKey ||
      writingDraftRestoredRef.current
    ) {
      return;
    }
    writingDraftRestoredRef.current = true;
    try {
      const raw = window.localStorage.getItem(writingDraftStorageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      const restored: BlockFormValues = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string' && v.length > 0 && !v.startsWith('data:')) {
          restored[k] = v;
        }
      }
      if (Object.keys(restored).length > 0) {
        setValues((prev) => ({ ...restored, ...prev }));
      }
    } catch {
      // Ignore corrupt or unavailable localStorage drafts
    }
  }, [exercise, isComprehensionExercise, writingDraftStorageKey]);

  // Save writing draft text fields to localStorage while composing
  useEffect(() => {
    if (
      isComprehensionExercise ||
      !exercise ||
      !writingDraftStorageKey ||
      !writingDraftRestoredRef.current
    ) {
      return;
    }
    try {
      const draftEntries: Record<string, string> = {};
      for (const [k, v] of Object.entries(values)) {
        if (typeof v === 'string' && v.trim().length > 0 && !v.startsWith('data:')) {
          draftEntries[k] = v;
        }
      }
      if (Object.keys(draftEntries).length > 0) {
        window.localStorage.setItem(writingDraftStorageKey, JSON.stringify(draftEntries));
      } else {
        window.localStorage.removeItem(writingDraftStorageKey);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [exercise, isComprehensionExercise, values, writingDraftStorageKey]);

  const hasUnsavedWritingDraft = useMemo(() => {
    if (isComprehensionExercise) return false;
    return Object.values(values).some(
      (v) => typeof v === 'string' && v.trim().length > 0 && !v.startsWith('data:')
    );
  }, [isComprehensionExercise, values]);

  // Prevent accidental page close while answers, essays, or retries are in progress
  useEffect(() => {
    const hasUnsavedWork = isComprehensionExercise
      ? (!interactiveState && interactiveProgress.done > 0) ||
        interactiveState?.stage === 'correcting'
      : !isSubmitting && hasUnsavedWritingDraft;
    if (!hasUnsavedWork) return undefined;

    const handleBeforeUnload = (e: BeforeUnloadEvent): void => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [
    hasUnsavedWritingDraft,
    interactiveProgress.done,
    interactiveState,
    isComprehensionExercise,
    isSubmitting
  ]);

  const resolvedInstructorId: string | null = useMemo(() => {
    if (exercise?.owner?.id) return exercise.owner.id;
    if (approvedInstructors.length === 0) return null;
    if (
      selectedInstructorId &&
      approvedInstructors.some((inst) => inst.id === selectedInstructorId)
    ) {
      return selectedInstructorId;
    }
    return null;
  }, [approvedInstructors, exercise?.owner?.id, selectedInstructorId]);

  const setValue = useCallback((fieldKey: string, value: unknown) => {
    const prevVal = valuesRef.current[fieldKey];
    valuesRef.current = { ...valuesRef.current, [fieldKey]: value };
    setValues((prev) => ({ ...prev, [fieldKey]: value }));
    if (prevVal !== value && typeof value === 'string') {
      setWritingMismatch(null);
      setConfirmWritingMismatch(false);
    }
    if (typeof value === 'string' && value === '') {
      setRawOcrTexts((prev) => {
        if (!(fieldKey in prev)) return prev;
        const next = { ...prev };
        delete next[fieldKey];
        return next;
      });
    }
    setErrors((prev) => {
      if (!prev[fieldKey]) return prev;
      const next = { ...prev };
      delete next[fieldKey];
      return next;
    });
  }, []);

  const setFieldMeta = useCallback((fieldKey: string, fieldMeta: unknown) => {
    setMeta((prev) => ({ ...prev, [fieldKey]: fieldMeta }));
  }, []);

  const onRunOcr: BlockOcrHandler = useCallback(
    async ({ file, promptKey, fieldKey }) => {
      ocrInFlightCountRef.current += 1;
      setIsOcrRunning(true);
      setSubmitError(null);
      try {
        const res = await runExerciseOcr(code, { file, promptKey });
        setValue(fieldKey, res.text);
        setRawOcrTexts((prev) => ({ ...prev, [fieldKey]: res.text }));
        if (res.transcriptionMeta) {
          setFieldMeta(fieldKey, res.transcriptionMeta);
        }
        if (res.writingMismatchWarning) {
          setWritingMismatch(res.writingMismatchWarning);
          setConfirmWritingMismatch(false);
        }
        return {
          text: res.text,
          ...(res.transcriptionMeta ? { transcriptionMeta: res.transcriptionMeta } : {}),
          provider: res.provider,
          model: res.model
        };
      } finally {
        ocrInFlightCountRef.current = Math.max(0, ocrInFlightCountRef.current - 1);
        if (ocrInFlightCountRef.current === 0) {
          setIsOcrRunning(false);
        }
      }
    },
    [code, setFieldMeta, setValue]
  );

  const handleReplaceMismatchedFile = useCallback(() => {
    if (!writingMismatch) return;
    const desiredPromptKey =
      writingMismatch.source === 'task' ? 'task_extraction' : 'transcription_prompt';
    const matchingOcrBlock = filteredTemplateSchema?.blocks.find(
      (b) => b.type === 'file_upload_ocr' && b.bindings?.promptKey === desiredPromptKey
    );
    const fallbackKey = writingMismatch.source === 'task' ? 'task_prompt' : 'student_response';
    const targetFieldKey = matchingOcrBlock?.fieldKey || matchingOcrBlock?.id || fallbackKey;

    setValue(targetFieldKey, '');
    setFieldMeta(targetFieldKey, undefined);
    setWritingMismatch(null);
    setConfirmWritingMismatch(false);
    setSubmitError(null);
  }, [filteredTemplateSchema, setFieldMeta, setValue, writingMismatch]);

  const onTriggerAction: BlockActionHandler = useCallback(
    async ({ block }) => {
      if (
        submitInFlightRef.current ||
        isSubmitting ||
        ocrInFlightCountRef.current > 0 ||
        isResumingInteractive
      ) {
        return;
      }
      if (!exercise || !filteredTemplateSchema || !user) return;
      lastSubmitBlockRef.current = block;
      setSubmitError(null);

      if (!isComprehensionExercise && writingMismatch && !confirmWritingMismatch) {
        if (mismatchBannerRef.current) {
          mismatchBannerRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        return;
      }

      if (isComprehensionExercise) {
        if (interactiveProgress.missingNums.length > 0) {
          setSubmitError({
            message: `Please answer every question before submitting. Still to answer: ${interactiveProgress.missingNums.join(', ')}`
          });
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        setConfirmInteractiveSubmit(true);
        return;
      }

      // 1. Validate required blocks (excluding suppressed legacy student identity inputs)
      const nextErrors: BlockFieldErrors = {};
      for (const b of filteredTemplateSchema.blocks) {
        if (b.required && b.fieldKey) {
          const val = values[b.fieldKey];
          if (b.type === 'media_upload') {
            const hasPreset =
              typeof b.props?.presetImageDataUrl === 'string' &&
              b.props.presetImageDataUrl.trim().length > 0;
            if (!isMediaAttachment(val) && !hasPreset) {
              nextErrors[b.fieldKey] = `${b.label || b.fieldKey} is required.`;
            }
          } else {
            const strVal = typeof val === 'string' ? val.trim() : '';
            if (!strVal) {
              nextErrors[b.fieldKey] = `${b.label || b.fieldKey} is required.`;
            }
          }
        }
      }

      if (Object.keys(nextErrors).length > 0) {
        setErrors(nextErrors);
        setSubmitError({
          message: 'Please complete all required fields before submitting for evaluation.'
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // 2. Locate target examiner_evaluation block
      const targetId = block.bindings?.targetActionBlockId;
      const evalBlock: TemplateBlock | undefined =
        (targetId
          ? exercise.templateSchema.blocks.find((b) => b.id === targetId)
          : undefined) ??
        exercise.templateSchema.blocks.find((b) => b.type === 'examiner_evaluation');

      const fieldMap = evalBlock?.bindings?.inputFieldMap ?? {};

      // Resolve student identity from authenticated profile (fallback to any non-suppressed value)
      const studentName =
        user.name?.trim() ||
        getStringField(values, [fieldMap.studentName ?? '', 'student_name', 'name']) ||
        'Student';
      const studentClass =
        user.className?.trim() ||
        getStringField(values, [
          fieldMap.studentClass ?? '',
          'student_class',
          'class_name',
          'className'
        ]);
      const studentSchool =
        user.school?.trim() ||
        getStringField(values, [fieldMap.studentSchool ?? '', 'student_school', 'school']);
      const studentTelegram =
        user.telegramId?.trim() ||
        getStringField(values, [fieldMap.studentTelegram ?? '', 'student_telegram', 'telegram']);

      const {
        taskPrompt: resolvedPrompt,
        studentTextKey,
        studentText,
        staticInstructionsText
      } = resolveSubmissionFields({
        blocks: filteredTemplateSchema.blocks,
        fieldMap,
        values
      });

      const mediaAttachments = collectMediaAttachments(filteredTemplateSchema.blocks, values);
      const taskPrompt =
        resolvedPrompt.trim() ||
        (mediaAttachments.length === 0 ? staticInstructionsText : '');

      if (!studentText) {
        setSubmitError({
          message:
            'Please provide or extract the student response text before submitting for evaluation. (If you uploaded an answer image/PDF, click "Extract Text" first.)'
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      if (!taskPrompt.trim() && mediaAttachments.length === 0) {
        setSubmitError({
          message:
            'Please provide a task prompt/question or attach the stimulus image/PDF before submitting for evaluation.'
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const rawMetaCandidate = studentTextKey
        ? meta[studentTextKey]
        : Object.values(meta).find(isTranscriptionMeta);
      const transcriptionMeta = isTranscriptionMeta(rawMetaCandidate)
        ? rawMetaCandidate
        : undefined;

      submitInFlightRef.current = true;
      setIsSubmitting(true);
      try {
        const result = await runExerciseEvaluate(code, {
          student: {
            name: studentName,
            ...(studentClass ? { className: studentClass } : {}),
            ...(studentSchool ? { school: studentSchool } : {}),
            ...(studentTelegram ? { telegram: studentTelegram } : {})
          },
          instructorId: resolvedInstructorId,
          taskPrompt,
          rawText: (studentTextKey ? rawOcrTexts[studentTextKey] : undefined) || studentText,
          finalText: studentText,
          ...(transcriptionMeta ? { transcriptionMeta } : {}),
          ...(mediaAttachments.length > 0 ? { mediaAttachments } : {}),
          formData: values,
          ...(evalBlock?.bindings?.promptKeys
            ? { promptKeys: evalBlock.bindings.promptKeys }
            : {}),
          ...(evalBlock?.bindings?.telegramTargetIds
            ? { telegramTargetIds: evalBlock.bindings.telegramTargetIds }
            : {}),
          ...(confirmWritingMismatch ? { confirmWritingMismatch: true } : {}),
          ...(isIntegrityActive
            ? {
                integrityLog: {
                  ...integrityRef.current,
                  enabled: true,
                  events: [...integrityRef.current.events]
                }
              }
            : {})
        });

        if (writingDraftStorageKey) {
          try {
            window.localStorage.removeItem(writingDraftStorageKey);
          } catch {
            // Ignore storage cleanup errors
          }
        }
        void refreshAuth();
        router.push(`/reports/${encodeURIComponent(result.reportId)}`);
      } catch (err: unknown) {
        if (
          err instanceof ApiError &&
          err.status === 409 &&
          err.code === 'WRITING_EXERCISE_MISMATCH' &&
          err.mismatch
        ) {
          setWritingMismatch(err.mismatch);
          setConfirmWritingMismatch(false);
          setSubmitError(null);
          if (mismatchBannerRef.current) {
            mismatchBannerRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } else {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
          return;
        }
        const isQuota = err instanceof ApiError && Boolean(err.isQuotaError || err.status === 429);
        const message =
          err instanceof Error ? err.message : 'Evaluation failed. Please try again.';
        setSubmitError({ message, isQuota });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } finally {
        submitInFlightRef.current = false;
        setIsSubmitting(false);
      }
    },
    [
      code,
      confirmWritingMismatch,
      exercise,
      filteredTemplateSchema,
      interactiveProgress.missingNums,
      isComprehensionExercise,
      isIntegrityActive,
      isResumingInteractive,
      isSubmitting,
      meta,
      rawOcrTexts,
      refreshAuth,
      resolvedInstructorId,
      router,
      user,
      values,
      writingDraftStorageKey,
      writingMismatch
    ]
  );

  const handleInteractiveSubmit = useCallback(async () => {
    if (submitInFlightRef.current || isSubmitting || isResumingInteractive) return;
    if (!exercise || !user || !isComprehensionExercise || interactiveState) return;
    if (interactiveProgress.missingNums.length > 0) {
      setSubmitError({
        message: `Please answer every question before submitting. Still to answer: ${interactiveProgress.missingNums.join(', ')}`
      });
      return;
    }

    submitInFlightRef.current = true;
    setConfirmInteractiveSubmit(false);
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      const answers = collectInteractiveAnswers(comprehensionQuestions, values);
      const result = await submitInteractiveAttempt(code, {
        answers,
        instructorId: resolvedInstructorId,
        isPreview: false,
        ...(isIntegrityActive
          ? {
              integrityLog: {
                ...integrityRef.current,
                enabled: true,
                events: [...integrityRef.current.events]
              }
            }
          : {})
      });
      setInteractiveState(result);
      if (draftStorageKey) {
        try {
          window.localStorage.removeItem(draftStorageKey);
        } catch {
          // Ignore storage cleanup errors
        }
      }
      void refreshAuth();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: unknown) {
      const isQuota = err instanceof ApiError && Boolean(err.isQuotaError || err.status === 429);
      const message =
        err instanceof Error ? err.message : 'Interactive marking failed. Please try again.';
      setSubmitError({ message, isQuota });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      submitInFlightRef.current = false;
      setIsSubmitting(false);
    }
  }, [
    code,
    comprehensionQuestions,
    draftStorageKey,
    exercise,
    interactiveProgress.missingNums,
    interactiveState,
    isComprehensionExercise,
    isIntegrityActive,
    isResumingInteractive,
    isSubmitting,
    refreshAuth,
    resolvedInstructorId,
    user,
    values
  ]);

  const handleRetryInference = useCallback(
    async (questionId: string, answer: string) => {
      if (!interactiveState || retryInFlightRef.current) return;
      retryInFlightRef.current = true;
      setSubmitError(null);
      setRetryingQuestionId(questionId);
      try {
        const updated = await retryInteractiveInference(code, {
          submissionId: interactiveState.submissionId,
          questionId,
          answer
        });
        setInteractiveState(updated);
      } catch (err: unknown) {
        const isQuota = err instanceof ApiError && Boolean(err.isQuotaError || err.status === 429);
        const message =
          err instanceof Error ? err.message : 'Could not check your corrected answer.';
        setSubmitError({ message, isQuota });
        throw err;
      } finally {
        retryInFlightRef.current = false;
        setRetryingQuestionId(null);
      }
    },
    [code, interactiveState]
  );

  const handleFinishInteractive = useCallback(async () => {
    if (!interactiveState || finishInFlightRef.current || isFinishingInteractive) return;
    finishInFlightRef.current = true;
    setSubmitError(null);
    setIsFinishingInteractive(true);
    try {
      const finished = await finishInteractiveAttempt(code, {
        submissionId: interactiveState.submissionId
      });
      setInteractiveState(finished);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to finalize assessment report.';
      setSubmitError({ message });
    } finally {
      finishInFlightRef.current = false;
      setIsFinishingInteractive(false);
    }
  }, [code, interactiveState, isFinishingInteractive]);

  const handleDownloadInteractivePdf = useCallback(() => {
    if (!exercise || !user || !interactiveState) return;
    const { doc, fileName } = buildInteractiveReportPdf({
      exerciseTitle: exercise.title,
      skill: exercise.skill,
      paperLabel: exercise.code.toUpperCase(),
      studentName: user.name?.trim() || 'Student',
      ...(user.className?.trim() ? { studentClass: user.className.trim() } : {}),
      studentDate: new Date().toISOString().slice(0, 10),
      state: interactiveState,
      sections: comprehensionSections
    });
    const blob = doc.output('blob');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [comprehensionSections, exercise, interactiveState, user]);

  // Auth loading state
  if (authLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <div className="glass-panel-strong flex items-center gap-3 p-6">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
          <span className="text-sm font-medium text-zinc-700">Verifying your account...</span>
        </div>
      </div>
    );
  }

  // Sign-In Gate
  if (!user) {
    const nextPath = `/exercises/${encodeURIComponent(code)}`;
    return (
      <PageEntrance className="mx-auto max-w-xl px-4 py-14 sm:px-6">
        <div className="mb-4">
          <Link
            href="/exercises"
            className="glass-btn-secondary !rounded-full !px-3.5 !py-1.5 text-xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Exercises
          </Link>
        </div>

        <div className="glass-panel-strong relative overflow-hidden p-8 text-center sm:p-10">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 rounded-full bg-gradient-to-br from-white via-zinc-200/70 to-transparent blur-2xl"
          />
          <div className="relative">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-900 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_10px_24px_-8px_rgba(15,17,21,0.45)]">
              <Lock className="h-6 w-6" />
            </div>
            <div className="mt-4 flex justify-center">
              <span className="glass-pill">Account Required</span>
            </div>
            <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-zinc-950">
              Sign In Required to Start Assessment
            </h1>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-zinc-600">
              Your profile automatically attaches your name, school, class, Telegram ID, and
              instructor submission target to your AI examiner report.
            </p>
            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              <Link
                href={`/login?next=${encodeURIComponent(nextPath)}`}
                className="glass-btn-primary"
              >
                <LogIn className="h-4 w-4" />
                Sign In
              </Link>
              <Link
                href={`/register?next=${encodeURIComponent(nextPath)}`}
                className="glass-btn-secondary"
              >
                <UserPlus className="h-4 w-4" />
                Create Student Account
              </Link>
            </div>
          </div>
        </div>
      </PageEntrance>
    );
  }

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <div className="glass-panel-strong flex items-center gap-3 p-6">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
          <span className="text-sm font-medium text-zinc-700">Loading exercise workspace...</span>
        </div>
      </div>
    );
  }

  if (loadError || !exercise || !filteredTemplateSchema) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <div className="rounded-2xl border border-rose-200/80 bg-rose-50/80 p-6 text-rose-900 shadow-glass backdrop-blur-xl">
          <h2 className="text-base font-bold">Unable to load exercise</h2>
          <p className="mt-1 text-sm">{loadError || 'Exercise not found.'}</p>
          <Link href="/exercises" className="glass-btn-secondary mt-4">
            <ArrowLeft className="h-4 w-4" />
            Back to Exercises
          </Link>
        </div>
      </div>
    );
  }

  const ctx: BlockRuntimeContext = {
    values,
    meta,
    errors,
    setValue,
    setMeta: setFieldMeta,
    onRunOcr,
    onTriggerAction,
    isSubmitting: isSubmitting || isOcrRunning || isResumingInteractive,
    isPreview: false,
    exerciseTitle: exercise.title,
    totalMarks: exercise.totalMarks,
    promptMeta: exercise.promptMeta,
    interactiveState,
    isComprehension: isComprehensionExercise,
    interactiveProgress,
    confirmInteractiveSubmit,
    onCancelInteractiveSubmit: () => setConfirmInteractiveSubmit(false),
    onConfirmInteractiveSubmit: handleInteractiveSubmit,
    audioBaseUrl: getApiBaseUrl(),
    onRetryInference: isComprehensionExercise ? handleRetryInference : undefined,
    retryingQuestionId
  };

  const settings = exercise.templateSchema.settings;
  const hasMissingProfileInfo =
    !user.name?.trim() || !user.school?.trim() || !user.className?.trim() || !user.telegramId?.trim();

  return (
    <PageEntrance
      className={`mx-auto px-4 py-8 sm:px-6 ${
        isComprehensionExercise ? 'max-w-6xl' : 'max-w-4xl'
      }`}
    >
      <div className="mb-4">
        <Link
          href="/exercises"
          className="glass-btn-secondary !rounded-full !px-3.5 !py-1.5 text-xs"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Exercises
        </Link>
      </div>

      {/* Exercise Header */}
      <div className="glass-panel-strong relative mb-6 overflow-hidden p-6 sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-gradient-to-br from-white via-zinc-200/60 to-transparent blur-2xl"
        />
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-zinc-900 px-3 py-1 text-xs font-bold uppercase tracking-wider text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
            {exercise.skill}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {isIntegrityActive && (
              <span className="glass-pill">
                <ShieldCheck className="h-3.5 w-3.5 text-zinc-600" />
                Exam Integrity Active
              </span>
            )}
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50/80 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Published v{exercise.activeVersion.version}
            </span>
          </div>
        </div>

        <h1 className="relative mt-4 text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-3xl">
          {exercise.title}
        </h1>
        {exercise.description && (
          <p className="relative mt-2 text-sm leading-relaxed text-zinc-600 sm:text-base">
            {exercise.description}
          </p>
        )}

        {settings.showHeaderBadges && settings.badges.length > 0 && (
          <div className="relative mt-4 flex flex-wrap gap-2">
            {settings.badges.map((badge, idx) => (
              <span key={idx} className="glass-pill">
                {badge}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Auto-Populated Student Identity Card */}
      <section
        aria-label="Student identity and submission target"
        className="glass-panel mb-6 p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900/[0.06] pb-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-zinc-900 text-white shadow-sm">
              <UserCheck className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold tracking-tight text-zinc-950">
                Student Identity Card
              </h2>
              <p className="text-xs text-zinc-500">
                Auto-filled from your account for this submission
              </p>
            </div>
          </div>

          <Link
            href="/profile"
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
              hasMissingProfileInfo
                ? 'border border-amber-300/80 bg-amber-50/85 text-amber-900 hover:bg-amber-100/90'
                : 'glass-btn-secondary !rounded-full !px-3 !py-1 text-xs'
            }`}
          >
            <Pencil className="h-3 w-3" />
            {hasMissingProfileInfo ? 'Complete in Profile' : 'Edit in Profile'}
          </Link>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-white/80 bg-white/60 px-3.5 py-2.5 ring-1 ring-zinc-900/[0.04]">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Student Name
            </div>
            <div className="mt-0.5 truncate text-sm font-semibold text-zinc-900">
              {user.name?.trim() || 'Not set'}
            </div>
          </div>

          <div className="rounded-xl border border-white/80 bg-white/60 px-3.5 py-2.5 ring-1 ring-zinc-900/[0.04]">
            <div className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              <Building2 className="h-3 w-3" />
              School
            </div>
            <div className="mt-0.5 truncate text-sm font-semibold text-zinc-900">
              {user.school?.trim() || <span className="font-normal text-zinc-400">Not set</span>}
            </div>
          </div>

          <div className="rounded-xl border border-white/80 bg-white/60 px-3.5 py-2.5 ring-1 ring-zinc-900/[0.04]">
            <div className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              <GraduationCap className="h-3 w-3" />
              Class
            </div>
            <div className="mt-0.5 truncate text-sm font-semibold text-zinc-900">
              {user.className?.trim() || <span className="font-normal text-zinc-400">Not set</span>}
            </div>
          </div>

          <div className="rounded-xl border border-white/80 bg-white/60 px-3.5 py-2.5 ring-1 ring-zinc-900/[0.04]">
            <div className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              <MessageSquare className="h-3 w-3" />
              Telegram ID
            </div>
            <div className="mt-0.5 truncate text-sm font-semibold text-zinc-900">
              {user.telegramId?.trim() || (
                <span className="font-normal text-zinc-400">Not set</span>
              )}
            </div>
          </div>
        </div>

        {/* Instructor / Submission Target Selector */}
        <div className="mt-4 flex flex-col gap-2.5 border-t border-zinc-900/[0.06] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-600">
            <Users className="h-4 w-4 text-zinc-500" />
            <span>Submission Target</span>
          </div>

          {exercise.owner ? (
            <span className="glass-pill max-w-full !whitespace-normal break-words !px-3 !py-1 text-left text-xs">
              Instructor: {exercise.owner.name || 'Assigned Instructor'}
              {exercise.owner.school ? ` · ${exercise.owner.school}` : ''}
            </span>
          ) : approvedInstructors.length === 0 ? (
            <span className="glass-pill max-w-full !whitespace-normal !px-3 !py-1 text-xs">
              Mode: Self-Study (Independent)
            </span>
          ) : approvedInstructors.length === 1 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="glass-pill max-w-full !whitespace-normal break-words !px-3 !py-1 text-left text-xs">
                {resolvedInstructorId
                  ? `Instructor: ${approvedInstructors[0]!.name || 'Instructor'}`
                  : 'Mode: Self-Study (Independent)'}
              </span>
              <select
                aria-label="Submission target"
                value={resolvedInstructorId ?? ''}
                onChange={(e) => setSelectedInstructorId(e.target.value || null)}
                className="glass-input w-full !py-1.5 !text-xs sm:!w-auto"
              >
                <option value={approvedInstructors[0]!.id}>
                  Submit to {approvedInstructors[0]!.name || 'Instructor'}
                </option>
                <option value="">Self-Study (Independent)</option>
              </select>
            </div>
          ) : (
            <div className="w-full sm:w-72">
              <select
                aria-label="Submission target"
                value={resolvedInstructorId ?? ''}
                onChange={(e) => setSelectedInstructorId(e.target.value || null)}
                className="glass-input !py-2 !text-xs"
              >
                {approvedInstructors.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    Instructor: {inst.name || 'Instructor'}
                    {inst.school ? ` (${inst.school})` : ''}
                  </option>
                ))}
                <option value="">Self-Study (Independent)</option>
              </select>
            </div>
          )}
        </div>
        {/* Low-Credit Warning inside Student Identity Card */}
        {isLowCredit && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-300/80 bg-amber-50/85 px-4 py-3 text-xs text-amber-900 backdrop-blur-md"
          >
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                <strong>Low Credit Balance:</strong> You currently have{' '}
                <strong>{user.creditBalance}</strong> credit
                {user.creditBalance === 1 ? '' : 's'} remaining (warning threshold:{' '}
                {lowCreditThreshold}).
              </span>
            </div>
            <Link
              href="/profile"
              className="shrink-0 whitespace-nowrap rounded-lg border border-amber-300 bg-white/80 px-2.5 py-1 font-semibold text-amber-950 transition-colors hover:bg-white"
            >
              View Credits
            </Link>
          </div>
        )}
      </section>

      {/* Integrity Blocked Toast Notice */}
      {integrityToast && (
        <div
          role="status"
          className="mb-4 flex items-center gap-2.5 rounded-xl border border-amber-300/80 bg-amber-50/90 px-4 py-2.5 text-xs font-medium text-amber-900 shadow-glass backdrop-blur-xl"
        >
          <ShieldCheck className="h-4 w-4 shrink-0 text-amber-700" />
          <span>{integrityToast}</span>
        </div>
      )}

      {/* Writing Exercise Mismatch Soft Warning Panel */}
      {writingMismatch && (
        <div
          ref={mismatchBannerRef}
          role="alert"
          className="mb-6 rounded-2xl border border-amber-300/90 bg-amber-50/90 p-5 text-amber-950 shadow-glass backdrop-blur-xl"
        >
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-200/70 text-amber-900 ring-1 ring-amber-400/50">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <h2 className="text-sm font-bold tracking-tight text-amber-950">
                  Possible Writing Exercise Mismatch
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-amber-900 sm:text-sm">
                  {writingMismatch.reason}
                </p>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-xl border border-amber-300/70 bg-white/75 px-3.5 py-2 text-xs">
                  <div className="font-semibold uppercase tracking-wider text-amber-700">
                    Expected Exercise
                  </div>
                  <div className="mt-0.5 font-semibold text-zinc-900">
                    {writingMismatch.expectedLabel}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-300/70 bg-white/75 px-3.5 py-2 text-xs">
                  <div className="font-semibold uppercase tracking-wider text-amber-700">
                    Detected ({writingMismatch.source === 'task' ? 'Task Question' : 'Student Answer'})
                  </div>
                  <div className="mt-0.5 font-semibold text-zinc-900">
                    {writingMismatch.detectedLabel}
                  </div>
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-300/80 bg-white/70 px-3.5 py-2.5 text-xs font-medium text-amber-950 transition-colors hover:bg-white/90">
                <input
                  type="checkbox"
                  checked={confirmWritingMismatch}
                  onChange={(e) => setConfirmWritingMismatch(e.target.checked)}
                  disabled={isSubmitting}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-400 text-zinc-900 focus:ring-amber-500"
                />
                <span>
                  I understand this may not match the exercise type, proceed with marking anyway
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                <button
                  type="button"
                  onClick={handleReplaceMismatchedFile}
                  disabled={isSubmitting}
                  className="glass-btn-secondary !py-2 !text-xs"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Replace Uploaded File
                </button>

                {confirmWritingMismatch && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      const actionBlock =
                        lastSubmitBlockRef.current ??
                        filteredTemplateSchema.blocks.find((b) => b.type === 'action_button');
                      if (actionBlock) {
                        void onTriggerAction({ block: actionBlock });
                      }
                    }}
                    className="glass-btn-primary !py-2 !text-xs"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Submitting for Marking...
                      </>
                    ) : (
                      <>
                        <Send className="h-3.5 w-3.5" />
                        Proceed with Marking Anyway
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Error Banner */}
      {submitError && (
        <div
          role="alert"
          className={`mb-6 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm backdrop-blur-xl shadow-glass ${
            submitError.isQuota
              ? 'border-amber-300/80 bg-amber-50/85 text-amber-900'
              : 'border-rose-200/80 bg-rose-50/85 text-rose-800'
          }`}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-semibold">
              {submitError.isQuota ? 'AI Provider Quota Exceeded' : 'Submission Error'}
            </p>
            <p className="mt-0.5">{submitError.message}</p>
          </div>
        </div>
      )}

      {/* Interactive Exam Mark & Completion Summary Banner */}
      {isComprehensionExercise && interactiveState && (
        <section
          aria-label="Interactive assessment summary"
          className="glass-panel-strong mb-6 border border-zinc-300/90 p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-zinc-900 text-white shadow-sm">
                <Award className="h-6 w-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Exam Mark
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      interactiveState.stage === 'finished'
                        ? 'border border-emerald-300 bg-emerald-50 text-emerald-800'
                        : 'border border-amber-300 bg-amber-50 text-amber-900'
                    }`}
                  >
                    {interactiveState.stage === 'finished'
                      ? 'Report Finalized'
                      : 'Guided Inference Correction'}
                  </span>
                </div>
                <div className="mt-0.5 text-2xl font-extrabold tracking-tight text-zinc-950">
                  {interactiveState.examMark} / {interactiveState.totalMarks}{' '}
                  <span className="text-base font-semibold text-zinc-500">
                    ({Math.round(interactiveState.percentage)}%)
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {interactiveState.stage === 'correcting' ? (
                <button
                  type="button"
                  disabled={isFinishingInteractive}
                  onClick={() => void handleFinishInteractive()}
                  className="glass-btn-primary"
                >
                  {isFinishingInteractive ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Generating Report...
                    </>
                  ) : (
                    <>
                      <FileCheck2 className="h-4 w-4" />
                      Finish and Generate Report
                    </>
                  )}
                </button>
              ) : (
                <>
                  {interactivePdfEnabled && (
                    <button
                      type="button"
                      onClick={handleDownloadInteractivePdf}
                      className="glass-btn-primary"
                    >
                      <Download className="h-4 w-4" />
                      Download PDF Report
                    </button>
                  )}
                  {interactiveState.reportId && (
                    <Link
                      href={`/reports/${encodeURIComponent(interactiveState.reportId)}`}
                      className="glass-btn-secondary"
                    >
                      <span>View Saved Report</span>
                      <ExternalLink className="h-4 w-4" />
                    </Link>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Section Scores & Open Inference Progress */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-900/[0.06] pt-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {Object.entries(interactiveState.sectionScores).map(([key, sec]) => (
                <span key={key} className="glass-pill max-w-full !whitespace-normal text-left">
                  <strong>{sec.title}:</strong> {sec.earned} / {sec.max}
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-zinc-600">
              {interactiveState.correctedCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 font-semibold text-sky-900">
                  <Sparkles className="h-3 w-3" />
                  {interactiveState.correctedCount} corrected
                </span>
              )}
              {interactiveState.stage === 'correcting' && (
                <span className="font-medium">
                  {interactiveState.openInferenceCount > 0
                    ? `${interactiveState.openInferenceCount} open inference ${
                        interactiveState.openInferenceCount === 1 ? 'question' : 'questions'
                      } remaining — revise below or finish now.`
                    : 'All inference questions completed. Click "Finish and Generate Report" to save.'}
                </span>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Dynamic Lego Template (legacy identity inputs suppressed; protected when integrity enabled) */}
      <div
        onCopy={(e) => {
          if (!isIntegrityActive) return;
          e.preventDefault();
          recordIntegrityEvent(
            'copy_blocked',
            'Copy blocked inside assessment form',
            'Copying is disabled while Exam Integrity Protection is active.'
          );
        }}
        onPaste={(e) => {
          if (!isIntegrityActive) return;
          e.preventDefault();
          recordIntegrityEvent(
            'paste_blocked',
            'Paste blocked inside assessment form',
            'Pasting is disabled while Exam Integrity Protection is active.'
          );
        }}
        onCut={(e) => {
          if (!isIntegrityActive) return;
          e.preventDefault();
          recordIntegrityEvent(
            'cut_blocked',
            'Cut blocked inside assessment form',
            'Cutting text is disabled while Exam Integrity Protection is active.'
          );
        }}
        onContextMenu={(e) => {
          if (!isIntegrityActive) return;
          e.preventDefault();
          recordIntegrityEvent(
            'right_click_blocked',
            'Context menu blocked inside assessment form',
            'Right-click menu is disabled while Exam Integrity Protection is active.'
          );
        }}
      >
        <TemplateRenderer template={filteredTemplateSchema} ctx={ctx} />
      </div>

      {/* Sticky Bottom Interactive Submit Bar (legacy fallback if no action_button block) */}
      {isComprehensionExercise && !interactiveState && !hasActionButtonBlock && (
        <div className="sticky bottom-4 z-30 mt-6">
          <div className="glass-panel-strong border border-zinc-300/90 px-4 py-3.5 shadow-glass-lg sm:px-5">
            {confirmInteractiveSubmit ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs font-medium leading-relaxed text-zinc-800 sm:text-sm">
                  Submit your answers now? Your first answers lock your{' '}
                  <strong>Exam Mark</strong>. You can then retry open Inference questions with
                  guided feedback.
                </p>
                <div className="flex flex-wrap shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleInteractiveSubmit()}
                    className="glass-btn-primary !py-2 !text-xs"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Marking...
                      </>
                    ) : (
                      'Confirm & Mark Answers'
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setConfirmInteractiveSubmit(false)}
                    className="glass-btn-secondary !py-2 !text-xs"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-0.5">
                  <div className="text-sm font-medium text-zinc-900">
                    Answered:{' '}
                    <strong>
                      {interactiveProgress.done} of {interactiveProgress.total}
                    </strong>{' '}
                    answer spaces
                  </div>
                  {interactiveProgress.missingNums.length > 0 && (
                    <div className="text-xs text-zinc-500">
                      Still to answer: {interactiveProgress.missingNums.join(', ')}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={
                    isSubmitting ||
                    interactiveProgress.total === 0 ||
                    interactiveProgress.missingNums.length > 0
                  }
                  onClick={() => setConfirmInteractiveSubmit(true)}
                  className="glass-btn-primary w-full sm:w-auto"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Marking Answers...
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      Submit Answers for Marking
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </PageEntrance>
  );
}
