'use client';

import React from 'react';
import type { AiDetectionReportView, IntegrityLog } from '@edumenai/shared';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert
} from 'lucide-react';

export interface IntegrityAuditBadgeProps {
  aiDetection?: AiDetectionReportView | null;
  integrityLog?: IntegrityLog | null;
}

export function countTelemetryFlags(log?: IntegrityLog | null): number {
  if (!log) return 0;
  return (
    log.totalViolations ||
    log.tabSwitchCount +
      log.windowBlurCount +
      log.pasteBlockedCount +
      log.copyBlockedCount +
      log.rightClickBlockedCount
  );
}

export function IntegrityAuditBadge({
  aiDetection,
  integrityLog
}: IntegrityAuditBadgeProps): React.ReactElement {
  const telemetryFlags = countTelemetryFlags(integrityLog);

  const renderAiPill = (): React.ReactElement | null => {
    if (!aiDetection) return null;

    if (aiDetection.status === 'PENDING' || aiDetection.status === 'PROCESSING') {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-zinc-200/90 bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-zinc-600">
          <Loader2 className="h-3 w-3 animate-spin" />
          Scanning...
        </span>
      );
    }

    if (aiDetection.status === 'SKIPPED') {
      const summaryLower = (aiDetection.result?.summary ?? '').toLowerCase();
      const skipLabel = summaryLower.includes('disabled')
        ? 'Integrity Disabled'
        : summaryLower.includes('credit')
          ? 'Skipped (Credits)'
          : 'Short Text';
      return (
        <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-zinc-200/80 bg-zinc-100/80 px-2 py-0.5 text-[11px] font-semibold text-zinc-600">
          {skipLabel}
        </span>
      );
    }

    if (aiDetection.status === 'FAILED') {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-rose-200 bg-rose-50/90 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
          <AlertTriangle className="h-3 w-3" />
          Scan Failed
        </span>
      );
    }

    const score = aiDetection.score ?? aiDetection.result?.overallProbability ?? 0;
    const verdict = aiDetection.result?.verdict;

    if (aiDetection.flagged || verdict === 'FLAGGED_AI_ASSISTED') {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-rose-300/90 bg-rose-50/95 px-2 py-0.5 text-[11px] font-bold tabular-nums text-rose-800">
          <AlertTriangle className="h-3 w-3" />
          AI Flagged {score}%
        </span>
      );
    }

    if (verdict === 'MIXED_SIGNALS') {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-300/80 bg-amber-50/90 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-900">
          <AlertTriangle className="h-3 w-3" />
          Mixed {score}%
        </span>
      );
    }

    return (
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50/85 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-700">
        <CheckCircle2 className="h-3 w-3" />
        AI {score}%
      </span>
    );
  };

  const aiPill = renderAiPill();

  if (!aiPill && !integrityLog) {
    return <span className="text-xs text-zinc-400">—</span>;
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      {aiPill}
      {telemetryFlags > 0 ? (
        <span
          title="Client-side browser integrity flags (tab switches, paste/copy/right-click attempts)"
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-300/80 bg-amber-50/90 px-2 py-0.5 text-[11px] font-semibold text-amber-900"
        >
          <ShieldAlert className="h-3 w-3" />
          {telemetryFlags} {telemetryFlags === 1 ? 'flag' : 'flags'}
        </span>
      ) : !aiPill && integrityLog ? (
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50/85 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
          <CheckCircle2 className="h-3 w-3" />
          Clean
        </span>
      ) : null}
    </div>
  );
}
