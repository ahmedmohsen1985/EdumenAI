'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  PARTNER_API_SCOPES,
  type PartnerApiKeySecretResponse,
  type PartnerApiKeyView,
  type PartnerApiScope
} from '@edumenai/shared';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  RotateCw,
  Save,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react';
import {
  createPartnerApiKey,
  deletePartnerApiKey,
  getPartnerApiBaseUrl,
  getPartnerOpenApiUrl,
  listPartnerApiKeys,
  rotatePartnerApiKey,
  updatePartnerApiKey,
  type PartnerKeyManagementScope
} from '../../lib/partner-api-keys';
import { PageEntrance, SlidingTabButton } from '../ui/MotionPrimitives';

interface PartnerApiKeysManagerProps {
  scope: PartnerKeyManagementScope;
}

const SCOPE_META: Record<PartnerApiScope, { label: string; description: string }> = {
  'catalog:read': {
    label: 'catalog:read',
    description: 'Read available exercises, paper skills & mark schemes'
  },
  ocr: {
    label: 'ocr',
    description: 'Transcribe handwritten essays & scanned documents'
  },
  'grade:single': {
    label: 'grade:single',
    description: 'Stateless single-exercise marking'
  },
  'grade:paper': {
    label: 'grade:paper',
    description: 'Stateless full-paper Writing & Reading PDF grading'
  },
  integrity: {
    label: 'integrity',
    description:
      'Run AI content screening (includeIntegrity: true) honoring your exercise & Writing Full-Paper settings; screening credits deduct from the key owner balance'
  }
};

