'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  comparePaperSessionToMarkScheme,
  parsePaperSession,
  type CustomMarkSchemeSummary,
  type PaperGraderAssignedInstructor,
  type PaperGraderSkillVisibility,
  type ReadingMarkSchemeView,
  type UniversalPaperSkill,
  type UniversalPromptExerciseView
} from '@edumenai/shared';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Building2,
  CheckCircle2,
  Coins,
  EyeOff,
  FileCheck2,
  FileText,
  FileUp,
  GraduationCap,
  Headphones,
  Loader2,
  Lock,
  LogIn,
  MessageSquare,
  Pencil,
  PenTool,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X
} from 'lucide-react';
import { ApiError } from '../../lib/api';
import {
  extractCustomMarkSchemePdf,
  fetchPaperGraderConfig,
  preflightUniversalPaper,
  submitUniversalPaper,
  type PaperPreflightResult
} from '../../lib/paper-grader-api';
import { useAuth } from '../auth/AuthProvider';
import { PageEntrance } from '../ui/MotionPrimitives';

interface PaperGraderRunnerProps {
  skill: UniversalPaperSkill;
}

type MarkSchemeMode = 'library' | 'custom';

const MAX_PDF_BYTES = 20 * 1024 * 1024;

const PROGRESS_STAGES = [
  'Uploading & slicing PDF into clean page batches...',
  'Running selective handwriting OCR (skipping blank sheets & unselected exercises)...',
  'Grading selected exercises in parallel against Oxford AQA rubric...',
  'Compiling 3-zone Marked PDF annotations & finalizing report...'
];

function isListeningMarkScheme(ms: ReadingMarkSchemeView): boolean {
  const code = (ms.paperCode || '').toUpperCase();
  const title = (ms.title || '').toUpperCase();
  if (code.includes('9280/L') || code.includes('9280L') || title.includes('LISTENING')) {
    return true;
  }
  return Array.isArray(ms.sections) && ms.sections.some((s) => /^task\d+/i.test(s.exerciseCode));
}

function areStringArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((val, idx) => val === b[idx]);
}

