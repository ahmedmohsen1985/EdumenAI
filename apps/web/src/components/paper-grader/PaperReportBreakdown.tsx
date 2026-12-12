'use client';

import React, { useMemo, useState } from 'react';
import type { UniversalPaperGradingResult } from '@edumenai/shared';
import {
  AlertTriangle,
  Award,
  BookOpen,
  ChevronDown,
  FileCheck2,
  Headphones,
  PenTool,
  Target
} from 'lucide-react';
import { HighlightedText } from '../HighlightedText';
import { SlidingTabButton } from '../ui/MotionPrimitives';

interface PaperReportBreakdownProps {
  result: UniversalPaperGradingResult;
}

type PaperQuestion = UniversalPaperGradingResult['questions'][number];

function getSemanticStyles(awarded: number, max: number): {
  pill: string;
  accentBar: string;
  text: string;
} {
  const ratio = max > 0 ? awarded / max : 0;
  if (ratio >= 0.75) {
    return {
      pill: 'border-emerald-200/90 bg-emerald-50/90 text-emerald-800',
      accentBar: 'bg-emerald-700',
      text: 'text-emerald-800'
    };
  }
  if (ratio >= 0.45) {
    return {
      pill: 'border-amber-200/90 bg-amber-50/90 text-amber-800',
      accentBar: 'bg-amber-600',
      text: 'text-amber-800'
    };
  }
  return {
    pill: 'border-rose-200/90 bg-rose-50/90 text-rose-800',
    accentBar: 'bg-rose-700',
    text: 'text-rose-800'
  };
}

function formatExerciseLabel(code: string): string {
  const trimmed = code.trim().toUpperCase();
  const match = /^EX\s*(\d+)$/i.exec(trimmed);
  return match ? `EX ${match[1]}` : trimmed;
}

function truncatePreview(text: string | null | undefined, maxLen = 58): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '—';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

const GENERIC_WRITING_WRAPPERS =
  /^(?:extended\s+structured\s+writing|structured\s+writing|descriptive\s+writing|transactional\s+writing|functional\s+writing|persuasive\s+writing|discursive\s+writing|argumentative\s+writing|creative\s+writing|writing\s+task\s*\d*)$/i;

