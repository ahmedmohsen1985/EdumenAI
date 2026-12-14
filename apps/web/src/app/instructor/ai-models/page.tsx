'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type { InstructorAiPreferencesView, OpenRouterModelInfo } from '@edumenai/shared';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Coins,
  Cpu,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  ScanText,
  ShieldCheck,
  Sparkles
} from 'lucide-react';
import {
  ModelSearchCombobox,
  type ModelSearchCapability
} from '../../../components/ai/ModelSearchCombobox';
import { InstructorShell } from '../../../components/instructor/InstructorShell';
import { PageEntrance } from '../../../components/ui/MotionPrimitives';
import {
  fetchInstructorAiPreferences,
  searchInstructorAiModels,
  updateInstructorAiPreferences
} from '../../../lib/instructor-api';

function formatPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '$0';
  if (price < 0.01) return `$${price.toFixed(4)}`;
  if (price < 1) return `$${price.toFixed(3)}`;
  return `$${price.toFixed(2)}`;
}

function InstructorAiModelsContent(): React.ReactElement {
  const [prefs, setPrefs] = useState<InstructorAiPreferencesView | null>(null);
  const [evalModel, setEvalModel] = useState<string | null>(null);
  const [evalModelInfo, setEvalModelInfo] = useState<OpenRouterModelInfo | null>(null);
  const [visionModel, setVisionModel] = useState<string | null>(null);
  const [visionModelInfo, setVisionModelInfo] = useState<OpenRouterModelInfo | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; message: string } | null>(null);

  const loadPreferences = useCallback(async (force = false) => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const data = await fetchInstructorAiPreferences({ force });
      setPrefs(data);
      setEvalModel(data.preferredEvalModel);
      setVisionModel(data.preferredVisionModel);

      // Hydrate metadata for already-selected models so estimated credits appear immediately
      if (data.preferredEvalModel) {
        void searchInstructorAiModels({
          query: data.preferredEvalModel,
          capability: 'evaluation'
        })
          .then((list) => {
            const exact = list.find((m) => m.id === data.preferredEvalModel) ?? null;
            setEvalModelInfo(exact);
          })
          .catch(() => undefined);
      } else {
        setEvalModelInfo(null);
      }

      if (data.preferredVisionModel) {
        void searchInstructorAiModels({
          query: data.preferredVisionModel,
          capability: 'vision'
        })
          .then((list) => {
            const exact = list.find((m) => m.id === data.preferredVisionModel) ?? null;
            setVisionModelInfo(exact);
          })
          .catch(() => undefined);
      } else {
        setVisionModelInfo(null);
      }
    } catch (err: unknown) {
      setLoadError(
        err instanceof Error ? err.message : 'Failed to load AI model preferences.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPreferences(false);
  }, [loadPreferences]);

  const fetchEvalModels = useCallback(
    (params: { query: string; capability: ModelSearchCapability; refresh: boolean }) =>
      searchInstructorAiModels({
        query: params.query,
        capability: 'evaluation',
        refresh: params.refresh
      }),
    []
  );

  const fetchVisionModels = useCallback(
    (params: { query: string; capability: ModelSearchCapability; refresh: boolean }) =>
      searchInstructorAiModels({
        query: params.query,
        capability: 'vision',
        refresh: params.refresh
      }),
    []
  );

  const handleSave = async (
    nextEval: string | null = evalModel,
    nextVision: string | null = visionModel,
    customMessage?: string
  ): Promise<void> => {
    setIsSaving(true);
    setStatusBanner(null);
    try {
      const updated = await updateInstructorAiPreferences({
        preferredEvalModel: nextEval,
        preferredVisionModel: nextVision
      });
      setPrefs(updated);
      setEvalModel(updated.preferredEvalModel);
      setVisionModel(updated.preferredVisionModel);
      if (!updated.preferredEvalModel) setEvalModelInfo(null);
      if (!updated.preferredVisionModel) setVisionModelInfo(null);
      setStatusBanner({
        ok: true,
        message: customMessage || 'AI model preferences saved for your classes.'
      });
    } catch (err: unknown) {
      setStatusBanner({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to update AI model preferences.'
      });
    } finally {
      setIsSaving(false);
    }
  };

  const extendedPrefs = prefs as
    | (InstructorAiPreferencesView & {
        evalModelWarning?: string | null;
        visionModelWarning?: string | null;
      })
    | null;
  const evalModelWarning = extendedPrefs?.evalModelWarning ?? null;
  const visionModelWarning = extendedPrefs?.visionModelWarning ?? null;

  const isDirty =
    prefs !== null &&
    (evalModel !== prefs.preferredEvalModel || visionModel !== prefs.preferredVisionModel);

  return (
    <PageEntrance className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-zinc-950">
            <Cpu className="h-6 w-6 text-zinc-700" />
            AI Models &amp; Evaluation Engine
          </h1>
          <p className="mt-1 text-sm text-zinc-600">
            Choose preferred OpenRouter models for grading and handwriting OCR on your exercises.
            Platform billing &amp; automatic failover are managed centrally.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadPreferences(true)}
          disabled={isLoading}
          className="glass-btn-secondary !py-2 !text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-2xl border border-rose-200/85 bg-rose-50/90 px-4 py-3 text-sm font-medium text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {isLoading && !prefs ? (
        <div className="glass-panel flex items-center gap-3 p-6">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
          <span className="text-sm font-medium text-zinc-700">
            Loading AI model preferences...
          </span>
        </div>
      ) : prefs ? (
        <>
          {/* Status & Policy Banner */}
          <div className="glass-panel-strong grid gap-4 p-4 sm:grid-cols-3 sm:p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white shadow-sm">
                <Coins className="h-5 w-5" />
              </span>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Credit Balance
                </div>
                <div className="mt-0.5 text-xl font-extrabold tabular-nums text-zinc-950">
                  {prefs.creditBalance.toLocaleString('en-US')} credits
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  {prefs.sponsorStudentCredits
                    ? 'Sponsoring student submissions from your balance'
                    : 'Students use their own credit balances'}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200/80 bg-white/80 text-zinc-900 shadow-sm">
                <ShieldCheck className="h-5 w-5" />
              </span>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Platform Catalog Policy
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full border border-zinc-200 bg-white/90 px-2.5 py-0.5 text-xs font-bold text-zinc-900">
                    {prefs.policy.mode === 'CURATED_ONLY' ? 'Curated Only' : 'Open Catalog'}
                  </span>
                  {prefs.policy.maxPricePerMillion !== null && (
                    <span className="rounded-full border border-amber-200 bg-amber-50/90 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                      Max {formatPrice(prefs.policy.maxPricePerMillion)}/1M out
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[11px] text-zinc-500">
                  Estimated credit costs reflect live platform rates.
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border shadow-sm ${
                  prefs.openRouterReady
                    ? 'border-emerald-200 bg-emerald-50/90 text-emerald-700'
                    : 'border-amber-200 bg-amber-50/90 text-amber-700'
                }`}
              >
                {prefs.openRouterReady ? (
                  <CheckCircle2 className="h-5 w-5" />
                ) : (
                  <AlertTriangle className="h-5 w-5" />
                )}
              </span>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Gateway Status
                </div>
                <div className="mt-0.5 text-sm font-bold text-zinc-950">
                  {prefs.openRouterReady
                    ? 'Multi-Model Routing Active'
                    : 'Using Platform Default Routes'}
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  {prefs.openRouterReady
                    ? 'Custom model selections apply automatically to your exercises.'
                    : 'Custom model routing activates once an administrator connects OpenRouter.'}
                </div>
              </div>
            </div>
          </div>

          {!prefs.openRouterReady && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-amber-200/90 bg-amber-50/85 px-4 py-3 text-xs font-medium text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                OpenRouter is not currently active on the platform. You can still preview and save
                your preferences; evaluations will automatically use the Platform Default models
                until OpenRouter is enabled by an administrator.
              </span>
            </div>
          )}

          {/* Two Frosted Model Selection Cards */}
          <div className="grid gap-5 lg:grid-cols-2">
            {/* Examiner Evaluation Model */}
            <div className="glass-panel min-w-0 flex flex-col justify-between p-4 sm:p-6">
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white shadow-sm">
                      <Sparkles className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-base font-extrabold tracking-tight text-zinc-950">
                        Examiner Evaluation Model
                      </h2>
                      <p className="text-xs text-zinc-600">
                        Structured JSON grading, criterion scoring, and inline writing feedback.
                      </p>
                    </div>
                  </div>
                  <span className="glass-pill !text-[10px]">Structured JSON</span>
                </div>

                <div className="rounded-xl border border-zinc-200/75 bg-white/65 px-3.5 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-500">Active Engine</span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        evalModel && evalModelWarning && evalModel === prefs.preferredEvalModel
                          ? 'border-amber-300 bg-amber-50/90 text-amber-900'
                          : evalModel
                            ? 'border-emerald-200 bg-emerald-50/90 text-emerald-700'
                            : 'border-zinc-200 bg-zinc-100/80 text-zinc-700'
                      }`}
                    >
                      {evalModel && evalModelWarning && evalModel === prefs.preferredEvalModel
                        ? 'Policy Fallback'
                        : evalModel
                          ? 'Custom Override'
                          : 'Platform Default'}
                    </span>
                  </div>
                  <div className="mt-1 break-all font-mono text-xs font-bold text-zinc-900">
                    {evalModel
                      ? evalModel
                      : `${prefs.platformDefaults.evalProvider} / ${prefs.platformDefaults.evalModel}`}
                  </div>
                  {evalModel && (
                    <div className="mt-1 text-[11px] text-zinc-500">
                      Fallback default: {prefs.platformDefaults.evalProvider} /{' '}
                      {prefs.platformDefaults.evalModel}
                    </div>
                  )}
                </div>

                {evalModelWarning && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-amber-300/80 bg-amber-50/90 px-3.5 py-2.5 text-xs font-medium text-amber-950"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <span>{evalModelWarning}</span>
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-zinc-700">
                    Select Evaluation Model
                  </label>
                  <ModelSearchCombobox
                    value={evalModel}
                    onChange={(modelId, info) => {
                      setEvalModel(modelId);
                      setEvalModelInfo(info ?? null);
                    }}
                    fetchModels={fetchEvalModels}
                    capability="evaluation"
                    allowCustomInput={false}
                    placeholder="Search structured-output models..."
                    clearLabel="Use platform default evaluation model"
                    ariaLabel="Examiner evaluation model"
                  />
                </div>

                {evalModelInfo && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/65 px-3.5 py-2 text-xs">
                    <span className="font-semibold text-emerald-950">{evalModelInfo.name}</span>
                    <span className="inline-flex items-center gap-1 font-bold tabular-nums text-emerald-800">
                      <Coins className="h-3.5 w-3.5" />
                      Est. ~{evalModelInfo.estimatedCreditsPerEval} credits / run
                    </span>
                  </div>
                )}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200/70 pt-4">
                <span className="text-[11px] text-zinc-500">
                  Leave empty to follow platform default
                </span>
                <button
                  type="button"
                  disabled={!evalModel || isSaving}
                  onClick={() => {
                    setEvalModel(null);
                    setEvalModelInfo(null);
                  }}
                  className="glass-btn-secondary !px-3 !py-1.5 !text-xs disabled:opacity-40"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset to Default
                </button>
              </div>
            </div>

            {/* Vision & OCR Model */}
            <div className="glass-panel min-w-0 flex flex-col justify-between p-4 sm:p-6">
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200/80 bg-white/85 text-zinc-900 shadow-sm">
                      <ScanText className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-base font-extrabold tracking-tight text-zinc-950">
                        Vision &amp; OCR Model
                      </h2>
                      <p className="text-xs text-zinc-600">
                        Handwritten essay scanning, stimulus image reading, and document OCR.
                      </p>
                    </div>
                  </div>
                  <span className="glass-pill !text-[10px]">Vision Capable</span>
                </div>

                <div className="rounded-xl border border-zinc-200/75 bg-white/65 px-3.5 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-500">Active Engine</span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        visionModel &&
                        visionModelWarning &&
                        visionModel === prefs.preferredVisionModel
                          ? 'border-amber-300 bg-amber-50/90 text-amber-900'
                          : visionModel
                            ? 'border-emerald-200 bg-emerald-50/90 text-emerald-700'
                            : 'border-zinc-200 bg-zinc-100/80 text-zinc-700'
                      }`}
                    >
                      {visionModel &&
                      visionModelWarning &&
                      visionModel === prefs.preferredVisionModel
                        ? 'Policy Fallback'
                        : visionModel
                          ? 'Custom Override'
                          : 'Platform Default'}
                    </span>
                  </div>
                  <div className="mt-1 break-all font-mono text-xs font-bold text-zinc-900">
                    {visionModel
                      ? visionModel
                      : `${prefs.platformDefaults.visionProvider} / ${prefs.platformDefaults.visionModel}`}
                  </div>
                  {visionModel && (
                    <div className="mt-1 text-[11px] text-zinc-500">
                      Fallback default: {prefs.platformDefaults.visionProvider} /{' '}
                      {prefs.platformDefaults.visionModel}
                    </div>
                  )}
                </div>

                {visionModelWarning && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-amber-300/80 bg-amber-50/90 px-3.5 py-2.5 text-xs font-medium text-amber-950"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <span>{visionModelWarning}</span>
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-zinc-700">
                    Select Vision &amp; OCR Model
                  </label>
                  <ModelSearchCombobox
                    value={visionModel}
                    onChange={(modelId, info) => {
                      setVisionModel(modelId);
                      setVisionModelInfo(info ?? null);
                    }}
                    fetchModels={fetchVisionModels}
                    capability="vision"
                    allowCustomInput={false}
                    placeholder="Search Vision-capable models..."
                    clearLabel="Use platform default vision model"
                    ariaLabel="Vision and OCR model"
                  />
                </div>

                {visionModelInfo && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/65 px-3.5 py-2 text-xs">
                    <span className="font-semibold text-emerald-950">{visionModelInfo.name}</span>
                    <span className="inline-flex items-center gap-1 font-bold tabular-nums text-emerald-800">
                      <Coins className="h-3.5 w-3.5" />
                      Est. ~{visionModelInfo.estimatedCreditsPerEval} credits / run
                    </span>
                  </div>
                )}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200/70 pt-4">
                <span className="text-[11px] text-zinc-500">
                  Leave empty to follow platform default
                </span>
                <button
                  type="button"
                  disabled={!visionModel || isSaving}
                  onClick={() => {
                    setVisionModel(null);
                    setVisionModelInfo(null);
                  }}
                  className="glass-btn-secondary !px-3 !py-1.5 !text-xs disabled:opacity-40"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset to Default
                </button>
              </div>
            </div>
          </div>

          {statusBanner && (
            <div
              role="status"
              className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-xs font-medium ${
                statusBanner.ok
                  ? 'border-emerald-200/85 bg-emerald-50/85 text-emerald-800'
                  : 'border-rose-200/85 bg-rose-50/85 text-rose-800'
              }`}
            >
              {statusBanner.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{statusBanner.message}</span>
            </div>
          )}

          {/* Save & Reset Bar */}
          <div className="glass-panel flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div className="text-xs text-zinc-600">
              {isDirty
                ? 'You have unsaved model selection changes.'
                : 'Your saved model preferences are synced with the evaluation engine.'}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={isSaving || (!evalModel && !visionModel && !prefs.preferredEvalModel && !prefs.preferredVisionModel)}
                onClick={() =>
                  void handleSave(null, null, 'Reset both models to Platform Default.')
                }
                className="glass-btn-secondary !py-2 !text-xs disabled:opacity-45"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset to Platform Default
              </button>

              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSave()}
                className="glass-btn-primary !py-2 !text-xs disabled:opacity-60"
              >
                {isSaving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                Save Preferences
              </button>
            </div>
          </div>
        </>
      ) : null}
    </PageEntrance>
  );
}

export default function InstructorAiModelsPage(): React.ReactElement {
  return (
    <InstructorShell>
      <InstructorAiModelsContent />
    </InstructorShell>
  );
}
