'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  SOW_AI_DETECTION_DISCLAIMER,
  tokenizeExplanation,
  type AiDetectionSignalType,
  type IntegrityEventType,
  type PersistedReport
} from '@edumenai/shared';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  Image as ImageIcon,
  Info,
  Loader2,
  Printer,
  RefreshCw,
  ScanSearch,
  Send,
  ShieldCheck,
  Trash2
} from 'lucide-react';
import {
  ApiError,
  deleteReport,
  fetchReportById,
  rerunReportAiDetection,
  sendReportToTelegram,
  type TelegramDispatchResult
} from '../lib/api';
import { fetchIntegrityConfig } from '../lib/admin-settings-api';
import { generateReportPdf } from '../lib/pdf';
import { fetchMarkedPdfBlob } from '../lib/paper-grader-api';
import { useAuth } from './auth/AuthProvider';
import { HighlightedText } from './HighlightedText';
import { PaperReportBreakdown } from './paper-grader/PaperReportBreakdown';
import { IntegrityAuditBadge, countTelemetryFlags } from './reports/IntegrityAuditBadge';
import { InteractiveComprehensionReportBreakdown } from './reports/InteractiveComprehensionReportBreakdown';
import { PageEntrance, SPRING_GENTLE, SPRING_SNAPPY } from './ui/MotionPrimitives';

interface ReportViewProps {
  reportId: string;
}

function buildDispatchStatus(
  result: TelegramDispatchResult,
  automatic: boolean
): { ok: boolean; message: string } {
  const deliveredTargets = result.targets.filter((t) => t.ok).length;
  const totalTargets = result.targets.length;
  const studentOk = Boolean(result.student?.ok);
  const parentOk = Boolean(result.parent?.ok);

  const recipients: string[] = [];
  if (totalTargets > 0) {
    recipients.push(`${deliveredTargets}/${totalTargets} teacher/class group(s)`);
  }
  if (studentOk) recipients.push('student');
  if (parentOk) recipients.push('parent');

  const anyDelivered = deliveredTargets > 0 || studentOk || parentOk;
  if (!anyDelivered) {
    if (totalTargets > 0 || result.student || result.parent) {
      return {
        ok: false,
        message:
          result.targets[0]?.error ||
          result.student?.error ||
          result.parent?.error ||
          result.parent?.description ||
          'Telegram PDF delivery did not succeed for any configured recipients.'
      };
    }
    if (result.skipReason === 'TELEGRAM_DISABLED') {
      return {
        ok: false,
        message:
          'Telegram delivery is disabled or no Bot Token is configured in Admin → Telegram Settings.'
      };
    }
    return {
      ok: true,
      message: automatic
        ? 'Report saved. No Telegram recipients were configured for automatic PDF delivery.'
        : 'No Telegram recipients are configured for this report.'
    };
  }

  const prefix = automatic ? 'PDF report automatically dispatched to' : 'PDF report dispatched to';
  return {
    ok: true,
    message: `${prefix} ${recipients.join(', ')}.`
  };
}

function formatIntegrityEventLabel(type: IntegrityEventType): string {
  switch (type) {
    case 'tab_switch':
      return 'Tab Switched';
    case 'window_blur':
      return 'Window Blur';
    case 'paste_blocked':
      return 'Paste Blocked';
    case 'copy_blocked':
      return 'Copy Blocked';
    case 'cut_blocked':
      return 'Cut Blocked';
    case 'right_click_blocked':
      return 'Right-Click Blocked';
  }
}

function formatSignalTypeLabel(type: AiDetectionSignalType): string {
  switch (type) {
    case 'stylometric':
      return 'Stylometric';
    case 'burstiness':
      return 'Burstiness';
    case 'perplexity':
      return 'Perplexity';
    case 'mixed':
      return 'Mixed Signals';
  }
}

