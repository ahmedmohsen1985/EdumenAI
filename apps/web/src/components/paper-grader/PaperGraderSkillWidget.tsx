'use client';

import React from 'react';
import Link from 'next/link';
import type { PaperGraderSkillVisibility, UserRole } from '@edumenai/shared';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  EyeOff,
  FileCheck2,
  Headphones,
  PenTool,
  Settings,
  Sparkles,
  UserCheck
} from 'lucide-react';

interface PaperGraderSkillWidgetProps {
  skill: string;
  visibility?: PaperGraderSkillVisibility | null;
  userRole?: UserRole | null;
  isLoadingVisibility?: boolean;
}

export function PaperGraderSkillWidget({
  skill,
  visibility,
  userRole,
  isLoadingVisibility = false
}: PaperGraderSkillWidgetProps): React.ReactElement | null {
  const upper = skill.trim().toUpperCase();
  if (upper !== 'WRITING' && upper !== 'READING' && upper !== 'LISTENING') {
    return null;
  }

  if (isLoadingVisibility && !visibility) {
    return null;
  }

  if (visibility && !visibility.effectiveVisible) {
    return null;
  }

  const isStaff = userRole === 'ADMIN' || userRole === 'INSTRUCTOR';
  const hiddenReason = visibility?.hiddenReason ?? null;
  const assignedCount = visibility?.assignedStudentCount ?? 0;
  const assignedByInstructors = visibility?.assignedByInstructors ?? [];
  const manageHref =
    userRole === 'ADMIN' ? '/admin/universal-prompts' : '/instructor/paper-grader';

  const isWriting = upper === 'WRITING';
  const isListening = upper === 'LISTENING';
  const href = isWriting
    ? '/exercises/paper-grader/writing'
    : isListening
      ? '/exercises/paper-grader/listening'
      : '/exercises/paper-grader/reading';

  const paperCode = isWriting
    ? 'Oxford AQA 9280/W'
    : isListening
      ? 'Oxford AQA 9280/L'
      : 'Oxford AQA 9280/R';

  const heading = isWriting
    ? 'Handwritten Writing Exam PDF Grader (EX 1–4)'
    : isListening
      ? 'Handwritten Listening Exam PDF Grader (Tasks 1–5)'
      : 'Handwritten Reading Exam PDF Grader (EX 1–4)';

  const description = isWriting
    ? 'Upload your completed handwritten Writing exam PDF, select only the exercises you answered to minimize credit usage, and get a 3-zone Examiner Annotated Marked PDF sent automatically to you, parents & your instructor.'
    : isListening
      ? 'Upload your completed handwritten Listening exam PDF, pair it with its matching official or instructor Mark Scheme (9280/L), select attempted tasks (Tasks 1–5 · 40 marks), and receive sound-based spelling grading & an annotated Marked PDF.'
      : 'Upload your completed handwritten Reading exam PDF, pair it with its matching official or instructor Mark Scheme (9280/R), select attempted sections, and receive question-level marks, revision focus & an annotated Marked PDF.';

  const tags = isWriting
    ? [
        'Selective EX 1–4 Cost Control',
        'Multi-Batch Handwriting OCR',
        '3-Zone Examiner Marked PDF',
        'Auto Telegram Dispatch'
      ]
    : isListening
      ? [
          'Verified Mark Scheme Required',
          'Selective Tasks 1–5 (40 Marks)',
          'Sound-Based Spelling Rules',
          '3-Zone Examiner Marked PDF'
        ]
      : [
          'Verified Mark Scheme Required',
          'Selective EX 1–4 Cost Control',
          'Question-by-Question Notes',
          '3-Zone Examiner Marked PDF'
        ];

  const ctaLabel = isWriting
    ? 'Open Writing Paper Grader'
    : isListening
      ? 'Open Listening Paper Grader'
      : 'Open Reading Paper Grader';

  const assignedNames = assignedByInstructors
    .map((inst) => inst.instructorName?.trim() || 'Your Instructor')
    .join(', ');

  return (
    <div className="glass-card relative overflow-hidden rounded-3xl border border-zinc-900/15 bg-gradient-to-br from-white/95 via-zinc-50/90 to-emerald-50/40 p-4 shadow-sm sm:p-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="max-w-2xl space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-navy px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-white">
              <Sparkles className="h-3 w-3 text-emerald-400" />
              Universal Full-Paper Grader
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
              <FileCheck2 className="h-3 w-3" />
              {paperCode}
            </span>

            {isStaff && hiddenReason && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-950">
                <EyeOff className="h-3 w-3 text-amber-700" />
                {hiddenReason === 'ADMIN_HIDDEN' ? 'Hidden by Admin' : 'Hidden from Students'}
                {hiddenReason === 'INSTRUCTOR_HIDDEN' && assignedCount > 0
                  ? ` · ${assignedCount} assigned`
                  : ''}
              </span>
            )}

            {isStaff && hiddenReason && (
              <Link
                href={manageHref}
                className="inline-flex items-center gap-1 rounded-full border border-brand-navy/20 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-brand-navy transition hover:border-brand-gold hover:bg-brand-gold/10"
              >
                <Settings className="h-3 w-3" />
                Manage Visibility
              </Link>
            )}

            {!isStaff && assignedByInstructors.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-brand-gold/50 bg-brand-gold/15 px-2.5 py-0.5 text-[11px] font-bold text-brand-navy">
                <UserCheck className="h-3 w-3 text-brand-gold" />
                Assigned by {assignedNames}
              </span>
            )}
          </div>

          <h3 className="flex items-center gap-2 text-lg font-bold tracking-tight text-zinc-950 sm:text-xl">
            {isWriting ? (
              <PenTool className="h-5 w-5 shrink-0 text-zinc-900" />
            ) : isListening ? (
              <Headphones className="h-5 w-5 shrink-0 text-zinc-900" />
            ) : (
              <BookOpen className="h-5 w-5 shrink-0 text-zinc-900" />
            )}
            <span>{heading}</span>
          </h3>

          <p className="text-sm leading-relaxed text-zinc-600">{description}</p>

          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs font-medium text-zinc-700">
            {tags.map((tag) => (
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

        <div className="flex shrink-0 flex-col items-stretch gap-2 sm:items-start lg:items-end">
          <Link
            href={href}
            className="glass-btn-primary inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-bold shadow-md transition hover:scale-[1.01] sm:w-auto sm:px-6"
          >
            <span>{ctaLabel}</span>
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
