'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  SOW_AI_DETECTION_DISCLAIMER,
  type PlatformIntegrityConfigView
} from '@edumenai/shared';
import {
  AlertCircle,
  CheckCircle2,
  Info,
  Loader2,
  Save,
  ScanSearch,
  ShieldCheck
} from 'lucide-react';
import {
  ADMIN_SETTINGS_CACHE_KEYS,
  fetchIntegrityConfig,
  updateIntegrityConfig
} from '../../lib/admin-settings-api';
import { getCached, isCacheFresh } from '../../lib/client-cache';

const THRESHOLD_PRESETS = [
  { value: 60, label: '60% Strict' },
  { value: 65, label: '65% Balanced' },
  { value: 70, label: '70% Conservative' }
] as const;

export function IntegritySettingsCard(): React.ReactElement {
  const cached = getCached<PlatformIntegrityConfigView>(ADMIN_SETTINGS_CACHE_KEYS.integrity);

  const [aiDetectorEnabled, setAiDetectorEnabled] = useState<boolean>(
    cached?.aiDetectorEnabled ?? true
  );
  const [sensitivityThreshold, setSensitivityThreshold] = useState<number>(
    cached?.sensitivityThreshold ?? 65
  );
  const [minWordCount, setMinWordCount] = useState<string>(String(cached?.minWordCount ?? 50));
  const [includeInInstructorPdf, setIncludeInInstructorPdf] = useState<boolean>(
    cached?.includeInInstructorPdf ?? true
  );
  const [alertTeacherOnTelegram, setAlertTeacherOnTelegram] = useState<boolean>(
    cached?.alertTeacherOnTelegram ?? false
  );
  const [updatedAt, setUpdatedAt] = useState<string | null>(cached?.updatedAt ?? null);

  const [isLoading, setIsLoading] = useState<boolean>(cached === null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const hydrate = useCallback((cfg: PlatformIntegrityConfigView) => {
    setAiDetectorEnabled(cfg.aiDetectorEnabled);
    setSensitivityThreshold(cfg.sensitivityThreshold);
    setMinWordCount(String(cfg.minWordCount));
    setIncludeInInstructorPdf(cfg.includeInInstructorPdf);
    setAlertTeacherOnTelegram(cfg.alertTeacherOnTelegram);
    setUpdatedAt(cfg.updatedAt ?? null);
  }, []);

  useEffect(() => {
    if (cached && isCacheFresh(ADMIN_SETTINGS_CACHE_KEYS.integrity, 30_000)) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    void fetchIntegrityConfig()
      .then((cfg) => {
        if (!cancelled) hydrate(cfg);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setStatus({
            ok: false,
            message: err instanceof Error ? err.message : 'Failed to load integrity settings.'
          });
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [cached, hydrate]);

  const handleSave = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const parsedMinWords = Number.parseInt(minWordCount, 10);
    if (!Number.isFinite(parsedMinWords) || parsedMinWords < 20 || parsedMinWords > 300) {
      setStatus({
        ok: false,
        message: 'Minimum Word Count must be an integer between 20 and 300.'
      });
      return;
    }

    setIsSaving(true);
    setStatus(null);
    try {
      const updated = await updateIntegrityConfig({
        aiDetectorEnabled,
        sensitivityThreshold,
        minWordCount: parsedMinWords,
        includeInInstructorPdf,
        alertTeacherOnTelegram
      });
      hydrate(updated);
      setStatus({
        ok: true,
        message: 'AI Content Detector & integrity screening settings saved.'
      });
    } catch (err: unknown) {
      setStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to save integrity settings.'
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="glass-panel-strong p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-900/[0.06] pb-4">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white shadow-sm">
            <ScanSearch className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold tracking-tight text-zinc-950">
              Section C — AI Content Detector &amp; Integrity Screening
            </h2>
            <p className="mt-0.5 text-xs text-zinc-600">
              Configure non-blocking background stylometric, burstiness, and perplexity screening
              for educator &amp; admin integrity review (never exposed to students).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
              aiDetectorEnabled
                ? 'border-emerald-200 bg-emerald-50/85 text-emerald-700'
                : 'border-zinc-200 bg-zinc-100/80 text-zinc-600'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {aiDetectorEnabled ? 'Screening Active' : 'Paused'}
          </span>
          {updatedAt && (
            <span className="glass-pill">
              Updated {new Date(updatedAt).toLocaleDateString('en-GB')}
            </span>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="mt-5 flex items-center gap-2 text-sm text-zinc-600">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading integrity configuration...
        </div>
      ) : (
        <form onSubmit={(e) => void handleSave(e)} className="mt-5 space-y-5">
          {/* Master Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-900/[0.06] bg-white/65 p-4">
            <div>
              <div className="text-sm font-bold text-zinc-950">Enable Background AI Screening</div>
              <p className="mt-0.5 text-xs text-zinc-600">
                Governs platform-owned &amp; Self-Study background screening (plus Admin Partner
                API). Instructors control AI detection independently on their own exercises,
                Writing Full-Paper Grader settings, and Instructor Partner API keys (billed to
                their own credits).
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={aiDetectorEnabled}
              onClick={() => setAiDetectorEnabled((prev) => !prev)}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors duration-200 focus:outline-none focus-visible:ring-4 focus-visible:ring-zinc-900/15 ${
                aiDetectorEnabled ? 'bg-brand-navy' : 'bg-zinc-300'
              }`}
            >
              <span className="sr-only">Enable Background AI Screening</span>
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
                  aiDetectorEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Sensitivity Threshold & Minimum Word Count */}
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="min-w-0 space-y-3 rounded-xl border border-zinc-900/[0.06] bg-white/60 p-4 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="integrity-threshold-slider"
                  className="text-xs font-bold uppercase tracking-wider text-zinc-600"
                >
                  Flag Sensitivity Threshold
                </label>
                <span className="inline-flex items-center rounded-full bg-brand-navy px-3 py-0.5 text-xs font-extrabold tabular-nums text-white">
                  {sensitivityThreshold}%
                </span>
              </div>

              <input
                id="integrity-threshold-slider"
                type="range"
                min={40}
                max={90}
                step={1}
                value={sensitivityThreshold}
                onChange={(e) => setSensitivityThreshold(Number(e.target.value))}
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-200 accent-zinc-900"
              />

              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-medium text-zinc-400">
                <span>40% (Very Sensitive)</span>
                <span>65% (Recommended)</span>
                <span>90% (Conservative)</span>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-[11px] font-semibold text-zinc-500">SOW Presets:</span>
                {THRESHOLD_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setSensitivityThreshold(preset.value)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      sensitivityThreshold === preset.value
                        ? 'border-brand-navy bg-brand-navy text-white'
                        : 'border-zinc-200/80 bg-white/80 text-zinc-700 hover:border-zinc-400'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="min-w-0 rounded-xl border border-zinc-900/[0.06] bg-white/60 p-4">
              <label
                htmlFor="integrity-min-words"
                className="block text-xs font-bold uppercase tracking-wider text-zinc-600"
              >
                Minimum Word Count
              </label>
              <input
                id="integrity-min-words"
                type="number"
                min={20}
                max={300}
                step={5}
                value={minWordCount}
                onChange={(e) => setMinWordCount(e.target.value)}
                className="glass-input mt-2.5 tabular-nums"
              />
              <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
                Submissions shorter than this word count are marked as <strong>Short Text</strong>{' '}
                (skipped) to avoid noisy false positives on brief answers.
              </p>
            </div>
          </div>

          {/* Delivery & Export Toggles */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-900/[0.06] bg-white/60 p-4 transition-colors hover:bg-white/80">
              <input
                type="checkbox"
                checked={includeInInstructorPdf}
                onChange={(e) => setIncludeInInstructorPdf(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
              />
              <div>
                <div className="text-xs font-bold text-zinc-950">
                  Include AI Screening in Staff PDF Reports
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  Appends the Academic Integrity Audit section to Admin, Instructor &amp; Parent PDF
                  reports (never included in Student PDFs).
                </p>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-900/[0.06] bg-white/60 p-4 transition-colors hover:bg-white/80">
              <input
                type="checkbox"
                checked={alertTeacherOnTelegram}
                onChange={(e) => setAlertTeacherOnTelegram(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
              />
              <div>
                <div className="text-xs font-bold text-zinc-950">
                  Send Teacher Telegram Alert When Flagged
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  Notifies the assigned instructor&apos;s Telegram group (or platform teachers group)
                  whenever a submission exceeds the sensitivity threshold.
                </p>
              </div>
            </label>
          </div>

          {/* Mandatory SOW Clause 5 Disclaimer & Billing Model Note */}
          <div className="rounded-xl border border-brand-navy/20 bg-brand-navy/[0.04] p-4 text-xs text-brand-navy">
            <div className="font-bold">Credit Billing Scope for Academic Integrity</div>
            <p className="mt-1 leading-relaxed text-zinc-700">
              When Academic Integrity is enabled on an exercise, instructor-owned exercises and
              enrolled student submissions bill AI screening credits to the{' '}
              <strong>instructor&apos;s balance</strong>. Official exercise submissions by{' '}
              <strong>Self-Study students</strong> run at 0 student credits and are tracked under{' '}
              <strong>Self-Study Usage (Platform-Absorbed)</strong> in P&amp;L reports.
            </p>
          </div>

          {/* Mandatory SOW Clause 5 Disclaimer */}
          <div className="flex items-start gap-2.5 rounded-xl border border-zinc-200/80 bg-zinc-50/80 px-4 py-3 text-xs leading-relaxed text-zinc-600">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
            <div>
              <span className="font-semibold text-zinc-800">SOW Clause 5 Educator Notice: </span>
              {SOW_AI_DETECTION_DISCLAIMER}
            </div>
          </div>

          {status && (
            <div
              role="status"
              className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
                status.ok
                  ? 'border-emerald-200/80 bg-emerald-50/85 text-emerald-800'
                  : 'border-rose-200/80 bg-rose-50/85 text-rose-800'
              }`}
            >
              {status.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{status.message}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button type="submit" disabled={isSaving} className="glass-btn-primary">
              {isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save Integrity Settings
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