function cleanTopicLabel(raw: string | null | undefined): string {
  const trimmed = (raw || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return 'Task';

  const parenMatch = /^([^(]+?)\s*\(([^)]+)\)\s*$/.exec(trimmed);
  if (parenMatch) {
    const outer = parenMatch[1]!.trim();
    const inner = parenMatch[2]!.trim();
    if (GENERIC_WRITING_WRAPPERS.test(outer) && inner) {
      const primaryInner = inner
        .split(/[:–—-]/)[0]!
        .replace(/\s+(?:to|about|on|for)\s+.+$/i, '')
        .trim();
      if (primaryInner) {
        return primaryInner.length > 34 ? primaryInner.slice(0, 34).trim() : primaryInner;
      }
    }
    if (outer) {
      return outer.length > 34 ? outer.slice(0, 34).trim() : outer;
    }
  }

  const stripped = trimmed.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  if (!stripped) return trimmed.slice(0, 34).trim();
  return stripped.length > 34 ? stripped.slice(0, 34).trim() : stripped;
}

const ABBREV_SENTINEL = '\uE000';

function splitIntoSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  const protectedText = cleaned
    .replace(/\b(e\.g|i\.e|etc|Mr|Mrs|Ms|Dr|Prof|vs|No|pp|p|Fig|St)\./gi, `$1${ABBREV_SENTINEL}`)
    .replace(/(\d)\.(\d)/g, `$1${ABBREV_SENTINEL}$2`);

  return protectedText
    .split(/(?<=[.!?]["']?)\s+(?=[A-Z0-9"'(])/)
    .map((s) => s.split(ABBREV_SENTINEL).join('.').trim())
    .filter((s) => s.length > 1);
}

interface StructuredExaminerNote {
  contentPoints: string[];
  languagePoints: string[];
  nextStepPoints: string[];
  generalPoints: string[];
}

const NEXT_STEP_LEAD_RE =
  /^(?:To move up|To reach the next|To improve|To push|To gain|The (?:two |main |key )?biggest upgrade|Next step|Focus on|Try to)\b/i;

const BARE_LEVEL_ONLY_RE =
  /^(?:(?:Content|Language)\s*:?\s*)?(?:is\s+)?(?:Level\s*\d+(?:\s*\(\d+\/\d+\))?|\d+\/\d+(?:\s*\(Level\s*\d+\))?)\.?$/i;

function parseStructuredExaminerNote(note: string | null | undefined): StructuredExaminerNote {
  const result: StructuredExaminerNote = {
    contentPoints: [],
    languagePoints: [],
    nextStepPoints: [],
    generalPoints: []
  };
  const safe = (note || '').replace(/\s+/g, ' ').trim();
  if (!safe) return result;

  const sectionRe =
    /(?:^|\s)(Content(?:\s+is\s+Level|\s*\(|\s+\d+\/\d+|\s*:)|Language(?:\s+is\s+Level|\s*\(|\s+\d+\/\d+|\s*:))/gi;

  const matches: Array<{ index: number; kind: 'content' | 'language' }> = [];
  let m: RegExpExecArray | null;
  while ((m = sectionRe.exec(safe)) !== null) {
    const token = m[1]!;
    const offset = m.index + (m[0].length - token.length);
    matches.push({
      index: offset,
      kind: /^content/i.test(token) ? 'content' : 'language'
    });
  }

  const chunks: Array<{ kind: 'content' | 'language' | 'general'; text: string }> = [];
  if (matches.length === 0) {
    chunks.push({ kind: 'general', text: safe });
  } else {
    const leading = safe.slice(0, matches[0]!.index).trim();
    if (leading) chunks.push({ kind: 'general', text: leading });
    for (let i = 0; i < matches.length; i++) {
      const start = matches[i]!.index;
      const end = i + 1 < matches.length ? matches[i + 1]!.index : safe.length;
      const body = safe.slice(start, end).trim();
      if (body) chunks.push({ kind: matches[i]!.kind, text: body });
    }
  }

  for (const chunk of chunks) {
    const strippedLead =
      chunk.kind === 'content'
        ? chunk.text.replace(/^Content(?:\s*\([^)]+\))?(?:\s+\d+\/\d+)?\s*:\s*/i, '').trim()
        : chunk.kind === 'language'
          ? chunk.text.replace(/^Language(?:\s*\([^)]+\))?(?:\s+\d+\/\d+)?\s*:\s*/i, '').trim()
          : chunk.text;

    const rawSentences = splitIntoSentences(strippedLead);
    const filtered =
      rawSentences.length > 1
        ? rawSentences.filter((s, idx) => !(idx === 0 && BARE_LEVEL_ONLY_RE.test(s)))
        : rawSentences;

    for (const sentence of filtered) {
      if (NEXT_STEP_LEAD_RE.test(sentence)) {
        result.nextStepPoints.push(sentence);
      } else if (chunk.kind === 'content') {
        result.contentPoints.push(sentence);
      } else if (chunk.kind === 'language') {
        result.languagePoints.push(sentence);
      } else {
        result.generalPoints.push(sentence);
      }
    }
  }

  return result;
}

function dedupeNextStepText(
  revisionTip: string | null | undefined,
  nextStepPoints: readonly string[]
): string | null {
  const tip = (revisionTip || '').replace(/\s+/g, ' ').trim();
  const extra = nextStepPoints
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => {
      if (!p) return false;
      if (!tip) return true;
      const normTip = tip.toLowerCase();
      const normP = p.toLowerCase();
      return (
        !normTip.includes(normP.slice(0, Math.min(36, normP.length))) &&
        !normP.includes(normTip.slice(0, Math.min(36, normTip.length)))
      );
    });

  const combined = [tip, ...extra].filter(Boolean).join(' ');
  return combined || null;
}

export function PaperReportBreakdown({
  result
}: PaperReportBreakdownProps): React.ReactElement {
  const isWriting = result.skill === 'WRITING';
  const [activeExercise, setActiveExercise] = useState<string>('ALL');
  const [expandedReadingRows, setExpandedReadingRows] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    // Auto-expand first missed Reading question for quick clarity without crowding
    const firstMissedIdx = result.questions.findIndex((q) => q.awardedMarks < q.maxMarks);
    if (firstMissedIdx >= 0) {
      const q = result.questions[firstMissedIdx]!;
      init[`${q.exerciseCode}-${q.qNum}-${firstMissedIdx}`] = true;
    }
    return init;
  });

  const exerciseTabs = useMemo(() => {
    const orderedCodes: string[] = [];
    for (const c of result.selectedExerciseCodes) {
      const norm = c.trim().toUpperCase();
      if (norm && !orderedCodes.includes(norm)) orderedCodes.push(norm);
    }
    for (const q of result.questions) {
      const norm = q.exerciseCode.trim().toUpperCase();
      if (norm && !orderedCodes.includes(norm)) orderedCodes.push(norm);
    }

    return orderedCodes.map((code) => {
      const qs = result.questions.filter((q) => q.exerciseCode.trim().toUpperCase() === code);
      const awarded = qs.reduce((sum, q) => sum + q.awardedMarks, 0);
      const max = qs.reduce((sum, q) => sum + q.maxMarks, 0);
      return {
        code,
        label: formatExerciseLabel(code),
        count: qs.length,
        awarded,
        max
      };
    });
  }, [result.selectedExerciseCodes, result.questions]);

  const filteredQuestions = useMemo(() => {
    return result.questions
      .map((q, originalIndex) => ({ q, originalIndex }))
      .filter(({ q }) =>
        activeExercise === 'ALL'
          ? true
          : q.exerciseCode.trim().toUpperCase() === activeExercise
      );
  }, [result.questions, activeExercise]);

  const pageEntries = useMemo(
    () =>
      Object.entries(result.pageMarks || {}).sort(([a], [b]) => Number(a) - Number(b)),
    [result.pageMarks]
  );

  const overallSemantic = getSemanticStyles(result.totalAwarded, result.totalMax);

  const toggleReadingRow = (rowKey: string): void => {
    setExpandedReadingRows((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  const allFilteredReadingExpanded =
    !isWriting &&
    filteredQuestions.length > 0 &&
    filteredQuestions.every(({ q, originalIndex }) =>
      Boolean(expandedReadingRows[`${q.exerciseCode}-${q.qNum}-${originalIndex}`])
    );

  const handleToggleAllReading = (): void => {
    const nextState = !allFilteredReadingExpanded;
    setExpandedReadingRows((prev) => {
      const updated = { ...prev };
      for (const { q, originalIndex } of filteredQuestions) {
        updated[`${q.exerciseCode}-${q.qNum}-${originalIndex}`] = nextState;
      }
      return updated;
    });
  };

  return (
    <div className="space-y-6">
      {/* Paper Code Mismatch Guard Warning */}
      {result.paperMismatchWarning && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-amber-200/90 bg-amber-50/85 px-5 py-4 text-sm text-amber-950 backdrop-blur-md"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <div className="font-bold">Mark Scheme Auto-Mismatch Guard Activated</div>
            <p className="mt-0.5 text-xs leading-relaxed text-amber-900">
              {result.paperMismatchWarning}
            </p>
          </div>
        </div>
      )}

      {/* Compact Monochrome Editorial KPI Bar */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="relative min-w-0 overflow-hidden rounded-2xl border border-brand-gold/30 bg-brand-navy p-5 text-white shadow-glass-lg">
          <div className="text-[11px] font-bold uppercase tracking-wider text-brand-goldLight">
            Total Paper Score
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-4xl font-extrabold tracking-tight tabular-nums">
              {result.totalAwarded}
            </span>
            <span className="text-lg font-medium text-zinc-400">/ {result.totalMax}</span>
          </div>
          <div className="mt-2.5 text-xs text-zinc-300">
            Scope:{' '}
            <span className="font-semibold text-white">
              {result.selectedExerciseCodes.map(formatExerciseLabel).join(' · ') || 'Full Paper'}
            </span>
          </div>
        </div>

        <div className="glass-panel flex min-w-0 flex-col justify-between p-5">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Percentage &amp; Band
            </div>
            <div className="mt-2 flex items-baseline gap-2.5">
              <span className="text-4xl font-extrabold tracking-tight tabular-nums text-zinc-950">
                {Math.round(result.percentage)}%
              </span>
            </div>
          </div>
          <div className="mt-3 space-y-2">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80">
              <div
                className={`h-full rounded-full ${overallSemantic.accentBar}`}
                style={{ width: `${Math.min(100, Math.max(2, Math.round(result.percentage)))}%` }}
              />
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold ${overallSemantic.pill}`}
            >
              <Award className="h-3.5 w-3.5" />
              {result.performanceBand}
            </span>
          </div>
        </div>

        <div className="glass-panel flex min-w-0 flex-col justify-between p-5">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Paper &amp; Scheme Scope
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-sm font-bold text-zinc-950">
              {isWriting ? (
                <PenTool className="h-4 w-4 text-zinc-700" />
              ) : result.skill === 'LISTENING' ? (
                <Headphones className="h-4 w-4 text-zinc-700" />
              ) : (
                <BookOpen className="h-4 w-4 text-zinc-700" />
              )}
              <span>
                {isWriting
                  ? 'Oxford AQA 9280/W Writing'
                  : result.skill === 'LISTENING'
                    ? 'Oxford AQA 9280/L Listening'
                    : 'Oxford AQA 9280/R Reading'}
              </span>
            </div>
          </div>
          <div className="mt-2 space-y-1 text-xs text-zinc-600">
            <div>
              Paper Code:{' '}
              <span className="font-mono font-semibold text-zinc-900">
                {result.detectedPaperCode || 'Detected from script'}
              </span>
            </div>
            {result.markSchemeTitle && (
              <div className="truncate" title={result.markSchemeTitle}>
                Scheme:{' '}
                <span className="font-semibold text-zinc-900">{result.markSchemeTitle}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Subtle Page Marks Strip */}
      {pageEntries.length > 0 && (
        <div className="glass-panel flex flex-wrap items-center gap-2 px-4 py-3">
          <span className="mr-1 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
            Page Marks
          </span>
          {pageEntries.map(([pageNum, stat]) => {
            const pSem = getSemanticStyles(stat.awarded, stat.max);
            return (
              <span
                key={pageNum}
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white/80 px-2.5 py-1 text-xs"
              >
                <span className="font-medium text-zinc-500">Pg {pageNum}</span>
                <span className={`font-bold tabular-nums ${pSem.text}`}>
                  {stat.awarded}/{stat.max}
                </span>
              </span>
            );
          })}
        </div>
      )}

      {/* Overall Examiner Summary — Full-Width Stacked Editorial Layout */}
      {result.overallSummary.length > 0 && (
        <section className="glass-panel p-6">
          <h2 className="flex items-center gap-2 border-b border-zinc-900/[0.06] pb-3 text-base font-bold tracking-tight text-zinc-950">
            <FileCheck2 className="h-4 w-4 text-zinc-700" />
            Overall Examiner Summary
          </h2>
          <ol className="mt-4 divide-y divide-zinc-900/[0.05]">
            {result.overallSummary.map((line, idx) => (
              <li
                key={idx}
                className="flex items-start gap-3.5 py-3 first:pt-0 last:pb-0 text-sm leading-relaxed text-zinc-700"
              >
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-zinc-900/[0.06] font-mono text-[11px] font-bold text-zinc-700">
                  {idx + 1}
                </span>
                <span className="max-w-4xl">{line}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Time to Focus Your Revision — Full-Width Stacked Editorial Rows */}
      {result.revisionFocus.length > 0 && (
        <section className="glass-panel p-6">
          <h2 className="flex items-center gap-2 border-b border-zinc-900/[0.06] pb-3 text-base font-bold tracking-tight text-zinc-950">
            <Target className="h-4 w-4 text-zinc-700" />
            Time to Focus Your Revision
          </h2>
          <div className="mt-4 space-y-3">
            {result.revisionFocus.map((focus, idx) => {
              const highLoss = focus.marksLost >= 3;
              return (
                <div
                  key={`${focus.questionRef}-${idx}`}
                  className="relative overflow-hidden rounded-xl border border-zinc-900/[0.07] bg-white/75 py-4 pl-5 pr-4"
                >
                  <span
                    aria-hidden="true"
                    className={`absolute inset-y-0 left-0 w-1 ${
                      highLoss ? 'bg-rose-700' : 'bg-amber-600'
                    }`}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-zinc-500">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="text-sm font-bold text-zinc-950">
                        {cleanTopicLabel(focus.topic)}
                      </span>
                      <span className="rounded-full border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-600">
                        {focus.questionRef}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                        highLoss
                          ? 'border-rose-200/90 bg-rose-50/90 text-rose-800'
                          : 'border-amber-200/90 bg-amber-50/90 text-amber-800'
                      }`}
                    >
                      -{focus.marksLost} {focus.marksLost === 1 ? 'mark' : 'marks'}
                    </span>
                  </div>
                  <p className="mt-2 max-w-4xl text-sm leading-relaxed text-zinc-700">
                    {focus.advice}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Adaptive Question Breakdown + Exercise Filter Tabs */}
      <section className="glass-panel p-4 sm:p-6">
        <div className="flex flex-col gap-3 border-b border-zinc-900/[0.06] pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold tracking-tight text-zinc-950">
              {isWriting
                ? 'Writing Tasks Editorial Breakdown'
                : result.skill === 'LISTENING'
                  ? 'Listening Questions Breakdown'
                  : 'Reading Questions Breakdown'}{' '}
              ({filteredQuestions.length})
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              {isWriting
                ? 'Full-width examiner transcription, verdict, error analysis, and upgraded model response.'
                : 'Click any row to inspect the full student answer, mark scheme key, and examiner guidance.'}
            </p>
          </div>

          {!isWriting && filteredQuestions.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAllReading}
              className="glass-btn-secondary self-start !rounded-full !px-3.5 !py-1.5 !text-xs sm:self-auto"
            >
              {allFilteredReadingExpanded ? 'Collapse All Rows' : 'Expand All Rows'}
            </button>
          )}
        </div>

        {/* Exercise Filter Tabs */}
        {exerciseTabs.length > 1 && (
          <div
            role="tablist"
            aria-label="Filter breakdown by exercise"
            className="mt-4 flex flex-wrap items-center gap-1.5"
          >
            <SlidingTabButton
              layoutId="paper-report-exercise-tab"
              isActive={activeExercise === 'ALL'}
              onClick={() => setActiveExercise('ALL')}
              asTab
              className="!rounded-full !px-3.5 !py-1.5 !text-xs"
            >
              <span>All ({result.questions.length})</span>
              <span className="opacity-75 tabular-nums">
                · {result.totalAwarded}/{result.totalMax}
              </span>
            </SlidingTabButton>

            {exerciseTabs.map((tab) => (
              <SlidingTabButton
                key={tab.code}
                layoutId="paper-report-exercise-tab"
                isActive={activeExercise === tab.code}
                onClick={() => setActiveExercise(tab.code)}
                asTab
                className="!rounded-full !px-3.5 !py-1.5 !text-xs"
              >
                <span>{tab.label}</span>
                <span className="opacity-75 tabular-nums">
                  · {tab.awarded}/{tab.max}
                </span>
              </SlidingTabButton>
            ))}
          </div>
        )}

        {/* Adaptive Body: Writing Full-Width Editorial Flow vs Reading Scannable Table */}
        {isWriting ? (
          <div className="mt-5 space-y-6">
            {filteredQuestions.map(({ q, originalIndex }) => (
              <WritingTaskEditorialCard
                key={`${q.exerciseCode}-${q.qNum}-${originalIndex}`}
                q={q}
              />
            ))}
          </div>
        ) : (
          <div className="mt-5 overflow-x-auto rounded-2xl border border-zinc-900/[0.07] bg-white/75">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-900/[0.08] bg-zinc-100/70 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  <th className="w-16 px-4 py-3">Q#</th>
                  <th className="w-20 px-3 py-3">Ex</th>
                  <th className="w-16 px-3 py-3">Page</th>
                  <th className="px-3 py-3">Topic</th>
                  <th className="px-3 py-3">Your Answer</th>
                  <th className="px-3 py-3">Expected Key</th>
                  <th className="w-28 px-4 py-3 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900/[0.05]">
                {filteredQuestions.map(({ q, originalIndex }) => {
                  const rowKey = `${q.exerciseCode}-${q.qNum}-${originalIndex}`;
                  const isOpen = Boolean(expandedReadingRows[rowKey]);
                  const sem = getSemanticStyles(q.awardedMarks, q.maxMarks);

                  return (
                    <React.Fragment key={rowKey}>
                      <tr
                        onClick={() => toggleReadingRow(rowKey)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleReadingRow(rowKey);
                          }
                        }}
                        tabIndex={0}
                        role="button"
                        aria-expanded={isOpen}
                        className={`cursor-pointer align-middle transition-colors ${
                          isOpen ? 'bg-zinc-50/90' : 'hover:bg-white/95'
                        }`}
                      >
                        <td className="px-4 py-3.5 font-mono text-xs font-bold text-zinc-950">
                          <div className="flex items-center gap-1.5">
                            <ChevronDown
                              className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-150 ${
                                isOpen ? 'rotate-180 text-zinc-900' : ''
                              }`}
                            />
                            <span>Q{q.qNum}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3.5">
                          <span className="rounded-md bg-zinc-900/[0.06] px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-zinc-700">
                            {formatExerciseLabel(q.exerciseCode)}
                          </span>
                        </td>
                        <td className="px-3 py-3.5 text-xs tabular-nums text-zinc-500">
                          Pg {q.pageNumber}
                        </td>
                        <td className="px-3 py-3.5 text-xs font-semibold text-zinc-900">
                          {cleanTopicLabel(q.topic)}
                        </td>
                        <td className="max-w-[200px] px-3 py-3.5 text-xs text-zinc-700">
                          <span className="block truncate" title={q.studentAnswer || ''}>
                            {truncatePreview(q.studentAnswer, 42)}
                          </span>
                        </td>
                        <td className="max-w-[200px] px-3 py-3.5 text-xs text-zinc-600">
                          <span className="block truncate" title={q.correctAnswer || ''}>
                            {truncatePreview(q.correctAnswer, 42)}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <span
                            className={`inline-flex shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-bold tabular-nums ${sem.pill}`}
                          >
                            {q.awardedMarks} / {q.maxMarks}
                          </span>
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="bg-zinc-50/70">
                          <td colSpan={7} className="p-0">
                            <div className="relative space-y-4 border-t border-zinc-900/[0.05] px-6 py-5">
                              <span
                                aria-hidden="true"
                                className={`absolute inset-y-0 left-0 w-1 ${sem.accentBar}`}
                              />

                              {/* Full-width Student Answer */}
                              <div className="space-y-1">
                                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                                  Student Answer
                                </div>
                                <p className="max-w-4xl whitespace-pre-wrap rounded-xl border border-zinc-200/80 bg-white px-4 py-3 text-sm leading-relaxed text-zinc-900">
                                  {q.studentAnswer?.trim() || '(No answer detected on script)'}
                                </p>
                              </div>

                              {/* Full-width Expected Key */}
                              {q.correctAnswer && (
                                <div className="space-y-1">
                                  <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                                    Expected Mark Scheme Key
                                  </div>
                                  <p className="max-w-4xl whitespace-pre-wrap rounded-xl border border-emerald-200/80 bg-emerald-50/55 px-4 py-3 text-sm leading-relaxed text-emerald-950">
                                    {q.correctAnswer}
                                  </p>
                                </div>
                              )}

                              {/* Stacked Earned & Missed Points */}
                              {q.earnedPoints.length > 0 && (
                                <div className="space-y-1.5">
                                  <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                                    Earned Points
                                  </div>
                                  <ul className="max-w-4xl space-y-1 text-sm leading-relaxed text-zinc-700">
                                    {q.earnedPoints.map((pt, i) => (
                                      <li key={i} className="flex items-start gap-2.5">
                                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600" />
                                        <span>{pt}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {q.missedPoints.length > 0 && (
                                <div className="space-y-1.5">
                                  <div className="text-[11px] font-bold uppercase tracking-wider text-rose-800">
                                    Missed Points
                                  </div>
                                  <ul className="max-w-4xl space-y-1 text-sm leading-relaxed text-zinc-700">
                                    {q.missedPoints.map((pt, i) => (
                                      <li key={i} className="flex items-start gap-2.5">
                                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-600" />
                                        <span>{pt}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {/* Full-width Examiner Note & Revision Tip */}
                              {(q.examinerNote || q.revisionTip) && (
                                <div className="max-w-4xl space-y-2 rounded-xl border border-zinc-200/80 bg-white px-4 py-3 text-sm leading-relaxed text-zinc-800">
                                  {q.examinerNote && (
                                    <div>
                                      <span className="font-bold text-zinc-950">
                                        Examiner Note:{' '}
                                      </span>
                                      {q.examinerNote}
                                    </div>
                                  )}
                                  {q.revisionTip && (
                                    <div className="border-t border-zinc-100 pt-2 text-amber-900">
                                      <span className="font-bold">Revision Tip: </span>
                                      {q.revisionTip}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function WritingTaskEditorialCard({ q }: { q: PaperQuestion }): React.ReactElement {
  const sem = getSemanticStyles(q.awardedMarks, q.maxMarks);
  const parsedNote = parseStructuredExaminerNote(q.examinerNote);
  const mergedNextStep = dedupeNextStepText(q.revisionTip, parsedNote.nextStepPoints);
  const hasVerdictContent =
    parsedNote.contentPoints.length > 0 ||
    parsedNote.languagePoints.length > 0 ||
    parsedNote.generalPoints.length > 0 ||
    Boolean(mergedNextStep);

  const correctedHtml = q.correctedVersion ?? '';
  const hasCorrections = /<mark(?:\s+[^>]*)?>/i.test(correctedHtml);
  const hasEnhancements = /<(?:ins|suggest)(?:\s+[^>]*)?>/i.test(correctedHtml);

  return (
    <article className="relative overflow-hidden rounded-2xl border border-zinc-900/[0.08] bg-white/85 shadow-sm">
      {/* Subtle 2.5pt semantic left accent bar */}
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 w-1 ${sem.accentBar}`}
      />

      {/* 1. Clean Editorial Task Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-900/[0.06] bg-zinc-50/80 px-4 py-3.5 sm:px-6 sm:py-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded-lg bg-brand-navy px-2.5 py-1 font-mono text-xs font-bold uppercase text-white">
            {formatExerciseLabel(q.exerciseCode)} · Q{q.qNum}
          </span>
          <h3 className="text-base font-bold tracking-tight text-zinc-950">
            {cleanTopicLabel(q.topic)}
          </h3>
          <span className="rounded-full border border-zinc-200/80 bg-white px-2.5 py-0.5 text-[11px] font-medium text-zinc-600">
            Page {q.pageNumber}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {q.contentMax !== undefined && q.contentMax > 0 && (
            <span className="rounded-full border border-blue-200/90 bg-blue-50/90 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-blue-700">
              Content {q.contentMarks ?? 0}/{q.contentMax}
              {q.levelContent ? ` · ${q.levelContent}` : ''}
            </span>
          )}
          {q.languageMax !== undefined && q.languageMax > 0 && (
            <span className="rounded-full border border-brand-gold/40 bg-brand-gold/10 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-brand-navy">
              Language {q.languageMarks ?? 0}/{q.languageMax}
              {q.levelLanguage ? ` · ${q.levelLanguage}` : ''}
            </span>
          )}
          <span
            className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-0.5 text-xs font-bold tabular-nums ${sem.pill}`}
          >
            {q.awardedMarks} / {q.maxMarks} marks
          </span>
        </div>
      </div>

      {/* Full-Width Stacked Vertical Editorial Flow */}
      <div className="divide-y divide-zinc-900/[0.06] px-4 sm:px-6">
        {/* 2. Transcribed Student Response */}
        <div className="py-5">
          <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
            Transcribed Student Response
          </div>
          <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/60 px-3.5 py-3 sm:px-5 sm:py-4">
            <p className="max-w-4xl whitespace-pre-wrap text-sm leading-7 text-zinc-800">
              {q.studentAnswer?.trim() || '(No handwritten response detected on script)'}
            </p>
          </div>
        </div>

        {/* 3. Structured Color-Coded Examiner Verdict (Content / Language / Next Step) */}
        {hasVerdictContent && (
          <div className="space-y-4 py-5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Examiner Verdict &amp; Revision Guidance
            </div>

            {parsedNote.contentPoints.length > 0 && (
              <div className="space-y-2">
                <span className="inline-flex items-center rounded-md border border-blue-200/90 bg-blue-50/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-blue-700">
                  Content
                </span>
                <ul className="max-w-4xl space-y-1.5 text-sm leading-relaxed text-zinc-700">
                  {parsedNote.contentPoints.map((pt, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-700" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {parsedNote.languagePoints.length > 0 && (
              <div className="space-y-2">
                <span className="inline-flex items-center rounded-md border border-brand-gold/40 bg-brand-gold/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-brand-navy">
                  Language
                </span>
                <ul className="max-w-4xl space-y-1.5 text-sm leading-relaxed text-zinc-700">
                  {parsedNote.languagePoints.map((pt, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-gold" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {parsedNote.generalPoints.length > 0 && (
              <div className="space-y-2">
                <span className="inline-flex items-center rounded-md border border-zinc-200 bg-zinc-100/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-zinc-700">
                  Examiner Note
                </span>
                <ul className="max-w-4xl space-y-1.5 text-sm leading-relaxed text-zinc-700">
                  {parsedNote.generalPoints.map((pt, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-700" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {mergedNextStep && (
              <div className="relative max-w-4xl overflow-hidden rounded-xl border border-amber-200/80 bg-amber-50/60 py-3 pl-4 pr-4 text-sm leading-relaxed text-amber-950">
                <span
                  aria-hidden="true"
                  className="absolute inset-y-0 left-0 w-1 bg-amber-600"
                />
                <div className="mb-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800">
                  Next Step / Revision Tip
                </div>
                <p>{mergedNextStep}</p>
              </div>
            )}
          </div>
        )}

        {/* 4. Clean Stacked Earned & Missed Points */}
        {(q.earnedPoints.length > 0 || q.missedPoints.length > 0) && (
          <div className="space-y-4 py-5">
            {q.earnedPoints.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                  Earned Marks &amp; Strengths
                </div>
                <ul className="max-w-4xl space-y-1.5 text-sm leading-relaxed text-zinc-700">
                  {q.earnedPoints.map((pt, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {q.missedPoints.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-rose-800">
                  Missed Points &amp; Areas to Improve
                </div>
                <ul className="max-w-4xl space-y-1.5 text-sm leading-relaxed text-zinc-700">
                  {q.missedPoints.map((pt, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-600" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* 5. Full-Width Language Errors Table */}
        {q.errors && q.errors.length > 0 && (
          <div className="py-5">
            <div className="mb-3 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Language Errors Flagged ({q.errors.length})
            </div>
            <div className="overflow-x-auto rounded-xl border border-zinc-200/80 bg-white">
              <table className="w-full min-w-[540px] text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-900/[0.07] bg-zinc-50/90 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                    <th className="px-4 py-2.5">Original</th>
                    <th className="px-4 py-2.5">Correction</th>
                    <th className="w-32 px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5">Explanation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/[0.05]">
                  {q.errors.map((err, eIdx) => (
                    <tr key={eIdx} className="align-top hover:bg-zinc-50/60">
                      <td className="px-4 py-3 font-medium text-rose-700 line-through">
                        {err.original}
                      </td>
                      <td className="px-4 py-3 font-semibold text-emerald-700">
                        {err.correction}
                      </td>
                      <td className="px-4 py-3">
                        <span className="glass-pill !text-[10px] uppercase">{err.category}</span>
                      </td>
                      <td className="px-4 py-3 text-xs leading-relaxed text-zinc-600">
                        {err.explanation || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 6. Full-Width Upgraded Corrected Version */}
        {q.correctedVersion && (
          <div className="py-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Upgraded Model Response
              </span>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                {!hasCorrections && !hasEnhancements ? (
                  <span className="inline-flex items-center rounded-full border border-emerald-200/90 bg-emerald-50/90 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                    Clean Response · No Edits Required
                  </span>
                ) : (
                  <>
                    {hasCorrections && (
                      <span className="inline-flex items-center gap-1.5">
                        <mark className="correction px-1.5 py-0.5 font-medium">Sample</mark>
                        <span>Correction</span>
                      </span>
                    )}
                    {hasEnhancements && (
                      <span className="inline-flex items-center gap-1.5">
                        <ins className="suggestion px-1.5 py-0.5 font-medium">Sample</ins>
                        <span>Enhancement</span>
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/50 px-3.5 py-3 sm:px-5 sm:py-4">
              <HighlightedText html={q.correctedVersion} />
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
