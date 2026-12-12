'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type { TokenMetricsResponse } from '@edumenai/shared';
import {
  AlertCircle,
  BarChart3,
  Coins,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Users
} from 'lucide-react';
import { downloadTokenMetricsExport, fetchTokenMetrics } from '../../lib/admin-settings-api';
import { PageEntrance, SlidingTabButton } from '../ui/MotionPrimitives';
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
    </PageEntrance>
  );
}
