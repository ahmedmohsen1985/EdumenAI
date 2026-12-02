'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  FileCheck2,
  PenTool,
  Sparkles
} from 'lucide-react';

interface PaperGraderSkillWidgetProps {
  skill: string;
}

export function PaperGraderSkillWidget({
  skill
}: PaperGraderSkillWidgetProps): React.ReactElement | null {
  const upper = skill.trim().toUpperCase();
  if (upper !== 'WRITING' && upper !== 'READING') {
    return null;
  }

  const isWriting = upper === 'WRITING';
  const href = isWriting
    ? '/exercises/paper-grader/writing'
    : '/exercises/paper-grader/reading';

  return (
    <div className="glass-card relative overflow-hidden rounded-3xl border border-zinc-900/15 bg-gradient-to-br from-white/95 via-zinc-50/90 to-emerald-50/40 p-6 shadow-sm">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="max-w-2xl space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-white">
              <Sparkles className="h-3 w-3 text-emerald-400" />
              Universal Full-Paper Grader
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
              <FileCheck2 className="h-3 w-3" />
              {isWriting ? 'Oxford AQA 9280/W' : 'Oxford AQA 9280/R'}
            </span>
          </div>

          <h3 className="flex items-center gap-2 text-lg font-bold tracking-tight text-zinc-950 sm:text-xl">
            {isWriting ? (
              <PenTool className="h-5 w-5 shrink-0 text-zinc-900" />
            ) : (
              <BookOpen className="h-5 w-5 shrink-0 text-zinc-900" />
            )}
            <span>
              {isWriting
                ? 'Handwritten Writing Exam PDF Grader (EX 1–4)'
                : 'Handwritten Reading Exam PDF Grader (EX 1–4)'}
            </span>
          </h3>

          <p className="text-sm leading-relaxed text-zinc-600">
            {isWriting
              ? 'Upload your completed handwritten Writing exam PDF, select only the exercises you answered to minimize credit usage, and get a 3-zone Examiner Annotated Marked PDF sent automatically to you, parents & your instructor.'
              : 'Upload your completed handwritten Reading exam PDF, pair it with an official or instructor Mark Scheme (or Universal AI), select attempted sections, and receive question-level marks, revision focus & an annotated Marked PDF.'}
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs font-medium text-zinc-700">
            {(isWriting
              ? [
                  'Selective EX 1–4 Cost Control',
                  'Multi-Batch Handwriting OCR',
                  '3-Zone Examiner Marked PDF',
                  'Auto Telegram Dispatch'
                ]
              : [
                  'Mark Scheme Library + AI Fallback',
                  'Selective EX 1–4 Cost Control',
                  'Question-by-Question Notes',
                  '3-Zone Examiner Marked PDF'
                ]
            ).map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-full border border-zinc-900/[0.08] bg-white/80 px-2.5 py-1 text-[11px] font-semibold text-zinc-700"
              >
                <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                {tag}
              </span>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end">
          <Link
            href={href}
            className="glass-btn-primary inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-bold shadow-md transition hover:scale-[1.01]"
          >
            <span>{isWriting ? 'Open Writing Paper Grader' : 'Open Reading Paper Grader'}</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
          <span className="text-[11px] font-medium text-zinc-500">
            PDF up to 20 MB · Blank sheets auto-skipped
          </span>
        </div>
      </div>
    </div>
  );
}
