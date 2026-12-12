'use client';

import React, { useMemo, useState } from 'react';
import type {
  MetricsOperationKey,
  OperationMetricsRow,
  RoleFinancialSummary,
  TokenMetricsResponse,
  UserConsumptionMetricsRow
} from '@edumenai/shared';
import {
  Activity,
  BarChart3,
  Coins,
  Cpu,
  DollarSign,
  GraduationCap,
  Layers,
  Percent,
  Receipt,
  ScanSearch,
  ScanText,
  Search,
  Sparkles,
  TrendingUp,
  UserCheck
} from 'lucide-react';

function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

function formatUsd(n: number, decimals = 4): string {
  if (!Number.isFinite(n)) return '$0.0000';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 10) return `${sign}$${abs.toFixed(2)}`;
  if (abs >= 1) return `${sign}$${abs.toFixed(3)}`;
  return `${sign}$${abs.toFixed(decimals)}`;
}

function formatRate(price: number | null): string {
  if (price === null || !Number.isFinite(price)) return '—';
  if (price === 0) return '$0';
  if (price < 0.01) return `$${price.toFixed(4)}`;
  if (price < 1) return `$${price.toFixed(3)}`;
  return `$${price.toFixed(2)}`;
}

function getOperationVisuals(op: MetricsOperationKey): {
  icon: React.ComponentType<{ className?: string }>;
  badgeClass: string;
  cardAccentClass: string;
} {
  switch (op) {
    case 'evaluation':
      return {
        icon: Sparkles,
        badgeClass: 'border-zinc-200 bg-zinc-100 text-zinc-800',
        cardAccentClass: 'border-zinc-200/80'
      };
    case 'ocr':
      return {
        icon: ScanText,
        badgeClass: 'border-sky-200 bg-sky-50/90 text-sky-800',
        cardAccentClass: 'border-sky-200/80 bg-sky-50/30'
      };
    case 'ai_detection':
      return {
        icon: ScanSearch,
        badgeClass: 'border-brand-navy/25 bg-brand-navy/[0.06] text-brand-navy',
        cardAccentClass: 'border-brand-navy/20 bg-brand-navy/[0.03]'
      };
    case 'self_study_integrity':
      return {
        icon: Cpu,
        badgeClass: 'border-amber-200 bg-amber-50/90 text-amber-900',
        cardAccentClass: 'border-amber-200/80 bg-amber-50/35'
      };
  }
}

