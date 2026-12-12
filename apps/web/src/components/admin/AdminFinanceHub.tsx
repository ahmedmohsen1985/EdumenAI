'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type {
  FinanceResetResponse,
  ResetFinanceCountersMode,
  TokenMetricsResponse
} from '@edumenai/shared';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Coins,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Users,
  X
} from 'lucide-react';
import {
  downloadTokenMetricsExport,
  fetchTokenMetrics,
  resetFinanceCountersAdmin
} from '../../lib/admin-settings-api';
import { AnimatedModal, PageEntrance, SlidingTabButton } from '../ui/MotionPrimitives';
import {
  FinanceOverviewSection,
  FinanceUsersProfitSection
} from './FinanceAnalyticsSections';
import { IntegritySettingsCard } from './IntegritySettingsCard';
import { TokenMetricsAndBilling } from './TokenMetricsAndBilling';

type FinanceTab = 'overview' | 'users' | 'billing';

const PERIOD_OPTIONS = [
  { days: 7, label: '7d' },
  { days: 30, label: '30d' },
  { days: 90, label: '90d' }
] as const;

export function AdminFinanceHub(): React.ReactElement {
  const [activeTab, setActiveTab] = useState<FinanceTab>('overview');
  const [periodDays, setPeriodDays] = useState<number>(30);
  const [selectedModelFilter, setSelectedModelFilter] = useState<string>('');
  const [metrics, setMetrics] = useState<TokenMetricsResponse | null>(null);
  const [metricsLoading, setMetricsLoading] = useState<boolean>(true);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'csv' | 'xlsx' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isResetOpen, setIsResetOpen] = useState<boolean>(false);
  const [resetMode, setResetMode] = useState<'counters_only' | 'purge_test_data'>('counters_only');
  const [resetUserBalances, setResetUserBalances] = useState<boolean>(false);
  const [confirmResetText, setConfirmResetText] = useState<string>('');
  const [resetPreview, setResetPreview] = useState<FinanceResetResponse | null>(null);
  const [isResetPreviewLoading, setIsResetPreviewLoading] = useState<boolean>(false);
  const [isResetSubmitting, setIsResetSubmitting] = useState<boolean>(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccessMessage, setResetSuccessMessage] = useState<string | null>(null);

  const loadMetrics = useCallback(
    async (days: number, model: string, force = false) => {
      setMetricsLoading(true);
      setMetricsError(null);
      try {
        const res = await fetchTokenMetrics(days, {
          force,
          model: model.trim() || null
        });
        setMetrics(res);
      } catch (err: unknown) {
        setMetricsError(err instanceof Error ? err.message : 'Failed to load financial metrics.');
      } finally {
        setMetricsLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadMetrics(periodDays, selectedModelFilter, false);
  }, [loadMetrics, periodDays, selectedModelFilter]);

  const handleExport = async (format: 'csv' | 'xlsx'): Promise<void> => {
    setExportingFormat(format);
    setExportError(null);
    try {
      await downloadTokenMetricsExport(periodDays, format, selectedModelFilter.trim() || null);
    } catch (err: unknown) {
      setExportError(
        err instanceof Error ? err.message : `Failed to export ${format.toUpperCase()} report.`
      );
    } finally {
      setExportingFormat(null);
    }
  };

  const handleOpenResetModal = async (): Promise<void> => {
    setIsResetOpen(true);
    setResetMode('counters_only');
    setResetUserBalances(false);
    setConfirmResetText('');
    setResetPreview(null);
    setResetError(null);
    setResetSuccessMessage(null);
    setIsResetPreviewLoading(true);
    try {
      const preview = await resetFinanceCountersAdmin({ dryRun: true });
      setResetPreview(preview);
    } catch (err: unknown) {
      setResetPreview(null);
      setResetError(
        err instanceof Error ? err.message : 'Failed to inspect current operational counters.'
      );
    } finally {
      setIsResetPreviewLoading(false);
    }
  };

  const executeFinanceReset = async (modeOverride?: ResetFinanceCountersMode): Promise<void> => {
    if (isResetSubmitting || isResetPreviewLoading || !resetPreview) return;
    const activeMode = modeOverride ?? resetMode;
    if (activeMode === 'purge_test_data' && confirmResetText.trim().toUpperCase() !== 'RESET') {
      setResetError('Type RESET to confirm deleting test operational data.');
      return;
    }

    setResetError(null);
    setIsResetSubmitting(true);
    try {
      const result = await resetFinanceCountersAdmin({
        mode: activeMode,
        resetUserBalances: activeMode === 'purge_test_data' ? resetUserBalances : false,
        ...(activeMode === 'purge_test_data' ? { confirmText: confirmResetText.trim() } : {}),
        dryRun: false
      });

      if (activeMode === 'restore_history') {
        setResetSuccessMessage('Full historical financial counters have been restored.');
      } else if (activeMode === 'counters_only') {
        setResetSuccessMessage(
          'Analytics counters reset cleanly from this moment forward. Student submissions, reports, and balances remain intact.'
        );
      } else {
        setResetSuccessMessage(
          `Cleared ${result.counts.submissions} submissions, ${result.counts.evaluationReports} reports, ${result.counts.creditTransactions} credit transactions, and ${result.counts.coTeacherSessions} Co-Teacher sessions.`
        );
      }

      const refreshedPreview = await resetFinanceCountersAdmin({ dryRun: true });
      setResetPreview(refreshedPreview);
      setConfirmResetText('');
      await loadMetrics(periodDays, selectedModelFilter, true);
    } catch (err: unknown) {
      setResetError(err instanceof Error ? err.message : 'Failed to reset financial counters.');
    } finally {
      setIsResetSubmitting(false);
    }
  };

  return (
    <PageEntrance className="space-y-6">
      {/* Header + Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
            Finance, Credits &amp; Accountant Metrics
          </h1>
          <p className="mt-1 text-sm text-zinc-600">
            Unified P&amp;L across Examiner Evaluation, Handwriting OCR, Academic Integrity, and
            per-user profitability.
          </p>
          {metrics?.metricsResetAt && (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#b79043]/40 bg-[#b79043]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#10243d]">
              <RotateCcw className="h-3 w-3 text-[#b79043]" />
              <span>
                Counters reset on {new Date(metrics.metricsResetAt).toLocaleString()}
              </span>
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select
            aria-label="Filter metrics by model"
            value={selectedModelFilter}
            onChange={(e) => setSelectedModelFilter(e.target.value)}
            className="glass-input !w-auto max-w-full sm:max-w-[220px] !py-1.5 !text-xs font-medium"
          >
            <option value="">All Models</option>
            {(metrics?.availableModels ?? []).map((item) => (
              <option key={item.key} value={item.key}>
                {item.model} ({item.provider} · {item.evaluations}x)
              </option>
            ))}
          </select>

          <div
            role="tablist"
            aria-label="Metrics time period"
            className="glass-panel inline-flex gap-1 p-1"
          >
            {PERIOD_OPTIONS.map((opt) => (
              <SlidingTabButton
                key={opt.days}
                asTab
                layoutId="finance-period-pill"
                isActive={periodDays === opt.days}
                onClick={() => setPeriodDays(opt.days)}
                className="!rounded-lg !px-3 !py-1 !text-xs"
              >
                {opt.label}
              </SlidingTabButton>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleExport('csv')}
            disabled={exportingFormat !== null || metricsLoading}
            className="glass-btn-secondary !inline-flex !items-center !gap-1.5 !px-3 !py-1.5 !text-xs disabled:opacity-60"
          >
            {exportingFormat === 'csv' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExport('xlsx')}
            disabled={exportingFormat !== null || metricsLoading}
            className="glass-btn-primary !inline-flex !items-center !gap-1.5 !px-3 !py-1.5 !text-xs disabled:opacity-60"
          >
            {exportingFormat === 'xlsx' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5" />
            )}
            <span>Export Excel (.xlsx)</span>
          </button>

          <button
            type="button"
            onClick={() => void handleOpenResetModal()}
            disabled={metricsLoading}
            className="glass-btn-secondary !inline-flex !items-center !gap-1.5 !px-3 !py-1.5 !text-xs disabled:opacity-60"
            title="Zero P&L counters for Go-Live or purge test operational data safely"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#b79043]" />
            <span>Reset Counters</span>
          </button>

          <button
            type="button"
            onClick={() => void loadMetrics(periodDays, selectedModelFilter, true)}
            disabled={metricsLoading}
            aria-label="Refresh financial metrics"
            className="glass-btn-secondary !p-2"
          >
            <RefreshCw className={`h-4 w-4 ${metricsLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Main Finance Hub Tabs */}
      <div
        role="tablist"
        aria-label="Finance & analytics sections"
        className="glass-panel flex max-w-full flex-wrap gap-1 p-1 sm:inline-flex"
      >
        <SlidingTabButton
          asTab
          layoutId="finance-main-tab-pill"
          isActive={activeTab === 'overview'}
          onClick={() => setActiveTab('overview')}
          className="!px-4 !py-2 !text-xs"
        >
          <BarChart3 className="h-3.5 w-3.5" />
          <span>P&amp;L &amp; Operations</span>
        </SlidingTabButton>

        <SlidingTabButton
          asTab
          layoutId="finance-main-tab-pill"
          isActive={activeTab === 'users'}
          onClick={() => setActiveTab('users')}
          className="!px-4 !py-2 !text-xs"
        >
          <Users className="h-3.5 w-3.5" />
          <span>Users &amp; Profit ({metrics?.byUser.length ?? 0})</span>
        </SlidingTabButton>

        <SlidingTabButton
          asTab
          layoutId="finance-main-tab-pill"
          isActive={activeTab === 'billing'}
          onClick={() => setActiveTab('billing')}
          className="!px-4 !py-2 !text-xs"
        >
          <Coins className="h-3.5 w-3.5" />
          <span>Billing, Pricing &amp; Integrity</span>
        </SlidingTabButton>
      </div>

      {(metricsError || exportError) && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-200/80 bg-rose-50/85 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{exportError || metricsError}</span>
        </div>
      )}

      {activeTab !== 'billing' && metricsLoading && !metrics ? (
        <div className="glass-panel flex items-center gap-3 p-8">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
          <span className="text-sm font-medium text-zinc-700">
            Loading financial &amp; token metrics...
          </span>
        </div>
      ) : null}

      {activeTab === 'overview' && metrics && <FinanceOverviewSection metrics={metrics} />}

      {activeTab === 'users' && metrics && <FinanceUsersProfitSection metrics={metrics} />}

      {activeTab === 'billing' && (
        <div className="space-y-8">
          <TokenMetricsAndBilling
            showMetricsSection={false}
            onBillingSaved={() => void loadMetrics(periodDays, selectedModelFilter, true)}
          />
          <IntegritySettingsCard />
        </div>
      )}

      {/* Reset Finance Counters Modal */}
      <AnimatedModal
        open={isResetOpen}
        onClose={() => {
          if (!isResetSubmitting) setIsResetOpen(false);
        }}
        ariaLabelledBy="reset-finance-title"
        className="max-w-xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-2 border-b border-zinc-200/70 bg-white/60 px-4 py-4 sm:px-6">
          <h2 id="reset-finance-title" className="text-base font-bold text-zinc-900">
            Reset Financial &amp; Usage Counters
          </h2>
          <button
            type="button"
            onClick={() => {
              if (!isResetSubmitting) setIsResetOpen(false);
            }}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-900/5 hover:text-zinc-700"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4 sm:p-6">
          {resetError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/90 p-3 text-xs text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{resetError}</span>
            </div>
          )}

          {resetSuccessMessage && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/90 p-3 text-xs text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{resetSuccessMessage}</span>
            </div>
          )}

          {isResetPreviewLoading ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50/80 py-8 text-sm text-zinc-600">
              <Loader2 className="h-4 w-4 animate-spin text-[#10243d]" />
              <span>Inspecting current operational counts...</span>
            </div>
          ) : (
            <>
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setResetMode('counters_only');
                    setResetError(null);
                  }}
                  className={`w-full rounded-xl border p-3.5 text-left transition ${
                    resetMode === 'counters_only'
                      ? 'border-[#10243d] bg-[#10243d]/[0.04] ring-1 ring-[#10243d]/20'
                      : 'border-zinc-200 bg-white hover:border-zinc-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-[#10243d]" />
                      <span className="text-sm font-semibold text-zinc-900">
                        Zero Analytics Counters Only (Recommended — Safe on Live)
                      </span>
                    </div>
                    <span className="rounded-full bg-[#b79043]/15 px-2 py-0.5 text-[10px] font-semibold text-[#8c6c2d]">
                      Reversible
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-zinc-600">
                    Sets a fresh baseline timestamp so Finance P&amp;L, Token Metrics, and Exports
                    start at 0 from now forward. Keeps 100% of student reports, submissions, and
                    user credit balances intact.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setResetMode('purge_test_data');
                    setResetError(null);
                  }}
                  className={`w-full rounded-xl border p-3.5 text-left transition ${
                    resetMode === 'purge_test_data'
                      ? 'border-rose-400 bg-rose-50/40 ring-1 ring-rose-300/60'
                      : 'border-zinc-200 bg-white hover:border-zinc-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-rose-600" />
                      <span className="text-sm font-semibold text-zinc-900">
                        Pre-Launch Deep Clean (Purge Test Operational Data)
                      </span>
                    </div>
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                      Permanent
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-zinc-600">
                    Permanently deletes test submissions, reports, credit transactions, Co-Teacher
                    sessions, and notifications while keeping all Exercises, Prompts, Mark Schemes,
                    AI/Telegram Settings, and User accounts untouched.
                  </p>
                </button>
              </div>

              {resetPreview && (
                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/80 p-3 text-xs text-zinc-700">
                  <div className="font-semibold text-zinc-800">
                    {resetMode === 'purge_test_data'
                      ? 'Records that will be deleted:'
                      : 'Current operational records (preserved in Counters-Only mode):'}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                    <span>Submissions: {resetPreview.counts.submissions}</span>
                    <span>Reports: {resetPreview.counts.evaluationReports}</span>
                    <span>Transactions: {resetPreview.counts.creditTransactions}</span>
                    <span>Paper PDFs: {resetPreview.counts.paperAssets}</span>
                    <span>Co-Teacher Sessions: {resetPreview.counts.coTeacherSessions}</span>
                    <span>Notifications: {resetPreview.counts.notifications}</span>
                  </div>
                </div>
              )}

              {resetMode === 'purge_test_data' && (
                <div className="space-y-3 rounded-xl border border-rose-200/80 bg-rose-50/50 p-3.5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-800">
                    <input
                      type="checkbox"
                      checked={resetUserBalances}
                      onChange={(e) => setResetUserBalances(e.target.checked)}
                      className="h-4 w-4 rounded border-zinc-300 text-[#10243d]"
                    />
                    <span>
                      Also reset all user credit balances to 0 (
                      {resetPreview?.counts.usersWithNonZeroBalance ?? 0} non-zero accounts)
                    </span>
                  </label>

                  <div className="space-y-1">
                    <label
                      htmlFor="confirm-reset-input"
                      className="block text-xs font-semibold text-rose-900"
                    >
                      Type <span className="font-mono">RESET</span> to confirm permanent deletion:
                    </label>
                    <input
                      id="confirm-reset-input"
                      type="text"
                      value={confirmResetText}
                      onChange={(e) => setConfirmResetText(e.target.value)}
                      placeholder="RESET"
                      className="glass-input font-mono text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div>
                  {(metrics?.metricsResetAt || resetPreview?.metricsResetAt) && (
                    <button
                      type="button"
                      onClick={() => void executeFinanceReset('restore_history')}
                      disabled={isResetSubmitting || isResetPreviewLoading || !resetPreview}
                      className="glass-btn-secondary !py-2 text-xs"
                    >
                      Restore Full History
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsResetOpen(false)}
                    disabled={isResetSubmitting}
                    className="glass-btn-secondary !py-2 text-xs"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => void executeFinanceReset()}
                    disabled={
                      isResetSubmitting ||
                      isResetPreviewLoading ||
                      !resetPreview ||
                      (resetMode === 'purge_test_data' &&
                        confirmResetText.trim().toUpperCase() !== 'RESET')
                    }
                    className={`!inline-flex !items-center !gap-1.5 !rounded-xl !px-4 !py-2 text-xs font-semibold text-white transition disabled:opacity-50 ${
                      resetMode === 'purge_test_data'
                        ? 'bg-rose-600 hover:bg-rose-700'
                        : 'bg-[#10243d] hover:bg-[#193558]'
                    }`}
                  >
                    {isResetSubmitting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Applying...</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>
                          {resetMode === 'purge_test_data'
                            ? 'Purge Test Data & Zero Counters'
                            : 'Zero Counters Now'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </AnimatedModal>
    </PageEntrance>
  );
}
