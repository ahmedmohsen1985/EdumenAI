'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type {
  ComprehensionOption,
  ComprehensionQuestion,
  ComprehensionSectionProps,
  InteractivePersistedReport,
  InteractiveQuestionState
} from '@edumenai/shared';
import {
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  FileText,
  Headphones,
  HelpCircle,
  Lock,
  Sparkles,
  Target,
  XCircle
} from 'lucide-react';
import { SlidingTabButton } from '../ui/MotionPrimitives';

interface InteractiveComprehensionReportBreakdownProps {
  report: InteractivePersistedReport;
  exerciseCode: string;
  submissionId?: string;
  isPreview?: boolean;
  canResume?: boolean;
}

type StatusFilter = 'all' | 'lost' | 'full' | 'explain';

function plainTextFromHtml(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&rsquo;|&lsquo;|&#39;|&apos;/gi, "'")
    .replace(/&rdquo;|&ldquo;|&quot;/gi, '"')
    .replace(/&ndash;|&mdash;/gi, '-')
    .replace(/&hellip;/gi, '...')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function resolveSectionGridClass(count: number): string {
  if (count <= 1) return 'grid-cols-1';
  if (count === 2) return 'grid-cols-1 sm:grid-cols-2';
  if (count === 3) return 'grid-cols-1 sm:grid-cols-3';
  if (count === 4) return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';
  if (count === 5) return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-5';
  return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';
}

function getSemanticStyles(earned: number, max: number): {
  pill: string;
  accentBar: string;
  text: string;
  border: string;
} {
  const ratio = max > 0 ? earned / max : 0;
  if (ratio >= 0.75) {
    return {
      pill: 'border-emerald-200/90 bg-emerald-50/90 text-emerald-800',
      accentBar: 'bg-emerald-600',
      text: 'text-emerald-800',
      border: 'border-emerald-200/80'
    };
  }
  if (ratio >= 0.45) {
    return {
      pill: 'border-amber-200/90 bg-amber-50/90 text-amber-800',
      accentBar: 'bg-amber-500',
      text: 'text-amber-800',
      border: 'border-amber-200/80'
    };
  }
  return {
    pill: 'border-rose-200/90 bg-rose-50/90 text-rose-800',
    accentBar: 'bg-rose-600',
    text: 'text-rose-800',
    border: 'border-rose-200/80'
  };
}

function getSectionScore(
  report: InteractivePersistedReport,
  section: ComprehensionSectionProps
): { earned: number; max: number } {
  const fromMap =
    report.sectionScores[String(section.sectionNumber)] ?? report.sectionScores[section.title];
  if (fromMap) {
    return { earned: fromMap.earned, max: fromMap.max };
  }

  let earned = 0;
  let max = 0;
  for (const part of section.parts) {
    for (const q of part.questions) {
      max += q.marks;
      earned += report.questions[q.id]?.firstEarned ?? 0;
    }
  }
  return { earned, max };
}

function formatQuestionTypeLabel(type: ComprehensionQuestion['type']): string {
  switch (type) {
    case 'mcq':
      return 'Multiple Choice';
    case 'pick':
      return 'Tick Boxes';
    case 'written':
      return 'Short Answer';
    case 'explain':
      return 'Inference';
  }
}

function formatQuestionStatusBadge(
  q: ComprehensionQuestion,
  qState: InteractiveQuestionState | undefined
): { label: string; className: string } {
  if (!qState) {
    return {
      label: 'Unmarked',
      className: 'border-zinc-200 bg-zinc-50 text-zinc-600'
    };
  }
  if (qState.status === 'corrected') {
    return {
      label: `Corrected (${qState.earnedNow}/${q.marks})`,
      className: 'border-sky-200 bg-sky-50/90 text-sky-800'
    };
  }
  if (qState.status === 'full' || qState.firstEarned >= q.marks) {
    return {
      label: 'Full Marks',
      className: 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
    };
  }
  if (qState.status === 'open') {
    return {
      label: `Correction Open (${qState.tries}/${qState.maxTries})`,
      className: 'border-amber-200 bg-amber-50/90 text-amber-800'
    };
  }
  if (qState.firstEarned > 0) {
    return {
      label: 'Partial Marks',
      className: 'border-amber-200 bg-amber-50/90 text-amber-800'
    };
  }
  return {
    label: '0 Marks',
    className: 'border-rose-200 bg-rose-50/90 text-rose-800'
  };
}

function resolveOptionDisplay(
  label: string,
  options: ComprehensionOption[] | undefined
): string {
  const clean = label.trim();
  if (!clean) return 'No answer submitted';
  const found = options?.find((o) => o.label.trim().toUpperCase() === clean.toUpperCase());
  return found ? `${found.label}. ${found.text}` : clean;
}

export function InteractiveComprehensionReportBreakdown({
  report,
  exerciseCode,
  submissionId,
  isPreview = false,
  canResume = false
}: InteractiveComprehensionReportBreakdownProps): React.ReactElement {
  const pathname = usePathname();
  const isListening = report.skill === 'LISTENING';
  const resumeHref = useMemo(() => {
    const base = `/exercises/${encodeURIComponent(exerciseCode)}`;
    const reportSubmissionId =
      submissionId?.trim() ||
      ((report as InteractivePersistedReport & { submissionId?: string }).submissionId?.trim() ?? '');
    if (reportSubmissionId) {
      return `${base}?resumeSubmissionId=${encodeURIComponent(reportSubmissionId)}`;
    }
    const match = pathname?.match(/^\/reports\/([^/?#]+)/);
    if (match?.[1]) {
      try {
        const decodedReportId = decodeURIComponent(match[1]);
        return `${base}?resumeReportId=${encodeURIComponent(decodedReportId)}`;
      } catch {
        return `${base}?resumeReportId=${encodeURIComponent(match[1])}`;
      }
    }
    return base;
  }, [exerciseCode, pathname, report, submissionId]);
  const sortedSections = useMemo(
    () => [...report.sections].sort((a, b) => a.sectionNumber - b.sectionNumber),
    [report.sections]
  );

  const [selectedSection, setSelectedSection] = useState<number | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [openTranscripts, setOpenTranscripts] = useState<Record<number, boolean>>({});

  const stats = useMemo(() => {
    let totalQuestions = 0;
    let fullCount = 0;
    let partialCount = 0;
    let zeroCount = 0;
    let explainCount = 0;

    if (sortedSections.length > 0) {
      for (const sec of sortedSections) {
        for (const part of sec.parts) {
          for (const q of part.questions) {
            totalQuestions += 1;
            if (q.type === 'explain') explainCount += 1;
            const st = report.questions[q.id];
            const earned = st?.firstEarned ?? 0;
            if (earned >= q.marks) {
              fullCount += 1;
            } else if (earned > 0) {
              partialCount += 1;
            } else {
              zeroCount += 1;
            }
          }
        }
      }
    } else {
      for (const st of Object.values(report.questions)) {
        totalQuestions += 1;
        if (st.type === 'explain') explainCount += 1;
        if (st.firstEarned >= st.marks) {
          fullCount += 1;
        } else if (st.firstEarned > 0) {
          partialCount += 1;
        } else {
          zeroCount += 1;
        }
      }
    }

    return { totalQuestions, fullCount, partialCount, zeroCount, explainCount };
  }, [report.questions, sortedSections]);

  const pct = Math.round(report.percentage);
  const sectionCards = useMemo(() => {
    if (sortedSections.length > 0) {
      return sortedSections.map((sec) => {
        const sc = getSectionScore(report, sec);
        return {
          sectionNumber: sec.sectionNumber,
          title: sec.title,
          name: sec.name,
          earned: sc.earned,
          max: sc.max
        };
      });
    }
    return Object.entries(report.sectionScores)
      .sort(([aKey], [bKey]) => Number(aKey) - Number(bKey))
      .map(([key, sc]) => ({
        sectionNumber: Number(key) || 1,
        title: sc.title,
        name: isListening ? 'Listening Task' : 'Reading Text',
        earned: sc.earned,
        max: sc.max
      }));
  }, [isListening, report, sortedSections]);

  const visibleSections = useMemo(() => {
    const base =
      selectedSection === 'ALL'
        ? sortedSections
        : sortedSections.filter((s) => s.sectionNumber === selectedSection);

    return base
      .map((sec) => ({
        section: sec,
        questions: sec.parts.flatMap((part) =>
          part.questions.filter((q) => {
            const st = report.questions[q.id];
            const earned = st?.firstEarned ?? 0;
            if (statusFilter === 'full') return earned >= q.marks;
            if (statusFilter === 'lost') return earned < q.marks;
            if (statusFilter === 'explain') return q.type === 'explain';
            return true;
          })
        )
      }))
      .filter((entry) => entry.questions.length > 0);
  }, [report.questions, selectedSection, sortedSections, statusFilter]);

  const toggleTranscript = (secNum: number): void => {
    setOpenTranscripts((prev) => ({ ...prev, [secNum]: !prev[secNum] }));
  };

  return (
    <div className="space-y-6">
      {/* 1. 3-Card Monochrome KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="min-w-0 rounded-2xl border border-zinc-700/60 bg-gradient-to-br from-zinc-800/95 to-zinc-950/95 p-5 text-white shadow-glass-lg ring-1 ring-zinc-900/10 backdrop-blur-xl">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Exam Mark
            </span>
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-xs font-bold tabular-nums text-white">
              {pct}%
            </span>
          </div>
          <div className="mt-2 text-4xl font-extrabold tabular-nums">
            {report.examMark}{' '}
            <span className="text-lg font-medium text-zinc-400">/ {report.totalMarks}</span>
          </div>
          <p className="mt-2 text-xs text-zinc-400">
            First-attempt {isListening ? 'listening' : 'reading'} score (locked)
          </p>
        </div>

        <div className="glass-panel flex min-w-0 flex-col justify-between p-5">
          <div>
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              <span>Question Accuracy</span>
              <Target className="h-3.5 w-3.5 text-zinc-500" />
            </div>
            <div className="mt-2 text-3xl font-extrabold tabular-nums text-zinc-950">
              {stats.fullCount}{' '}
              <span className="text-base font-medium text-zinc-500">
                / {stats.totalQuestions} Full Marks
              </span>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50/90 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
              {stats.fullCount} Full
            </span>
            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50/90 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              {stats.partialCount} Partial
            </span>
            <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50/90 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
              {stats.zeroCount} Zero
            </span>
          </div>
        </div>

        <div className="glass-panel flex min-w-0 flex-col justify-between p-5">
          <div>
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              <span>Assessment Progress</span>
              {isListening ? (
                <Headphones className="h-3.5 w-3.5 text-zinc-500" />
              ) : (
                <BookOpen className="h-3.5 w-3.5 text-zinc-500" />
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold ${
                  report.stage === 'finished'
                    ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
                    : 'border-amber-200 bg-amber-50/90 text-amber-800'
                }`}
              >
                {report.stage === 'finished' ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {report.stage === 'finished' ? 'Completed' : 'Corrections Open'}
              </span>
            </div>
            <p className="mt-2 text-xs text-zinc-600">
              {report.inferenceNeededCount > 0
                ? `${report.correctedCount} / ${report.inferenceNeededCount} inference question${report.inferenceNeededCount === 1 ? '' : 's'} corrected`
                : `Oxford AQA 9280/${isListening ? 'L' : 'R'} Interactive Paper`}
            </p>
          </div>

          {report.stage === 'correcting' && canResume && !isPreview && (
            <div className="mt-3">
              <Link
                href={resumeHref}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-900 underline underline-offset-4 hover:text-zinc-600"
              >
                Resume Corrections
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* 2. Section Performance Grid (Tasks / Texts) */}
      {sectionCards.length > 0 && (
        <section className="glass-panel p-4 sm:p-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold tracking-tight text-zinc-950">
                {isListening ? 'Recording Tasks Breakdown' : 'Reading Passages Breakdown'}
              </h2>
              <p className="text-xs text-zinc-500">
                Select any {isListening ? 'task' : 'text'} card below to filter questions in the
                detailed breakdown.
              </p>
            </div>
            {selectedSection !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedSection('ALL')}
                className="glass-btn-secondary !rounded-full !px-3 !py-1 !text-xs"
              >
                Show All {isListening ? 'Tasks' : 'Texts'}
              </button>
            )}
          </div>

          <div className={`grid gap-3 ${resolveSectionGridClass(sectionCards.length)}`}>
            {sectionCards.map((card) => {
              const secPct = card.max > 0 ? Math.round((card.earned / card.max) * 100) : 0;
              const style = getSemanticStyles(card.earned, card.max);
              const isSelected = selectedSection === card.sectionNumber;

              return (
                <button
                  key={`${card.sectionNumber}-${card.title}`}
                  type="button"
                  onClick={() =>
                    setSelectedSection((prev) =>
                      prev === card.sectionNumber ? 'ALL' : card.sectionNumber
                    )
                  }
                  className={`rounded-2xl border p-3.5 text-left transition-all duration-150 ${
                    isSelected
                      ? 'border-brand-navy bg-brand-navy text-white ring-1 ring-brand-gold/30 shadow-glass'
                      : 'border-zinc-900/[0.08] bg-white/75 text-zinc-900 hover:border-zinc-400 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] font-bold uppercase tracking-wider ${
                        isSelected ? 'text-zinc-300' : 'text-zinc-500'
                      }`}
                    >
                      {card.title}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                        isSelected ? 'border-white/20 bg-white/10 text-white' : style.pill
                      }`}
                    >
                      {secPct}%
                    </span>
                  </div>
                  <div
                    className={`mt-1 truncate text-xs font-semibold ${
                      isSelected ? 'text-zinc-100' : 'text-zinc-800'
                    }`}
                    title={card.name}
                  >
                    {card.name}
                  </div>
                  <div className="mt-2.5 flex items-baseline justify-between gap-2">
                    <span className="text-lg font-extrabold tabular-nums">
                      {card.earned}{' '}
                      <span
                        className={`text-xs font-medium ${
                          isSelected ? 'text-zinc-400' : 'text-zinc-500'
                        }`}
                      >
                        / {card.max}
                      </span>
                    </span>
                  </div>
                  <div
                    className={`mt-2 h-1.5 w-full overflow-hidden rounded-full ${
                      isSelected ? 'bg-white/15' : 'bg-zinc-200/80'
                    }`}
                  >
                    <div
                      className={`h-full rounded-full ${
                        isSelected ? 'bg-white' : style.accentBar
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, secPct))}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Question-by-Question Section Breakdown */}
      <section className="glass-panel p-4 sm:p-6">
        <div className="border-b border-zinc-900/[0.06] pb-4">
          <h2 className="text-base font-bold tracking-tight text-zinc-950">
            {isListening ? 'Listening Questions Breakdown' : 'Reading Questions Breakdown'} (
            {stats.totalQuestions})
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            Ordered section by section with your responses, examiner feedback, and official mark
            schemes.
          </p>
        </div>

        <div className="mt-4">
          <div
            role="tablist"
            aria-label="Filter questions by marking outcome"
            className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-zinc-900/[0.08] bg-zinc-100/80 p-1"
          >
            {(
              [
                { id: 'all', label: 'All', count: stats.totalQuestions },
                { id: 'lost', label: 'Lost Marks', count: stats.partialCount + stats.zeroCount },
                { id: 'full', label: 'Full Marks', count: stats.fullCount },
                ...(stats.explainCount > 0
                  ? [{ id: 'explain', label: 'Inference', count: stats.explainCount }]
                  : [])
              ] as Array<{ id: StatusFilter; label: string; count: number }>
            ).map((tab) => (
              <SlidingTabButton
                key={tab.id}
                layoutId="interactive-report-status-filter"
                isActive={statusFilter === tab.id}
                onClick={() => setStatusFilter(tab.id)}
                asTab
                pillClassName="rounded-full bg-brand-navy ring-1 ring-brand-gold/30 shadow-sm"
                className="!shrink-0 !whitespace-nowrap !rounded-full !px-3.5 !py-1.5 !text-xs"
              >
                <span>{tab.label}</span>
                <span className="tabular-nums opacity-70">{tab.count}</span>
              </SlidingTabButton>
            ))}
          </div>
        </div>

        {sortedSections.length === 0 ? (
          <div className="mt-4 rounded-xl border border-zinc-200 bg-white/70 p-4 text-sm text-zinc-600">
            Section layout details are unavailable for this archived submission.
          </div>
        ) : visibleSections.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-zinc-300 bg-white/60 p-6 text-center text-sm text-zinc-600">
            No questions match the current filter.
          </div>
        ) : (
          <div className="mt-5 space-y-6">
            {visibleSections.map(({ section, questions }) => {
              const secScore = getSectionScore(report, section);
              const isTranscriptOpen = Boolean(openTranscripts[section.sectionNumber]);
              const transcriptParagraphs = section.parts.flatMap((part) => part.paras);

              return (
                <div
                  key={`${section.sectionNumber}-${section.title}`}
                  className="overflow-hidden rounded-2xl border border-zinc-900/[0.08] bg-white/70"
                >
                  {/* Section Banner */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-brand-gold/30 bg-brand-navy px-4 py-3 text-white sm:px-5">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold uppercase tracking-wider text-brand-goldLight">
                        {section.title}
                      </div>
                      <div className="truncate text-sm font-bold text-white">{section.name}</div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {transcriptParagraphs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => toggleTranscript(section.sectionNumber)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-white/20"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>
                            {isTranscriptOpen
                              ? isListening
                                ? 'Hide Transcript'
                                : 'Hide Passage'
                              : isListening
                                ? 'Show Recording Transcript'
                                : 'Show Reading Passage'}
                          </span>
                          <ChevronDown
                            className={`h-3.5 w-3.5 transition-transform duration-150 ${
                              isTranscriptOpen ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                      )}
                      <span className="rounded-full bg-white px-3 py-1 text-xs font-extrabold tabular-nums text-zinc-950">
                        {secScore.earned} / {secScore.max}
                      </span>
                    </div>
                  </div>

                  {/* Collapsible Recording Transcript / Reading Passage */}
                  {isTranscriptOpen && transcriptParagraphs.length > 0 && (
                    <div className="border-b border-zinc-200/80 bg-zinc-50/90 px-4 py-4 sm:px-5">
                      <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                        {isListening ? 'Recording Transcript' : 'Source Passage'}
                      </div>
                      <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1 text-xs leading-relaxed text-zinc-700">
                        {section.parts.map((part, pIdx) => (
                          <div key={part.id || pIdx} className="space-y-1.5">
                            {part.intro && (
                              <p className="font-semibold text-zinc-900">{part.intro}</p>
                            )}
                            {part.paras.map((para, paraIdx) => {
                              const cleanPara = plainTextFromHtml(para.html);
                              if (!cleanPara) return null;
                              return (
                                <p key={paraIdx} className="whitespace-pre-line">
                                  {para.number !== null ? (
                                    <span className="mr-1.5 font-bold text-zinc-900">
                                      [{para.number}]
                                    </span>
                                  ) : null}
                                  {cleanPara}
                                </p>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Questions List */}
                  <div className="divide-y divide-zinc-900/[0.06]">
                    {questions.map((q) => {
                      const qState = report.questions[q.id];
                      const earned = qState?.firstEarned ?? 0;
                      const badge = formatQuestionStatusBadge(q, qState);
                      const scoreStyle = getSemanticStyles(earned, q.marks);

                      return (
                        <div key={q.id} className="space-y-3 p-4 sm:p-5">
                          {/* Question Header */}
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center rounded-lg bg-brand-navy px-2.5 py-0.5 text-xs font-extrabold text-white">
                                Q{q.num}
                              </span>
                              <span className="glass-pill !text-[11px]">
                                {formatQuestionTypeLabel(q.type)}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {qState && qState.earnedNow > qState.firstEarned && (
                                <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-sky-800">
                                  Retry: {qState.earnedNow}/{q.marks}
                                </span>
                              )}
                              <span
                                className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold tabular-nums ${scoreStyle.pill}`}
                              >
                                {earned} / {q.marks}
                              </span>
                            </div>
                          </div>

                          {/* Question Stem */}
                          <p className="whitespace-pre-line text-sm font-medium leading-relaxed text-zinc-900">
                            {plainTextFromHtml(q.stem)}
                          </p>

                          {/* Type-Specific Detail */}
                          {q.type === 'mcq' && (
                            <McqQuestionDetail q={q} qState={qState} />
                          )}
                          {q.type === 'pick' && (
                            <PickQuestionDetail q={q} qState={qState} />
                          )}
                          {q.type === 'written' && (
                            <WrittenQuestionDetail q={q} qState={qState} />
                          )}
                          {q.type === 'explain' && (
                            <ExplainQuestionDetail q={q} qState={qState} />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function McqQuestionDetail({
  q,
  qState
}: {
  q: ComprehensionQuestion;
  qState: InteractiveQuestionState | undefined;
}): React.ReactElement {
  const chosenLabel = (qState?.history?.[0] ?? '').trim();
  const expectedRaw = qState?.correctAnswer ?? q.answer;
  const expectedLabel = typeof expectedRaw === 'string' ? expectedRaw.trim() : '';
  const isCorrect =
    Boolean(chosenLabel) &&
    Boolean(expectedLabel) &&
    chosenLabel.toUpperCase() === expectedLabel.toUpperCase();
  const note = [
    ...(qState?.why ?? []),
    qState?.reveal || q.reveal || ''
  ]
    .filter((s) => s.trim().length > 0)
    .join(' · ');

  return (
    <div className="space-y-2">
      <div className="grid gap-2.5 sm:grid-cols-2">
        <div
          className={`rounded-xl border p-3 text-xs ${
            isCorrect
              ? 'border-emerald-200/90 bg-emerald-50/70'
              : 'border-rose-200/90 bg-rose-50/60'
          }`}
        >
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-600">
            {isCorrect ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
            ) : (
              <XCircle className="h-3.5 w-3.5 text-rose-700" />
            )}
            <span>Student Answer</span>
          </div>
          <div className="mt-1 font-semibold text-zinc-900">
            {chosenLabel ? resolveOptionDisplay(chosenLabel, q.options) : 'No answer submitted'}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/85 p-3 text-xs">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-600">
            <Award className="h-3.5 w-3.5 text-zinc-700" />
            <span>Correct Answer</span>
          </div>
          <div className="mt-1 font-semibold text-zinc-900">
            {expectedLabel ? resolveOptionDisplay(expectedLabel, q.options) : '—'}
          </div>
        </div>
      </div>

      {note && (
        <div className="rounded-xl border border-zinc-200/70 bg-white/80 px-3 py-2 text-xs text-zinc-700">
          <span className="font-bold text-zinc-900">Examiner Note: </span>
          {plainTextFromHtml(note)}
        </div>
      )}
    </div>
  );
}

function PickQuestionDetail({
  q,
  qState
}: {
  q: ComprehensionQuestion;
  qState: InteractiveQuestionState | undefined;
}): React.ReactElement {
  const chosenList = (qState?.history?.[0] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const expectedRaw = qState?.correctAnswer ?? q.answer;
  const expectedList = Array.isArray(expectedRaw)
    ? expectedRaw.map((s) => s.trim()).filter(Boolean)
    : typeof expectedRaw === 'string' && expectedRaw.trim()
      ? [expectedRaw.trim()]
      : [];
  const expectedUpper = new Set(expectedList.map((s) => s.toUpperCase()));
  const note = [
    ...(qState?.why ?? []),
    qState?.reveal || q.reveal || ''
  ]
    .filter((s) => s.trim().length > 0)
    .join(' · ');

  return (
    <div className="space-y-2">
      <div className="grid gap-2.5 sm:grid-cols-2">
        <div className="rounded-xl border border-zinc-200/80 bg-white/85 p-3 text-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-600">
            Student Selections
          </div>
          {chosenList.length === 0 ? (
            <div className="mt-1 italic text-zinc-500">No boxes ticked</div>
          ) : (
            <ul className="mt-1.5 space-y-1">
              {chosenList.map((lbl) => {
                const matched = expectedUpper.has(lbl.toUpperCase());
                return (
                  <li key={lbl} className="flex items-start gap-1.5 font-medium text-zinc-900">
                    {matched ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    ) : (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-700" />
                    )}
                    <span>{resolveOptionDisplay(lbl, q.options)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/85 p-3 text-xs">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-600">
            <Award className="h-3.5 w-3.5 text-zinc-700" />
            <span>Official Answer Key</span>
          </div>
          {expectedList.length === 0 ? (
            <div className="mt-1 text-zinc-500">—</div>
          ) : (
            <ul className="mt-1.5 space-y-1">
              {expectedList.map((lbl) => (
                <li key={lbl} className="flex items-start gap-1.5 font-semibold text-zinc-900">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                  <span>{resolveOptionDisplay(lbl, q.options)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {note && (
        <div className="rounded-xl border border-zinc-200/70 bg-white/80 px-3 py-2 text-xs text-zinc-700">
          <span className="font-bold text-zinc-900">Examiner Note: </span>
          {plainTextFromHtml(note)}
        </div>
      )}
    </div>
  );
}

function WrittenQuestionDetail({
  q,
  qState
}: {
  q: ComprehensionQuestion;
  qState: InteractiveQuestionState | undefined;
}): React.ReactElement {
  const boxes = qState?.boxes ?? [];
  const msLine = qState?.msText || q.teacherMs || q.msText;

  return (
    <div className="space-y-2.5">
      {boxes.length === 0 ? (
        <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/80 p-3 text-xs italic text-zinc-500">
          No written response recorded.
        </div>
      ) : (
        <div className="space-y-2">
          {boxes.map((box, idx) => {
            const label = q.boxLabels?.[idx] || (boxes.length > 1 ? `Answer ${idx + 1}` : 'Student Answer');
            const isCredited = box.mark > 0;
            return (
              <div
                key={box.id || idx}
                className={`rounded-xl border p-3 text-xs ${
                  isCredited
                    ? 'border-emerald-200/80 bg-emerald-50/45'
                    : 'border-zinc-200/80 bg-white/85'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold uppercase tracking-wider text-zinc-600">{label}</span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                      isCredited
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-rose-200 bg-rose-50 text-rose-800'
                    }`}
                  >
                    {box.mark} mark{box.mark === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="mt-1 font-medium text-zinc-950">
                  {box.answer.trim() ? box.answer : <span className="italic text-zinc-400">(Blank)</span>}
                </div>
                {box.feedback && (
                  <p className="mt-1.5 border-t border-zinc-900/[0.06] pt-1.5 leading-relaxed text-zinc-700">
                    {box.feedback}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {msLine && (
        <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/90 px-3.5 py-2.5 text-xs text-zinc-800">
          <span className="font-bold text-zinc-950">Official Mark Scheme: </span>
          {plainTextFromHtml(msLine)}
        </div>
      )}
    </div>
  );
}

function ExplainQuestionDetail({
  q,
  qState
}: {
  q: ComprehensionQuestion;
  qState: InteractiveQuestionState | undefined;
}): React.ReactElement {
  const attempts =
    qState && qState.attempts.length > 0
      ? qState.attempts
      : qState?.boxes?.[0]
        ? [
            {
              label: 'Exam answer',
              answer: qState.boxes[0].answer,
              mark: qState.boxes[0].mark,
              feedback: qState.boxes[0].feedback
            }
          ]
        : [];

  const isOpen = qState?.status === 'open';
  const msLine = qState?.msText || q.teacherMs || q.msText;
  const modelLine = qState?.modelAnswer || q.model;

  return (
    <div className="space-y-2.5">
      {attempts.length > 0 && (
        <div className="space-y-2">
          {attempts.map((att, idx) => (
            <div
              key={`${att.label}-${idx}`}
              className="rounded-xl border border-zinc-200/80 bg-white/85 p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-zinc-700">
                  <HelpCircle className="h-3.5 w-3.5 text-zinc-500" />
                  {att.label}
                </span>
                <span className="glass-pill !text-[10px] tabular-nums">
                  {att.mark} / {q.marks}
                </span>
              </div>
              <div className="mt-1 font-medium text-zinc-950">
                {att.answer.trim() ? att.answer : <span className="italic text-zinc-400">(Blank)</span>}
              </div>
              {att.feedback && (
                <p className="mt-1.5 border-t border-zinc-900/[0.06] pt-1.5 leading-relaxed text-zinc-700">
                  {att.feedback}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {isOpen ? (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200/90 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Inference correction is still open ({qState?.tries ?? 0}/{qState?.maxTries ?? 2} tries
            used). The official mark scheme and model answer remain hidden until retries finish.
          </span>
        </div>
      ) : (
        <>
          {msLine && (
            <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/90 px-3.5 py-2.5 text-xs text-zinc-800">
              <span className="font-bold text-zinc-950">Official Mark Scheme: </span>
              {plainTextFromHtml(msLine)}
            </div>
          )}
          {modelLine && (
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/65 px-3.5 py-2.5 text-xs text-emerald-950">
              <span className="font-bold text-emerald-900">Model Answer: </span>
              {plainTextFromHtml(modelLine)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
