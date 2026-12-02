'use client';

import React, { useState } from 'react';
import type { UniversalPaperGradingResult } from '@edumenai/shared';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  Flame,
  PenTool,
  Target,
  XCircle
} from 'lucide-react';
import { HighlightedText } from '../HighlightedText';

interface PaperReportBreakdownProps {
  result: UniversalPaperGradingResult;
}

export function PaperReportBreakdown({
  result
}: PaperReportBreakdownProps): React.ReactElement {
  const [expandedQ, setExpandedQ] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    result.questions.forEach((q, idx) => {
      if (idx < 4 || q.awardedMarks < q.maxMarks) {
        init[`${q.exerciseCode}-${q.qNum}-${idx}`] = true;
      }
    });
    return init;
  });

  const pageEntries = Object.entries(result.pageMarks || {}).sort(
    ([a], [b]) => Number(a) - Number(b)
  );
  const isWriting = result.skill === 'WRITING';

  return (
    <div className="space-y-6">
      {/* Paper Code Mismatch Guard Warning */}
      {result.paperMismatchWarning && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-amber-300/80 bg-amber-50/90 px-5 py-4 text-sm text-amber-950"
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

      {/* Score & Performance Overview */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-zinc-700/60 bg-gradient-to-br from-zinc-800/95 to-zinc-950/95 p-5 text-white shadow-glass-lg">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Total Paper Score
          </div>
          <div className="mt-2 text-4xl font-extrabold tabular-nums">
            {result.totalAwarded}{' '}
            <span className="text-lg font-medium text-zinc-400">/ {result.totalMax}</span>
          </div>
          <div className="mt-2 text-xs text-zinc-300">
            Selected: {result.selectedExerciseCodes.map((c) => c.toUpperCase()).join(', ')}
          </div>
        </div>

        <div className="glass-panel p-5">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            Percentage &amp; Band
          </div>
          <div className="mt-2 flex items-baseline gap-2.5">
            <span className="text-4xl font-extrabold tabular-nums text-zinc-950">
              {Math.round(result.percentage)}%
            </span>
          </div>
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
            <Award className="h-3.5 w-3.5" />
            {result.performanceBand}
          </div>
        </div>

        <div className="glass-panel p-5">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            Paper &amp; Scheme Scope
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-sm font-bold text-zinc-950">
            {isWriting ? <PenTool className="h-4 w-4" /> : <BookOpen className="h-4 w-4" />}
            {isWriting ? 'Oxford AQA 9280/W' : 'Oxford AQA 9280/R'}
          </div>
          <div className="mt-1.5 space-y-0.5 text-xs text-zinc-600">
            <div>
              Paper Code:{' '}
              <span className="font-mono font-semibold text-zinc-900">
                {result.detectedPaperCode || 'Detected from script'}
              </span>
            </div>
            {result.markSchemeTitle && (
              <div className="truncate">
                Scheme: <span className="font-semibold text-zinc-900">{result.markSchemeTitle}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Overall Summary */}
      {result.overallSummary.length > 0 && (
        <section className="glass-panel p-6">
          <h2 className="flex items-center gap-2 border-b border-zinc-900/[0.06] pb-3 text-base font-bold text-zinc-950">
            <FileCheck2 className="h-4 w-4 text-emerald-700" />
            Overall Examiner Summary
          </h2>
          <ul className="mt-4 space-y-2 text-sm leading-relaxed text-zinc-700">
            {result.overallSummary.map((line, idx) => (
              <li key={idx} className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-950" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Time to Focus Your Revision */}
      {result.revisionFocus.length > 0 && (
        <section className="glass-panel p-6">
          <h2 className="flex items-center gap-2 border-b border-zinc-900/[0.06] pb-3 text-base font-bold text-zinc-950">
            <Target className="h-4 w-4 text-amber-600" />
            Time to Focus Your Revision
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {result.revisionFocus.map((focus, idx) => (
              <div
                key={`${focus.questionRef}-${idx}`}
                className="rounded-2xl border border-amber-200/80 bg-amber-50/60 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-zinc-950">{focus.topic}</span>
                  <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-800">
                    -{focus.marksLost} marks ({focus.questionRef})
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-zinc-700">{focus.advice}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Page Marks Summary Strip */}
      {pageEntries.length > 0 && (
        <section className="glass-panel p-5">
          <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-zinc-600">
            <Flame className="h-4 w-4 text-zinc-700" />
            Page-by-Page Mark Distribution
          </div>
          <div className="flex flex-wrap gap-2">
            {pageEntries.map(([pageNum, stat]) => (
              <div
                key={pageNum}
                className="rounded-xl border border-zinc-900/10 bg-white/80 px-3 py-1.5 text-xs"
              >
                <span className="font-semibold text-zinc-500">Page {pageNum}: </span>
                <span className="font-bold text-zinc-950">
                  {stat.awarded} / {stat.max}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Question Breakdown */}
      <section className="glass-panel p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900/[0.06] pb-3">
          <h2 className="text-base font-bold text-zinc-950">
            Question-by-Question Breakdown ({result.questions.length})
          </h2>
          <span className="text-xs text-zinc-500">
            Click any question card to expand detailed notes &amp; annotations
          </span>
        </div>

        <div className="mt-4 space-y-3">
          {result.questions.map((q, idx) => {
            const key = `${q.exerciseCode}-${q.qNum}-${idx}`;
            const isOpen = !!expandedQ[key];
            const ratio = q.maxMarks > 0 ? q.awardedMarks / q.maxMarks : 0;
            const badgeStyle =
              ratio >= 0.99
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : ratio > 0
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-rose-200 bg-rose-50 text-rose-800';

            return (
              <div
                key={key}
                className="overflow-hidden rounded-2xl border border-zinc-900/[0.08] bg-white/80"
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedQ((prev) => ({ ...prev, [key]: !prev[key] }))
                  }
                  className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-white"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded-lg bg-zinc-950 px-2.5 py-1 font-mono text-xs font-bold uppercase text-white">
                      {q.exerciseCode} · Q{q.qNum}
                    </span>
                    <span className="text-sm font-bold text-zinc-950">{q.topic}</span>
                    <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600">
                      Page {q.pageNumber}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span
                      className={`rounded-full border px-3 py-0.5 text-xs font-bold tabular-nums ${badgeStyle}`}
                    >
                      {q.awardedMarks} / {q.maxMarks} marks
                    </span>
                    {isOpen ? (
                      <ChevronUp className="h-4 w-4 text-zinc-500" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-zinc-500" />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="space-y-4 border-t border-zinc-900/[0.06] bg-zinc-50/60 p-4 text-xs">
                    {/* Writing C/L Sub-Scores if present */}
                    {(q.contentMax !== undefined || q.languageMax !== undefined) && (
                      <div className="flex flex-wrap gap-2">
                        {q.contentMax !== undefined && q.contentMax > 0 && (
                          <span className="rounded-full border border-zinc-200 bg-white px-3 py-1 font-semibold text-zinc-800">
                            Content: {q.contentMarks ?? 0} / {q.contentMax}
                            {q.levelContent ? ` (${q.levelContent})` : ''}
                          </span>
                        )}
                        {q.languageMax !== undefined && q.languageMax > 0 && (
                          <span className="rounded-full border border-zinc-200 bg-white px-3 py-1 font-semibold text-zinc-800">
                            Language: {q.languageMarks ?? 0} / {q.languageMax}
                            {q.levelLanguage ? ` (${q.levelLanguage})` : ''}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Student Answer vs Correct Answer */}
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="rounded-xl border border-zinc-200 bg-white p-3">
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                          Transcribed Student Response
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed text-zinc-800">
                          {q.studentAnswer?.trim() || '(No answer detected on script)'}
                        </p>
                      </div>

                      {q.correctAnswer && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                            Expected / Mark Scheme Key
                          </div>
                          <p className="whitespace-pre-wrap leading-relaxed text-emerald-950">
                            {q.correctAnswer}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Earned & Missed Points */}
                    {(q.earnedPoints.length > 0 || q.missedPoints.length > 0) && (
                      <div className="grid gap-3 md:grid-cols-2">
                        {q.earnedPoints.length > 0 && (
                          <div className="space-y-1.5 rounded-xl border border-emerald-200/80 bg-white p-3">
                            <div className="flex items-center gap-1.5 font-bold text-emerald-800">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Earned Marks / Strengths
                            </div>
                            <ul className="space-y-1 text-zinc-700">
                              {q.earnedPoints.map((pt, i) => (
                                <li key={i}>• {pt}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {q.missedPoints.length > 0 && (
                          <div className="space-y-1.5 rounded-xl border border-rose-200/80 bg-white p-3">
                            <div className="flex items-center gap-1.5 font-bold text-rose-800">
                              <XCircle className="h-3.5 w-3.5" /> Missed Points / Weaknesses
                            </div>
                            <ul className="space-y-1 text-zinc-700">
                              {q.missedPoints.map((pt, i) => (
                                <li key={i}>• {pt}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Examiner Note & Revision Tip */}
                    {(q.examinerNote || q.revisionTip) && (
                      <div className="rounded-xl border border-zinc-200 bg-white p-3 leading-relaxed text-zinc-800">
                        {q.examinerNote && (
                          <div>
                            <strong className="text-zinc-950">Examiner Note: </strong>
                            {q.examinerNote}
                          </div>
                        )}
                        {q.revisionTip && (
                          <div className="mt-1.5 text-amber-900">
                            <strong>Revision Tip: </strong>
                            {q.revisionTip}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Errors Detected for this Writing Task */}
                    {q.errors && q.errors.length > 0 && (
                      <div className="space-y-2 rounded-xl border border-zinc-200 bg-white p-3">
                        <div className="font-bold text-zinc-950">
                          Language Errors Flagged ({q.errors.length})
                        </div>
                        <div className="space-y-1.5">
                          {q.errors.map((err, eIdx) => (
                            <div
                              key={eIdx}
                              className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2"
                            >
                              <span className="mr-2 rounded bg-zinc-200 px-1.5 py-0.5 text-[10px] font-bold uppercase text-zinc-700">
                                {err.category}
                              </span>
                              <span className="text-rose-700 line-through">{err.original}</span>
                              <span className="mx-1.5 text-zinc-400">→</span>
                              <span className="font-semibold text-emerald-700">
                                {err.correction}
                              </span>
                              {err.explanation && (
                                <p className="mt-1 text-[11px] text-zinc-600">{err.explanation}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Corrected Version if provided */}
                    {q.correctedVersion && (
                      <div className="rounded-xl border border-zinc-200 bg-white p-3">
                        <div className="mb-1.5 font-bold text-zinc-950">
                          Corrected &amp; Upgraded Model Response
                        </div>
                        <HighlightedText html={q.correctedVersion} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
