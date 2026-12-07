'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type {
  ReadingMarkSchemeView,
  UniversalPaperSkill,
  UniversalPromptExerciseView
} from '@edumenai/shared';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Building2,
  CheckCircle2,
  Coins,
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
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  X
} from 'lucide-react';
import {
  fetchPaperGraderConfig,
  submitUniversalPaper
} from '../../lib/paper-grader-api';
import { useAuth } from '../auth/AuthProvider';
import { PageEntrance } from '../ui/MotionPrimitives';

interface PaperGraderRunnerProps {
  skill: UniversalPaperSkill;
}

const MAX_PDF_BYTES = 20 * 1024 * 1024;

const PROGRESS_STAGES = [
  'Uploading & slicing PDF into clean page batches...',
  'Running selective handwriting OCR (skipping blank sheets & unselected exercises)...',
  'Grading selected exercises in parallel against Oxford AQA rubric...',
  'Compiling 3-zone Marked PDF annotations & finalizing report...'
];

function isListeningMarkScheme(ms: ReadingMarkSchemeView): boolean {
  const code = ms.paperCode.toUpperCase();
  const title = ms.title.toUpperCase();
  if (code.includes('9280/L') || code.includes('9280L') || title.includes('LISTENING')) {
    return true;
  }
  return ms.sections.some((s) => /^task\d+/i.test(s.exerciseCode));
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

  const [selectedInstructorId, setSelectedInstructorId] = useState<string | null>(null);
  const resolvedInstructorId = useMemo(() => {
    if (selectedInstructorId !== null) {
      return selectedInstructorId || null;
    }
    return approvedInstructors[0]?.id ?? null;
  }, [approvedInstructors, selectedInstructorId]);

  const [exercises, setExercises] = useState<UniversalPromptExerciseView[]>([]);
  const [markSchemes, setMarkSchemes] = useState<ReadingMarkSchemeView[]>([]);
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [selectedMarkSchemeId, setSelectedMarkSchemeId] = useState<string>('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [isLoadingConfig, setIsLoadingConfig] = useState<boolean>(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [progressStageIndex, setProgressStageIndex] = useState<number>(0);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredMarkSchemes = useMemo(() => {
    if (skill === 'LISTENING') {
      return markSchemes.filter(isListeningMarkScheme);
    }
    if (skill === 'READING') {
      return markSchemes.filter((m) => !isListeningMarkScheme(m));
    }
    return [];
  }, [markSchemes, skill]);

  const loadConfig = useCallback(async () => {
    setIsLoadingConfig(true);
    setConfigError(null);
    try {
      const cfg = await fetchPaperGraderConfig(skill, resolvedInstructorId);
      setExercises(cfg.exercises);
      setMarkSchemes(cfg.markSchemes);

      // Default select all active exercises on first load if none chosen yet
      setSelectedCodes((prev) => {
        const validSet = new Set(cfg.exercises.map((e) => e.code));
        const kept = prev.filter((c) => validSet.has(c));
        return kept.length > 0 ? kept : cfg.exercises.map((e) => e.code);
      });

      if (skill === 'READING') {
        const readingSchemes = cfg.markSchemes.filter((m) => !isListeningMarkScheme(m));
        setSelectedMarkSchemeId((prev) => {
          if (prev && readingSchemes.some((m) => m.id === prev)) return prev;
          return readingSchemes[0]?.id ?? '';
        });
      } else if (skill === 'LISTENING') {
        const listeningSchemes = cfg.markSchemes.filter(isListeningMarkScheme);
        setSelectedMarkSchemeId((prev) => {
          if (prev && listeningSchemes.some((m) => m.id === prev)) return prev;
          return listeningSchemes[0]?.id ?? '';
        });
      }
    } catch (err: unknown) {
      setConfigError(
        err instanceof Error ? err.message : 'Failed to load Universal Paper configuration.'
      );
    } finally {
      setIsLoadingConfig(false);
    }
  }, [skill, resolvedInstructorId]);

  useEffect(() => {
    if (!authLoading && user) {
      void loadConfig();
    }
  }, [authLoading, user, loadConfig]);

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

  const handlePickedFile = (file: File | undefined): void => {
    setSubmitError(null);
    if (!file) return;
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
  };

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
    if (!pdfFile || selectedCodes.length === 0 || isSubmitting) return;
    if (skill === 'LISTENING' && !selectedMarkSchemeId) {
      setSubmitError(
        'Please select a Listening Mark Scheme (9280/L) first before grading a Listening PDF.'
      );
      return;
    }

    setSubmitError(null);
    setIsSubmitting(true);
    setProgressStageIndex(0);

    try {
      const result = await submitUniversalPaper({
        skill,
        selectedExerciseCodes: selectedCodes,
        pdfFile,
        instructorId: resolvedInstructorId,
        markSchemeId:
          skill === 'READING' || skill === 'LISTENING' ? selectedMarkSchemeId || null : null
      });
      void refreshAuth();
      router.push(`/reports/${encodeURIComponent(result.reportId)}`);
    } catch (err: unknown) {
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
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-900 text-white shadow-lg">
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

  const isWriting = skill === 'WRITING';
  const isListening = skill === 'LISTENING';
  const hasMarkSchemeSupport = skill === 'READING' || skill === 'LISTENING';
  const hasMissingProfileInfo =
    !user.name?.trim() || !user.school?.trim() || !user.className?.trim() || !user.telegramId?.trim();

  return (
    <PageEntrance className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="mb-4 flex items-center justify-between gap-3">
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

      {/* Hero Header */}
      <div className="glass-panel-strong relative mb-6 overflow-hidden p-6 sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-gradient-to-br from-white via-emerald-100/60 to-transparent blur-2xl"
        />
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-3 py-1 text-xs font-bold uppercase tracking-wider text-white">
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

          {isWriting && (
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
              ? 'Upload your handwritten Listening exam PDF (Tasks 1–5 · 40 marks), pair it with a Mark Scheme or Universal AI mode (with sound-based spelling & distractor rules), select completed tasks, and get a 3-zone Marked PDF.'
              : 'Upload your handwritten Reading exam PDF, pick the matching official or instructor Mark Scheme (or Universal AI mode), select completed sections, and get question-by-question marks with a 3-zone Marked PDF.'}
        </p>
      </div>

      {/* Student Identity Card (consistent with ExerciseRunner) */}
      <section className="glass-panel mb-6 p-5 sm:p-6">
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
                Marked PDF & results are auto-dispatched to your student, parent & instructor channels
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

        <div className="mt-4 flex flex-col gap-2.5 border-t border-zinc-900/[0.06] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-600">
            <Users className="h-4 w-4 text-zinc-500" />
            <span>Submission Target (Instructor)</span>
          </div>

          {approvedInstructors.length === 0 ? (
            <span className="glass-pill !px-3 !py-1 text-xs">Mode: Self-Study (Independent)</span>
          ) : (
            <div className="w-full sm:w-80">
              <select
                aria-label="Submission target"
                value={resolvedInstructorId ?? ''}
                onChange={(e) => setSelectedInstructorId(e.target.value || '')}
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
        {/* Reading / Listening Mark Scheme Selector */}
        {hasMarkSchemeSupport && (
          <section className="glass-panel p-5 sm:p-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-zinc-950">
                  <FileCheck2 className="h-4 w-4 text-emerald-700" />
                  Step 1 · Select {isListening ? 'Listening' : 'Reading'} Mark Scheme
                </h2>
                <p className="mt-0.5 text-xs text-zinc-600">
                  {isListening
                    ? 'Required: select the matching 9280/L Mark Scheme for this paper so answers are scored accurately.'
                    : 'Match your exam paper session for deterministic answer checking, or choose Universal AI.'}
                </p>
              </div>
              <span className="glass-pill text-[11px] font-semibold">
                {filteredMarkSchemes.length} Available
              </span>
            </div>

            {isListening && filteredMarkSchemes.length === 0 && !isLoadingConfig ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs font-medium text-amber-900">
                No Listening Mark Scheme (9280/L) is published yet. Ask your administrator or
                instructor to add one in the Mark Schemes Library before grading a Listening PDF.
              </div>
            ) : (
              <select
                value={selectedMarkSchemeId}
                onChange={(e) => setSelectedMarkSchemeId(e.target.value)}
                disabled={isLoadingConfig || isSubmitting}
                required={isListening}
                className="w-full rounded-2xl border border-zinc-900/15 bg-white/90 px-4 py-3 text-sm font-semibold text-zinc-950 outline-none focus:border-zinc-950"
              >
                {filteredMarkSchemes.map((ms) => (
                  <option key={ms.id} value={ms.id}>
                    {ms.title} ({ms.paperCode} · {ms.totalMarks} marks)
                    {ms.ownerId ? ' · Instructor Scheme' : ' · Official'}
                  </option>
                ))}
                {!isListening && (
                  <option value="">
                    Other / Custom Paper (Universal AI — Grade flexibly from question text)
                  </option>
                )}
              </select>
            )}

            <p className="mt-2 text-[11px] text-zinc-500">
              {isListening
                ? 'Listening PDFs do not contain the audio transcript, so a matching 9280/L Mark Scheme is required. Session mismatch is automatically blocked before grading to protect your credits.'
                : 'Auto-Mismatch Guard: If the uploaded paper header/footer belongs to a different exam code than the selected mark scheme, the grader automatically switches to Universal AI mode so you are never marked against the wrong key.'}
            </p>
          </section>
        )}

        {/* Exercise Multi-Select Cost Control */}
        <section className="glass-panel p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-zinc-950">
                <Sparkles className="h-4 w-4 text-emerald-600" />
                {hasMarkSchemeSupport ? 'Step 2' : 'Step 1'} · Choose Completed{' '}
                {isListening ? 'Tasks' : 'Exercises'} inside Your PDF
              </h2>
              <p className="mt-0.5 text-xs text-zinc-600">
                Only selected {isListening ? "tasks'" : "exercises'"} prompts run during OCR and grading — saving AI tokens & credits.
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
                        ? 'border-zinc-950 bg-zinc-950 text-white shadow-sm'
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

        {/* PDF Upload Zone */}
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
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50/75 px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white">
                  <FileText className="h-5 w-5" />
                </span>
                <div>
                  <div className="text-sm font-bold text-zinc-950">{pdfFile.name}</div>
                  <div className="text-xs text-zinc-600">
                    {(pdfFile.size / (1024 * 1024)).toFixed(2)} MB · Ready for grading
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
                      setPdfFile(null);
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
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handlePickedFile(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`cursor-pointer rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
                isDragging
                  ? 'border-zinc-950 bg-zinc-100/80'
                  : 'border-zinc-300 bg-white/60 hover:border-zinc-500 hover:bg-white'
              }`}
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-950 text-white">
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
                      idx <= progressStageIndex ? 'bg-zinc-950' : 'bg-zinc-200'
                    }`}
                  />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-zinc-500">
              Upon completion, your clean Marked PDF & report are generated immediately and dispatched
              via Telegram.
            </p>
            <button
              type="submit"
              disabled={
                !pdfFile ||
                selectedCodes.length === 0 ||
                isLoadingConfig ||
                (isListening && !selectedMarkSchemeId)
              }
              className="glass-btn-primary inline-flex items-center gap-2 rounded-full px-7 py-3.5 text-sm font-bold shadow-md disabled:cursor-not-allowed disabled:opacity-50"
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