export function PaperGraderRunner({ skill }: PaperGraderRunnerProps): React.ReactElement {
  const router = useRouter();
  const {
    user,
    approvedInstructors,
    isLoading: authLoading,
    isLowCredit,
    lowCreditThreshold,
    refreshAuth
  } = useAuth();

  const [visibility, setVisibility] = useState<PaperGraderSkillVisibility | null>(null);
  const [effectiveIntegrityEnabled, setEffectiveIntegrityEnabled] = useState<boolean>(false);
  const [isHiddenForStudent, setIsHiddenForStudent] = useState<boolean>(false);
  const [selectedInstructorIds, setSelectedInstructorIds] = useState<string[] | null>(null);

  const assignedInstructorMap = useMemo(() => {
    const map = new Map<string, PaperGraderAssignedInstructor>();
    for (const item of visibility?.assignedByInstructors ?? []) {
      map.set(item.instructorId, item);
    }
    return map;
  }, [visibility?.assignedByInstructors]);

  const eligibleInstructors = useMemo(() => {
    const hiddenSet = new Set(visibility?.hiddenByInstructorIds ?? []);
    return approvedInstructors.filter(
      (inst) => !hiddenSet.has(inst.id) || assignedInstructorMap.has(inst.id)
    );
  }, [approvedInstructors, assignedInstructorMap, visibility?.hiddenByInstructorIds]);

  const resolvedInstructorIds = useMemo(() => {
    const eligibleSet = new Set(eligibleInstructors.map((inst) => inst.id));
    if (selectedInstructorIds !== null) {
      return selectedInstructorIds.filter((id) => eligibleSet.has(id));
    }
    const assignedEligible = eligibleInstructors
      .filter((inst) => assignedInstructorMap.has(inst.id))
      .map((inst) => inst.id);
    if (assignedEligible.length > 0) {
      return assignedEligible;
    }
    return eligibleInstructors[0]?.id ? [eligibleInstructors[0].id] : [];
  }, [assignedInstructorMap, eligibleInstructors, selectedInstructorIds]);

  const [exercises, setExercises] = useState<UniversalPromptExerciseView[]>([]);
  const [markSchemes, setMarkSchemes] = useState<ReadingMarkSchemeView[]>([]);
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [selectedMarkSchemeId, setSelectedMarkSchemeId] = useState<string>('');

  const [markSchemeMode, setMarkSchemeMode] = useState<MarkSchemeMode>('library');
  const [customMarkSchemePdf, setCustomMarkSchemePdf] = useState<File | null>(null);
  const [customMarkSchemeSummary, setCustomMarkSchemeSummary] =
    useState<CustomMarkSchemeSummary | null>(null);
  const [isExtractingCustomMs, setIsExtractingCustomMs] = useState<boolean>(false);
  const [customMsError, setCustomMsError] = useState<string | null>(null);

  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [isLoadingConfig, setIsLoadingConfig] = useState<boolean>(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const [isCheckingPreflight, setIsCheckingPreflight] = useState<boolean>(false);
  const [preflightResult, setPreflightResult] = useState<PaperPreflightResult | null>(null);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [unreadableConfirmed, setUnreadableConfirmed] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [progressStageIndex, setProgressStageIndex] = useState<number>(0);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const customMsInputRef = useRef<HTMLInputElement | null>(null);
  const preflightSeqRef = useRef<number>(0);
  const customMsSeqRef = useRef<number>(0);
  const submitInFlightRef = useRef<boolean>(false);

  const pdfFileRef = useRef<File | null>(pdfFile);
  pdfFileRef.current = pdfFile;
  const selectedMarkSchemeIdRef = useRef<string>(selectedMarkSchemeId);
  selectedMarkSchemeIdRef.current = selectedMarkSchemeId;
  const markSchemeModeRef = useRef<MarkSchemeMode>(markSchemeMode);
  markSchemeModeRef.current = markSchemeMode;
  const customMsSummaryRef = useRef<CustomMarkSchemeSummary | null>(customMarkSchemeSummary);
  customMsSummaryRef.current = customMarkSchemeSummary;
  const customMsPdfRef = useRef<File | null>(customMarkSchemePdf);
  customMsPdfRef.current = customMarkSchemePdf;
  const lastConfigInstructorKeyRef = useRef<string | undefined>(undefined);

  const filteredMarkSchemes = useMemo(() => {
    if (skill === 'LISTENING') {
      return markSchemes.filter(isListeningMarkScheme);
    }
    if (skill === 'READING') {
      return markSchemes.filter((m) => !isListeningMarkScheme(m));
    }
    return [];
  }, [markSchemes, skill]);

  const runPreflight = useCallback(
    async (params: {
      file: File;
      instructorTargets: string[];
      mode: MarkSchemeMode;
      targetSchemeId: string;
      customToken?: string | null;
      customPdf?: File | null;
    }) => {
      const seq = preflightSeqRef.current + 1;
      preflightSeqRef.current = seq;
      setIsCheckingPreflight(true);
      setPreflightResult(null);
      setPreflightError(null);
      setUnreadableConfirmed(false);

      const hasMsSupport = skill === 'READING' || skill === 'LISTENING';
      const useCustom = hasMsSupport && params.mode === 'custom';

      try {
        const res = await preflightUniversalPaper({
          skill,
          pdfFile: params.file,
          instructorIds: params.instructorTargets,
          instructorId: params.instructorTargets[0] ?? null,
          markSchemeId: hasMsSupport && !useCustom ? params.targetSchemeId || null : null,
          customMarkSchemeToken: useCustom ? params.customToken ?? null : null,
          customMarkSchemePdf: useCustom ? params.customPdf ?? null : null
        });
        if (preflightSeqRef.current !== seq) return;
        setPreflightResult(res);
        if (!useCustom && res.status === 'auto_switched' && res.matchedMarkSchemeId) {
          setSelectedMarkSchemeId(res.matchedMarkSchemeId);
        }
        void refreshAuth();
      } catch (err: unknown) {
        if (preflightSeqRef.current !== seq) return;
        setPreflightError(
          err instanceof Error
            ? err.message
            : 'Unable to verify PDF paper code. Please retry.'
        );
      } finally {
        if (preflightSeqRef.current === seq) {
          setIsCheckingPreflight(false);
        }
      }
    },
    [refreshAuth, skill]
  );

  const resolvedInstructorKey = resolvedInstructorIds.join(',');

  const loadConfig = useCallback(async () => {
    const prevKey = lastConfigInstructorKeyRef.current;
    const instructorChanged = prevKey !== undefined && prevKey !== resolvedInstructorKey;
    lastConfigInstructorKeyRef.current = resolvedInstructorKey;

    setIsLoadingConfig(true);
    setConfigError(null);
    setIsHiddenForStudent(false);
    if (instructorChanged) {
      preflightSeqRef.current += 1;
      setPreflightResult(null);
      setPreflightError(null);
      setUnreadableConfirmed(false);
      setIsCheckingPreflight(false);
    }

    try {
      const cfg = await fetchPaperGraderConfig(skill, resolvedInstructorIds);
      setEffectiveIntegrityEnabled(Boolean(cfg.integrityEnabled));
      if (cfg.visibility) {
        setVisibility(cfg.visibility);
        if (user?.role === 'STUDENT' && !cfg.visibility.effectiveVisible) {
          setIsHiddenForStudent(true);
        }
      }
      const nextExercises = Array.isArray(cfg.exercises) ? cfg.exercises : [];
      const nextMarkSchemes = Array.isArray(cfg.markSchemes) ? cfg.markSchemes : [];
      setExercises(nextExercises);
      setMarkSchemes(nextMarkSchemes);

      // Default select all active exercises on first load if none chosen yet
      setSelectedCodes((prev) => {
        const validSet = new Set(nextExercises.map((e) => e.code));
        const kept = prev.filter((c) => validSet.has(c));
        return kept.length > 0 ? kept : nextExercises.map((e) => e.code);
      });

      let nextSchemeId = selectedMarkSchemeIdRef.current;
      if (skill === 'READING') {
        const readingSchemes = nextMarkSchemes.filter((m) => !isListeningMarkScheme(m));
        nextSchemeId =
          nextSchemeId && readingSchemes.some((m) => m.id === nextSchemeId)
            ? nextSchemeId
            : (readingSchemes[0]?.id ?? '');
        setSelectedMarkSchemeId(nextSchemeId);
      } else if (skill === 'LISTENING') {
        const listeningSchemes = nextMarkSchemes.filter(isListeningMarkScheme);
        nextSchemeId =
          nextSchemeId && listeningSchemes.some((m) => m.id === nextSchemeId)
            ? nextSchemeId
            : (listeningSchemes[0]?.id ?? '');
        setSelectedMarkSchemeId(nextSchemeId);
      }

      if (instructorChanged && pdfFileRef.current) {
        if (
          markSchemeModeRef.current === 'library' ||
          customMsSummaryRef.current !== null
        ) {
          void runPreflight({
            file: pdfFileRef.current,
            instructorTargets: resolvedInstructorIds,
            mode: markSchemeModeRef.current,
            targetSchemeId: nextSchemeId,
            customToken: customMsSummaryRef.current?.customMarkSchemeToken ?? null,
            customPdf: customMsPdfRef.current
          });
        }
      }
    } catch (err: unknown) {
      if (
        err instanceof ApiError &&
        (err.status === 403 || err.code === 'PAPER_GRADER_HIDDEN')
      ) {
        setIsHiddenForStudent(true);
      }
      setConfigError(
        err instanceof Error ? err.message : 'Failed to load Universal Paper configuration.'
      );
    } finally {
      setIsLoadingConfig(false);
    }
  }, [resolvedInstructorIds, resolvedInstructorKey, runPreflight, skill, user?.role]);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (!authLoading && userId) {
      void loadConfig();
    }
  }, [authLoading, userId, loadConfig]);

  useEffect(() => {
    if (!isSubmitting) {
      setProgressStageIndex(0);
      return;
    }
    const timer = window.setInterval(() => {
      setProgressStageIndex((prev) => Math.min(PROGRESS_STAGES.length - 1, prev + 1));
    }, 6500);
    return () => window.clearInterval(timer);
  }, [isSubmitting]);

  const toggleExerciseCode = (code: string): void => {
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const toggleInstructorSelection = (instructorId: string): void => {
    const current = resolvedInstructorIds;
    const next = current.includes(instructorId)
      ? current.filter((id) => id !== instructorId)
      : [...current, instructorId];
    setSelectedInstructorIds(next);
  };

  const selectAllInstructors = (): void => {
    const allIds = eligibleInstructors.map((inst) => inst.id);
    if (!areStringArraysEqual(resolvedInstructorIds, allIds)) {
      setSelectedInstructorIds(allIds);
    }
  };

  const clearInstructorsToSelfStudy = (): void => {
    setSelectedInstructorIds([]);
  };

  const handleMarkSchemeModeChange = (nextMode: MarkSchemeMode): void => {
    if (nextMode === markSchemeMode) return;
    setMarkSchemeMode(nextMode);
    setSubmitError(null);
    setUnreadableConfirmed(false);
    setPreflightError(null);

    if (!pdfFile) return;

    if (nextMode === 'library') {
      void runPreflight({
        file: pdfFile,
        instructorTargets: resolvedInstructorIds,
        mode: 'library',
        targetSchemeId: selectedMarkSchemeId
      });
    } else if (customMarkSchemeSummary) {
      void runPreflight({
        file: pdfFile,
        instructorTargets: resolvedInstructorIds,
        mode: 'custom',
        targetSchemeId: '',
        customToken: customMarkSchemeSummary.customMarkSchemeToken,
        customPdf: customMarkSchemePdf
      });
    } else {
      preflightSeqRef.current += 1;
      setPreflightResult(null);
      setIsCheckingPreflight(false);
    }
  };

  const handlePickedCustomMarkScheme = async (file: File | undefined): Promise<void> => {
    setCustomMsError(null);
    setSubmitError(null);
    if (!file || (skill !== 'READING' && skill !== 'LISTENING')) return;

    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setCustomMsError('Please upload a PDF file (.pdf) for your Mark Scheme.');
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setCustomMsError('Mark Scheme PDF exceeds the 20 MB limit.');
      return;
    }

    const seq = customMsSeqRef.current + 1;
    customMsSeqRef.current = seq;
    setIsExtractingCustomMs(true);
    setCustomMarkSchemePdf(file);
    setCustomMarkSchemeSummary(null);

    try {
      const summary = await extractCustomMarkSchemePdf(skill, file);
      if (customMsSeqRef.current !== seq) return;
      setCustomMarkSchemeSummary(summary);
      if (pdfFileRef.current) {
        void runPreflight({
          file: pdfFileRef.current,
          instructorTargets: resolvedInstructorIds,
          mode: 'custom',
          targetSchemeId: '',
          customToken: summary.customMarkSchemeToken,
          customPdf: file
        });
      }
    } catch (err: unknown) {
      if (customMsSeqRef.current !== seq) return;
      setCustomMarkSchemePdf(null);
      setCustomMarkSchemeSummary(null);
      setCustomMsError(
        err instanceof Error
          ? err.message
          : 'Failed to extract Mark Scheme structure from this PDF.'
      );
    } finally {
      if (customMsSeqRef.current === seq) {
        setIsExtractingCustomMs(false);
      }
    }
  };

  const clearCustomMarkScheme = (): void => {
    customMsSeqRef.current += 1;
    setCustomMarkSchemePdf(null);
    setCustomMarkSchemeSummary(null);
    setCustomMsError(null);
    setIsExtractingCustomMs(false);
    setUnreadableConfirmed(false);
    if (customMsInputRef.current) {
      customMsInputRef.current.value = '';
    }
    if (markSchemeMode === 'custom') {
      preflightSeqRef.current += 1;
      setPreflightResult(null);
      setPreflightError(null);
      setIsCheckingPreflight(false);
    }
  };

  const handlePickedFile = (file: File | undefined): void => {
    setSubmitError(null);
    if (!file || isLoadingConfig) return;
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setSubmitError('Please upload a PDF file (.pdf). Other file types are not supported here.');
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setSubmitError('PDF file exceeds the 20 MB limit. Please compress or trim blank pages.');
      return;
    }
    setPdfFile(file);
    void runPreflight({
      file,
      instructorTargets: resolvedInstructorIds,
      mode: markSchemeMode,
      targetSchemeId: selectedMarkSchemeId,
      customToken: customMarkSchemeSummary?.customMarkSchemeToken ?? null,
      customPdf: customMarkSchemePdf
    });
  };

  const effectivePreflight = useMemo<PaperPreflightResult | null>(() => {
    if (!preflightResult) return null;
    if (skill === 'WRITING') return preflightResult;
    if (preflightResult.status === 'wrong_skill') {
      return preflightResult;
    }

    if (markSchemeMode === 'custom') {
      if (!customMarkSchemeSummary) {
        return null;
      }
      if (preflightResult.status === 'unreadable') {
        return preflightResult;
      }
      const detected = preflightResult.detectedPaperCode;
      if (!detected) {
        return {
          ...preflightResult,
          status: 'unreadable',
          requiresConfirmation: true,
          message:
            'Could not read the exam session code from pages 1–2. Confirm below that this PDF matches your uploaded custom Mark Scheme to proceed.'
        };
      }

      const matchResult = comparePaperSessionToMarkScheme(detected, {
        paperCode: customMarkSchemeSummary.paperCode,
        examSession: customMarkSchemeSummary.examSession,
        title: customMarkSchemeSummary.title
      });

      if (matchResult === 'exact_match' || matchResult === 'month_only_match') {
        return {
          ...preflightResult,
          status: 'matched',
          matchedMarkSchemeId: `custom:${customMarkSchemeSummary.customMarkSchemeToken}`,
          matchedMarkSchemeTitle: customMarkSchemeSummary.title,
          matchedMarkSchemePaperCode: customMarkSchemeSummary.paperCode,
          requiresConfirmation: false,
          message: `Paper code ${detected} matches custom Mark Scheme "${customMarkSchemeSummary.title}" (${customMarkSchemeSummary.paperCode}).`
        };
      }

      return {
        ...preflightResult,
        status: 'unreadable',
        matchedMarkSchemeId: `custom:${customMarkSchemeSummary.customMarkSchemeToken}`,
        matchedMarkSchemeTitle: customMarkSchemeSummary.title,
        matchedMarkSchemePaperCode: customMarkSchemeSummary.paperCode,
        requiresConfirmation: true,
        message:
          matchResult === 'mismatch'
            ? `Detected paper (${detected}) differs from your custom Mark Scheme "${customMarkSchemeSummary.title}" (${customMarkSchemeSummary.paperCode}). Confirm below only if you are sure they belong together.`
            : 'Could not verify the exam session against your uploaded custom Mark Scheme. Confirm below that this PDF matches your Mark Scheme to proceed.'
      };
    }

    if (filteredMarkSchemes.length === 0) {
      return {
        ...preflightResult,
        status: 'no_mark_schemes',
        matchedMarkSchemeId: null,
        matchedMarkSchemeTitle: null,
        matchedMarkSchemePaperCode: null
      };
    }

    const detected = preflightResult.detectedPaperCode;
    const currentScheme = filteredMarkSchemes.find((m) => m.id === selectedMarkSchemeId) ?? null;

    if (!detected) {
      return {
        ...preflightResult,
        status: 'unreadable',
        requiresConfirmation: true,
        message:
          'Could not read the exam session code from pages 1–2 (cover sheet or footer may be cropped/unclear). Confirm below that this PDF matches your selected Mark Scheme to proceed.'
      };
    }

    if (!currentScheme) {
      return {
        ...preflightResult,
        status: 'mismatch_no_scheme',
        matchedMarkSchemeId: null,
        matchedMarkSchemeTitle: null,
        matchedMarkSchemePaperCode: null,
        message: `No Mark Scheme is selected for detected paper ${detected}.`
      };
    }

    const matchResult = comparePaperSessionToMarkScheme(detected, currentScheme);

    if (matchResult === 'exact_match') {
      if (
        preflightResult.status === 'auto_switched' &&
        preflightResult.matchedMarkSchemeId === currentScheme.id
      ) {
        return preflightResult;
      }
      return {
        ...preflightResult,
        status: 'matched',
        matchedMarkSchemeId: currentScheme.id,
        matchedMarkSchemeTitle: currentScheme.title,
        matchedMarkSchemePaperCode: currentScheme.paperCode,
        requiresConfirmation: false,
        message: `Paper code ${detected} matches "${currentScheme.title}" (${currentScheme.paperCode}).`
      };
    }

    if (matchResult === 'month_only_match') {
      const parsedDet = parsePaperSession(detected);
      const detMonth = parsedDet && 'month' in parsedDet ? parsedDet.month : null;
      const monthMatches = filteredMarkSchemes.filter((m) => {
        const res = comparePaperSessionToMarkScheme(detected, m);
        return res === 'exact_match' || res === 'month_only_match';
      });

      if (monthMatches.length === 1) {
        return {
          ...preflightResult,
          status: 'matched',
          matchedMarkSchemeId: currentScheme.id,
          matchedMarkSchemeTitle: currentScheme.title,
          matchedMarkSchemePaperCode: currentScheme.paperCode,
          requiresConfirmation: false,
          message: `Matched month${detMonth ? ` "${detMonth}"` : ''} on PDF (${detected}) to "${currentScheme.title}" (${currentScheme.paperCode}).`
        };
      }

      return {
        ...preflightResult,
        status: 'unreadable',
        matchedMarkSchemeId: currentScheme.id,
        matchedMarkSchemeTitle: currentScheme.title,
        matchedMarkSchemePaperCode: currentScheme.paperCode,
        requiresConfirmation: true,
        message: `PDF shows month${detMonth ? ` "${detMonth}"` : ''} (${detected}) without a clear year, and ${monthMatches.length} Mark Schemes share that month. Confirm below that "${currentScheme.title}" (${currentScheme.paperCode}) is the right Mark Scheme.`
      };
    }

    if (matchResult === 'unreadable') {
      return {
        ...preflightResult,
        status: 'unreadable',
        requiresConfirmation: true,
        message:
          'Could not verify the exam session against the selected Mark Scheme. Confirm below that this PDF matches your selected Mark Scheme to proceed.'
      };
    }

    return {
      ...preflightResult,
      status: 'mismatch_no_scheme',
      matchedMarkSchemeId: null,
      matchedMarkSchemeTitle: null,
      matchedMarkSchemePaperCode: null,
      requiresConfirmation: false,
      message: `Selected Mark Scheme "${currentScheme.title}" (${currentScheme.paperCode}) does not match detected paper ${detected}. Please switch back to a matching Mark Scheme before grading.`
    };
  }, [
    customMarkSchemeSummary,
    filteredMarkSchemes,
    markSchemeMode,
    preflightResult,
    selectedMarkSchemeId,
    skill
  ]);

  const isPreflightBlocking =
    !effectivePreflight ||
    effectivePreflight.status === 'mismatch_no_scheme' ||
    effectivePreflight.status === 'wrong_skill' ||
    effectivePreflight.status === 'no_mark_schemes' ||
    (effectivePreflight.status === 'unreadable' && !unreadableConfirmed);

  const selectedMarksTotal = useMemo(() => {
    const selectedSet = new Set(selectedCodes);
    return exercises
      .filter((e) => selectedSet.has(e.code))
      .reduce((sum, e) => sum + e.totalMarks, 0);
  }, [exercises, selectedCodes]);

  const totalPaperMarks = useMemo(() => {
    return exercises.reduce((sum, e) => sum + e.totalMarks, 0);
  }, [exercises]);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (
      submitInFlightRef.current ||
      !pdfFile ||
      selectedCodes.length === 0 ||
      isSubmitting ||
      isCheckingPreflight ||
      isExtractingCustomMs
    ) {
      return;
    }

    const hasMsSupport = skill === 'READING' || skill === 'LISTENING';
    if (hasMsSupport) {
      if (markSchemeMode === 'library' && !selectedMarkSchemeId) {
        setSubmitError(
          `Please select a matching ${skill === 'LISTENING' ? 'Listening (9280/L)' : 'Reading (9280/R)'} Mark Scheme first before grading.`
        );
        return;
      }
      if (markSchemeMode === 'custom' && !customMarkSchemeSummary) {
        setSubmitError(
          `Please upload a custom ${skill === 'LISTENING' ? 'Listening (9280/L)' : 'Reading (9280/R)'} Mark Scheme PDF first before grading.`
        );
        return;
      }
    }

    if (preflightError || isPreflightBlocking) {
      setSubmitError(
        preflightError ||
          effectivePreflight?.message ||
          'Please resolve the PDF verification issue before grading.'
      );
      return;
    }

    submitInFlightRef.current = true;
    setSubmitError(null);
    setIsSubmitting(true);
    setProgressStageIndex(0);

    try {
      const useCustom = hasMsSupport && markSchemeMode === 'custom';
      const result = await submitUniversalPaper({
        skill,
        selectedExerciseCodes: selectedCodes,
        pdfFile,
        instructorIds: resolvedInstructorIds,
        instructorId: resolvedInstructorIds[0] ?? null,
        markSchemeId: hasMsSupport && !useCustom ? selectedMarkSchemeId || null : null,
        customMarkSchemeToken: useCustom
          ? customMarkSchemeSummary?.customMarkSchemeToken ?? null
          : null,
        customMarkSchemePdf: useCustom ? customMarkSchemePdf : null,
        confirmUnreadablePaperCode:
          effectivePreflight?.status === 'unreadable' && unreadableConfirmed
      });
      void refreshAuth();
      router.push(`/reports/${encodeURIComponent(result.reportId)}`);
    } catch (err: unknown) {
      submitInFlightRef.current = false;
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Full-Paper grading failed. Please verify the PDF and try again.'
      );
      setIsSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <div className="glass-panel-strong flex items-center gap-3 p-6">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
          <span className="text-sm font-medium text-zinc-700">Verifying your session...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    const nextPath = `/exercises/paper-grader/${skill.toLowerCase()}`;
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
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-navy text-white shadow-lg">
            <Lock className="h-6 w-6" />
          </div>
          <div className="mt-4 flex justify-center">
            <span className="glass-pill">Account Required</span>
          </div>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-zinc-950">
            Sign In to Grade Your Exam Paper
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-zinc-600">
            Your student profile automatically links your name, Telegram delivery, instructor target,
            and Marked PDF history.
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
      </PageEntrance>
    );
  }

  const isStaff = user.role === 'ADMIN' || user.role === 'INSTRUCTOR';

  if (
    isHiddenForStudent ||
    (!isStaff && visibility && !visibility.effectiveVisible)
  ) {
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

        <div className="glass-panel-strong p-8 text-center sm:p-10">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-navy text-white shadow-lg">
            <EyeOff className="h-6 w-6 text-brand-goldLight" />
          </div>
          <div className="mt-4 flex justify-center">
            <span className="glass-pill">Unavailable</span>
          </div>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-brand-navy">
            Paper Grader Currently Unavailable
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-zinc-600">
            This Full-Paper Grader is currently hidden by your administrator or instructor. You can
            still practice any published exercises in your Exercises Hub.
          </p>
          <div className="mt-6 flex justify-center">
            <Link href="/exercises" className="glass-btn-primary">
              <ArrowLeft className="h-4 w-4" />
              Back to Exercises
            </Link>
          </div>
        </div>
      </PageEntrance>
    );
  }

  const isWriting = skill === 'WRITING';
  const isListening = skill === 'LISTENING';
  const hasMarkSchemeSupport = skill === 'READING' || skill === 'LISTENING';
  const hasMissingProfileInfo =
    !user.name?.trim() || !user.school?.trim() || !user.className?.trim() || !user.telegramId?.trim();
  const hasRequiredMarkScheme =
    !hasMarkSchemeSupport ||
    (markSchemeMode === 'library'
      ? Boolean(selectedMarkSchemeId)
      : Boolean(customMarkSchemeSummary));

  return (
    <PageEntrance className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/exercises"
          className="glass-btn-secondary !rounded-full !px-3.5 !py-1.5 text-xs"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Exercises
        </Link>

        <span className="glass-pill inline-flex items-center gap-1.5 text-xs font-bold">
          <Coins className="h-3.5 w-3.5 text-amber-600" />
          Balance: {user.creditBalance} credits
        </span>
      </div>

      {/* Staff Preview Banner when hidden */}
      {isStaff && visibility?.hiddenReason && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50/95 px-4 py-3 text-xs text-amber-950 shadow-sm">
          <div className="flex items-start gap-2.5">
            <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-bold">Hidden from Students (Staff Preview)</p>
              <p className="mt-0.5 text-amber-900">
                {visibility.hiddenReason === 'ADMIN_HIDDEN'
                  ? 'This Full-Paper Grader is currently hidden globally by Admin. Only admins and instructors can preview and test it.'
                  : 'You have hidden this Full-Paper Grader from your general student roster. Only explicitly assigned students (and staff) can access it.'}
              </p>
            </div>
          </div>
          <Link
            href={user.role === 'ADMIN' ? '/admin/universal-prompts' : '/instructor/paper-grader'}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-400 bg-white px-3 py-1.5 text-xs font-bold text-brand-navy transition hover:bg-amber-100/70"
          >
            <Settings className="h-3.5 w-3.5" />
            Manage Visibility
          </Link>
        </div>
      )}

      {/* Hero Header */}
      <div className="glass-panel-strong relative mb-6 overflow-hidden p-6 sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-gradient-to-br from-white via-emerald-100/60 to-transparent blur-2xl"
        />
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-navy px-3 py-1 text-xs font-bold uppercase tracking-wider text-white">
              {isWriting ? (
                <PenTool className="h-3.5 w-3.5" />
              ) : isListening ? (
                <Headphones className="h-3.5 w-3.5" />
              ) : (
                <BookOpen className="h-3.5 w-3.5" />
              )}
              {skill} FULL PAPER
            </span>
            <span className="glass-pill text-xs font-semibold">
              {isWriting
                ? 'Oxford AQA 9280/W'
                : isListening
                  ? 'Oxford AQA 9280/L · 40 Marks'
                  : 'Oxford AQA 9280/R'}
            </span>
          </div>

          {isWriting && effectiveIntegrityEnabled && (
            <span className="glass-pill text-xs">
              <ShieldCheck className="h-3.5 w-3.5 text-zinc-600" />
              Staff Academic Integrity Active
            </span>
          )}
        </div>

        <h1 className="relative mt-4 text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-3xl">
          {isWriting
            ? 'Universal Writing Exam Paper PDF Grader'
            : isListening
              ? 'Universal Listening Exam Paper PDF Grader'
              : 'Universal Reading Exam Paper PDF Grader'}
        </h1>
        <p className="relative mt-2 text-sm leading-relaxed text-zinc-600 sm:text-base">
          {isWriting
            ? 'Upload one handwritten Writing paper PDF and choose only the exercises you completed. Our two-stage AI OCR + Examiner pipeline grades only your selected exercises and generates a 3-zone Marked PDF.'
            : isListening
              ? 'Choose completed tasks (Tasks 1–5 · 40 marks), pair with a matching 9280/L Mark Scheme or upload a one-time Mark Scheme PDF, and get a 3-zone Marked PDF.'
              : 'Choose completed sections, pair with a matching 9280/R Mark Scheme or upload a one-time Mark Scheme PDF, and get question-by-question marks with a 3-zone Marked PDF.'}
        </p>
      </div>

      {/* Student Identity Card (consistent with ExerciseRunner) */}
      <section className="glass-panel mb-6 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900/[0.06] pb-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-navy text-white shadow-sm">
              <UserCheck className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold tracking-tight text-zinc-950">
                Student Identity Card
              </h2>
              <p className="text-xs text-zinc-500">
                Marked PDF &amp; results are auto-dispatched to your student, parent &amp; selected
                instructor channels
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

        {/* Multi-Instructor Selection */}
        <div className="mt-4 space-y-2.5 border-t border-zinc-900/[0.06] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-700">
              <Users className="h-4 w-4 text-brand-navy" />
              <span>Submission Targets (Instructors)</span>
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-semibold text-zinc-600">
                {resolvedInstructorIds.length === 0
                  ? 'Self-Study'
                  : `${resolvedInstructorIds.length} selected`}
              </span>
            </div>

            {eligibleInstructors.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {eligibleInstructors.length > 1 && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={selectAllInstructors}
                    className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
                  >
                    Select All
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={clearInstructorsToSelfStudy}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                    resolvedInstructorIds.length === 0
                      ? 'border-brand-navy bg-brand-navy text-white'
                      : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100'
                  }`}
                >
                  Self-Study (0 Instructors)
                </button>
              </div>
            )}
          </div>

          {eligibleInstructors.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white/70 px-3.5 py-2.5 text-xs text-zinc-600">
              <span className="font-semibold text-zinc-800">Mode: Self-Study (Independent)</span>
              <span className="text-[11px] text-zinc-500">
                Reports will be sent to your student &amp; parent channels only.
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {eligibleInstructors.map((inst) => {
                const isSelected = resolvedInstructorIds.includes(inst.id);
                const assignment = assignedInstructorMap.get(inst.id);
                return (
                  <button
                    key={inst.id}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => toggleInstructorSelection(inst.id)}
                    title={assignment?.note ? `Assigned note: ${assignment.note}` : undefined}
                    className={`inline-flex items-center gap-2 rounded-2xl border px-3.5 py-2 text-left text-xs font-semibold transition disabled:opacity-50 ${
                      isSelected
                        ? 'border-brand-navy bg-brand-navy text-white shadow-sm'
                        : assignment
                          ? 'border-brand-gold/60 bg-brand-gold/10 text-brand-navy hover:bg-brand-gold/20'
                          : 'border-zinc-200 bg-white/85 text-zinc-800 hover:border-zinc-400 hover:bg-white'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        isSelected
                          ? 'border-emerald-400 bg-emerald-500 text-white'
                          : 'border-zinc-300 bg-white'
                      }`}
                    >
                      {isSelected && <CheckCircle2 className="h-3 w-3" />}
                    </span>
                    <span>
                      {inst.name || 'Instructor'}
                      {inst.school ? ` (${inst.school})` : ''}
                    </span>
                    {assignment && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          isSelected
                            ? 'bg-brand-gold text-brand-navy'
                            : 'border border-brand-gold/40 bg-brand-gold/20 text-brand-navy'
                        }`}
                      >
                        Assigned
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {isLowCredit && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-300/80 bg-amber-50/85 px-4 py-3 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                <strong>Low Credit Balance:</strong> {user.creditBalance} credit
                {user.creditBalance === 1 ? '' : 's'} left (warning threshold: {lowCreditThreshold}).
              </span>
            </div>
            <Link
              href="/profile"
              className="rounded-lg border border-amber-300 bg-white/80 px-2.5 py-1 font-semibold text-amber-950 hover:bg-white"
            >
              View Credits
            </Link>
          </div>
        )}
      </section>

      {configError && (
        <div className="mb-6 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{configError}</span>
        </div>
      )}

      {submitError && (
        <div className="mb-6 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{submitError}</span>
        </div>
      )}

      {/* Main Submission Form */}
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
        {/* STEP 1: Exercise Multi-Select Cost Control (Always Step 1!) */}
        <section className="glass-panel p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-zinc-950">
                <Sparkles className="h-4 w-4 text-emerald-600" />
                Step 1 · Choose Completed {isListening ? 'Tasks' : 'Exercises'} inside Your PDF
              </h2>
              <p className="mt-0.5 text-xs text-zinc-600">
                Only selected {isListening ? "tasks'" : "exercises'"} prompts run during OCR and
                grading — saving AI tokens &amp; credits.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isSubmitting || exercises.length === 0}
                onClick={() => setSelectedCodes(exercises.map((ex) => ex.code))}
                className="rounded-full border border-zinc-900/10 bg-white px-3 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
              >
                Select All
              </button>
              <button
                type="button"
                disabled={isSubmitting || selectedCodes.length === 0}
                onClick={() => setSelectedCodes([])}
                className="rounded-full border border-zinc-900/10 bg-white px-3 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
              >
                Clear
              </button>
            </div>
          </div>

          {isLoadingConfig ? (
            <div className="flex items-center justify-center py-10 text-xs text-zinc-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading exercises...
            </div>
          ) : exercises.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-300 py-8 text-center text-xs text-zinc-500">
              No active exercises configured for {skill} yet.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {exercises.map((ex) => {
                const checked = selectedCodes.includes(ex.code);
                return (
                  <button
                    key={ex.id}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => toggleExerciseCode(ex.code)}
                    className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition ${
                      checked
                        ? 'border-brand-navy bg-brand-navy text-white shadow-sm'
                        : 'border-zinc-900/10 bg-white/80 text-zinc-900 hover:border-zinc-900/30 hover:bg-white'
                    }`}
                  >
                    <div
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                        checked
                          ? 'border-emerald-400 bg-emerald-500 text-white'
                          : 'border-zinc-300 bg-white'
                      }`}
                    >
                      {checked && <CheckCircle2 className="h-3.5 w-3.5" />}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold">{ex.title}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
                            checked ? 'bg-white/15 text-white' : 'bg-zinc-100 text-zinc-700'
                          }`}
                        >
                          {ex.code} · {ex.totalMarks}m
                        </span>
                      </div>

                      {ex.subtitle && (
                        <p
                          className={`mt-1 text-xs ${
                            checked ? 'text-zinc-300' : 'text-zinc-500'
                          }`}
                        >
                          {ex.subtitle}
                        </p>
                      )}

                      {ex.questionRange && (
                        <span
                          className={`mt-1.5 inline-block text-[11px] font-medium ${
                            checked ? 'text-emerald-300' : 'text-emerald-700'
                          }`}
                        >
                          Covers {ex.questionRange}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-900/[0.06] bg-white/75 px-4 py-2.5 text-xs">
            <span className="font-semibold text-zinc-800">
              Selected: <strong>{selectedCodes.length}</strong> of {exercises.length} exercises (
              <strong>{selectedMarksTotal}</strong> / {totalPaperMarks} marks)
            </span>
            {selectedCodes.length < exercises.length && selectedCodes.length > 0 && (
              <span className="font-semibold text-emerald-700">
                Token-Saver Active: Unselected exercises will be skipped
              </span>
            )}
          </div>
        </section>

        {/* STEP 2 (Reading / Listening only): Mark Scheme Library OR Custom One-Time Upload */}
        {hasMarkSchemeSupport && (
          <section className="glass-panel p-5 sm:p-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-zinc-950">
                  <FileCheck2 className="h-4 w-4 text-emerald-700" />
                  Step 2 · {isListening ? 'Listening' : 'Reading'} Mark Scheme
                </h2>
                <p className="mt-0.5 text-xs text-zinc-600">
                  {isListening
                    ? 'Select an official/instructor 9280/L Mark Scheme or upload your own Mark Scheme PDF for one-time grading.'
                    : 'Select an official/instructor 9280/R Mark Scheme or upload your own Mark Scheme PDF for one-time grading.'}
                </p>
              </div>
              <span className="glass-pill text-[11px] font-semibold">
                {markSchemeMode === 'library'
                  ? `${filteredMarkSchemes.length} in Library`
                  : 'One-Time Custom PDF'}
              </span>
            </div>

            {/* Segmented Mode Toggle */}
            <div className="mb-4 inline-flex w-full flex-wrap gap-1 rounded-2xl border border-zinc-900/10 bg-white/80 p-1 sm:w-auto sm:rounded-full">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleMarkSchemeModeChange('library')}
                className={`flex-1 rounded-xl px-4 py-1.5 text-xs font-semibold transition sm:flex-initial sm:rounded-full ${
                  markSchemeMode === 'library'
                    ? 'bg-brand-navy text-white shadow-sm'
                    : 'text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                Select from Library
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleMarkSchemeModeChange('custom')}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold transition sm:flex-initial sm:rounded-full ${
                  markSchemeMode === 'custom'
                    ? 'bg-brand-navy text-white shadow-sm'
                    : 'text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Custom Mark Scheme PDF (One-Time)
              </button>
            </div>

            {markSchemeMode === 'library' ? (
              <>
                {filteredMarkSchemes.length === 0 && !isLoadingConfig ? (
                  <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs font-medium text-amber-900">
                    <p>
                      No {isListening ? 'Listening (9280/L)' : 'Reading (9280/R)'} Mark Scheme is
                      published yet for your selected instructor targets.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleMarkSchemeModeChange('custom')}
                      className="inline-flex items-center gap-1.5 rounded-full border border-brand-navy/25 bg-white px-3 py-1.5 text-xs font-bold text-brand-navy transition hover:bg-brand-navy hover:text-white"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Or upload a custom Mark Scheme PDF
                    </button>
                  </div>
                ) : (
                  <select
                    value={selectedMarkSchemeId}
                    onChange={(e) => setSelectedMarkSchemeId(e.target.value)}
                    disabled={isLoadingConfig || isSubmitting}
                    className="w-full rounded-2xl border border-zinc-900/15 bg-white/90 px-4 py-3 text-sm font-semibold text-zinc-950 outline-none focus:border-brand-gold"
                  >
                    {filteredMarkSchemes.map((ms) => (
                      <option key={ms.id} value={ms.id}>
                        {ms.title} ({ms.paperCode} · {ms.totalMarks} marks)
                        {ms.ownerId ? ' · Instructor Scheme' : ' · Official'}
                      </option>
                    ))}
                  </select>
                )}

                <p className="mt-2 text-[11px] text-zinc-500">
                  {isListening
                    ? 'Listening PDFs do not contain the audio transcript, so a matching 9280/L Mark Scheme is required. Session mismatches are blocked upon upload before full grading.'
                    : 'Strict Mark Scheme Guard: When you upload your PDF, pages 1–2 are checked to auto-select or verify the matching 9280/R Mark Scheme. Mismatched or missing schemes are blocked before grading.'}
                </p>
              </>
            ) : (
              <div className="space-y-3">
                <input
                  ref={customMsInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => void handlePickedCustomMarkScheme(e.target.files?.[0])}
                />

                {isExtractingCustomMs ? (
                  <div className="flex items-center gap-3 rounded-2xl border border-brand-navy/15 bg-white/90 px-4 py-4 text-xs text-zinc-700">
                    <Loader2 className="h-5 w-5 shrink-0 animate-spin text-brand-navy" />
                    <div>
                      <p className="font-bold text-brand-navy">
                        Extracting Mark Scheme structure from PDF...
                      </p>
                      <p className="mt-0.5 text-zinc-500">
                        Reading paper code, sections, question marks, and accepted answers (this
                        may take 15–45 seconds).
                      </p>
                    </div>
                  </div>
                ) : customMarkSchemeSummary ? (
                  <div className="rounded-2xl border border-brand-gold/50 bg-white/90 p-4 shadow-sm">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-brand-navy px-2.5 py-0.5 text-[11px] font-bold text-white">
                            <FileCheck2 className="h-3 w-3 text-brand-goldLight" />
                            Custom Mark Scheme Ready
                          </span>
                          <span className="rounded-full border border-brand-gold/40 bg-brand-gold/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-brand-navy">
                            {customMarkSchemeSummary.paperCode}
                          </span>
                          {customMarkSchemeSummary.examSession && (
                            <span className="glass-pill text-[11px]">
                              {customMarkSchemeSummary.examSession}
                            </span>
                          )}
                        </div>
                        <h3 className="text-sm font-bold text-zinc-950">
                          {customMarkSchemeSummary.title}
                        </h3>
                        <p className="text-xs text-zinc-600">
                          <strong>{customMarkSchemeSummary.totalMarks}</strong> total marks ·{' '}
                          <strong>{customMarkSchemeSummary.sectionCount}</strong> sections ·{' '}
                          <strong>{customMarkSchemeSummary.questionCount}</strong> questions
                        </p>
                        <p className="text-[11px] font-medium text-amber-800">
                          One-time use only — not saved to library (answer key stays hidden on
                          server).
                        </p>
                      </div>

                      {!isSubmitting && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => customMsInputRef.current?.click()}
                            className="glass-btn-secondary !rounded-full !px-3 !py-1.5 text-xs"
                          >
                            Replace PDF
                          </button>
                          <button
                            type="button"
                            onClick={clearCustomMarkScheme}
                            className="rounded-full p-1.5 text-zinc-500 hover:bg-rose-100 hover:text-rose-700"
                            title="Remove custom Mark Scheme"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => customMsInputRef.current?.click()}
                    className="flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed border-zinc-300 bg-white/70 px-6 py-7 text-center transition hover:border-brand-navy hover:bg-white disabled:opacity-50"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-navy text-white">
                      <Upload className="h-4 w-4" />
                    </span>
                    <span className="mt-2.5 text-sm font-bold text-zinc-900">
                      Click to upload a {isListening ? '9280/L' : '9280/R'} Mark Scheme PDF
                    </span>
                    <span className="mt-1 text-xs text-zinc-500">
                      PDF up to 20 MB · Extracted temporarily for this grading run only
                    </span>
                  </button>
                )}

                {customMsError && (
                  <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3 text-xs text-rose-900">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    <span>{customMsError}</span>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* STEP 3 (or Step 2 for Writing): PDF Upload Zone */}
        <section className="glass-panel p-5 sm:p-6">
          <div className="mb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-zinc-950">
              <FileUp className="h-4 w-4 text-zinc-800" />
              {hasMarkSchemeSupport ? 'Step 3' : 'Step 2'} · Upload Handwritten Exam PDF
            </h2>
            <p className="mt-0.5 text-xs text-zinc-600">
              Upload one combined PDF (scanned or tablet-annotated, up to 20 MB / 40 pages). Blank
              answer pages are automatically skipped.
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => handlePickedFile(e.target.files?.[0])}
          />

          {pdfFile ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50/75 px-4 py-3.5 sm:px-5 sm:py-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                    <FileText className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold text-zinc-950">{pdfFile.name}</div>
                    <div className="text-xs text-zinc-600">
                      {(pdfFile.size / (1024 * 1024)).toFixed(2)} MB
                      {effectivePreflight?.pageCount ? ` · ${effectivePreflight.pageCount} pages` : ''}
                      {isCheckingPreflight
                        ? ' · Verifying paper...'
                        : effectivePreflight?.status === 'matched' ||
                            effectivePreflight?.status === 'auto_switched'
                          ? ' · Verified'
                          : ''}
                    </div>
                  </div>
                </div>

                {!isSubmitting && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="glass-btn-secondary rounded-full px-3.5 py-1.5 text-xs font-semibold"
                    >
                      Replace PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        preflightSeqRef.current += 1;
                        setPdfFile(null);
                        setPreflightResult(null);
                        setPreflightError(null);
                        setUnreadableConfirmed(false);
                        setIsCheckingPreflight(false);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="rounded-full p-1.5 text-zinc-500 hover:bg-rose-100 hover:text-rose-700"
                      title="Remove file"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Pre-flight Paper Verification Banner */}
              {hasMarkSchemeSupport && markSchemeMode === 'custom' && !customMarkSchemeSummary ? (
                <div className="flex items-center gap-2.5 rounded-2xl border border-amber-300/90 bg-amber-50/90 px-4 py-3 text-xs font-medium text-amber-950">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    Upload your custom Mark Scheme PDF in Step 2 to verify this exam paper before
                    grading.
                  </span>
                </div>
              ) : isCheckingPreflight ? (
                <div className="flex items-center gap-2.5 rounded-2xl border border-zinc-200 bg-zinc-50/90 px-4 py-3 text-xs font-medium text-zinc-700">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-zinc-800" />
                  <span>Verifying PDF paper code &amp; skill against available Mark Schemes...</span>
                </div>
              ) : preflightError ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3 text-xs text-rose-900">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    <span>{preflightError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void runPreflight({
                        file: pdfFile,
                        instructorTargets: resolvedInstructorIds,
                        mode: markSchemeMode,
                        targetSchemeId: selectedMarkSchemeId,
                        customToken: customMarkSchemeSummary?.customMarkSchemeToken ?? null,
                        customPdf: customMarkSchemePdf
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-900 hover:bg-rose-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry Verification
                  </button>
                </div>
              ) : effectivePreflight ? (
                effectivePreflight.status === 'matched' ||
                effectivePreflight.status === 'auto_switched' ? (
                  <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-xs text-emerald-950">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <div className="space-y-0.5">
                      <p className="font-bold">
                        {effectivePreflight.status === 'auto_switched'
                          ? 'Mark Scheme Auto-Matched'
                          : 'Paper Verified'}
                      </p>
                      <p className="text-emerald-900">{effectivePreflight.message}</p>
                    </div>
                  </div>
                ) : effectivePreflight.status === 'unreadable' ? (
                  <div className="space-y-2.5 rounded-2xl border border-amber-300/90 bg-amber-50/90 px-4 py-3 text-xs text-amber-950">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <div className="space-y-0.5">
                        <p className="font-bold">
                          {markSchemeMode === 'custom'
                            ? 'Confirm Custom Mark Scheme Match'
                            : 'Exam Session Code Requires Confirmation'}
                        </p>
                        <p className="text-amber-900">{effectivePreflight.message}</p>
                      </div>
                    </div>
                    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-amber-200 bg-white/80 px-3 py-2 font-semibold text-zinc-900">
                      <input
                        type="checkbox"
                        checked={unreadableConfirmed}
                        onChange={(e) => setUnreadableConfirmed(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-900"
                      />
                      <span>
                        I confirm this PDF matches the{' '}
                        {markSchemeMode === 'custom' ? 'uploaded custom' : 'selected'} Mark Scheme
                        and want to proceed with grading.
                      </span>
                    </label>
                  </div>
                ) : (
                  <div className="space-y-2.5 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3 text-xs text-rose-950">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                      <div className="space-y-0.5">
                        <p className="font-bold">
                          {effectivePreflight.status === 'wrong_skill'
                            ? 'Wrong Exam Skill Paper Detected'
                            : effectivePreflight.status === 'no_mark_schemes'
                              ? 'No Mark Schemes Available'
                              : 'Paper & Mark Scheme Mismatch — Grading Blocked'}
                        </p>
                        <p className="text-rose-900">{effectivePreflight.message}</p>
                      </div>
                    </div>
                    {hasMarkSchemeSupport &&
                      markSchemeMode === 'library' &&
                      (effectivePreflight.status === 'no_mark_schemes' ||
                        effectivePreflight.status === 'mismatch_no_scheme') && (
                        <button
                          type="button"
                          onClick={() => handleMarkSchemeModeChange('custom')}
                          className="inline-flex items-center gap-1.5 rounded-full border border-brand-navy/25 bg-white px-3 py-1.5 text-xs font-bold text-brand-navy transition hover:bg-brand-navy hover:text-white"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Or upload a custom Mark Scheme PDF
                        </button>
                      )}
                  </div>
                )
              ) : null}
            </div>
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!isLoadingConfig) setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (!isLoadingConfig) handlePickedFile(e.dataTransfer.files?.[0]);
              }}
              onClick={() => {
                if (!isLoadingConfig) fileInputRef.current?.click();
              }}
              role="button"
              tabIndex={isLoadingConfig ? -1 : 0}
              aria-disabled={isLoadingConfig}
              onKeyDown={(e) => {
                if (!isLoadingConfig && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
                isLoadingConfig
                  ? 'cursor-not-allowed border-zinc-200 bg-zinc-50/70 opacity-60'
                  : isDragging
                    ? 'cursor-pointer border-brand-navy bg-zinc-100/80'
                    : 'cursor-pointer border-zinc-300 bg-white/60 hover:border-zinc-500 hover:bg-white'
              }`}
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-navy text-white">
                <FileUp className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-bold text-zinc-900">
                Drop your handwritten exam PDF here, or click to browse
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                PDF documents only · Max 20 MB
              </p>
            </div>
          )}
        </section>

        {/* Submit & Progress */}
        {isSubmitting ? (
          <div className="glass-panel-strong space-y-3 rounded-3xl border border-zinc-950/15 p-6">
            <div className="flex items-center gap-3">
              <Loader2 className="h-5 w-5 animate-spin text-zinc-950" />
              <div>
                <div className="text-sm font-bold text-zinc-950">
                  Grading {selectedCodes.length} selected exercise
                  {selectedCodes.length === 1 ? '' : 's'} ({skill})...
                </div>
                <div className="text-xs text-zinc-600">{PROGRESS_STAGES[progressStageIndex]}</div>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2 pt-1">
              {PROGRESS_STAGES.map((stage, idx) => (
                <div key={stage} className="space-y-1">
                  <div
                    className={`h-1.5 rounded-full transition-all duration-500 ${
                      idx <= progressStageIndex ? 'bg-brand-navy' : 'bg-zinc-200'
                    }`}
                  />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-zinc-500">
              Upon completion, your clean Marked PDF &amp; report are generated immediately and
              dispatched via Telegram.
            </p>
            <button
              type="submit"
              disabled={
                !pdfFile ||
                selectedCodes.length === 0 ||
                isLoadingConfig ||
                isCheckingPreflight ||
                isExtractingCustomMs ||
                Boolean(preflightError) ||
                !hasRequiredMarkScheme ||
                isPreflightBlocking
              }
              className="glass-btn-primary inline-flex w-full items-center justify-center gap-2 rounded-full px-6 py-3.5 text-sm font-bold shadow-md disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:px-7"
            >
              <Sparkles className="h-4 w-4 text-emerald-400" />
              Grade Selected {selectedCodes.length}{' '}
              {selectedCodes.length === 1 ? 'Exercise' : 'Exercises'}
            </button>
          </div>
        )}
      </form>
    </PageEntrance>
  );
}
