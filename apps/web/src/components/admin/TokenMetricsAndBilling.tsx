'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  InstructorModelMode,
  ModelPricingOverrideView,
  OpenRouterModelInfo,
  PlatformBillingConfigView,
  TokenMetricsResponse
} from '@edumenai/shared';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Calculator,
  CheckCircle2,
  Clock,
  Coins,
  DollarSign,
  Download,
  FileSpreadsheet,
  Layers,
  Loader2,
  Percent,
  Plus,
  Receipt,
  RefreshCw,
  Save,
  ShieldBan,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp
} from 'lucide-react';
import {
  deleteModelPricingOverride,
  downloadTokenMetricsExport,
  fetchBillingConfig,
  fetchModelPricingOverrides,
  fetchTokenMetrics,
  saveModelPricingOverride,
  searchAdminAiModels,
  updateBillingConfig
} from '../../lib/admin-settings-api';
import {
  ModelSearchCombobox,
  type ModelSearchCapability
} from '../ai/ModelSearchCombobox';
import { SlidingTabButton } from '../ui/MotionPrimitives';

const PERIOD_OPTIONS = [
  { days: 7, label: '7d' },
  { days: 30, label: '30d' },
  { days: 90, label: '90d' }
] as const;

const SIMULATOR_PRESETS = [
  { label: 'Short Essay (800 / 400)', input: 800, output: 400 },
  { label: 'Standard Exam (1,200 / 600)', input: 1200, output: 600 },
  { label: 'Long + OCR (3,000 / 1,200)', input: 3000, output: 1200 }
] as const;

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