export function FinanceOverviewSection({
  metrics
}: {
  metrics: TokenMetricsResponse;
}): React.ReactElement {
  const maxExerciseTokens = metrics.byExercise[0]?.totalTokens ?? 0;
  const ocrOp = metrics.byOperation.find((o) => o.operation === 'ocr');

  return (
    <div className="space-y-6">
      {/* Executive KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div className="glass-panel p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              AI Operations
            </span>
            <Activity className="h-4 w-4 text-zinc-400" />
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-zinc-950">
            {formatNumber(metrics.summary.totalOperations)}
          </div>
          <p className="mt-1 text-[11px] tabular-nums text-zinc-500">
            Eval {metrics.summary.totalEvaluations} · OCR {metrics.summary.totalOcrRuns} · Int{' '}
            {metrics.summary.totalIntegrityRuns + metrics.summary.totalSelfStudyIntegrityRuns}
          </p>
        </div>

        <div className="glass-panel p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Total Tokens
            </span>
            <Sparkles className="h-4 w-4 text-zinc-400" />
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-zinc-950">
            {formatNumber(metrics.summary.totalTokens)}
          </div>
          <p className="mt-1 text-[11px] tabular-nums text-zinc-500">
            In {formatNumber(metrics.summary.totalPromptTokens)} · Out{' '}
            {formatNumber(metrics.summary.totalCompletionTokens)}
          </p>
        </div>

        <div className="glass-panel-strong p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Total API Cost
            </span>
            <DollarSign className="h-4 w-4 text-zinc-400" />
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-zinc-950">
            {formatUsd(metrics.summary.totalEstimatedCostUsd)}
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">
            Eval + OCR + Integrity USD spend
          </p>
        </div>

        <div className="glass-panel-strong p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Billed Revenue
            </span>
            <Receipt className="h-4 w-4 text-zinc-400" />
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-zinc-950">
            {formatUsd(metrics.summary.totalBilledValueUsd)}
          </div>
          <p className="mt-1 text-[11px] tabular-nums text-zinc-500">
            {formatNumber(metrics.summary.totalCreditsDeducted)} cr @{' '}
            {formatUsd(metrics.summary.creditUsdValue, 4)}
          </p>
        </div>

        <div className="glass-panel border-amber-200/80 bg-amber-50/40 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-900">
              Self-Study Usage
            </span>
            <Cpu className="h-4 w-4 text-amber-700" />
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-amber-950">
            {formatUsd(metrics.summary.selfStudyAbsorbedCostUsd)}
          </div>
          <p className="mt-1 text-[11px] tabular-nums text-amber-800">
            {metrics.summary.totalSelfStudyIntegrityRuns} platform scans ·{' '}
            {formatNumber(metrics.summary.selfStudyAbsorbedTokens)} tok
          </p>
        </div>

        <div className="glass-panel-strong p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Net Profit
            </span>
            <TrendingUp className="h-4 w-4 text-zinc-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-2xl font-extrabold tabular-nums ${
                metrics.summary.estimatedNetProfitUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {formatUsd(metrics.summary.estimatedNetProfitUsd)}
            </span>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                metrics.summary.estimatedMarginPercent >= 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {metrics.summary.estimatedMarginPercent.toFixed(1)}%
            </span>
          </div>
          <p className="mt-1 flex items-center gap-1 text-[11px] text-zinc-500">
            <Percent className="h-3 w-3" />
            VAT Ref: {metrics.summary.vatReferencePercent}%
          </p>
        </div>
      </div>

      {/* Operations Breakdown: Evaluation, Handwriting OCR, Academic Integrity, Self-Study */}
      <section className="glass-panel-strong space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900/[0.06] pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-zinc-950">
              <BarChart3 className="h-4 w-4 text-zinc-700" />
              Cost, Token &amp; Profit by AI Operation (Evaluation / OCR / Academic Integrity)
            </h3>
            <p className="mt-0.5 text-xs text-zinc-600">
              Full visibility into Handwriting OCR tokens &amp; USD cost, Instructor-billed Academic
              Integrity, and Platform-absorbed Self-Study scans.
            </p>
          </div>
          {ocrOp && (
            <span className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50/90 px-3 py-1 text-[11px] font-bold tabular-nums text-sky-900">
              <ScanText className="h-3.5 w-3.5" />
              OCR: {formatNumber(ocrOp.runs)} runs · {formatNumber(ocrOp.totalTokens)} tok ·{' '}
              {formatUsd(ocrOp.estimatedCostUsd)}
            </span>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {metrics.byOperation.map((op: OperationMetricsRow) => {
            const visuals = getOperationVisuals(op.operation);
            const Icon = visuals.icon;
            const isPlatformAbsorbed = op.operation === 'self_study_integrity';
            return (
              <div
                key={op.operation}
                className={`rounded-2xl border p-4 transition-colors ${visuals.cardAccentClass}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-extrabold text-zinc-950">{op.label}</div>
                    <span
                      className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ${visuals.badgeClass}`}
                    >
                      {op.billingLabel}
                    </span>
                  </div>
                  <Icon className="h-4 w-4 shrink-0 text-zinc-500" />
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-zinc-500">Runs</div>
                    <div className="font-extrabold tabular-nums text-zinc-950">
                      {formatNumber(op.runs)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-zinc-500">Tokens</div>
                    <div className="font-extrabold tabular-nums text-zinc-950">
                      {formatNumber(op.totalTokens)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-zinc-500">
                      API Cost
                    </div>
                    <div className="font-bold tabular-nums text-zinc-800">
                      {formatUsd(op.estimatedCostUsd)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-zinc-500">
                      {isPlatformAbsorbed ? 'Billed' : 'Net Profit'}
                    </div>
                    <div
                      className={`font-extrabold tabular-nums ${
                        isPlatformAbsorbed
                          ? 'text-amber-800'
                          : op.netProfitUsd >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {isPlatformAbsorbed
                        ? '$0 (Platform)'
                        : `${formatUsd(op.netProfitUsd)} (${op.creditsDeducted} cr)`}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="overflow-x-auto rounded-2xl border border-zinc-900/[0.06] bg-white/75">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-900/[0.06] bg-white/60 font-bold uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-2.5">Operation</th>
                <th className="px-3 py-2.5">Billing Scope</th>
                <th className="px-3 py-2.5 text-right">Runs</th>
                <th className="px-3 py-2.5 text-right">Input Tok</th>
                <th className="px-3 py-2.5 text-right">Output Tok</th>
                <th className="px-3 py-2.5 text-right">Total Tok</th>
                <th className="px-3 py-2.5 text-right">API Cost ($)</th>
                <th className="px-3 py-2.5 text-right">Credits</th>
                <th className="px-3 py-2.5 text-right">Revenue ($)</th>
                <th className="px-3 py-2.5 text-right">Net P&amp;L</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-900/[0.05]">
              {metrics.byOperation.map((op) => (
                <tr key={op.operation} className="hover:bg-white/75">
                  <td className="px-4 py-3 font-bold text-zinc-950">{op.label}</td>
                  <td className="px-3 py-3 text-zinc-600">{op.billingLabel}</td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums">
                    {formatNumber(op.runs)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-zinc-600">
                    {formatNumber(op.promptTokens)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-zinc-600">
                    {formatNumber(op.completionTokens)}
                  </td>
                  <td className="px-3 py-3 text-right font-bold tabular-nums text-zinc-950">
                    {formatNumber(op.totalTokens)}
                  </td>
                  <td className="px-3 py-3 text-right font-medium tabular-nums text-zinc-800">
                    {formatUsd(op.estimatedCostUsd)}
                  </td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums text-zinc-800">
                    {formatNumber(op.creditsDeducted)}
                  </td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums text-zinc-800">
                    {formatUsd(op.billedValueUsd)}
                  </td>
                  <td
                    className={`px-3 py-3 text-right font-bold tabular-nums ${
                      op.netProfitUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {formatUsd(op.netProfitUsd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Breakdown Tables: Provider/Model & Top Exercises */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="glass-panel-strong min-w-0 overflow-hidden">
          <div className="border-b border-zinc-900/[0.06] px-5 py-3.5">
            <h3 className="text-sm font-bold text-zinc-950">Provider &amp; Model P&amp;L Breakdown</h3>
          </div>
          {metrics.byProviderModel.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-zinc-500">
              No AI runs recorded in the last {metrics.periodDays} days.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-900/[0.06] bg-white/50 font-bold uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5">Provider / Model</th>
                    <th className="px-3 py-2.5 text-right">Runs</th>
                    <th className="px-3 py-2.5 text-right">Tokens</th>
                    <th className="px-3 py-2.5 text-right">API Cost</th>
                    <th className="px-3 py-2.5 text-right">Net P&amp;L</th>
                    <th className="px-3 py-2.5 text-right">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/[0.05]">
                  {metrics.byProviderModel.map((row) => (
                    <tr key={`${row.provider}:${row.model}`} className="hover:bg-white/60">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-zinc-900">{row.model}</div>
                        <div className="text-[10px] uppercase text-zinc-500">
                          {row.provider}
                          {row.inputPricePerMillion !== null
                            ? ` · ${formatRate(row.inputPricePerMillion)}/${formatRate(row.outputPricePerMillion)}`
                            : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums text-zinc-800">
                        {formatNumber(row.evaluations)}
                      </td>
                      <td className="px-3 py-3 text-right font-bold tabular-nums text-zinc-950">
                        {formatNumber(row.totalTokens)}
                      </td>
                      <td className="px-3 py-3 text-right font-medium tabular-nums text-zinc-700">
                        {formatUsd(row.estimatedCostUsd)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <div
                          className={`font-bold ${
                            row.netProfitUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatUsd(row.netProfitUsd)}
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          {formatNumber(row.creditsDeducted)} cr
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-zinc-600">
                        {row.avgLatencyMs > 0 ? `${(row.avgLatencyMs / 1000).toFixed(1)}s` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="glass-panel-strong min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900/[0.06] px-5 py-3.5">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-zinc-950">
              <Layers className="h-4 w-4 text-zinc-500" />
              Top Exercises by Token Usage
            </h3>
          </div>
          {metrics.byExercise.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-zinc-500">
              No exercise token consumption recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-zinc-900/[0.05] px-5 py-2">
              {metrics.byExercise.map((ex) => {
                const pct =
                  maxExerciseTokens > 0
                    ? Math.max(4, Math.round((ex.totalTokens / maxExerciseTokens) * 100))
                    : 0;
                return (
                  <div key={ex.exerciseCode} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0 truncate">
                        <span className="font-semibold text-zinc-900">{ex.exerciseTitle}</span>
                        <span className="ml-2 font-mono text-[11px] text-zinc-400">
                          {ex.exerciseCode}
                        </span>
                      </div>
                      <span className="shrink-0 whitespace-nowrap font-bold tabular-nums text-zinc-900">
                        {formatNumber(ex.totalTokens)} tok · {ex.evaluations}x ·{' '}
                        <span className="text-zinc-600">{formatUsd(ex.estimatedCostUsd)}</span>
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-900/[0.07]">
                      <div
                        className="h-full rounded-full bg-brand-navy transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Daily P&L Ledger */}
      <div className="glass-panel-strong overflow-hidden">
        <div className="border-b border-zinc-900/[0.06] px-5 py-3.5">
          <h3 className="text-sm font-bold text-zinc-950">Daily P&amp;L Ledger</h3>
          <p className="text-xs text-zinc-500">
            Day-by-day summary across Evaluation, Handwriting OCR, and Academic Integrity.
          </p>
        </div>
        {metrics.daily.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-zinc-500">
            No daily transactions recorded in the last {metrics.periodDays} days.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-900/[0.06] bg-white/50 font-bold uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-3 py-2.5 text-right">Runs</th>
                  <th className="px-3 py-2.5 text-right">Tokens</th>
                  <th className="px-3 py-2.5 text-right">API Cost ($)</th>
                  <th className="px-3 py-2.5 text-right">Credits</th>
                  <th className="px-3 py-2.5 text-right">Revenue ($)</th>
                  <th className="px-4 py-2.5 text-right">Net P&amp;L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900/[0.05]">
                {[...metrics.daily].reverse().map((day) => (
                  <tr key={day.date} className="hover:bg-white/60">
                    <td className="px-4 py-2.5 font-mono font-semibold text-zinc-900">
                      {day.date}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-zinc-800">
                      {formatNumber(day.evaluations)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums text-zinc-950">
                      {formatNumber(day.totalTokens)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums text-zinc-700">
                      {formatUsd(day.estimatedCostUsd)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-zinc-800">
                      {formatNumber(day.creditsDeducted)} cr
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-zinc-800">
                      {formatUsd(day.billedValueUsd)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold tabular-nums ${
                        day.netProfitUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatUsd(day.netProfitUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function RoleSummaryCard({
  title,
  subtitle,
  icon: Icon,
  summary
}: {
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  summary: RoleFinancialSummary;
}): React.ReactElement {
  return (
    <div className="glass-panel-strong space-y-3 p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-zinc-950">{title}</h3>
          <p className="text-[11px] text-zinc-500">{subtitle}</p>
        </div>
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-navy text-white">
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <div>
          <div className="text-[10px] font-semibold uppercase text-zinc-500">Users / Runs</div>
          <div className="font-bold tabular-nums text-zinc-950">
            {summary.activeUsers} / {formatNumber(summary.totalRuns)}
          </div>
        </div>
        <div>
          <div className="text-[10px] font-semibold uppercase text-zinc-500">Credits</div>
          <div className="font-bold tabular-nums text-zinc-950">
            {formatNumber(summary.creditsDeducted)} cr
          </div>
        </div>
        <div>
          <div className="text-[10px] font-semibold uppercase text-zinc-500">Token Cost</div>
          <div className="font-bold tabular-nums text-zinc-800">
            {formatUsd(summary.estimatedCostUsd)}
          </div>
        </div>
        <div>
          <div className="text-[10px] font-semibold uppercase text-zinc-500">Net Profit</div>
          <div
            className={`font-extrabold tabular-nums ${
              summary.netProfitUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {formatUsd(summary.netProfitUsd)} ({summary.marginPercent.toFixed(0)}%)
          </div>
        </div>
      </div>
    </div>
  );
}

export function FinanceUsersProfitSection({
  metrics
}: {
  metrics: TokenMetricsResponse;
}): React.ReactElement {
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'STUDENT' | 'INSTRUCTOR'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<'credits' | 'cost' | 'profit' | 'tokens'>('credits');

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return metrics.byUser
      .filter((u) => {
        if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
        if (!q) return true;
        return (
          u.name.toLowerCase().includes(q) || (u.email?.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a: UserConsumptionMetricsRow, b: UserConsumptionMetricsRow) => {
        if (sortBy === 'cost') return b.estimatedCostUsd - a.estimatedCostUsd;
        if (sortBy === 'profit') return b.netProfitUsd - a.netProfitUsd;
        if (sortBy === 'tokens') return b.totalTokens - a.totalTokens;
        return b.totalCreditsDeducted - a.totalCreditsDeducted || b.totalTokens - a.totalTokens;
      });
  }, [metrics.byUser, roleFilter, searchQuery, sortBy]);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-3">
        <RoleSummaryCard
          title="Students Consumption & Profit"
          subtitle="Self-paid evaluations & OCR runs"
          icon={GraduationCap}
          summary={metrics.byRole.student}
        />
        <RoleSummaryCard
          title="Instructors Consumption & Profit"
          subtitle="Sponsored grading + Academic Integrity"
          icon={UserCheck}
          summary={metrics.byRole.instructor}
        />
        <div className="glass-panel-strong space-y-3 border-amber-200/80 bg-amber-50/35 p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-amber-950">
                Self-Study Platform Cost
              </h3>
              <p className="text-[11px] text-amber-800">
                Official exam AI detection absorbed by EdumenAI
              </p>
            </div>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-900 text-white">
              <Coins className="h-4 w-4" />
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
            <div>
              <div className="text-[10px] font-semibold uppercase text-amber-800">Scans</div>
              <div className="font-bold tabular-nums text-amber-950">
                {formatNumber(metrics.summary.totalSelfStudyIntegrityRuns)}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase text-amber-800">Tokens</div>
              <div className="font-bold tabular-nums text-amber-950">
                {formatNumber(metrics.summary.selfStudyAbsorbedTokens)}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase text-amber-800">API Cost</div>
              <div className="font-extrabold tabular-nums text-rose-700">
                {formatUsd(metrics.summary.selfStudyAbsorbedCostUsd)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Per-User Consumption & Profit Table */}
      <section className="glass-panel-strong overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-900/[0.06] px-5 py-4">
          <div>
            <h3 className="text-sm font-extrabold text-zinc-950">
              Per-User Token Costs, Credit Consumption &amp; Profit
            </h3>
            <p className="text-xs text-zinc-500">
              Audit individual Students and Instructors across Evaluation, OCR, and Academic
              Integrity.
            </p>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="flex max-w-full flex-wrap rounded-xl border border-zinc-200/80 bg-white/75 p-0.5 text-xs font-semibold sm:inline-flex">
              {(['ALL', 'STUDENT', 'INSTRUCTOR'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRoleFilter(r)}
                  className={`rounded-lg px-2.5 py-1 transition-colors ${
                    roleFilter === r
                      ? 'bg-brand-navy text-white'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  {r === 'ALL' ? 'All Users' : r === 'STUDENT' ? 'Students' : 'Instructors'}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-auto">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search user or email..."
                className="glass-input !w-full sm:!w-48 !py-1.5 !pl-8 !text-xs"
              />
            </div>

            <select
              aria-label="Sort users by metric"
              value={sortBy}
              onChange={(e) =>
                setSortBy(e.target.value as 'credits' | 'cost' | 'profit' | 'tokens')
              }
              className="glass-input !w-full sm:!w-auto !py-1.5 !text-xs font-medium"
            >
              <option value="credits">Sort: Credits Used</option>
              <option value="cost">Sort: Token Cost ($)</option>
              <option value="profit">Sort: Net Profit ($)</option>
              <option value="tokens">Sort: Total Tokens</option>
            </select>
          </div>
        </div>

        {filteredUsers.length === 0 ? (
          <p className="px-5 py-10 text-center text-xs text-zinc-500">
            No credit or token consumption recorded for the selected filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-900/[0.06] bg-white/55 font-bold uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-4 py-2.5">User</th>
                  <th className="px-3 py-2.5">Role</th>
                  <th className="px-3 py-2.5 text-right">Balance</th>
                  <th className="px-3 py-2.5">Operations Breakdown</th>
                  <th className="px-3 py-2.5 text-right">Tokens</th>
                  <th className="px-3 py-2.5 text-right">Token Cost ($)</th>
                  <th className="px-3 py-2.5 text-right">Credits / Rev ($)</th>
                  <th className="px-4 py-2.5 text-right">Net Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900/[0.05]">
                {filteredUsers.map((u) => (
                  <tr key={u.userId} className="hover:bg-white/70">
                    <td className="px-4 py-3">
                      <div className="font-bold text-zinc-950">{u.name}</div>
                      {u.email && <div className="text-[11px] text-zinc-500">{u.email}</div>}
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                          u.role === 'INSTRUCTOR'
                            ? 'border-brand-navy/25 bg-brand-navy/[0.06] text-brand-navy'
                            : 'border-zinc-200 bg-zinc-100 text-zinc-700'
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums text-zinc-700">
                      {formatNumber(u.creditBalance)} cr
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1 text-[10px] font-semibold">
                        {u.evaluationRuns > 0 && (
                          <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-zinc-700">
                            Eval {u.evaluationRuns}x ({u.evaluationCredits} cr)
                          </span>
                        )}
                        {u.ocrRuns > 0 && (
                          <span className="rounded bg-sky-50 px-1.5 py-0.5 text-sky-800">
                            OCR {u.ocrRuns}x ({u.ocrCredits} cr)
                          </span>
                        )}
                        {u.integrityRuns > 0 && (
                          <span className="rounded border border-brand-navy/15 bg-brand-navy/[0.05] px-1.5 py-0.5 text-brand-navy">
                            Int {u.integrityRuns}x ({u.integrityCredits} cr)
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-bold tabular-nums text-zinc-900">
                      {formatNumber(u.totalTokens)}
                    </td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums text-zinc-700">
                      {formatUsd(u.estimatedCostUsd)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <div className="font-bold text-zinc-950">
                        {formatNumber(u.totalCreditsDeducted)} cr
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {formatUsd(u.billedValueUsd)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <div
                        className={`font-extrabold ${
                          u.netProfitUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatUsd(u.netProfitUsd)}
                      </div>
                      <div className="text-[10px] text-zinc-400">
                        {u.marginPercent.toFixed(1)}%
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
