'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type {
  CoTeacherPresetPublicView,
  CoTeacherTaskView,
  CreateCoTeacherTaskInput,
  TelegramTargetView
} from '@edumenai/shared';
import { ImagePlus, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  createAdminPlatformTaskApi,
  createCoTeacherTaskApi,
  fetchCoTeacherPresets
} from '../../lib/co-teacher-api';
import { fetchInstructorTelegram } from '../../lib/instructor-api';

interface Props {
  mode: 'student' | 'instructor' | 'admin';
  onTaskCreated: (task: CoTeacherTaskView, action: 'start' | 'preview' | 'save') => void;
}

function compressImageFile(
  file: File,
  maxW: number
): Promise<{
  base64: string;
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  previewUrl: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        resolve({
          base64: dataUrl.split(',')[1] || '',
          mime: 'application/pdf',
          previewUrl: ''
        });
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        if (img.width <= maxW) {
          const mime = dataUrl.startsWith('data:image/png')
            ? 'image/png'
            : dataUrl.startsWith('data:image/webp')
              ? 'image/webp'
              : 'image/jpeg';
          resolve({ base64: dataUrl.split(',')[1] || '', mime, previewUrl: dataUrl });
          return;
        }
        const canvas = document.createElement('canvas');
        const ratio = maxW / img.width;
        canvas.width = maxW;
        canvas.height = Math.round(img.height * ratio);
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', 0.84);
        resolve({
          base64: compressed.split(',')[1] || '',
          mime: 'image/jpeg',
          previewUrl: compressed
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function getQuestionPlaceholder(preset: CoTeacherPresetPublicView | null): string {
  const key = `${preset?.slug || ''} ${preset?.label || ''}`.toLowerCase();
  if (key.includes('ex2') || key.includes('email') || key.includes('letter')) {
    return 'Write an email to your friend telling them about a memorable weekend you had recently.';
  }
  if (key.includes('blog') || key.includes('diary') || key.includes('informal')) {
    return 'Write a blog post for young people about how you spend your free time.';
  }
  if (key.includes('report')) {
    return 'Write a short report for your headteacher about the sports facilities at your school.';
  }
  return "Write an article in which you argue that education is the best and most important part of a young person's life.";
}

export function CoTeacherTaskBuilderForm({
  mode,
  onTaskCreated
}: Props): React.ReactElement {
  const [presets, setPresets] = useState<CoTeacherPresetPublicView[]>([]);
  const [loadingPresets, setLoadingPresets] = useState(true);
  const [selectedPresetId, setSelectedPresetId] = useState('');

  const [title, setTitle] = useState('');
  const [rubric, setRubric] = useState('');
  const [questionText, setQuestionText] = useState('');
  const [introLine, setIntroLine] = useState('');
  const [bullets, setBullets] = useState<string[]>(['', '']);
  const [wordTarget, setWordTarget] = useState('');
  const [customExtract, setCustomExtract] = useState('');
  const [telegramTargets, setTelegramTargets] = useState<TelegramTargetView[]>([]);
  const [selectedTelegramIds, setSelectedTelegramIds] = useState<string[]>([]);

  const [imageData, setImageData] = useState<{
    base64: string;
    mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
    previewUrl: string;
    fileName?: string;
  } | null>(null);

  const [submitting, setSubmitting] = useState<'start' | 'preview' | 'save' | null>(null);
  const [questionEntryMode, setQuestionEntryMode] = useState<'type' | 'screenshot'>('type');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await fetchCoTeacherPresets();
        if (!cancelled) {
          setPresets(list);
          const first = list.find(
            (p) => p.inputMode === 'PHOTO_STIMULUS' || p.inputMode === 'TEXT_AND_BULLETS'
          );
          if (first) {
            setSelectedPresetId(first.id);
            setRubric(first.defaultRubric || '');
            setIntroLine(first.defaultIntroLine || '');
            setWordTarget(first.defaultWordTarget || '');
            setBullets(first.defaultBullets.length > 0 ? [...first.defaultBullets] : ['', '']);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load writing exercises.');
        }
      } finally {
        if (!cancelled) setLoadingPresets(false);
      }
      if (mode === 'instructor') {
        try {
          const tg = await fetchInstructorTelegram();
          if (!cancelled) {
            const active = tg.targets.filter((t) => t.isActive);
            setTelegramTargets(active);
            setSelectedTelegramIds(active.filter((t) => t.isDefault).map((t) => t.id));
          }
        } catch {
          // Optional instructor Telegram targets
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const selectedPreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) || null,
    [presets, selectedPresetId]
  );

  const groupedPresets = useMemo(() => {
    const map = new Map<string, CoTeacherPresetPublicView[]>();
    for (const p of presets) {
      if (p.inputMode !== 'PHOTO_STIMULUS' && p.inputMode !== 'TEXT_AND_BULLETS') continue;
      const groupKey = p.skill ? `${p.subject} — ${p.skill}` : p.subject;
      const arr = map.get(groupKey) || [];
      arr.push(p);
      map.set(groupKey, arr);
    }
    return Array.from(map.entries());
  }, [presets]);

  const handlePresetChange = (nextId: string) => {
    setSelectedPresetId(nextId);
    setError(null);
    setImageData(null);
    setQuestionEntryMode('type');
    const p = presets.find((item) => item.id === nextId);
    if (!p) return;
    setRubric(p.defaultRubric || '');
    setIntroLine(p.defaultIntroLine || '');
    setWordTarget(p.defaultWordTarget || '');
    setBullets(p.defaultBullets.length > 0 ? [...p.defaultBullets] : ['', '']);
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setError(null);
    if (f.size > 10 * 1024 * 1024) {
      setError('File is over 10 MB. Please upload a smaller image or PDF.');
      return;
    }
    try {
      const maxW = selectedPreset?.inputMode === 'PHOTO_STIMULUS' ? 1000 : 1500;
      const result = await compressImageFile(f, maxW);
      setImageData({ ...result, fileName: f.name });
    } catch {
      setError('Could not process that file. Please upload JPG, PNG, WebP, or PDF.');
    }
  };

  const handleSubmit = async (action: 'start' | 'preview' | 'save') => {
    setError(null);
    if (!selectedPreset) {
      setError('Please select a writing exercise first.');
      return;
    }

    const inputMode = selectedPreset.inputMode;
    const cleanBullets = bullets.map((b) => b.trim()).filter(Boolean);

    if (inputMode === 'PHOTO_STIMULUS' && !imageData) {
      setError('Please upload the photograph first.');
      return;
    }
    if (inputMode === 'TEXT_AND_BULLETS' && questionEntryMode === 'screenshot' && !imageData) {
      setError('Please upload a screenshot of the printed question.');
      return;
    }
    if (inputMode === 'TEXT_AND_BULLETS' && questionEntryMode === 'type') {
      if (!questionText.trim()) {
        setError('Please enter the exam question first.');
        return;
      }
      if (cleanBullets.length === 0) {
        setError('Please add at least one bullet point.');
        return;
      }
    }

    const useShot =
      inputMode === 'PHOTO_STIMULUS' ||
      (inputMode === 'TEXT_AND_BULLETS' && questionEntryMode === 'screenshot');

    const payload: CreateCoTeacherTaskInput = {
      presetId: selectedPreset.id,
      presetSlug: selectedPreset.slug,
      title: title.trim() || undefined,
      rubric: rubric.trim() || null,
      questionText: useShot ? null : questionText.trim() || null,
      introLine:
        inputMode === 'TEXT_AND_BULLETS' && questionEntryMode === 'type'
          ? introLine.trim() || null
          : null,
      bullets:
        inputMode === 'TEXT_AND_BULLETS' && questionEntryMode === 'type' ? cleanBullets : null,
      wordTarget: wordTarget.trim() || null,
      customExtract: mode !== 'student' ? customExtract.trim() || null : null,
      stimulusImageBase64: useShot && imageData ? imageData.base64 : null,
      stimulusImageMime: useShot && imageData ? imageData.mime : null,
      stimulusKind:
        useShot && imageData
          ? inputMode === 'PHOTO_STIMULUS'
            ? 'PHOTO'
            : 'QUESTION_SHOT'
          : null,
      telegramTargetIds:
        mode === 'instructor' && selectedTelegramIds.length > 0 ? selectedTelegramIds : null,
      isPublished: mode !== 'student'
    };

    setSubmitting(action);
    try {
      const created =
        mode === 'admin'
          ? await createAdminPlatformTaskApi(payload)
          : await createCoTeacherTaskApi(payload);
      onTaskCreated(created, action);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create Co-Teacher task.');
    } finally {
      setSubmitting(null);
    }
  };

  const inputMode = selectedPreset?.inputMode ?? null;

  return (
    <div className="space-y-5">
      <div>
        <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-zinc-600">
          Writing Exercise
        </label>
        {loadingPresets ? (
          <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading writing exercises...
          </div>
        ) : groupedPresets.length === 0 ? (
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-3 text-xs text-zinc-500">
            No writing exercises are active yet.
          </div>
        ) : (
          <div className="space-y-3">
            {groupedPresets.map(([groupLabel, items]) => (
              <div key={groupLabel} className="space-y-2">
                {groupedPresets.length > 1 && (
                  <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                    {groupLabel}
                  </p>
                )}
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {items.map((p) => {
                    const isSelected = p.id === selectedPresetId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handlePresetChange(p.id)}
                        aria-pressed={isSelected}
                        className={`flex flex-col items-start justify-between rounded-xl border p-3.5 text-left transition ${
                          isSelected
                            ? 'border-brand-navy bg-brand-navy text-white shadow-xs'
                            : 'border-zinc-200 bg-white text-zinc-800 hover:border-zinc-400 hover:bg-zinc-50/70'
                        }`}
                      >
                        <span className="text-sm font-bold leading-snug">{p.label}</span>
                        {(p.marks || p.wordsRange) && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {p.marks && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                  isSelected
                                    ? 'bg-white/15 text-zinc-100'
                                    : 'bg-zinc-100 text-zinc-600'
                                }`}
                              >
                                {p.marks} marks
                              </span>
                            )}
                            {p.wordsRange && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                  isSelected
                                    ? 'bg-white/15 text-zinc-100'
                                    : 'bg-zinc-100 text-zinc-600'
                                }`}
                              >
                                {p.wordsRange}
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {mode !== 'student' && selectedPreset && (
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-zinc-600">
            {mode === 'admin'
              ? 'Platform task title (optional — shown to all students)'
              : 'Task title (optional — shown in your dashboard and to students)'}
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              mode === 'admin'
                ? `e.g. Official Practice — ${selectedPreset.label}`
                : `e.g. Week 6 — ${selectedPreset.label}`
            }
            className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-brand-gold"
          />
        </div>
      )}

      {/* PHOTO_STIMULUS mode (e.g. Ex1) */}
      {inputMode === 'PHOTO_STIMULUS' && (
        <div className="space-y-4 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4">
          {mode !== 'student' && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-700">
                Instruction line shown above the photo
              </label>
              <input
                type="text"
                value={rubric}
                onChange={(e) => setRubric(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-brand-gold"
              />
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-zinc-700">
              Upload photograph
            </label>
            <label className="flex cursor-pointer flex-wrap items-center justify-center gap-2 rounded-xl border-2 border-dashed border-zinc-300 bg-white px-4 py-4 text-center text-sm font-semibold text-zinc-700 transition hover:border-zinc-500 hover:bg-zinc-50">
              <ImagePlus className="h-4 w-4 text-zinc-600" />
              {imageData ? 'Change photograph' : 'Choose JPG, PNG, or WebP photograph'}
              <input type="file" accept="image/*" onChange={handleImagePick} className="hidden" />
            </label>
            {imageData?.previewUrl && (
              <div className="mt-3 overflow-hidden rounded-xl border border-zinc-200 bg-white p-2 text-center">
                <img
                  src={imageData.previewUrl}
                  alt="Stimulus preview"
                  className="mx-auto max-h-60 rounded-lg object-contain"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* TEXT_AND_BULLETS mode (Writing Ex2/Ex3/Ex4) */}
      {inputMode === 'TEXT_AND_BULLETS' && (
        <div className="space-y-4">
          <div className="inline-flex max-w-full flex-wrap rounded-xl border border-zinc-200 bg-zinc-100/80 p-1">
            <button
              type="button"
              onClick={() => setQuestionEntryMode('type')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                questionEntryMode === 'type'
                  ? 'bg-brand-navy text-white shadow-xs'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Type Question &amp; Bullets
            </button>
            <button
              type="button"
              onClick={() => setQuestionEntryMode('screenshot')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                questionEntryMode === 'screenshot'
                  ? 'bg-brand-navy text-white shadow-xs'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Upload Question Screenshot
            </button>
          </div>

          {questionEntryMode === 'type' ? (
            <>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700">
                  Type or paste the exam question
                </label>
                <textarea
                  rows={3}
                  value={questionText}
                  onChange={(e) => setQuestionText(e.target.value)}
                  placeholder={getQuestionPlaceholder(selectedPreset)}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-brand-gold"
                />
              </div>

              {mode !== 'student' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-700">
                      Line before the bullet points
                    </label>
                    <input
                      type="text"
                      value={introLine}
                      onChange={(e) => setIntroLine(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-brand-gold"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-700">
                      Word-count line on the paper
                    </label>
                    <input
                      type="text"
                      value={wordTarget}
                      onChange={(e) => setWordTarget(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-brand-gold"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-zinc-700">Bullet points</label>
                <div className="space-y-2">
                  {bullets.map((b, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={b}
                        onChange={(e) => {
                          const copy = [...bullets];
                          copy[idx] = e.target.value;
                          setBullets(copy);
                        }}
                        placeholder={`Bullet point ${idx + 1}`}
                        className="min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-brand-gold"
                      />
                      <button
                        type="button"
                        onClick={() => setBullets(bullets.filter((_, i) => i !== idx))}
                        className="rounded-lg p-2 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                        title="Remove bullet"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setBullets([...bullets, ''])}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 transition hover:border-zinc-500 hover:bg-zinc-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Add bullet
                </button>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4">
              <label className="mb-1.5 block text-xs font-semibold text-zinc-700">
                Upload a screenshot of the printed question
              </label>
              <label className="flex cursor-pointer flex-wrap items-center justify-center gap-2 rounded-xl border-2 border-dashed border-zinc-300 bg-white px-4 py-4 text-center text-sm font-semibold text-zinc-700 transition hover:border-zinc-500 hover:bg-zinc-50">
                <ImagePlus className="h-4 w-4 text-zinc-600" />
                {imageData ? 'Change screenshot' : 'Choose printed question screenshot'}
                <input type="file" accept="image/*" onChange={handleImagePick} className="hidden" />
              </label>
              {imageData && (
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setImageData(null)}
                    className="text-xs font-medium text-red-600 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              )}
              {imageData?.previewUrl && (
                <div className="mt-2 overflow-hidden rounded-xl border border-zinc-200 bg-white p-2 text-center">
                  <img
                    src={imageData.previewUrl}
                    alt="Question screenshot preview"
                    className="mx-auto max-h-56 rounded-lg object-contain"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {mode !== 'student' && selectedPreset && (
        <div
          className={`grid gap-4 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 ${
            mode === 'instructor' ? 'sm:grid-cols-2' : ''
          }`}
        >
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-700">
              Optional past-paper extract
            </label>
            <textarea
              rows={2}
              value={customExtract}
              onChange={(e) => setCustomExtract(e.target.value)}
              placeholder="(Optional) Pin one real past-paper extract for this topic"
              className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-gold"
            />
          </div>
          {mode === 'instructor' && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-zinc-700">
                Send student Telegram reports to
              </label>
              {telegramTargets.length === 0 ? (
                <p className="text-xs text-zinc-500">
                  No active Telegram groups found. Configure groups under Instructor Telegram settings to route task reports.
                </p>
              ) : (
                <div className="max-h-24 space-y-1 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-2">
                  {telegramTargets.map((target) => {
                    const checked = selectedTelegramIds.includes(target.id);
                    return (
                      <label
                        key={target.id}
                        className="flex cursor-pointer items-center gap-2 text-xs text-zinc-800"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setSelectedTelegramIds((prev) =>
                              e.target.checked
                                ? [...prev, target.id]
                                : prev.filter((id) => id !== target.id)
                            );
                          }}
                          className="rounded border-zinc-300 text-zinc-700"
                        />
                        <span className="truncate font-medium">{target.name}</span>
                        {target.isDefault && (
                          <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-bold text-zinc-700">
                            Default
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        {mode === 'student' ? (
          <button
            type="button"
            disabled={submitting !== null || !selectedPreset}
            onClick={() => handleSubmit('start')}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-navy px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-navyHover disabled:opacity-50 sm:w-auto"
          >
            {submitting === 'start' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            Start my Co-Teacher session
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={submitting !== null || !selectedPreset}
              onClick={() => handleSubmit('save')}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-navy px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-navyHover disabled:opacity-50 sm:w-auto"
            >
              {submitting === 'save' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {mode === 'admin' ? 'Publish Platform Task' : 'Create & Share Link'}
            </button>
            <button
              type="button"
              disabled={submitting !== null || !selectedPreset}
              onClick={() => handleSubmit('preview')}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50 disabled:opacity-50 sm:w-auto"
            >
              {submitting === 'preview' && <Loader2 className="h-4 w-4 animate-spin" />}
              Preview as a student
            </button>
          </>
        )}
      </div>
    </div>
  );
}