export function ReportView({ reportId }: ReportViewProps): React.ReactElement {
  const router = useRouter();
  const { user } = useAuth();
  const [report, setReport] = useState<PersistedReport | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSendingTelegram, setIsSendingTelegram] = useState<boolean>(false);
  const [telegramStatus, setTelegramStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [showAuditText, setShowAuditText] = useState<boolean>(false);
  const [showIntegrityEvents, setShowIntegrityEvents] = useState<boolean>(false);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isRescanningAi, setIsRescanningAi] = useState<boolean>(false);
  const [aiRescanError, setAiRescanError] = useState<string | null>(null);
  const [aiDetectorDisabled, setAiDetectorDisabled] = useState<boolean>(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState<boolean>(false);
  const [showMarkedPreview, setShowMarkedPreview] = useState<boolean>(false);
  const [markedPreviewUrl, setMarkedPreviewUrl] = useState<string | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState<boolean>(false);

  useEffect(() => {
    return () => {
      if (markedPreviewUrl) {
        URL.revokeObjectURL(markedPreviewUrl);
      }
    };
  }, [markedPreviewUrl]);

  const isStaff = user?.role === 'ADMIN' || user?.role === 'INSTRUCTOR';
  const aiStatus = report?.aiDetection?.status;
  const shouldPollAiDetection =
    isStaff && (aiStatus === 'PENDING' || aiStatus === 'PROCESSING');

  useEffect(() => {
    if (user?.role !== 'ADMIN') return undefined;
    let cancelled = false;
    void fetchIntegrityConfig()
      .then((cfg) => {
        if (!cancelled) {
          setAiDetectorDisabled(!cfg.aiDetectorEnabled);
        }
      })
      .catch(() => {
        // Non-blocking check for admin UI convenience
      });
    return () => {
      cancelled = true;
    };
  }, [user?.role]);

  // Auto-poll background AI Content Detector while PENDING / PROCESSING (every 2.5s, max 15 polls)
  useEffect(() => {
    if (!shouldPollAiDetection || !report) return undefined;

    let cancelled = false;
    let pollCount = 0;
    const maxPolls = 15;
    const currentId = report.id;

    const timer = window.setInterval(() => {
      pollCount += 1;
      if (pollCount > maxPolls) {
        window.clearInterval(timer);
        return;
      }
      void fetchReportById(currentId)
        .then((fresh) => {
          if (cancelled) return;
          setReport(fresh);
          const nextStatus = fresh.aiDetection?.status;
          if (nextStatus !== 'PENDING' && nextStatus !== 'PROCESSING') {
            window.clearInterval(timer);
          }
        })
        .catch(() => {
          // Non-blocking poll retry
        });
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [report?.id, shouldPollAiDetection]);

  const handleRescanAiDetection = async (): Promise<void> => {
    if (!report || !isStaff || isRescanningAi || aiDetectorDisabled) return;
    setIsRescanningAi(true);
    setAiRescanError(null);
    try {
      const updated = await rerunReportAiDetection(report.id);
      setReport((prev) => (prev ? { ...prev, aiDetection: updated } : prev));
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'AI_DETECTOR_DISABLED') {
        setAiDetectorDisabled(true);
        setAiRescanError(
          'AI Content Detector is currently disabled in Platform Integrity settings.'
        );
      } else {
        setAiRescanError(
          err instanceof Error ? err.message : 'Failed to re-run AI content screening.'
        );
      }
    } finally {
      setIsRescanningAi(false);
    }
  };
  const canDelete = Boolean(
    report &&
      (user?.role === 'ADMIN' ||
        (user?.role === 'INSTRUCTOR' &&
          Boolean(report.exerciseOwnerId) &&
          report.exerciseOwnerId === user.id))
  );

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setLoadError(null);

    void fetchReportById(reportId)
      .then((data) => {
        if (!cancelled) setReport(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load report.');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [reportId]);

  // Automatic PDF dispatch when arriving from ExerciseRunner (?autoDispatch=1)
  useEffect(() => {
    if (!report || report.isPreview || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autoDispatch') !== '1') return;

    const storageKey = `edumenai_pdf_dispatched_${report.id}`;
    try {
      if (window.sessionStorage.getItem(storageKey)) return;
      window.sessionStorage.setItem(storageKey, '1');
    } catch {
      // Proceed even if sessionStorage is unavailable
    }

    let cancelled = false;
    setIsSendingTelegram(true);
    setTelegramStatus(null);

    const runAutoDispatch = async (): Promise<void> => {
      try {
        const result = await sendReportToTelegram(report.id, {});
        if (!cancelled) {
          setTelegramStatus(buildDispatchStatus(result, true));
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setTelegramStatus({
            ok: false,
            message:
              err instanceof Error
                ? `Automatic Telegram PDF dispatch failed: ${err.message}`
                : 'Automatic Telegram PDF dispatch failed.'
          });
        }
      } finally {
        if (!cancelled) {
          setIsSendingTelegram(false);
        }
      }
    };

    void runAutoDispatch();
    return () => {
      cancelled = true;
    };
  }, [report]);

  const handleDownloadPdf = async (): Promise<void> => {
    if (!report || isDownloadingPdf) return;
    if (!report.hasMarkedPdf) {
      const { doc, fileName } = generateReportPdf(report, {
        includeIntegrity: isStaff,
        audience: isStaff ? 'instructor' : 'student'
      });
      doc.save(fileName);
      return;
    }

    setIsDownloadingPdf(true);
    try {
      const { blob, fileName } = await fetchMarkedPdfBlob(report.id, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to download Marked PDF.');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const handleToggleMarkedPreview = async (): Promise<void> => {
    if (!report || !report.hasMarkedPdf || isLoadingPreview) return;
    if (showMarkedPreview) {
      setShowMarkedPreview(false);
      return;
    }
    if (markedPreviewUrl) {
      setShowMarkedPreview(true);
      return;
    }
    setIsLoadingPreview(true);
    try {
      const { blob } = await fetchMarkedPdfBlob(report.id, true);
      const url = URL.createObjectURL(blob);
      setMarkedPreviewUrl(url);
      setShowMarkedPreview(true);
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to preview Marked PDF.');
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const handleDeleteReport = async (): Promise<void> => {
    if (!report) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await deleteReport(report.id);
      router.push(user?.role === 'INSTRUCTOR' ? '/instructor/submissions' : '/reports');
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete report.');
      setIsDeleting(false);
    }
  };

  const handlePrint = (): void => {
    window.print();
  };

  const handleSendTelegram = async (): Promise<void> => {
    if (!report) return;
    setIsSendingTelegram(true);
    setTelegramStatus(null);
    try {
      const result = await sendReportToTelegram(report.id, {});
      setTelegramStatus(buildDispatchStatus(result, false));
    } catch (err: unknown) {
      setTelegramStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to send report to Telegram.'
      });
    } finally {
      setIsSendingTelegram(false);
    }
  };

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        <div className="glass-panel-strong flex items-center gap-3 p-6">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
          <span className="text-sm font-medium text-zinc-700">Loading evaluation report...</span>
        </div>
      </div>
    );
  }

  if (loadError || !report) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        <div className="rounded-2xl border border-rose-200/80 bg-rose-50/80 p-6 text-rose-900 shadow-glass backdrop-blur-xl">
          <h2 className="text-base font-bold">Report not found</h2>
          <p className="mt-1 text-sm">{loadError || 'Unable to locate this report.'}</p>
          <Link href="/reports" className="glass-btn-secondary mt-4">
            <ArrowLeft className="h-4 w-4" />
            Back to Reports
          </Link>
        </div>
      </div>
    );
  }

  const formattedDate = new Date(report.createdAt).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short'
  });

  return (
    <PageEntrance className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      {/* Print-Only Header */}
      <div className="hidden print:block border-b-2 border-[#10243d] pb-4 mb-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-[#10243d]">
              EdumenAI — Official AI Examiner Report
            </h1>
            <div className="mt-1 h-0.5 w-20 bg-[#b79043]" />
            <p className="mt-1 text-xs text-zinc-600">
              Exercise:{' '}
              {report.exerciseTitle
                ? `${report.exerciseTitle} (${report.exerciseCode.toUpperCase()})`
                : report.exerciseCode.toUpperCase()}{' '}
              (v{report.promptVersion})
            </p>
          </div>
          <div className="text-right text-xs text-zinc-700">
            <div>
              <strong>Student:</strong> {report.studentName}
            </div>
            <div>
              <strong>Class:</strong> {report.studentClass || report.studentSchool || 'General'}
            </div>
            <div>
              <strong>Date:</strong> {formattedDate}
            </div>
          </div>
        </div>
      </div>

      {/* Top Navigation & Action Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/reports"
            className="glass-btn-secondary !rounded-full !px-3.5 !py-1.5 text-xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Reports
          </Link>
          {report.isPreview && (
            <Link
              href={
                user?.role === 'INSTRUCTOR'
                  ? `/instructor/exercises/${encodeURIComponent(report.exerciseCode)}/builder`
                  : `/admin/exercises/${encodeURIComponent(report.exerciseCode)}/builder`
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/80 bg-amber-50/85 px-3.5 py-1.5 text-xs font-semibold text-amber-900 backdrop-blur-md transition-colors duration-200 hover:bg-amber-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Builder
            </Link>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isDownloadingPdf}
            onClick={() => void handleDownloadPdf()}
            className="glass-btn-primary disabled:opacity-60"
          >
            {isDownloadingPdf ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {report.hasMarkedPdf ? 'Download Marked PDF' : 'Download PDF Report'}
          </button>

          {report.hasMarkedPdf && (
            <button
              type="button"
              disabled={isLoadingPreview}
              onClick={() => void handleToggleMarkedPreview()}
              className="glass-btn-secondary disabled:opacity-60"
            >
              {isLoadingPreview ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : showMarkedPreview ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
              {showMarkedPreview ? 'Hide Marked PDF' : 'Preview Marked PDF'}
            </button>
          )}

          <button type="button" onClick={handlePrint} className="glass-btn-secondary">
            <Printer className="h-4 w-4" />
            Print
          </button>

          <button
            type="button"
            onClick={() => void handleSendTelegram()}
            disabled={isSendingTelegram}
            className="glass-btn-secondary"
          >
            {isSendingTelegram ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            Send to Telegram Bot
          </button>

          {canDelete &&
            (confirmDelete ? (
              <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-rose-200/80 bg-rose-50/90 px-2.5 py-1.5 text-xs text-rose-900 backdrop-blur-md">
                <span className="font-semibold">Delete?</span>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => void handleDeleteReport()}
                  className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {isDeleting ? 'Deleting...' : 'Confirm'}
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-lg bg-white/85 px-2.5 py-1 font-semibold text-zinc-700 hover:bg-white"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="Delete report"
                title="Delete report"
                className="glass-btn-secondary !p-2.5 text-rose-700 hover:!border-rose-200 hover:!bg-rose-50/90"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            ))}
        </div>
      </div>

      {deleteError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-200/80 bg-rose-50/85 px-4 py-3 text-sm text-rose-800 backdrop-blur-md print:hidden"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{deleteError}</span>
        </div>
      )}

      {/* Telegram Status Banner */}
      {isSendingTelegram && !telegramStatus && (
        <div
          role="status"
          className="glass-panel flex items-center gap-2.5 px-4 py-3 text-sm text-zinc-700 print:hidden"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-zinc-600" />
          <span>Dispatching PDF report to Telegram recipients (teacher group, student &amp; parent)...</span>
        </div>
      )}
      {telegramStatus && (
        <div
          role="status"
          className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm backdrop-blur-xl print:hidden ${
            telegramStatus.ok
              ? 'border-emerald-200/80 bg-emerald-50/85 text-emerald-800'
              : 'border-rose-200/80 bg-rose-50/85 text-rose-800'
          }`}
        >
          {telegramStatus.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{telegramStatus.message}</span>
        </div>
      )}

      {/* Student Metadata Card */}
      <div className="glass-panel-strong p-4 sm:p-6 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {report.paperGradingResult ? (
                <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-[#10243d] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-white ring-1 ring-[#b79043]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]">
                  Full Paper ·{' '}
                  {report.paperGradingResult.skill === 'WRITING'
                    ? 'Writing'
                    : report.paperGradingResult.skill === 'LISTENING'
                      ? 'Listening'
                      : 'Reading'}
                </span>
              ) : report.interactiveReport ? (
                <>
                  <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#10243d] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-white ring-1 ring-[#b79043]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]">
                    {report.interactiveReport.skill === 'LISTENING' ? (
                      <Headphones className="h-3.5 w-3.5 text-[#d4b36a]" />
                    ) : (
                      <BookOpen className="h-3.5 w-3.5 text-[#d4b36a]" />
                    )}
                    {report.interactiveReport.skill === 'LISTENING' ? 'Listening' : 'Reading'}
                  </span>
                  <span className="glass-pill text-[11px] font-semibold uppercase">
                    {report.exerciseCode}
                  </span>
                </>
              ) : (
                <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-[#10243d] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-white ring-1 ring-[#b79043]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]">
                  {report.exerciseCode}
                </span>
              )}
              {report.paperGradingResult && (
                <span className="glass-pill max-w-full !whitespace-normal text-[11px] font-semibold">
                  {report.paperGradingResult.selectedExerciseCodes
                    .map((c) => c.toUpperCase())
                    .join(', ')}
                </span>
              )}
              <span className="text-xs font-medium text-zinc-500">
                Version {report.promptVersion} · {formattedDate}
              </span>
            </div>
            <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-[#10243d]">
              {report.studentName}
            </h1>
            <p className="text-sm text-zinc-600">
              {report.studentClass || report.studentSchool || 'General'}
              {report.interactiveReport && report.exerciseTitle
                ? ` · ${report.exerciseTitle}`
                : ''}
            </p>
          </div>
          {report.isPreview && (
            <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-300/80 bg-amber-100/80 px-3 py-1 text-xs font-semibold text-amber-900">
              Preview Draft Run
            </span>
          )}
        </div>
      </div>

      {report.hasMarkedPdf && showMarkedPreview && markedPreviewUrl && (
        <section className="glass-panel overflow-hidden p-4 print:hidden">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#10243d]">
              Annotated Marked PDF Preview
            </h2>
            <button
              type="button"
              onClick={() => setShowMarkedPreview(false)}
              className="text-xs font-semibold text-zinc-500 hover:text-[#10243d]"
            >
              Close Preview
            </button>
          </div>
          <iframe
            src={markedPreviewUrl}
            title="Annotated Marked PDF Preview"
            className="h-[460px] w-full rounded-2xl border border-zinc-900/10 bg-white shadow-sm sm:h-[640px] lg:h-[780px]"
          />
        </section>
      )}

      {report.paperGradingResult ? (
        <PaperReportBreakdown result={report.paperGradingResult} />
      ) : report.interactiveReport ? (
        <InteractiveComprehensionReportBreakdown
          report={report.interactiveReport}
          exerciseCode={report.exerciseCode}
          submissionId={report.submissionId}
          isPreview={report.isPreview}
          canResume={Boolean(
            user && (user.role === 'ADMIN' || user.id === report.studentId)
          )}
        />
      ) : (
        <>
          {/* Marks Overview (3 Cards) */}
          <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#b79043]/55 bg-gradient-to-br from-[#10243d] to-[#0a1829] p-5 text-white shadow-glass-lg ring-1 ring-[#b79043]/25 backdrop-blur-xl">
          <div className="text-xs font-bold uppercase tracking-wider text-[#d4b36a]">
            Total Mark
          </div>
          <div className="mt-2 text-4xl font-extrabold tabular-nums">
            {report.marks.total}{' '}
            <span className="text-lg font-medium text-white/60">/ {report.marks.total_max}</span>
          </div>
        </div>

        <div className="glass-panel p-5">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            Content &amp; Communication
          </div>
          <div className="mt-2 text-4xl font-extrabold tabular-nums text-[#10243d]">
            {report.marks.content}{' '}
            <span className="text-lg font-medium text-zinc-400">/ {report.marks.content_max}</span>
          </div>
        </div>

        <div className="glass-panel p-5">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">Language</div>
          <div className="mt-2 text-4xl font-extrabold tabular-nums text-[#10243d]">
            {report.marks.language}{' '}
            <span className="text-lg font-medium text-zinc-400">
              / {report.marks.language_max}
            </span>
          </div>
        </div>
      </div>

      {/* Examiner Verdict */}
      <section className="glass-panel p-4 sm:p-6">
        <h2 className="flex items-center gap-2 border-b border-[#10243d]/10 pb-3 text-base font-bold text-[#10243d]">
          <span className="h-4 w-1 rounded-full bg-[#b79043]" aria-hidden="true" />
          Examiner Verdict
        </h2>
        <div className="mt-4 space-y-3 text-sm leading-relaxed text-zinc-700">
          <div>
            <span className="font-semibold text-[#10243d]">Content: </span>
            {report.justification.content}
          </div>
          <div>
            <span className="font-semibold text-[#10243d]">Language: </span>
            {report.justification.language}
          </div>
        </div>
      </section>

      {/* Errors Detected */}
      <section className="glass-panel p-4 sm:p-6">
        <h2 className="flex items-center gap-2 border-b border-[#10243d]/10 pb-3 text-base font-bold text-[#10243d]">
          <span className="h-4 w-1 rounded-full bg-[#b79043]" aria-hidden="true" />
          Errors Detected ({report.errors.length})
        </h2>
        {report.errors.length === 0 ? (
          <div className="mt-4 rounded-xl border border-emerald-200/70 bg-emerald-50/80 px-4 py-3 text-sm font-medium text-emerald-800">
            No significant errors flagged. Excellent control!
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-sm">
              <thead>
                <tr className="border-b border-[#10243d]/10 text-xs font-bold uppercase tracking-wider text-[#10243d]/70">
                  <th className="py-2.5 pr-4">Original</th>
                  <th className="py-2.5 pr-4">Correction</th>
                  <th className="py-2.5 pr-4">Type</th>
                  <th className="py-2.5">Explanation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#10243d]/[0.06]">
                {report.errors.map((errItem, idx) => {
                  const explanationSegments = tokenizeExplanation(
                    errItem.explanation,
                    errItem.original,
                    errItem.correction
                  );
                  return (
                    <tr
                      key={idx}
                      className="align-top transition-colors duration-200 hover:bg-white/60"
                    >
                      <td className="py-3 pr-4 font-medium text-rose-700">{errItem.original}</td>
                      <td className="py-3 pr-4 font-semibold text-emerald-700">
                        {errItem.correction}
                      </td>
                      <td className="py-3 pr-4">
                        <span className="glass-pill">{errItem.category}</span>
                      </td>
                      <td className="py-3 leading-relaxed">
                        {explanationSegments.map((seg, sIdx) => {
                          if (seg.kind === 'wrong') {
                            return (
                              <span
                                key={sIdx}
                                className="rounded bg-rose-50 px-1 py-0.5 font-semibold text-rose-700 ring-1 ring-rose-200/80"
                              >
                                {seg.text}
                              </span>
                            );
                          }
                          if (seg.kind === 'correct') {
                            return (
                              <span
                                key={sIdx}
                                className="rounded bg-emerald-50 px-1 py-0.5 font-semibold text-emerald-800 ring-1 ring-emerald-200/80"
                              >
                                {seg.text}
                              </span>
                            );
                          }
                          return (
                            <span key={sIdx} className="text-[#10243d]/85">
                              {seg.text}
                            </span>
                          );
                        })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Content Feedback */}
      <section className="rounded-2xl border border-emerald-200/70 bg-emerald-50/60 p-4 shadow-glass backdrop-blur-xl sm:p-6">
        <h2 className="text-base font-bold text-emerald-900">Content &amp; Expansion Feedback</h2>
        <ul className="mt-3 space-y-2 text-sm text-emerald-950">
          {report.contentFeedback.map((point, idx) => (
            <li key={idx} className="flex items-start gap-2.5">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-600" />
              <span>{point}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* Corrected Version */}
      <section className="glass-panel p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#10243d]/10 pb-3">
          <h2 className="flex items-center gap-2 text-base font-bold text-[#10243d]">
            <span className="h-4 w-1 rounded-full bg-[#b79043]" aria-hidden="true" />
            Corrected Version (Improved)
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-600">
            <span className="inline-flex items-center gap-1.5">
              <mark className="correction px-1.5 py-0.5 font-medium">Sample</mark>
              <span>Highlighted Correction</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ins className="suggestion px-1.5 py-0.5 font-medium">Sample</ins>
              <span>Suggested Enhancement</span>
            </span>
          </div>
        </div>
        <div className="mt-4 rounded-xl border border-zinc-900/[0.06] bg-white/70 p-4 shadow-[inset_0_1px_2px_rgba(15,17,21,0.04)]">
          <HighlightedText html={report.correctedVersion} />
        </div>
      </section>
        </>
      )}

      {/* Modular Academic Integrity Audit Card (ADMIN / INSTRUCTOR ONLY — NEVER shown to Students) */}
      {isStaff &&
        (() => {
          const isNonWritingAssessment =
            Boolean(report.interactiveReport) ||
            report.paperGradingResult?.skill === 'READING' ||
            report.paperGradingResult?.skill === 'LISTENING';
          const hasAnyIntegrity =
            Boolean(report.aiDetection) || Boolean(report.integrityLog);
          if (isNonWritingAssessment && !hasAnyIntegrity) {
            return null;
          }

          const log = report.integrityLog ?? null;
          const ai = report.aiDetection ?? null;
          const aiResult = ai?.result ?? null;
          const totalFlags = countTelemetryFlags(log);
          const telemetryClean = totalFlags === 0;
          const probability = ai?.score ?? aiResult?.overallProbability ?? 0;
          const threshold = ai?.threshold ?? 65;

          const barColorClass = ai?.flagged
            ? 'bg-rose-500'
            : aiResult?.verdict === 'MIXED_SIGNALS'
              ? 'bg-amber-500'
              : 'bg-emerald-500';

          return (
            <section
              aria-label="Academic Integrity Audit"
              className="glass-panel overflow-hidden p-4 sm:p-6 print:hidden"
            >
              {/* Card Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#10243d]/10 pb-3.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#10243d] text-[#d4b36a] ring-1 ring-[#b79043]/35 shadow-sm">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-base font-bold text-[#10243d]">Academic Integrity Audit</h2>
                    <p className="text-xs text-zinc-500">
                      {isNonWritingAssessment
                        ? 'Staff-only browser exam telemetry (hidden from students)'
                        : 'Staff-only AI content screening & browser exam telemetry (hidden from students)'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(ai || log) && <IntegrityAuditBadge aiDetection={ai} integrityLog={log} />}
                  {!isNonWritingAssessment && user?.role === 'INSTRUCTOR' && (
                    <span className="rounded-full border border-amber-200/80 bg-amber-50/85 px-2.5 py-0.5 text-[10px] font-semibold text-amber-900">
                      Uses instructor credits
                    </span>
                  )}
                  {(!isNonWritingAssessment || Boolean(ai)) && (
                    <button
                      type="button"
                      disabled={
                        aiDetectorDisabled ||
                        isRescanningAi ||
                        ai?.status === 'PENDING' ||
                        ai?.status === 'PROCESSING'
                      }
                      onClick={() => void handleRescanAiDetection()}
                      className="glass-btn-secondary !rounded-xl !px-3 !py-1.5 !text-xs disabled:opacity-50"
                    >
                      {isRescanningAi ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>{isRescanningAi ? 'Scanning...' : ai ? 'Re-Scan' : 'Run AI Scan'}</span>
                    </button>
                  )}
                </div>
              </div>

              {aiDetectorDisabled && !aiRescanError && (
                <div
                  role="status"
                  className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200/80 bg-amber-50/85 px-3.5 py-2.5 text-xs font-medium text-amber-900"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>
                    AI Content Detector is currently disabled in Platform Integrity settings.
                  </span>
                </div>
              )}

              {aiRescanError && (
                <div
                  role="alert"
                  className="mt-4 flex items-center gap-2 rounded-xl border border-rose-200/80 bg-rose-50/85 px-3.5 py-2.5 text-xs font-medium text-rose-800"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{aiRescanError}</span>
                </div>
              )}

              {/* Empty State when Writing report predates M2 or screening was disabled at submission */}
              {!ai && !isNonWritingAssessment && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-900/[0.06] bg-white/65 px-4 py-3.5 text-xs text-zinc-600">
                  <div className="flex items-center gap-2">
                    <ScanSearch className="h-4 w-4 text-zinc-500" />
                    <span>
                      Not yet screened — click <strong className="text-zinc-900">Run AI Scan</strong>{' '}
                      to analyze stylometric, burstiness, and perplexity signals.
                    </span>
                  </div>
                </div>
              )}

            {/* Sub-Card 1: AI Content Screening */}
            {ai && (
              <div className="mt-4 space-y-4 rounded-2xl border border-zinc-900/[0.06] bg-white/65 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-zinc-600">
                    <ScanSearch className="h-4 w-4 text-zinc-700" />
                    <span>AI Content Screening</span>
                  </div>
                  {user?.role === 'ADMIN' && ai.provider && ai.model && (
                    <span className="text-[11px] font-medium text-zinc-400">
                      {ai.provider} · {ai.model}
                      {ai.latencyMs !== null ? ` · ${ai.latencyMs}ms` : ''}
                    </span>
                  )}
                </div>

                {ai.status === 'PENDING' || ai.status === 'PROCESSING' ? (
                  <div className="flex items-center gap-2.5 rounded-xl border border-zinc-200/80 bg-white/80 px-4 py-3 text-xs text-zinc-700">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-zinc-700" />
                    <span>
                      Running background stylometric, burstiness &amp; perplexity analysis... This
                      panel updates automatically.
                    </span>
                  </div>
                ) : ai.status === 'FAILED' ? (
                  <div className="flex items-center gap-2.5 rounded-xl border border-rose-200/80 bg-rose-50/85 px-4 py-3 text-xs text-rose-800">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      {aiResult?.errorMessage ||
                        'AI Content Screening could not complete. Click Re-Scan to try again.'}
                    </span>
                  </div>
                ) : ai.status === 'SKIPPED' ? (
                  <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/80 px-4 py-3 text-xs text-zinc-600">
                    <span className="font-semibold text-zinc-800">
                      {(() => {
                        const summaryLower = (aiResult?.summary ?? '').toLowerCase();
                        if (summaryLower.includes('disabled')) {
                          return 'Integrity Disabled — Screening Skipped: ';
                        }
                        if (summaryLower.includes('credit')) {
                          return 'Skipped (Credits) — Screening Skipped: ';
                        }
                        return 'Short Text — Screening Skipped: ';
                      })()}
                    </span>
                    {aiResult?.summary ||
                      'Submission was shorter than the minimum word count required for reliable stylometric screening.'}
                  </div>
                ) : aiResult ? (
                  <div className="space-y-4">
                    {/* Horizontal 0-100% Probability Gauge with Vertical Threshold Marker */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex items-baseline gap-2">
                          <span className="text-2xl font-extrabold tabular-nums text-zinc-950">
                            {probability}%
                          </span>
                          <span className="text-xs font-medium text-zinc-500">
                            Estimated AI-Assisted Probability
                          </span>
                        </div>
                        <span className="glass-pill !text-[11px] tabular-nums">
                          Threshold: {threshold}% · Confidence: {aiResult.confidence}
                        </span>
                      </div>

                      <div className="relative h-3 w-full rounded-full bg-zinc-200/80">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${barColorClass}`}
                          style={{ width: `${Math.min(100, Math.max(0, probability))}%` }}
                        />
                        <div
                          title={`Flag Threshold: ${threshold}%`}
                          className="absolute -top-1 bottom-0 h-5 w-0.5 bg-[#10243d] ring-2 ring-white"
                          style={{ left: `${Math.min(98, Math.max(2, threshold))}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-medium text-zinc-400">
                        <span>0% Likely Human</span>
                        <span>Threshold ({threshold}%)</span>
                        <span>100% High AI Signal</span>
                      </div>
                    </div>

                    {/* 3 Signal Progress Bars */}
                    <div className="grid gap-3 sm:grid-cols-3">
                      {[
                        { label: 'Stylometric', score: aiResult.stylometricScore },
                        { label: 'Burstiness', score: aiResult.burstinessScore },
                        { label: 'Perplexity', score: aiResult.perplexityScore }
                      ].map((sig) => (
                        <div
                          key={sig.label}
                          className="rounded-xl border border-zinc-900/[0.05] bg-white/80 p-3"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-zinc-700">{sig.label}</span>
                            <span className="font-extrabold tabular-nums text-zinc-950">
                              {sig.score}%
                            </span>
                          </div>
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80">
                            <div
                              className={`h-full rounded-full ${
                                sig.score >= threshold
                                  ? 'bg-rose-500'
                                  : sig.score >= 45
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                              }`}
                              style={{ width: `${Math.min(100, Math.max(0, sig.score))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Mathematical Fingerprint Pills */}
                    <div className="flex flex-wrap gap-1.5">
                      <span className="glass-pill !text-[11px] tabular-nums">
                        Words: {aiResult.localMetrics.wordCount}
                      </span>
                      <span className="glass-pill !text-[11px] tabular-nums">
                        Sentences: {aiResult.localMetrics.sentenceCount}
                      </span>
                      <span className="glass-pill !text-[11px] tabular-nums">
                        Avg Len: {aiResult.localMetrics.avgSentenceLength.toFixed(1)}w
                      </span>
                      <span className="glass-pill !text-[11px] tabular-nums">
                        Burstiness CV: {aiResult.localMetrics.burstinessIndex.toFixed(2)}
                      </span>
                      <span className="glass-pill !text-[11px] tabular-nums">
                        Lexical: {Math.round(aiResult.localMetrics.lexicalDiversity * 100)}%
                      </span>
                    </div>

                    {/* Educator Summary */}
                    {aiResult.summary && (
                      <div className="rounded-xl border border-zinc-900/[0.05] bg-white/80 p-3.5 text-xs leading-relaxed text-zinc-700">
                        <span className="font-bold text-zinc-900">Educator Summary: </span>
                        {aiResult.summary}
                      </div>
                    )}

                    {/* Flagged Passages */}
                    {aiResult.flaggedSections.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                          Flagged Passages ({aiResult.flaggedSections.length})
                        </h3>
                        <div className="space-y-2">
                          {aiResult.flaggedSections.map((sec, idx) => (
                            <div
                              key={idx}
                              className="rounded-xl border border-amber-200/80 bg-amber-50/55 p-3 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex shrink-0 whitespace-nowrap rounded-full border border-amber-300/80 bg-white/85 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                                  {formatSignalTypeLabel(sec.signalType)}
                                </span>
                                <span className="font-bold tabular-nums text-rose-700">
                                  {sec.probability}% AI Signal
                                </span>
                              </div>
                              <blockquote className="mt-2 border-l-2 border-amber-400 pl-2.5 italic text-zinc-800">
                                &ldquo;{sec.excerpt}&rdquo;
                              </blockquote>
                              <p className="mt-1.5 text-zinc-600">{sec.reason}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}

                {/* Mandatory SOW Clause 5 Disclaimer */}
                <div className="flex items-start gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50/80 px-3.5 py-2.5 text-[11px] leading-relaxed text-zinc-600">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  <span>{aiResult?.disclaimer || SOW_AI_DETECTION_DISCLAIMER}</span>
                </div>
              </div>
            )}

            {/* Sub-Card 2: Client-Side Exam Telemetry */}
            {log && (
              <div className="mt-4 space-y-3 border-t border-zinc-900/[0.06] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Client-Side Browser Telemetry
                  </h3>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      telemetryClean
                        ? 'border-emerald-200 bg-emerald-50/85 text-emerald-700'
                        : 'border-amber-300/80 bg-amber-50/90 text-amber-900'
                    }`}
                  >
                    {telemetryClean ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <AlertTriangle className="h-3 w-3" />
                    )}
                    {telemetryClean
                      ? 'Clean Session'
                      : `${totalFlags} Browser Flag${totalFlags === 1 ? '' : 's'}`}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {[
                    { label: 'Tab Switches', count: log.tabSwitchCount },
                    { label: 'Window Blurs', count: log.windowBlurCount },
                    { label: 'Paste Blocked', count: log.pasteBlockedCount },
                    { label: 'Copy Blocked', count: log.copyBlockedCount },
                    { label: 'Right-Click Blocked', count: log.rightClickBlockedCount }
                  ].map((metric) => (
                    <div
                      key={metric.label}
                      className={`rounded-xl border px-3.5 py-2.5 ${
                        metric.count > 0
                          ? 'border-amber-200/80 bg-amber-50/60'
                          : 'border-white/80 bg-white/60 ring-1 ring-zinc-900/[0.04]'
                      }`}
                    >
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        {metric.label}
                      </div>
                      <div
                        className={`mt-1 text-xl font-extrabold tabular-nums ${
                          metric.count > 0 ? 'text-amber-900' : 'text-zinc-900'
                        }`}
                      >
                        {metric.count}
                      </div>
                    </div>
                  ))}
                </div>

                {log.events.length > 0 && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setShowIntegrityEvents((prev) => !prev)}
                      aria-expanded={showIntegrityEvents}
                      className="flex w-full items-center justify-between text-xs font-semibold text-zinc-700 hover:text-zinc-950"
                    >
                      <span>
                        Timestamped Telemetry Log ({log.events.length} event
                        {log.events.length === 1 ? '' : 's'})
                      </span>
                      <ChevronDown
                        className={`h-4 w-4 text-zinc-500 transition-transform duration-200 ${
                          showIntegrityEvents ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    <AnimatePresence initial={false}>
                      {showIntegrityEvents && (
                        <motion.ul
                          key="integrity-events"
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={SPRING_GENTLE}
                          className="mt-3 max-h-56 divide-y divide-zinc-900/[0.05] overflow-y-auto rounded-xl border border-zinc-900/[0.06] bg-white/70 text-xs"
                        >
                          {log.events.map((ev, idx) => (
                            <li
                              key={idx}
                              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2"
                            >
                              <div className="flex items-center gap-2">
                                <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                  {formatIntegrityEventLabel(ev.type)}
                                </span>
                                {ev.detail && <span className="text-zinc-600">{ev.detail}</span>}
                              </div>
                              <span className="font-mono text-[11px] text-zinc-400">
                                {new Date(ev.timestamp).toLocaleTimeString('en-GB', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  second: '2-digit'
                                })}
                              </span>
                            </li>
                          ))}
                        </motion.ul>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            )}
          </section>
        );
      })()}

      {/* Attached Stimulus Media */}
      {report.mediaAttachments && report.mediaAttachments.length > 0 && (
        <section className="glass-panel p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#10243d]/10 pb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-[#10243d]">
              <span className="h-4 w-1 rounded-full bg-[#b79043]" aria-hidden="true" />
              <ImageIcon className="h-4 w-4 text-[#10243d]/70" />
              Attached Stimulus Media ({report.mediaAttachments.length})
            </h2>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {report.mediaAttachments.map((media, idx) => {
              const isImage =
                Boolean(media.dataUrl) && media.dataUrl!.startsWith('data:image/');
              const isPdf =
                media.mimeType === 'application/pdf' ||
                media.fileName.toLowerCase().endsWith('.pdf');

              return (
                <div
                  key={`${media.fileName}-${idx}`}
                  className="overflow-hidden rounded-xl border border-zinc-900/[0.06] bg-white/75 p-3 shadow-sm"
                >
                  {isImage ? (
                    <div className="overflow-hidden rounded-lg border border-zinc-200/70 bg-white">
                      <img
                        src={media.dataUrl}
                        alt={media.fileName}
                        className="max-h-72 w-full object-contain"
                      />
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 rounded-lg border border-zinc-200/70 bg-zinc-50/80 px-3.5 py-4 text-zinc-700">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#10243d] text-[#d4b36a]">
                        {isPdf ? (
                          <FileText className="h-4 w-4" />
                        ) : (
                          <ImageIcon className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-zinc-900">
                          {media.fileName}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {isPdf
                            ? 'PDF Stimulus Document'
                            : media.omittedFromStorage
                              ? 'Attachment archived (preview omitted)'
                              : media.mimeType}
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-zinc-700" title={media.fileName}>
                      {media.fileName}
                    </span>
                    <span className="glass-pill !text-[10px]">
                      {media.source === 'preset' ? 'Fixed Stimulus' : 'Uploaded Media'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Collapsible Audit Accordion */}
      <section className="glass-panel overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAuditText((prev) => !prev)}
          aria-expanded={showAuditText}
          aria-controls="report-audit-panel"
          className="flex w-full items-center justify-between px-6 py-4 text-left text-sm font-semibold text-[#10243d] transition-colors duration-200 hover:bg-white/60"
        >
          <span>{report.interactiveReport ? 'Raw Submission Audit' : 'Task Prompt & Submitted Text'}</span>
          <motion.span
            animate={{ rotate: showAuditText ? 180 : 0 }}
            transition={SPRING_SNAPPY}
            className="flex"
          >
            <ChevronDown className="h-4 w-4 text-zinc-500" />
          </motion.span>
        </button>

        <AnimatePresence initial={false}>
          {showAuditText && (
            <motion.div
              id="report-audit-panel"
              key="audit-content"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={SPRING_GENTLE}
              className="overflow-hidden"
            >
              <div className="space-y-4 border-t border-zinc-900/[0.06] px-6 py-4 text-sm">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Task Prompt
                  </h3>
                  <p className="mt-1.5 whitespace-pre-wrap rounded-xl bg-white/70 p-3 text-zinc-700 ring-1 ring-zinc-900/[0.05]">
                    {report.taskPrompt}
                  </p>
                </div>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Submitted Text
                  </h3>
                  <p className="mt-1.5 whitespace-pre-wrap rounded-xl bg-white/70 p-3 text-zinc-700 ring-1 ring-zinc-900/[0.05]">
                    {report.finalText}
                  </p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {/* AI Metadata Footer (Admin-only) */}
      {user?.role === 'ADMIN' && (report.provider || report.model) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-zinc-400">
          <span>
            AI Provider: {report.provider || '—'} ({report.model || '—'})
          </span>
          <span>
            Tokens: {report.totalTokens ?? '—'} (in: {report.promptTokens ?? '—'}, out:{' '}
            {report.completionTokens ?? '—'}) · Latency:{' '}
            {report.latencyMs !== null ? `${report.latencyMs}ms` : '—'}
          </span>
        </div>
      )}
    </PageEntrance>
  );
}