export function TokenMetricsAndBilling({
  showMetricsSection = true,
  onBillingSaved
}: {
  showMetricsSection?: boolean;
  onBillingSaved?: () => void;
} = {}): React.ReactElement {
  // Token metrics & P&L state
  const [periodDays, setPeriodDays] = useState<number>(30);
  const [selectedModelFilter, setSelectedModelFilter] = useState<string>('');
  const [metrics, setMetrics] = useState<TokenMetricsResponse | null>(null);
  const [metricsLoading, setMetricsLoading] = useState<boolean>(true);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'csv' | 'xlsx' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Billing config state
  const [billing, setBilling] = useState<PlatformBillingConfigView | null>(null);
  const [creditUsdValue, setCreditUsdValue] = useState<string>('0.002');
  const [markupPercent, setMarkupPercent] = useState<string>('30');
  const [tokensPerCredit, setTokensPerCredit] = useState<string>('1000');
  const [welcomeBonusCredits, setWelcomeBonusCredits] = useState<string>('50');
  const [lowCreditThreshold, setLowCreditThreshold] = useState<string>('10');
  const [enforceCredits, setEnforceCredits] = useState<boolean>(false);
  const [instructorModelMode, setInstructorModelMode] =
    useState<InstructorModelMode>('OPEN_CATALOG');
  const [instructorMaxPrice, setInstructorMaxPrice] = useState<string>('');
  const [billingLoading, setBillingLoading] = useState<boolean>(true);
  const [billingSaving, setBillingSaving] = useState<boolean>(false);
  const [billingStatus, setBillingStatus] = useState<{ ok: boolean; message: string } | null>(
    null
  );

  // Live Cost Simulator state
  const [simModelId, setSimModelId] = useState<string | null>(null);
  const [simModelInfo, setSimModelInfo] = useState<OpenRouterModelInfo | null>(null);
  const [simInputTokens, setSimInputTokens] = useState<string>('1200');
  const [simOutputTokens, setSimOutputTokens] = useState<string>('600');

  // Model Pricing Overrides state
  const [overrides, setOverrides] = useState<ModelPricingOverrideView[]>([]);
  const [overridesLoading, setOverridesLoading] = useState<boolean>(true);
  const [overrideProvider, setOverrideProvider] = useState<string>('openrouter');
  const [overrideModel, setOverrideModel] = useState<string>('');
  const [overrideDisplayName, setOverrideDisplayName] = useState<string>('');
  const [overrideInputPrice, setOverrideInputPrice] = useState<string>('0');
  const [overrideOutputPrice, setOverrideOutputPrice] = useState<string>('0');
  const [overrideAllowed, setOverrideAllowed] = useState<boolean>(true);
  const [overrideBlocked, setOverrideBlocked] = useState<boolean>(false);
  const [overrideNotes, setOverrideNotes] = useState<string>('');
  const [overrideSaving, setOverrideSaving] = useState<boolean>(false);
  const [busyOverrideId, setBusyOverrideId] = useState<string | null>(null);
  const [overrideStatus, setOverrideStatus] = useState<{ ok: boolean; message: string } | null>(
    null
  );

  const fetchAdminCatalog = useCallback(
    (params: { query: string; capability: ModelSearchCapability; refresh: boolean }) =>
      searchAdminAiModels(params),
    []
  );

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
        setMetricsError(err instanceof Error ? err.message : 'Failed to load token metrics.');
      } finally {
        setMetricsLoading(false);
      }
    },
    []
  );

  const loadBilling = useCallback(async (force = false) => {
    setBillingLoading(true);
    try {
      const cfg = await fetchBillingConfig({ force });
      setBilling(cfg);
      setCreditUsdValue(String(cfg.creditUsdValue));
      setMarkupPercent(String(cfg.markupPercent));
      setTokensPerCredit(String(cfg.tokensPerCredit));
      setWelcomeBonusCredits(String(cfg.welcomeBonusCredits));
      setLowCreditThreshold(String(cfg.lowCreditThreshold));
      setEnforceCredits(cfg.enforceCredits);
      setInstructorModelMode(cfg.instructorModelMode);
      setInstructorMaxPrice(
        cfg.instructorMaxPricePerMillion !== null &&
          cfg.instructorMaxPricePerMillion !== undefined
          ? String(cfg.instructorMaxPricePerMillion)
          : ''
      );
    } catch (err: unknown) {
      setBillingStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to load billing settings.'
      });
    } finally {
      setBillingLoading(false);
    }
  }, []);

  const loadOverrides = useCallback(async (force = false) => {
    setOverridesLoading(true);
    try {
      const list = await fetchModelPricingOverrides({ force });
      setOverrides(list);
    } catch (err: unknown) {
      setOverrideStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to load pricing overrides.'
      });
    } finally {
      setOverridesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (showMetricsSection) {
      void loadMetrics(periodDays, selectedModelFilter, false);
    }
  }, [showMetricsSection, loadMetrics, periodDays, selectedModelFilter]);

  useEffect(() => {
    void loadBilling(false);
    void loadOverrides(false);
  }, [loadBilling, loadOverrides]);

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

  const handleSaveBilling = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const parsedCreditUsd = Number.parseFloat(creditUsdValue);
    const parsedMarkup = Number.parseFloat(markupPercent);
    const parsedTpc = Number.parseInt(tokensPerCredit, 10);
    const parsedWelcome = Number.parseInt(welcomeBonusCredits, 10);
    const parsedLow = Number.parseInt(lowCreditThreshold, 10);

    if (!Number.isFinite(parsedCreditUsd) || parsedCreditUsd < 0.0001 || parsedCreditUsd > 1) {
      setBillingStatus({
        ok: false,
        message: 'Credit Value ($ / 1 Credit) must be between $0.0001 and $1.00.'
      });
      return;
    }
    if (!Number.isFinite(parsedMarkup) || parsedMarkup < 0 || parsedMarkup > 500) {
      setBillingStatus({
        ok: false,
        message: 'Platform Markup (%) must be between 0% and 500%.'
      });
      return;
    }
    if (!Number.isFinite(parsedTpc) || parsedTpc < 100 || parsedTpc > 100_000) {
      setBillingStatus({
        ok: false,
        message: 'Fallback Tokens per Credit must be an integer between 100 and 100,000.'
      });
      return;
    }
    if (!Number.isFinite(parsedWelcome) || parsedWelcome < 0 || parsedWelcome > 10_000) {
      setBillingStatus({
        ok: false,
        message: 'Welcome Bonus Credits must be an integer between 0 and 10,000.'
      });
      return;
    }
    if (!Number.isFinite(parsedLow) || parsedLow < 0 || parsedLow > 1_000) {
      setBillingStatus({
        ok: false,
        message: 'Low-Credit Threshold must be an integer between 0 and 1,000.'
      });
      return;
    }

    let parsedMaxPrice: number | null = null;
    if (instructorMaxPrice.trim() !== '') {
      const candidate = Number.parseFloat(instructorMaxPrice);
      if (!Number.isFinite(candidate) || candidate < 0.01 || candidate > 1000) {
        setBillingStatus({
          ok: false,
          message: 'Max Output Price ($/1M) must be between $0.01 and $1,000 (or leave blank).'
        });
        return;
      }
      parsedMaxPrice = candidate;
    }

    setBillingSaving(true);
    setBillingStatus(null);
    try {
      const updated = await updateBillingConfig({
        creditUsdValue: parsedCreditUsd,
        markupPercent: parsedMarkup,
        tokensPerCredit: parsedTpc,
        welcomeBonusCredits: parsedWelcome,
        lowCreditThreshold: parsedLow,
        enforceCredits,
        instructorModelMode,
        instructorMaxPricePerMillion: parsedMaxPrice
      });
      setBilling(updated);
      setBillingStatus({
        ok: true,
        message: 'Smart credit billing & model policy saved.'
      });
      if (showMetricsSection) {
        void loadMetrics(periodDays, selectedModelFilter, true);
      }
      onBillingSaved?.();
    } catch (err: unknown) {
      setBillingStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to save billing settings.'
      });
    } finally {
      setBillingSaving(false);
    }
  };

  const handleSaveOverride = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const trimmedModel = overrideModel.trim();
    const trimmedProvider = overrideProvider.trim() || 'openrouter';
    const parsedIn = Number.parseFloat(overrideInputPrice);
    const parsedOut = Number.parseFloat(overrideOutputPrice);

    if (!trimmedModel) {
      setOverrideStatus({ ok: false, message: 'Select or enter a model ID first.' });
      return;
    }
    if (!Number.isFinite(parsedIn) || parsedIn < 0 || parsedIn > 5000) {
      setOverrideStatus({ ok: false, message: 'Input price ($/1M) must be between 0 and 5000.' });
      return;
    }
    if (!Number.isFinite(parsedOut) || parsedOut < 0 || parsedOut > 5000) {
      setOverrideStatus({
        ok: false,
        message: 'Output price ($/1M) must be between 0 and 5000.'
      });
      return;
    }

    setOverrideSaving(true);
    setOverrideStatus(null);
    try {
      await saveModelPricingOverride({
        provider: trimmedProvider,
        model: trimmedModel,
        displayName: overrideDisplayName.trim() || null,
        inputPricePerMillion: parsedIn,
        outputPricePerMillion: parsedOut,
        allowedForInstructors: overrideAllowed,
        isBlocked: overrideBlocked,
        notes: overrideNotes.trim() || null
      });
      setOverrideModel('');
      setOverrideDisplayName('');
      setOverrideInputPrice('0');
      setOverrideOutputPrice('0');
      setOverrideAllowed(true);
      setOverrideBlocked(false);
      setOverrideNotes('');
      await loadOverrides(true);
      setOverrideStatus({
        ok: true,
        message: `Saved pricing & access override for ${trimmedModel}.`
      });
    } catch (err: unknown) {
      setOverrideStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to save pricing override.'
      });
    } finally {
      setOverrideSaving(false);
    }
  };

  const handleToggleOverrideFlag = async (
    row: ModelPricingOverrideView,
    field: 'allowedForInstructors' | 'isBlocked'
  ): Promise<void> => {
    setBusyOverrideId(row.id);
    setOverrideStatus(null);
    try {
      const updated = await saveModelPricingOverride({
        provider: row.provider,
        model: row.model,
        displayName: row.displayName,
        inputPricePerMillion: row.inputPricePerMillion,
        outputPricePerMillion: row.outputPricePerMillion,
        allowedForInstructors:
          field === 'allowedForInstructors'
            ? !row.allowedForInstructors
            : row.allowedForInstructors,
        isBlocked: field === 'isBlocked' ? !row.isBlocked : row.isBlocked,
        notes: row.notes
      });
      setOverrides((prev) => prev.map((item) => (item.id === row.id ? updated : item)));
    } catch (err: unknown) {
      setOverrideStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to update override flag.'
      });
    } finally {
      setBusyOverrideId(null);
    }
  };

  const handleDeleteOverride = async (row: ModelPricingOverrideView): Promise<void> => {
    setBusyOverrideId(row.id);
    setOverrideStatus(null);
    try {
      await deleteModelPricingOverride(row.id);
      setOverrides((prev) => prev.filter((item) => item.id !== row.id));
      setOverrideStatus({ ok: true, message: `Deleted override for ${row.model}.` });
    } catch (err: unknown) {
      setOverrideStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to delete override.'
      });
    } finally {
      setBusyOverrideId(null);
    }
  };

  const liveCreditsPerDollar = useMemo(() => {
    const val = Number.parseFloat(creditUsdValue);
    if (!Number.isFinite(val) || val <= 0) return null;
    return Math.round(1 / val);
  }, [creditUsdValue]);

  const simulation = useMemo(() => {
    const inTokens = Math.max(0, Number.parseInt(simInputTokens, 10) || 0);
    const outTokens = Math.max(0, Number.parseInt(simOutputTokens, 10) || 0);
    const unitCreditUsd = Number.parseFloat(creditUsdValue);
    const safeUnitUsd =
      Number.isFinite(unitCreditUsd) && unitCreditUsd > 0 ? unitCreditUsd : 0.002;
    const parsedMarkup = Number.parseFloat(markupPercent);
    const safeMarkup = Number.isFinite(parsedMarkup) && parsedMarkup >= 0 ? parsedMarkup : 30;
    const parsedTpc = Number.parseInt(tokensPerCredit, 10);
    const safeTpc = Number.isFinite(parsedTpc) && parsedTpc > 0 ? parsedTpc : 1000;

    if (!simModelInfo) {
      const fallbackCredits = Math.max(1, Math.ceil((inTokens + outTokens) / safeTpc));
      return {
        priced: false,
        apiCostUsd: 0,
        creditsCharged: fallbackCredits,
        billedValueUsd: fallbackCredits * safeUnitUsd,
        profitUsd: fallbackCredits * safeUnitUsd,
        marginPct: 100
      };
    }

    const apiCostUsd =
      (inTokens / 1_000_000) * simModelInfo.inputPricePerMillion +
      (outTokens / 1_000_000) * simModelInfo.outputPricePerMillion;
    const rawBilledUsd = apiCostUsd * (1 + safeMarkup / 100);
    const creditsCharged = Math.max(1, Math.ceil(rawBilledUsd / safeUnitUsd));
    const billedValueUsd = creditsCharged * safeUnitUsd;
    const profitUsd = billedValueUsd - apiCostUsd;
    const marginPct = billedValueUsd > 0 ? (profitUsd / billedValueUsd) * 100 : 0;

    return {
      priced: true,
      apiCostUsd,
      creditsCharged,
      billedValueUsd,
      profitUsd,
      marginPct
    };
  }, [simModelInfo, simInputTokens, simOutputTokens, creditUsdValue, markupPercent, tokensPerCredit]);

  const maxExerciseTokens = metrics?.byExercise[0]?.totalTokens ?? 0;

  return (
    <div className="space-y-8">
      {/* Section 3: Token Consumption & P&L Metrics */}
      {showMetricsSection && (
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-zinc-950">
              <BarChart3 className="h-5 w-5 text-zinc-700" />
              Token Consumption &amp; P&amp;L Accounting
            </h2>
            <p className="mt-0.5 text-xs text-zinc-600">
              Non-preview AI token usage, actual API cost, billed credit revenue, and accountant
              exports across providers and exercises.
            </p>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {/* Filter by Model */}
            <select
              aria-label="Filter metrics by model"
              value={selectedModelFilter}
              onChange={(e) => setSelectedModelFilter(e.target.value)}
              className="glass-input !w-auto max-w-full sm:max-w-[230px] !py-1.5 !text-xs font-medium"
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
                  layoutId="admin-metrics-period-pill"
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
              onClick={() => void loadMetrics(periodDays, selectedModelFilter, true)}
              disabled={metricsLoading}
              aria-label="Refresh token metrics"
              className="glass-btn-secondary !p-2"
            >
              <RefreshCw className={`h-4 w-4 ${metricsLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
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

        {metricsLoading && !metrics ? (
          <div className="glass-panel flex items-center gap-3 p-6">
            <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
            <span className="text-sm font-medium text-zinc-700">Loading token metrics...</span>
          </div>
        ) : metrics ? (
          <div className="space-y-5">
            {/* Operational KPI Cards */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="glass-panel p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Total Tokens
                  </span>
                  <Sparkles className="h-4 w-4 text-zinc-400" />
                </div>
                <div className="mt-2.5 text-2xl font-extrabold tabular-nums text-zinc-950">
                  {formatNumber(metrics.summary.totalTokens)}
                </div>
                <p className="mt-1 text-[11px] tabular-nums text-zinc-500">
                  In: {formatNumber(metrics.summary.totalPromptTokens)} · Out:{' '}
                  {formatNumber(metrics.summary.totalCompletionTokens)}
                </p>
              </div>

              <div className="glass-panel p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Evaluations
                  </span>
                  <Activity className="h-4 w-4 text-zinc-400" />
                </div>
                <div className="mt-2.5 text-2xl font-extrabold tabular-nums text-zinc-950">
                  {formatNumber(metrics.summary.totalEvaluations)}
                </div>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Last {metrics.periodDays} days
                  {metrics.modelFilter ? ' (filtered)' : ''}
                </p>
              </div>

              <div className="glass-panel p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Credits Deducted
                  </span>
                  <Coins className="h-4 w-4 text-zinc-400" />
                </div>
                <div className="mt-2.5 text-2xl font-extrabold tabular-nums text-zinc-950">
                  {formatNumber(metrics.summary.totalCreditsDeducted)}
                </div>
                <p className="mt-1 text-[11px] text-zinc-500">
                  @ {formatUsd(metrics.summary.creditUsdValue, 4)} / credit
                </p>
              </div>

              <div className="glass-panel p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Avg Latency
                  </span>
                  <Clock className="h-4 w-4 text-zinc-400" />
                </div>
                <div className="mt-2.5 text-2xl font-extrabold tabular-nums text-zinc-950">
                  {metrics.summary.avgLatencyMs > 0
                    ? `${(metrics.summary.avgLatencyMs / 1000).toFixed(1)}s`
                    : '—'}
                </div>
                <p className="mt-1 text-[11px] tabular-nums text-zinc-500">
                  {metrics.summary.avgLatencyMs > 0
                    ? `${formatNumber(metrics.summary.avgLatencyMs)} ms mean`
                    : 'No latency data yet'}
                </p>
              </div>
            </div>

            {/* P&L Accounting Row */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="glass-panel-strong p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    API Cost (USD)
                  </span>
                  <DollarSign className="h-4 w-4 text-zinc-400" />
                </div>
                <div className="mt-2.5 text-2xl font-extrabold tabular-nums text-zinc-950">
                  {formatUsd(metrics.summary.totalEstimatedCostUsd)}
                </div>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Upstream token spend across calls
                </p>
              </div>

              <div className="glass-panel-strong p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Billed Revenue (USD)
                  </span>
                  <Receipt className="h-4 w-4 text-zinc-400" />
                </div>
                <div className="mt-2.5 text-2xl font-extrabold tabular-nums text-zinc-950">
                  {formatUsd(metrics.summary.totalBilledValueUsd)}
                </div>
                <p className="mt-1 text-[11px] tabular-nums text-zinc-500">
                  {formatNumber(metrics.summary.totalCreditsDeducted)} cr ·{' '}
                  {metrics.summary.markupPercent}% markup target
                </p>
              </div>

              <div className="glass-panel-strong p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Net Profit &amp; Margin
                  </span>
                  <TrendingUp className="h-4 w-4 text-zinc-400" />
                </div>
                <div className="mt-2.5 flex items-baseline gap-2">
                  <span
                    className={`text-2xl font-extrabold tabular-nums ${
                      metrics.summary.estimatedNetProfitUsd >= 0
                        ? 'text-emerald-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {formatUsd(metrics.summary.estimatedNetProfitUsd)}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                      metrics.summary.estimatedMarginPercent >= 0
                        ? 'border-emerald-200 bg-emerald-50/90 text-emerald-700'
                        : 'border-rose-200 bg-rose-50/90 text-rose-700'
                    }`}
                  >
                    {metrics.summary.estimatedMarginPercent.toFixed(1)}%
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-zinc-500">Billed value minus API cost</p>
              </div>

              <div className="glass-panel-strong p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    VAT Ref Note
                  </span>
                  <Percent className="h-4 w-4 text-zinc-400" />
                </div>
                <div className="mt-2.5 text-2xl font-extrabold tabular-nums text-zinc-950">
                  {metrics.summary.vatReferencePercent}% VAT
                </div>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Egypt standard VAT reference (included in Excel P&amp;L)
                </p>
              </div>
            </div>

            {/* Breakdown Tables */}
            <div className="grid gap-5 lg:grid-cols-2">
              {/* Provider / Model Breakdown */}
              <div className="glass-panel-strong min-w-0 overflow-hidden">
                <div className="border-b border-zinc-900/[0.06] px-5 py-3.5">
                  <h3 className="text-sm font-bold text-zinc-950">
                    Provider &amp; Model P&amp;L Breakdown
                  </h3>
                </div>
                {metrics.byProviderModel.length === 0 ? (
                  <p className="px-5 py-8 text-center text-xs text-zinc-500">
                    No evaluations recorded in the last {metrics.periodDays} days.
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
                              {row.avgLatencyMs > 0
                                ? `${(row.avgLatencyMs / 1000).toFixed(1)}s`
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Top Exercises Breakdown */}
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
                              <span className="font-semibold text-zinc-900">
                                {ex.exerciseTitle}
                              </span>
                              <span className="ml-2 font-mono text-[11px] text-zinc-400">
                                {ex.exerciseCode}
                              </span>
                            </div>
                            <span className="shrink-0 whitespace-nowrap font-bold tabular-nums text-zinc-900">
                              {formatNumber(ex.totalTokens)} tok · {ex.evaluations}x ·{' '}
                              <span className="text-zinc-600">
                                {formatUsd(ex.estimatedCostUsd)}
                              </span>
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
          </div>
        ) : null}
      </section>
      )}

      {/* Section 4: Smart Credit Billing, Pricing & Model Catalog */}
      <section className="glass-panel-strong space-y-7 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-900/[0.06] pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-zinc-950">
              <Coins className="h-5 w-5 text-zinc-700" />
              Smart Credit Billing, Pricing &amp; Model Catalog
            </h2>
            <p className="mt-0.5 text-xs text-zinc-600">
              Configure real USD-to-credit economics, markup margins, instructor model catalog
              policies, live cost simulation, and per-model rate overrides.
            </p>
          </div>
          {billing?.updatedAt && (
            <span className="glass-pill">
              Updated {new Date(billing.updatedAt).toLocaleDateString('en-GB')}
            </span>
          )}
        </div>

        {billingLoading ? (
          <div className="flex items-center gap-2 text-sm text-zinc-600">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading billing configuration...
          </div>
        ) : (
          <form onSubmit={(e) => void handleSaveBilling(e)} className="space-y-5">
            {/* Smart USD Credit Controls */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                  <label
                    htmlFor="billing-credit-usd"
                    className="text-xs font-semibold text-zinc-700"
                  >
                    Credit Value ($ / 1 Cr)
                  </label>
                  {liveCreditsPerDollar !== null && (
                    <span className="rounded-full bg-brand-navy px-2 py-0.5 text-[10px] font-bold tabular-nums text-white">
                      $1 = {formatNumber(liveCreditsPerDollar)} cr
                    </span>
                  )}
                </div>
                <input
                  id="billing-credit-usd"
                  type="number"
                  min={0.0001}
                  max={1}
                  step={0.0005}
                  value={creditUsdValue}
                  onChange={(e) => setCreditUsdValue(e.target.value)}
                  className="glass-input"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  Retail USD value of one credit.
                </p>
              </div>

              <div>
                <label
                  htmlFor="billing-markup"
                  className="mb-1 block text-xs font-semibold text-zinc-700"
                >
                  Platform Markup (%)
                </label>
                <input
                  id="billing-markup"
                  type="number"
                  min={0}
                  max={500}
                  step={1}
                  value={markupPercent}
                  onChange={(e) => setMarkupPercent(e.target.value)}
                  className="glass-input"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  Applied on top of upstream API cost.
                </p>
              </div>

              <div>
                <label
                  htmlFor="billing-welcome"
                  className="mb-1 block text-xs font-semibold text-zinc-700"
                >
                  Welcome Bonus
                </label>
                <input
                  id="billing-welcome"
                  type="number"
                  min={0}
                  max={10000}
                  value={welcomeBonusCredits}
                  onChange={(e) => setWelcomeBonusCredits(e.target.value)}
                  className="glass-input"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  Free credits for new students &amp; instructors.
                </p>
              </div>

              <div>
                <label
                  htmlFor="billing-low"
                  className="mb-1 block text-xs font-semibold text-zinc-700"
                >
                  Low-Credit Threshold
                </label>
                <input
                  id="billing-low"
                  type="number"
                  min={0}
                  max={1000}
                  value={lowCreditThreshold}
                  onChange={(e) => setLowCreditThreshold(e.target.value)}
                  className="glass-input"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  Triggers amber warnings &amp; alerts.
                </p>
              </div>

              <div>
                <label
                  htmlFor="billing-tpc"
                  className="mb-1 block text-xs font-semibold text-zinc-700"
                >
                  Fallback Tokens / Cr
                </label>
                <input
                  id="billing-tpc"
                  type="number"
                  min={100}
                  max={100000}
                  step={100}
                  value={tokensPerCredit}
                  onChange={(e) => setTokensPerCredit(e.target.value)}
                  className="glass-input"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  Unpriced custom models only.
                </p>
              </div>
            </div>

            {/* Enforce Balance & Instructor Model Access Policy */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-900/[0.06] bg-white/60 p-4 sm:flex-nowrap">
                <div>
                  <div className="text-sm font-bold text-zinc-950">Enforce Credit Balance</div>
                  <p className="mt-0.5 text-xs text-zinc-600">
                    When enabled, students or sponsoring instructors with 0 credits remaining cannot
                    run OCR or AI evaluation until topped up.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enforceCredits}
                  onClick={() => setEnforceCredits((prev) => !prev)}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors duration-200 focus:outline-none focus-visible:ring-4 focus-visible:ring-zinc-900/15 ${
                    enforceCredits ? 'bg-brand-navy' : 'bg-zinc-300'
                  }`}
                >
                  <span className="sr-only">Enforce credit balance</span>
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
                      enforceCredits ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="space-y-3 rounded-xl border border-zinc-900/[0.06] bg-white/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold text-zinc-950">
                    Instructor Model Access Policy
                  </div>
                  <span className="glass-pill !text-[10px]">
                    {instructorModelMode === 'OPEN_CATALOG'
                      ? 'Open Catalog'
                      : 'Curated Overrides Only'}
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="billing-instructor-mode"
                      className="mb-1 block text-[11px] font-semibold text-zinc-600"
                    >
                      Catalog Mode
                    </label>
                    <select
                      id="billing-instructor-mode"
                      value={instructorModelMode}
                      onChange={(e) =>
                        setInstructorModelMode(e.target.value as InstructorModelMode)
                      }
                      className="glass-input !py-1.5 !text-xs font-medium"
                    >
                      <option value="OPEN_CATALOG">OpenRouter Open Catalog</option>
                      <option value="CURATED_ONLY">Curated Overrides Only</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="billing-instructor-max-price"
                      className="mb-1 block text-[11px] font-semibold text-zinc-600"
                    >
                      Max Output Price ($/1M, optional)
                    </label>
                    <input
                      id="billing-instructor-max-price"
                      type="number"
                      min={0.01}
                      max={1000}
                      step={0.5}
                      value={instructorMaxPrice}
                      onChange={(e) => setInstructorMaxPrice(e.target.value)}
                      placeholder="No cap"
                      className="glass-input !py-1.5 !text-xs"
                    />
                  </div>
                </div>
              </div>
            </div>

            {billingStatus && (
              <div
                role="status"
                className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
                  billingStatus.ok
                    ? 'border-emerald-200/80 bg-emerald-50/85 text-emerald-800'
                    : 'border-rose-200/80 bg-rose-50/85 text-rose-800'
                }`}
              >
                {billingStatus.ok ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0" />
                )}
                <span>{billingStatus.message}</span>
              </div>
            )}

            <div className="flex justify-end">
              <button type="submit" disabled={billingSaving} className="glass-btn-primary">
                {billingSaving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                Save Billing &amp; Policy Settings
              </button>
            </div>
          </form>
        )}

        {/* Live Cost Simulator */}
        <div className="space-y-4 rounded-2xl border border-zinc-900/[0.07] bg-white/60 p-5 backdrop-blur-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-navy text-white shadow-sm">
                <Calculator className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-zinc-950">Live Cost &amp; Margin Simulator</h3>
                <p className="text-[11px] text-zinc-500">
                  Preview exact credit deductions and profit per run using your live Credit Value
                  &amp; Markup inputs above.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SIMULATOR_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setSimInputTokens(String(preset.input));
                    setSimOutputTokens(String(preset.output));
                  }}
                  className="rounded-lg border border-zinc-200/80 bg-white/80 px-2.5 py-1 text-[11px] font-semibold text-zinc-700 transition-colors hover:border-zinc-400 hover:bg-white"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-12">
            <div className="md:col-span-6">
              <label className="mb-1 block text-xs font-semibold text-zinc-700">
                Simulate Model
              </label>
              <ModelSearchCombobox
                value={simModelId}
                onChange={(modelId, info) => {
                  setSimModelId(modelId);
                  setSimModelInfo(info ?? null);
                }}
                fetchModels={fetchAdminCatalog}
                capability="all"
                allowCustomInput={false}
                placeholder="Pick a model from OpenRouter to simulate cost..."
                ariaLabel="Simulate model"
              />
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="sim-input-tokens"
                className="mb-1 block text-xs font-semibold text-zinc-700"
              >
                Input Tokens
              </label>
              <input
                id="sim-input-tokens"
                type="number"
                min={0}
                step={100}
                value={simInputTokens}
                onChange={(e) => setSimInputTokens(e.target.value)}
                className="glass-input !py-2"
              />
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="sim-output-tokens"
                className="mb-1 block text-xs font-semibold text-zinc-700"
              >
                Output Tokens
              </label>
              <input
                id="sim-output-tokens"
                type="number"
                min={0}
                step={100}
                value={simOutputTokens}
                onChange={(e) => setSimOutputTokens(e.target.value)}
                className="glass-input !py-2"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-zinc-200/75 bg-white/80 px-3.5 py-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                API Cost ($)
              </div>
              <div className="mt-1 text-base font-extrabold tabular-nums text-zinc-950">
                {simulation.priced ? formatUsd(simulation.apiCostUsd, 5) : 'Fallback Rate'}
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200/75 bg-white/80 px-3.5 py-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                Credits Charged
              </div>
              <div className="mt-1 text-base font-extrabold tabular-nums text-zinc-950">
                {formatNumber(simulation.creditsCharged)} cr
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200/75 bg-white/80 px-3.5 py-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                Billed Value ($)
              </div>
              <div className="mt-1 text-base font-extrabold tabular-nums text-zinc-950">
                {formatUsd(simulation.billedValueUsd, 5)}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                Profit ($)
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-base font-extrabold tabular-nums text-emerald-800">
                  {formatUsd(simulation.profitUsd, 5)}
                </span>
                <span className="text-[11px] font-bold tabular-nums text-emerald-700">
                  ({simulation.marginPct.toFixed(0)}%)
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Per-Model Pricing Overrides & Access Table */}
        <div className="space-y-4 border-t border-zinc-900/[0.06] pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-zinc-950">
                Per-Model Pricing Overrides &amp; Instructor Access
              </h3>
              <p className="text-xs text-zinc-600">
                Override upstream $/1M token rates, whitelist models for Curated Mode, or block
                expensive/unsupported models from instructors.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadOverrides(true)}
              disabled={overridesLoading}
              className="glass-btn-secondary !px-3 !py-1.5 !text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${overridesLoading ? 'animate-spin' : ''}`} />
              Refresh Overrides
            </button>
          </div>

          <form
            onSubmit={(e) => void handleSaveOverride(e)}
            className="space-y-3 rounded-2xl border border-zinc-900/[0.06] bg-white/60 p-4"
          >
            <div className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-5">
                <label className="mb-1 block text-xs font-semibold text-zinc-700">
                  Model (search auto-fills OpenRouter rates)
                </label>
                <ModelSearchCombobox
                  value={overrideModel || null}
                  onChange={(modelId, info) => {
                    setOverrideModel(modelId ?? '');
                    if (info) {
                      setOverrideProvider('openrouter');
                      setOverrideDisplayName(info.name);
                      setOverrideInputPrice(String(info.inputPricePerMillion));
                      setOverrideOutputPrice(String(info.outputPricePerMillion));
                    }
                  }}
                  fetchModels={fetchAdminCatalog}
                  capability="all"
                  allowCustomInput
                  compact
                  placeholder="Search OpenRouter or enter model ID..."
                  ariaLabel="Override model ID"
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor="override-provider"
                  className="mb-1 block text-xs font-semibold text-zinc-700"
                >
                  Provider
                </label>
                <select
                  id="override-provider"
                  value={overrideProvider}
                  onChange={(e) => setOverrideProvider(e.target.value)}
                  className="glass-input !py-1.5 !text-xs"
                >
                  <option value="openrouter">openrouter</option>
                  <option value="google">google</option>
                  <option value="openai">openai</option>
                  <option value="anthropic">anthropic</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor="override-input-price"
                  className="mb-1 block text-xs font-semibold text-zinc-700"
                >
                  Input ($/1M)
                </label>
                <input
                  id="override-input-price"
                  type="number"
                  min={0}
                  max={5000}
                  step={0.001}
                  value={overrideInputPrice}
                  onChange={(e) => setOverrideInputPrice(e.target.value)}
                  className="glass-input !py-1.5 !text-xs"
                />
              </div>

              <div className="md:col-span-3">
                <label
                  htmlFor="override-output-price"
                  className="mb-1 block text-xs font-semibold text-zinc-700"
                >
                  Output ($/1M)
                </label>
                <input
                  id="override-output-price"
                  type="number"
                  min={0}
                  max={5000}
                  step={0.001}
                  value={overrideOutputPrice}
                  onChange={(e) => setOverrideOutputPrice(e.target.value)}
                  className="glass-input !py-1.5 !text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-zinc-700">
                  <input
                    type="checkbox"
                    checked={overrideAllowed}
                    onChange={(e) => setOverrideAllowed(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                  />
                  Allowed for Instructors
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-zinc-700">
                  <input
                    type="checkbox"
                    checked={overrideBlocked}
                    onChange={(e) => setOverrideBlocked(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-zinc-300 text-rose-600"
                  />
                  Blocked
                </label>

                <input
                  type="text"
                  value={overrideNotes}
                  onChange={(e) => setOverrideNotes(e.target.value)}
                  placeholder="Optional admin note..."
                  className="glass-input !w-full sm:!w-52 !py-1 !text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={overrideSaving}
                className="glass-btn-primary !inline-flex !items-center !gap-1.5 !px-3.5 !py-1.5 !text-xs"
              >
                {overrideSaving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Add / Update Override
              </button>
            </div>
          </form>

          {overrideStatus && (
            <div
              role="status"
              className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
                overrideStatus.ok
                  ? 'border-emerald-200/80 bg-emerald-50/85 text-emerald-800'
                  : 'border-rose-200/80 bg-rose-50/85 text-rose-800'
              }`}
            >
              {overrideStatus.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{overrideStatus.message}</span>
            </div>
          )}

          {overridesLoading ? (
            <div className="flex items-center gap-2 py-4 text-xs text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading model overrides...
            </div>
          ) : overrides.length === 0 ? (
            <p className="rounded-xl border border-dashed border-zinc-300/80 bg-white/45 px-4 py-6 text-center text-xs text-zinc-500">
              No custom model pricing overrides yet. Platform defaults to live OpenRouter catalog
              pricing automatically.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-zinc-900/[0.06] bg-white/70">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-900/[0.06] bg-white/60 font-bold uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5">Model</th>
                    <th className="px-3 py-2.5 text-right">Input / 1M</th>
                    <th className="px-3 py-2.5 text-right">Output / 1M</th>
                    <th className="px-3 py-2.5 text-center">Instructors</th>
                    <th className="px-3 py-2.5 text-center">Status</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/[0.05]">
                  {overrides.map((row) => {
                    const isBusy = busyOverrideId === row.id;
                    return (
                      <tr key={row.id} className="hover:bg-white/75">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-zinc-950">
                            {row.displayName || row.model}
                          </div>
                          <div className="font-mono text-[10px] text-zinc-500">
                            {row.provider} · {row.model}
                          </div>
                          {row.notes && (
                            <div className="mt-0.5 text-[10px] text-zinc-500">{row.notes}</div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-zinc-800">
                          {formatRate(row.inputPricePerMillion)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-zinc-800">
                          {formatRate(row.outputPricePerMillion)}
                        </td>
                        <td className="px-3 py-3 text-center">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleToggleOverrideFlag(row, 'allowedForInstructors')
                            }
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold transition-colors disabled:opacity-50 ${
                              row.allowedForInstructors
                                ? 'border-emerald-200 bg-emerald-50/90 text-emerald-700 hover:bg-emerald-100'
                                : 'border-zinc-200 bg-zinc-100/80 text-zinc-600 hover:bg-zinc-200/80'
                            }`}
                          >
                            <ShieldCheck className="h-3 w-3" />
                            {row.allowedForInstructors ? 'Allowed' : 'Hidden'}
                          </button>
                        </td>
                        <td className="px-3 py-3 text-center">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleOverrideFlag(row, 'isBlocked')}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold transition-colors disabled:opacity-50 ${
                              row.isBlocked
                                ? 'border-rose-200 bg-rose-50/90 text-rose-700 hover:bg-rose-100'
                                : 'border-zinc-200 bg-white/80 text-zinc-600 hover:bg-zinc-100'
                            }`}
                          >
                            <ShieldBan className="h-3 w-3" />
                            {row.isBlocked ? 'Blocked' : 'Active'}
                          </button>
                        </td>
                        <td className="px-3 py-3 text-right">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteOverride(row)}
                            aria-label={`Delete override for ${row.model}`}
                            className="inline-flex items-center gap-1 rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