function formatDateShort(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function formatDateTimeShort(iso: string | null): string {
  if (!iso) return 'Never used';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function getKeyStatus(key: PartnerApiKeyView): 'active' | 'revoked' | 'expired' {
  if (!key.isActive) return 'revoked';
  if (key.expiresAt && new Date(key.expiresAt).getTime() <= Date.now()) {
    return 'expired';
  }
  return 'active';
}

interface EndpointDoc {
  id: string;
  method: 'GET' | 'POST';
  path: string;
  scope: PartnerApiScope;
  title: string;
  description: string;
  buildCurl: (baseUrl: string) => string;
  buildTs: (baseUrl: string) => string;
}

const ENDPOINT_DOCS: readonly EndpointDoc[] = [
  {
    id: 'catalog',
    method: 'GET',
    path: '/catalog',
    scope: 'catalog:read',
    title: 'List Available Exercises & Mark Schemes',
    description:
      'Returns published exercises, Oxford AQA paper tasks, and mark schemes accessible to the key owner.',
    buildCurl: (base) => `curl -X GET "${base}/catalog" \\
  -H "Authorization: Bearer $EDUMENAI_API_KEY"`,
    buildTs: (base) => `const res = await fetch("${base}/catalog", {
  headers: {
    Authorization: \`Bearer \${process.env.EDUMENAI_API_KEY}\`,
  },
});
const { data } = await res.json();
console.log(data.exercises, data.paperExercises, data.markSchemes);`
  },
  {
    id: 'ocr',
    method: 'POST',
    path: '/ocr',
    scope: 'ocr',
    title: 'Stateless Handwriting OCR',
    description:
      'Transcribes an uploaded image or PDF via multipart/form-data without storing files or student text.',
    buildCurl: (base) => `curl -X POST "${base}/ocr" \\
  -H "X-API-Key: $EDUMENAI_API_KEY" \\
  -F "file=@./student-essay.jpg" \\
  -F "exerciseCode=ex1"`,
    buildTs: (base) => `const form = new FormData();
form.append("file", fileBlob, "student-essay.jpg");
form.append("exerciseCode", "ex1");

const res = await fetch("${base}/ocr", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.EDUMENAI_API_KEY!,
  },
  body: form,
});
const { data } = await res.json();
console.log(data.text, data.credits);`
  },
  {
    id: 'grade-single',
    method: 'POST',
    path: '/grade/single',
    scope: 'grade:single',
    title: 'Stateless Single-Exercise Grading',
    description:
      'Accepts JSON (or multipart/form-data with optional stimulus file) and returns structured examiner marks, corrections, and optional AI integrity screening.',
    buildCurl: (base) => `curl -X POST "${base}/grade/single" \\
  -H "Authorization: Bearer $EDUMENAI_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "exerciseCode": "ex1",
    "taskPrompt": "Describe the photo showing students studying in a library.",
    "studentText": "In this photograph, three teenagers are sitting around a wooden table...",
    "studentFirstName": "Layla",
    "includeIntegrity": true
  }'`,
    buildTs: (base) => `const res = await fetch("${base}/grade/single", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.EDUMENAI_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    exerciseCode: "ex1",
    taskPrompt: "Describe the photo showing students studying in a library.",
    studentText: "In this photograph, three teenagers are sitting around a wooden table...",
    studentFirstName: "Layla",
    includeIntegrity: true,
  }),
});
const { data } = await res.json();
console.log(data.report.marks, data.aiDetection, data.credits);`
  },
  {
    id: 'grade-paper',
    method: 'POST',
    path: '/grade/paper',
    scope: 'grade:paper',
    title: 'Stateless Full-Paper PDF Grading',
    description:
      'Grades a full multi-page Writing or Reading exam PDF synchronously (up to 4 min timeout) with zero student data persisted.',
    buildCurl: (base) => `curl -X POST "${base}/grade/paper" \\
  -H "Authorization: Bearer $EDUMENAI_API_KEY" \\
  -F "pdf=@./exam-script.pdf" \\
  -F "skill=WRITING" \\
  -F "selectedExerciseCodes=ex1,ex2,ex3,ex4" \\
  -F "includeIntegrity=true"`,
    buildTs: (base) => `const form = new FormData();
form.append("pdf", pdfBlob, "exam-script.pdf");
form.append("skill", "WRITING");
form.append("selectedExerciseCodes", "ex1,ex2,ex3,ex4");
form.append("includeIntegrity", "true");

const res = await fetch("${base}/grade/paper", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.EDUMENAI_API_KEY}\`,
  },
  body: form,
});
const { data } = await res.json();
console.log(data.result.totalAwarded, data.credits);`
  }
];

export function PartnerApiKeysManager({
  scope
}: PartnerApiKeysManagerProps): React.ReactElement {
  const isAdmin = scope === 'admin';
  const [activeTab, setActiveTab] = useState<'keys' | 'docs'>('keys');
  const [snippetLang, setSnippetLang] = useState<'curl' | 'ts'>('curl');

  // Keys state
  const [keys, setKeys] = useState<PartnerApiKeyView[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; message: string } | null>(null);

  // One-time revealed secret
  const [revealedSecret, setRevealedSecret] = useState<PartnerApiKeySecretResponse | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create form state
  const [keyName, setKeyName] = useState<string>('');
  const [partnerSlug, setPartnerSlug] = useState<string>('');
  const [selectedScopes, setSelectedScopes] = useState<PartnerApiScope[]>([...PARTNER_API_SCOPES]);
  const [rateLimitPerMin, setRateLimitPerMin] = useState<string>('30');
  const [expiresDate, setExpiresDate] = useState<string>('');
  const [isCreating, setIsCreating] = useState<boolean>(false);

  // Row action states
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    id: string;
    type: 'rotate' | 'delete';
  } | null>(null);
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editScopes, setEditScopes] = useState<PartnerApiScope[]>([]);
  const [editRateLimit, setEditRateLimit] = useState<string>('30');
  const [editExpiresDate, setEditExpiresDate] = useState<string>('');
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);

  const partnerBaseUrl = useMemo(() => getPartnerApiBaseUrl(), []);
  const openApiSpecUrl = useMemo(() => getPartnerOpenApiUrl(), []);

  const loadKeys = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const list = await listPartnerApiKeys(scope);
      setKeys(list);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load partner API keys.');
    } finally {
      setIsLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const copyText = async (id: string, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      setStatusBanner({ ok: false, message: 'Clipboard access was blocked by your browser.' });
    }
  };

  const toggleScope = (target: PartnerApiScope): void => {
    setSelectedScopes((prev) =>
      prev.includes(target) ? prev.filter((s) => s !== target) : [...prev, target]
    );
  };

  const handleCreateKey = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const trimmedName = keyName.trim();
    const trimmedSlug = partnerSlug.trim().toLowerCase();
    const parsedRate = Number.parseInt(rateLimitPerMin, 10);

    if (trimmedName.length < 2) {
      setStatusBanner({ ok: false, message: 'Key name must be at least 2 characters.' });
      return;
    }
    if (trimmedSlug && !/^[a-z0-9-]{2,64}$/.test(trimmedSlug)) {
      setStatusBanner({
        ok: false,
        message: 'Partner slug must be 2-64 lowercase letters, numbers, or hyphens.'
      });
      return;
    }
    if (selectedScopes.length === 0) {
      setStatusBanner({ ok: false, message: 'Select at least one API scope.' });
      return;
    }
    if (!Number.isFinite(parsedRate) || parsedRate < 1 || parsedRate > 300) {
      setStatusBanner({ ok: false, message: 'Rate limit must be between 1 and 300 req/min.' });
      return;
    }

    let expiresAtIso: string | null = null;
    if (expiresDate.trim()) {
      const parsedDate = new Date(`${expiresDate.trim()}T23:59:59.000Z`);
      if (Number.isNaN(parsedDate.getTime())) {
        setStatusBanner({ ok: false, message: 'Please choose a valid expiration date.' });
        return;
      }
      expiresAtIso = parsedDate.toISOString();
    }

    setIsCreating(true);
    setStatusBanner(null);
    try {
      const created = await createPartnerApiKey(scope, {
        name: trimmedName,
        partnerSlug: trimmedSlug || null,
        scopes: selectedScopes,
        rateLimitPerMin: parsedRate,
        expiresAt: expiresAtIso
      });
      setRevealedSecret(created);
      setKeys((prev) => [created.key, ...prev]);
      setKeyName('');
      setPartnerSlug('');
      setSelectedScopes([...PARTNER_API_SCOPES]);
      setRateLimitPerMin('30');
      setExpiresDate('');
      setStatusBanner({
        ok: true,
        message: `Created API key "${created.key.name}". Copy your secret below before closing.`
      });
    } catch (err: unknown) {
      setStatusBanner({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to create API key.'
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleActive = async (key: PartnerApiKeyView): Promise<void> => {
    setBusyKeyId(key.id);
    setStatusBanner(null);
    setConfirmAction(null);
    try {
      const updated = await updatePartnerApiKey(scope, key.id, { isActive: !key.isActive });
      setKeys((prev) => prev.map((item) => (item.id === key.id ? updated : item)));
      setStatusBanner({
        ok: true,
        message: updated.isActive
          ? `Re-activated key "${updated.name}".`
          : `Revoked key "${updated.name}". Existing partner requests will immediately fail.`
      });
    } catch (err: unknown) {
      setStatusBanner({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to update key status.'
      });
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleRotateKey = async (key: PartnerApiKeyView): Promise<void> => {
    setBusyKeyId(key.id);
    setStatusBanner(null);
    setConfirmAction(null);
    try {
      const rotated = await rotatePartnerApiKey(scope, key.id);
      setRevealedSecret(rotated);
      setKeys((prev) => prev.map((item) => (item.id === key.id ? rotated.key : item)));
      setStatusBanner({
        ok: true,
        message: `Rotated key "${rotated.key.name}". Update your partner backend with the new secret below.`
      });
    } catch (err: unknown) {
      setStatusBanner({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to rotate API key.'
      });
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleDeleteKey = async (key: PartnerApiKeyView): Promise<void> => {
    setBusyKeyId(key.id);
    setStatusBanner(null);
    setConfirmAction(null);
    try {
      await deletePartnerApiKey(scope, key.id);
      setKeys((prev) => prev.filter((item) => item.id !== key.id));
      if (revealedSecret?.key.id === key.id) {
        setRevealedSecret(null);
      }
      if (editingKeyId === key.id) {
        setEditingKeyId(null);
      }
      setStatusBanner({ ok: true, message: `Deleted API key "${key.name}".` });
    } catch (err: unknown) {
      setStatusBanner({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to delete API key.'
      });
    } finally {
      setBusyKeyId(null);
    }
  };

  const openEditKey = (key: PartnerApiKeyView): void => {
    setConfirmAction(null);
    if (editingKeyId === key.id) {
      setEditingKeyId(null);
      return;
    }
    setEditingKeyId(key.id);
    setEditScopes([...key.scopes]);
    setEditRateLimit(String(key.rateLimitPerMin));
    setEditExpiresDate(key.expiresAt ? key.expiresAt.slice(0, 10) : '');
  };

  const toggleEditScope = (target: PartnerApiScope): void => {
    setEditScopes((prev) =>
      prev.includes(target) ? prev.filter((s) => s !== target) : [...prev, target]
    );
  };

  const handleSaveEditKey = async (key: PartnerApiKeyView): Promise<void> => {
    if (editScopes.length === 0) {
      setStatusBanner({ ok: false, message: 'Select at least one API scope.' });
      return;
    }
    const parsedRate = Number.parseInt(editRateLimit, 10);
    if (!Number.isFinite(parsedRate) || parsedRate < 1 || parsedRate > 300) {
      setStatusBanner({ ok: false, message: 'Rate limit must be between 1 and 300 req/min.' });
      return;
    }

    let expiresAtIso: string | null = null;
    if (editExpiresDate.trim()) {
      const parsedDate = new Date(`${editExpiresDate.trim()}T23:59:59.000Z`);
      if (Number.isNaN(parsedDate.getTime())) {
        setStatusBanner({ ok: false, message: 'Please choose a valid expiration date.' });
        return;
      }
      expiresAtIso = parsedDate.toISOString();
    }

    setIsSavingEdit(true);
    setStatusBanner(null);
    try {
      const updated = await updatePartnerApiKey(scope, key.id, {
        scopes: editScopes,
        rateLimitPerMin: parsedRate,
        expiresAt: expiresAtIso
      });
      setKeys((prev) => prev.map((item) => (item.id === key.id ? updated : item)));
      setEditingKeyId(null);
      setStatusBanner({
        ok: true,
        message: `Updated scopes, rate limit, and expiration for "${updated.name}".`
      });
    } catch (err: unknown) {
      setStatusBanner({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to update API key.'
      });
    } finally {
      setIsSavingEdit(false);
    }
  };

  const activeCount = useMemo(
    () => keys.filter((k) => getKeyStatus(k) === 'active').length,
    [keys]
  );

  return (
    <PageEntrance className="space-y-6">
      {/* Editorial Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="flex items-center gap-2.5 text-2xl font-extrabold tracking-tight text-zinc-950">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-navy text-white shadow-sm">
                <KeyRound className="h-4.5 w-4.5" />
              </span>
              Partner Grading API Keys
            </h1>
            <span className="glass-pill !text-[11px]">Stateless v1</span>
          </div>
          <p className="max-w-2xl text-sm text-zinc-600">
            {isAdmin
              ? 'Issue, rotate, and revoke scoped server-to-server API keys across external partner platforms and instructor accounts.'
              : 'Connect external LMS apps or partner backends to your EdumenAI exercises and credit balance using scoped stateless API keys.'}
          </p>
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Partner API views"
            className="glass-panel flex max-w-full flex-wrap gap-1 p-1 sm:inline-flex"
          >
            <SlidingTabButton
              asTab
              layoutId={`partner-api-tab-${scope}`}
              isActive={activeTab === 'keys'}
              onClick={() => setActiveTab('keys')}
              className="!rounded-lg !px-3.5 !py-1.5 !text-xs"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>API Keys ({keys.length})</span>
            </SlidingTabButton>
            <SlidingTabButton
              asTab
              layoutId={`partner-api-tab-${scope}`}
              isActive={activeTab === 'docs'}
              onClick={() => setActiveTab('docs')}
              className="!rounded-lg !px-3.5 !py-1.5 !text-xs"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Integration Docs</span>
            </SlidingTabButton>
          </div>

          <button
            type="button"
            onClick={() => void loadKeys()}
            disabled={isLoading}
            aria-label="Refresh API keys"
            className="glass-btn-secondary !p-2"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Status / Error Banners */}
      {loadError && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-2xl border border-rose-200/85 bg-rose-50/90 px-4 py-3 text-sm font-medium text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {statusBanner && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2.5 rounded-2xl border px-4 py-3 text-xs font-medium ${
            statusBanner.ok
              ? 'border-emerald-200/85 bg-emerald-50/90 text-emerald-800'
              : 'border-rose-200/85 bg-rose-50/90 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusBanner.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{statusBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            aria-label="Dismiss notification"
            className="rounded-lg p-1 opacity-70 transition-opacity hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ==================== TAB 1: API KEYS ==================== */}
      {activeTab === 'keys' && (
        <div className="space-y-6">
          {/* One-Time Secret Reveal Banner */}
          {revealedSecret && (
            <section
              role="region"
              aria-label="One-time API key secret"
              className="relative overflow-hidden rounded-2xl border border-amber-300/90 bg-amber-50/90 p-5 shadow-glass backdrop-blur-xl"
            >
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 w-1 bg-amber-600"
              />
              <div className="flex flex-wrap items-start justify-between gap-3 pl-2">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                  <div>
                    <h2 className="text-sm font-extrabold tracking-tight text-amber-950">
                      Save Your Partner API Secret Now — {revealedSecret.key.name}
                    </h2>
                    <p className="mt-0.5 text-xs leading-relaxed text-amber-900">
                      This secret is <strong>shown once</strong> and is never stored in plaintext.
                      Store it strictly in your partner backend environment variables — never expose
                      it in frontend code or URL query parameters.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setRevealedSecret(null)}
                  className="glass-btn-secondary !px-3 !py-1.5 !text-xs"
                >
                  <X className="h-3.5 w-3.5" />
                  Dismiss
                </button>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 pl-2">
                <code className="min-w-0 flex-1 overflow-x-auto rounded-xl border border-amber-300/80 bg-brand-navy px-4 py-2.5 font-mono text-xs font-semibold text-white select-all">
                  {revealedSecret.apiKey}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText('revealed-secret', revealedSecret.apiKey)}
                  className="glass-btn-primary !px-3.5 !py-2.5 !text-xs"
                >
                  {copiedId === 'revealed-secret' ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Secret
                    </>
                  )}
                </button>
              </div>
            </section>
          )}

          {/* Create Partner API Key Form */}
          <section className="glass-panel-strong p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900/[0.06] pb-4">
              <div>
                <h2 className="text-base font-extrabold tracking-tight text-zinc-950">
                  Issue New API Key
                </h2>
                <p className="mt-0.5 text-xs text-zinc-600">
                  Keys authenticate via <code className="font-mono text-zinc-800">Authorization: Bearer</code> or{' '}
                  <code className="font-mono text-zinc-800">X-API-Key</code> headers and bill AI
                  credits directly to the key owner.
                </p>
              </div>
              <span className="glass-pill !text-[11px] tabular-nums">
                {activeCount} active / {keys.length} total
              </span>
            </div>

            <form onSubmit={(e) => void handleCreateKey(e)} className="mt-5 space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label
                    htmlFor="partner-key-name"
                    className="mb-1 block text-xs font-semibold text-zinc-700"
                  >
                    Key Name
                  </label>
                  <input
                    id="partner-key-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={keyName}
                    onChange={(e) => setKeyName(e.target.value)}
                    placeholder="e.g. IG Courses Production"
                    className="glass-input !py-2 !text-sm"
                  />
                </div>

                <div>
                  <label
                    htmlFor="partner-key-slug"
                    className="mb-1 block text-xs font-semibold text-zinc-700"
                  >
                    Partner Slug (optional)
                  </label>
                  <input
                    id="partner-key-slug"
                    type="text"
                    maxLength={64}
                    value={partnerSlug}
                    onChange={(e) => setPartnerSlug(e.target.value.toLowerCase())}
                    placeholder="ig-courses"
                    className="glass-input !py-2 font-mono !text-xs"
                  />
                </div>

                <div>
                  <label
                    htmlFor="partner-key-rate"
                    className="mb-1 block text-xs font-semibold text-zinc-700"
                  >
                    Rate Limit (req / min)
                  </label>
                  <input
                    id="partner-key-rate"
                    type="number"
                    min={1}
                    max={300}
                    value={rateLimitPerMin}
                    onChange={(e) => setRateLimitPerMin(e.target.value)}
                    className="glass-input !py-2 !text-sm tabular-nums"
                  />
                </div>

                <div>
                  <label
                    htmlFor="partner-key-expiry"
                    className="mb-1 block text-xs font-semibold text-zinc-700"
                  >
                    Expires On (optional)
                  </label>
                  <input
                    id="partner-key-expiry"
                    type="date"
                    value={expiresDate}
                    onChange={(e) => setExpiresDate(e.target.value)}
                    className="glass-input !py-2 !text-xs"
                  />
                </div>
              </div>

              {/* Scopes Checkboxes */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-zinc-700">Allowed API Scopes</div>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {PARTNER_API_SCOPES.map((sc) => {
                    const checked = selectedScopes.includes(sc);
                    const meta = SCOPE_META[sc];
                    return (
                      <label
                        key={sc}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3.5 py-2.5 transition-colors ${
                          checked
                            ? 'border-zinc-900/30 bg-white/95 ring-1 ring-zinc-900/[0.08]'
                            : 'border-zinc-200/80 bg-white/55 hover:bg-white/80'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleScope(sc)}
                          className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900/20"
                        />
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-bold text-zinc-950">
                            {meta.label}
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-zinc-500">
                            {meta.description}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isCreating}
                  className="glass-btn-primary !px-4 !py-2 !text-xs disabled:opacity-60"
                >
                  {isCreating ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  Generate API Key
                </button>
              </div>
            </form>
          </section>

          {/* Issued API Keys List */}
          <section className="glass-panel-strong overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900/[0.06] px-4 py-3.5 sm:px-6 sm:py-4">
              <h2 className="text-base font-extrabold tracking-tight text-zinc-950">
                Issued Partner API Keys
              </h2>
              <span className="text-xs text-zinc-500">
                Only key prefixes are stored; plaintext keys cannot be retrieved after creation.
              </span>
            </div>

            {isLoading && keys.length === 0 ? (
              <div className="flex items-center gap-3 px-6 py-8 text-sm text-zinc-600">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading partner API keys...
              </div>
            ) : keys.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <KeyRound className="mx-auto h-8 w-8 text-zinc-300" />
                <p className="mt-2 text-sm font-bold text-zinc-800">No partner API keys yet</p>
                <p className="mt-1 text-xs text-zinc-500">
                  Generate your first scoped key above to connect an external LMS or partner backend.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-zinc-900/[0.06]">
                {keys.map((key) => {
                  const status = getKeyStatus(key);
                  const isBusy = busyKeyId === key.id;
                  const pendingRotate =
                    confirmAction?.id === key.id && confirmAction.type === 'rotate';
                  const pendingDelete =
                    confirmAction?.id === key.id && confirmAction.type === 'delete';

                  const isEditingThis = editingKeyId === key.id;

                  return (
                    <div
                      key={key.id}
                      className="px-4 py-4 transition-colors hover:bg-white/55 sm:px-6 sm:py-5"
                    >
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                        <div className="min-w-0 space-y-2.5">
                          {/* Top row: Name + Partner Slug + Status + Owner (Admin) */}
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-extrabold tracking-tight text-zinc-950">
                              {key.name}
                            </span>

                            {key.partnerSlug && (
                              <span className="rounded-md border border-zinc-200/90 bg-zinc-100/90 px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-700">
                                {key.partnerSlug}
                              </span>
                            )}

                            <span
                              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                                status === 'active'
                                  ? 'border-emerald-200/90 bg-emerald-50/90 text-emerald-800'
                                  : status === 'expired'
                                    ? 'border-rose-200/90 bg-rose-50/90 text-rose-800'
                                    : 'border-zinc-200 bg-zinc-100 text-zinc-600'
                              }`}
                            >
                              {status === 'active'
                                ? 'Active'
                                : status === 'expired'
                                  ? 'Expired'
                                  : 'Revoked'}
                            </span>

                            {isAdmin && (key.ownerName || key.ownerEmail || key.ownerRole) && (
                              <span className="rounded-full border border-zinc-200/80 bg-white/80 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600">
                                {key.ownerName || key.ownerEmail || 'Owner'}
                                {key.ownerRole ? ` · ${key.ownerRole}` : ''}
                              </span>
                            )}
                          </div>

                          {/* Middle row: Prefix + Rate limit + Timestamps */}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                            <code className="rounded-lg border border-zinc-200/80 bg-white/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-800">
                              {key.keyPrefix}••••••••
                            </code>
                            <span className="tabular-nums font-medium text-zinc-700">
                              {key.rateLimitPerMin} req/min
                            </span>
                            <span>·</span>
                            <span>Last used: {formatDateTimeShort(key.lastUsedAt)}</span>
                            <span>·</span>
                            <span>
                              Expires: {key.expiresAt ? formatDateShort(key.expiresAt) : 'Never'}
                            </span>
                          </div>

                          {/* Bottom row: Scopes */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {key.scopes.map((sc) => (
                              <span
                                key={sc}
                                className="rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-zinc-700"
                              >
                                {sc}
                              </span>
                            ))}
                          </div>
                        </div>

                        {/* Row Actions */}
                        <div className="flex min-w-0 flex-wrap items-center gap-2 lg:shrink-0">
                          {pendingRotate ? (
                            <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-200/90 bg-amber-50/90 px-2.5 py-1.5 text-xs text-amber-950">
                              <span className="font-semibold">Rotate secret?</span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRotateKey(key)}
                                className="rounded-lg bg-brand-navy px-2.5 py-1 font-semibold text-white hover:bg-brand-navyHover disabled:opacity-50"
                              >
                                {isBusy ? 'Rotating...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmAction(null)}
                                className="rounded-lg bg-white px-2.5 py-1 font-semibold text-zinc-700 hover:bg-zinc-100"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : pendingDelete ? (
                            <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-rose-200/90 bg-rose-50/90 px-2.5 py-1.5 text-xs text-rose-950">
                              <span className="font-semibold">Delete key?</span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteKey(key)}
                                className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                              >
                                {isBusy ? 'Deleting...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmAction(null)}
                                className="rounded-lg bg-white px-2.5 py-1 font-semibold text-zinc-700 hover:bg-zinc-100"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openEditKey(key)}
                                className={`glass-btn-secondary !px-3 !py-1.5 !text-xs disabled:opacity-50 ${
                                  isEditingThis ? '!border-brand-navy !bg-brand-navy !text-white' : ''
                                }`}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                <span>{isEditingThis ? 'Close' : 'Edit'}</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleActive(key)}
                                className="glass-btn-secondary !px-3 !py-1.5 !text-xs disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Power className="h-3.5 w-3.5" />
                                )}
                                <span>{key.isActive ? 'Revoke' : 'Activate'}</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmAction({ id: key.id, type: 'rotate' })}
                                className="glass-btn-secondary !px-3 !py-1.5 !text-xs disabled:opacity-50"
                              >
                                <RotateCw className="h-3.5 w-3.5" />
                                <span>Rotate</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmAction({ id: key.id, type: 'delete' })}
                                aria-label={`Delete API key ${key.name}`}
                                title="Delete API key"
                                className="glass-btn-secondary !p-2 text-rose-700 hover:!border-rose-200 hover:!bg-rose-50/90 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {isEditingThis && (
                        <div className="mt-4 space-y-4 rounded-2xl border border-zinc-200/90 bg-zinc-50/90 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-brand-navy">
                              Edit Key Settings — {key.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => setEditingKeyId(null)}
                              className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900"
                              aria-label="Close edit panel"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <label
                                htmlFor={`edit-rate-${key.id}`}
                                className="mb-1 block text-xs font-semibold text-zinc-700"
                              >
                                Rate Limit (req / min)
                              </label>
                              <input
                                id={`edit-rate-${key.id}`}
                                type="number"
                                min={1}
                                max={300}
                                value={editRateLimit}
                                onChange={(e) => setEditRateLimit(e.target.value)}
                                className="glass-input !py-1.5 !text-xs tabular-nums"
                              />
                            </div>

                            <div>
                              <label
                                htmlFor={`edit-expiry-${key.id}`}
                                className="mb-1 block text-xs font-semibold text-zinc-700"
                              >
                                Expires On (leave blank for Never)
                              </label>
                              <div className="flex items-center gap-2">
                                <input
                                  id={`edit-expiry-${key.id}`}
                                  type="date"
                                  value={editExpiresDate}
                                  onChange={(e) => setEditExpiresDate(e.target.value)}
                                  className="glass-input !py-1.5 !text-xs"
                                />
                                {editExpiresDate && (
                                  <button
                                    type="button"
                                    onClick={() => setEditExpiresDate('')}
                                    className="glass-btn-secondary !px-2.5 !py-1.5 !text-[11px]"
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-2">
                            <div className="text-xs font-semibold text-zinc-700">
                              Allowed API Scopes
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                              {PARTNER_API_SCOPES.map((sc) => {
                                const checked = editScopes.includes(sc);
                                const meta = SCOPE_META[sc];
                                return (
                                  <label
                                    key={sc}
                                    className={`flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 transition-colors ${
                                      checked
                                        ? 'border-brand-navy/30 bg-white ring-1 ring-brand-navy/10'
                                        : 'border-zinc-200/80 bg-white/60 hover:bg-white'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleEditScope(sc)}
                                      className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-brand-navy focus:ring-brand-navy/20"
                                    />
                                    <div className="min-w-0">
                                      <div className="font-mono text-xs font-bold text-zinc-950">
                                        {meta.label}
                                      </div>
                                      <div className="mt-0.5 text-[11px] leading-snug text-zinc-500">
                                        {meta.description}
                                      </div>
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex flex-wrap justify-end gap-2">
                            <button
                              type="button"
                              disabled={isSavingEdit}
                              onClick={() => setEditingKeyId(null)}
                              className="glass-btn-secondary !px-3.5 !py-1.5 !text-xs"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isSavingEdit}
                              onClick={() => void handleSaveEditKey(key)}
                              className="glass-btn-primary !px-3.5 !py-1.5 !text-xs disabled:opacity-60"
                            >
                              {isSavingEdit ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                              Save Changes
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== TAB 2: INTEGRATION DOCS ==================== */}
      {activeTab === 'docs' && (
        <div className="space-y-6">
          {/* Live Base URL & OpenAPI 3.1.0 Spec */}
          <section className="glass-panel-strong space-y-4 p-4 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold tracking-tight text-zinc-950">
                  Partner API v1 Connection Details
                </h2>
                <p className="mt-0.5 text-xs text-zinc-600">
                  Import the OpenAPI 3.1.0 schema into Postman, Swagger, or your backend SDK generator.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={openApiSpecUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="glass-btn-primary !px-3.5 !py-2 !text-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open OpenAPI 3.1.0 Spec
                </a>
                <button
                  type="button"
                  onClick={() => void copyText('openapi-url', openApiSpecUrl)}
                  className="glass-btn-secondary !px-3 !py-2 !text-xs"
                >
                  {copiedId === 'openapi-url' ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Copied Spec URL
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Spec URL
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200/80 bg-white/75 p-3">
              <span className="rounded-md bg-brand-navy px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                Base URL
              </span>
              <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs font-semibold text-zinc-900">
                {partnerBaseUrl}
              </code>
              <button
                type="button"
                onClick={() => void copyText('base-url', partnerBaseUrl)}
                className="glass-btn-secondary !px-3 !py-1.5 !text-xs"
              >
                {copiedId === 'base-url' ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </button>
            </div>

            {/* Security & Stateless Architecture Callout */}
            <div className="relative overflow-hidden rounded-2xl border border-zinc-900/[0.08] bg-zinc-50/85 p-4 pl-5">
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 w-1 bg-brand-navy"
              />
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-zinc-900" />
                <div className="space-y-1.5 text-xs leading-relaxed text-zinc-700">
                  <div className="font-bold text-zinc-950">
                    Security &amp; Stateless Privacy Guarantees
                  </div>
                  <ul className="space-y-1">
                    <li>
                      • <strong>Header-Only Authentication:</strong> Pass{' '}
                      <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-zinc-900">
                        Authorization: Bearer &lt;token&gt;
                      </code>{' '}
                      or{' '}
                      <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-zinc-900">
                        X-API-Key: &lt;token&gt;
                      </code>
                      . Query-string tokens (<code className="font-mono">?api_key=</code>,{' '}
                      <code className="font-mono">?token=</code>,{' '}
                      <code className="font-mono">?key=</code>) are strictly rejected with{' '}
                      <code className="font-mono font-semibold text-rose-700">
                        400 TOKEN_IN_QUERY_FORBIDDEN
                      </code>
                      .
                    </li>
                    <li>
                      • <strong>100% Stateless Grading:</strong> Zero student PII, essays, PDFs, or
                      marking reports are ever stored in the EdumenAI database.
                    </li>
                    <li>
                      • <strong>Centralized Credits Billing:</strong> Each OCR or grading call
                      deducts credits directly from the API key owner&apos;s balance and returns{' '}
                      <code className="font-mono">credits.creditsDeducted</code> &amp;{' '}
                      <code className="font-mono">credits.balanceAfter</code> in the response.
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </section>

          {/* Toggleable Endpoint Snippets */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-base font-extrabold tracking-tight text-zinc-950">
                <Code2 className="h-4.5 w-4.5 text-zinc-700" />
                Endpoint Quickstart Snippets
              </h2>

              <div
                role="tablist"
                aria-label="Code snippet language"
                className="glass-panel flex max-w-full flex-wrap gap-1 p-1 sm:inline-flex"
              >
                <SlidingTabButton
                  asTab
                  layoutId={`partner-snippet-lang-${scope}`}
                  isActive={snippetLang === 'curl'}
                  onClick={() => setSnippetLang('curl')}
                  className="!rounded-lg !px-3 !py-1 !text-xs"
                >
                  cURL
                </SlidingTabButton>
                <SlidingTabButton
                  asTab
                  layoutId={`partner-snippet-lang-${scope}`}
                  isActive={snippetLang === 'ts'}
                  onClick={() => setSnippetLang('ts')}
                  className="!rounded-lg !px-3 !py-1 !text-xs"
                >
                  TypeScript (fetch)
                </SlidingTabButton>
              </div>
            </div>

            <div className="space-y-4">
              {ENDPOINT_DOCS.map((doc) => {
                const snippet =
                  snippetLang === 'curl'
                    ? doc.buildCurl(partnerBaseUrl)
                    : doc.buildTs(partnerBaseUrl);
                const copyKey = `${doc.id}-${snippetLang}`;

                return (
                  <article key={doc.id} className="glass-panel min-w-0 overflow-hidden p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
                              doc.method === 'GET'
                                ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'bg-brand-navy text-white'
                            }`}
                          >
                            {doc.method}
                          </span>
                          <code className="font-mono text-xs font-bold text-zinc-950">
                            {doc.path}
                          </code>
                          <span className="rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-zinc-600">
                            scope: {doc.scope}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-zinc-950">{doc.title}</h3>
                        <p className="text-xs leading-relaxed text-zinc-600">{doc.description}</p>
                      </div>

                      <button
                        type="button"
                        onClick={() => void copyText(copyKey, snippet)}
                        className="glass-btn-secondary !px-3 !py-1.5 !text-xs"
                      >
                        {copiedId === copyKey ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>

                    <pre className="mt-4 overflow-x-auto rounded-xl border border-zinc-800/80 bg-brand-navy p-4 font-mono text-xs leading-relaxed text-zinc-100">
                      <code>{snippet}</code>
                    </pre>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </PageEntrance>
  );
}
