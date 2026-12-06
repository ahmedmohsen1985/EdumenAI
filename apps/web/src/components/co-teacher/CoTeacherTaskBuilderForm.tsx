'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type {
  CoTeacherPresetPublicView,
  CoTeacherTaskView,
  CreateCoTeacherTaskInput
} from '@edumenai/shared';
import { Headphones, ImagePlus, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { createCoTeacherTaskApi, fetchCoTeacherPresets } from '../../lib/co-teacher-api';

interface Props {
  mode: 'student' | 'instructor';
  defaultDailyLimit?: number | null;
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

function readAudioFile(
  file: File
): Promise<{
  base64: string;
  mime:
    | 'audio/mpeg'
    | 'audio/mp3'
    | 'audio/wav'
    | 'audio/x-wav'
    | 'audio/mp4'
    | 'audio/m4a'
    | 'audio/ogg'
    | 'audio/webm';
  previewUrl: string;
  fileName: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read audio file'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const rawMime = file.type || 'audio/mpeg';
      const allowed = [
        'audio/mpeg',
        'audio/mp3',
        'audio/wav',
        'audio/x-wav',
        'audio/mp4',
        'audio/m4a',
        'audio/ogg',
        'audio/webm'
      ];
      const mime = (allowed.includes(rawMime) ? rawMime : 'audio/mpeg') as
        | 'audio/mpeg'
        | 'audio/mp3'
        | 'audio/wav'
        | 'audio/x-wav'
        | 'audio/mp4'
        | 'audio/m4a'
        | 'audio/ogg'
        | 'audio/webm';
      resolve({
        base64: dataUrl.split(',')[1] || '',
        mime,
        previewUrl: dataUrl,
        fileName: file.name
      });
    };
    reader.readAsDataURL(file);
  });
}

export function CoTeacherTaskBuilderForm({
  mode,
  defaultDailyLimit,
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
  const [limitMode, setLimitMode] = useState<'default' | 'unlimited' | 'custom'>('default');
  const [customLimit, setCustomLimit] = useState('10');

  const [imageData, setImageData] = useState<{
    base64: string;
    mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
    previewUrl: string;
    fileName?: string;
  } | null>(null);

  const [audioData, setAudioData] = useState<{
    base64: string;
    mime:
      | 'audio/mpeg'
      | 'audio/mp3'
      | 'audio/wav'
      | 'audio/x-wav'
      | 'audio/mp4'
      | 'audio/m4a'
      | 'audio/ogg'
      | 'audio/webm';
    previewUrl: string;
    fileName: string;
  } | null>(null);

  const [submitting, setSubmitting] = useState<'start' | 'preview' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await fetchCoTeacherPresets();
        if (!cancelled) setPresets(list);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load study presets.');
        }
      } finally {
        if (!cancelled) setLoadingPresets(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedPreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) || null,
    [presets, selectedPresetId]
  );

  const groupedPresets = useMemo(() => {
    const map = new Map<string, CoTeacherPresetPublicView[]>();
    for (const p of presets) {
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

  const handleAudioPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setError(null);
    if (f.size > 20 * 1024 * 1024) {
      setError('Audio file is over 20 MB. Please upload a shorter MP3/WAV/M4A clip.');
      return;
    }
    try {
      const result = await readAudioFile(f);
      setAudioData(result);
    } catch {
      setError('Could not read that audio file. Please upload MP3, WAV, M4A, or OGG.');
    }
  };

  const handleSubmit = async (action: 'start' | 'preview' | 'save') => {
    setError(null);
    if (!selectedPreset) {
      setError('Please choose an exercise or study mode first.');
      return;
    }

    const inputMode = selectedPreset.inputMode;
    const cleanBullets = bullets.map((b) => b.trim()).filter(Boolean);

    if (inputMode === 'PHOTO_STIMULUS' && !imageData) {
      setError('Please upload the photograph first.');
      return;
    }
    if (inputMode === 'AUDIO_LISTENING' && !audioData && !questionText.trim()) {
      setError('Please upload an MP3/audio recording or enter your listening questions.');
      return;
    }
    if (inputMode === 'TEXT_AND_BULLETS' && !questionText.trim() && !imageData) {
      setError('Type the question or upload a screenshot of the printed question.');
      return;
    }
    if (inputMode === 'TEXT_AND_BULLETS' && !imageData && cleanBullets.length === 0) {
      setError('Add at least one bullet point, or upload a screenshot of the printed question.');
      return;
    }
    if (inputMode === 'OPEN_STUDY' && !questionText.trim() && !imageData && !audioData) {
      setError('Enter your study passage/questions or upload an image/PDF first.');
      return;
    }

    let dailyMessageLimitOverride: number | null = null;
    if (mode === 'instructor') {
      if (limitMode === 'unlimited') dailyMessageLimitOverride = 0;
      else if (limitMode === 'custom') {
        const parsed = Number.parseInt(customLimit, 10);
        if (Number.isFinite(parsed) && parsed > 0) dailyMessageLimitOverride = parsed;
      }
    }

    const payload: CreateCoTeacherTaskInput = {
      presetId: selectedPreset.id,
      presetSlug: selectedPreset.slug,
      title: title.trim() || undefined,
      rubric: rubric.trim() || null,
      questionText: inputMode === 'PHOTO_STIMULUS' ? null : questionText.trim() || null,
      introLine: inputMode === 'TEXT_AND_BULLETS' ? introLine.trim() || null : null,
      bullets: inputMode === 'TEXT_AND_BULLETS' ? cleanBullets : null,
      wordTarget: wordTarget.trim() || null,
      customExtract: mode === 'instructor' ? customExtract.trim() || null : null,
      stimulusImageBase64: imageData ? imageData.base64 : null,
      stimulusImageMime: imageData ? imageData.mime : null,
      stimulusKind: imageData
        ? inputMode === 'PHOTO_STIMULUS'
          ? 'PHOTO'
          : inputMode === 'OPEN_STUDY'
            ? 'PASSAGE_DOC'
            : 'QUESTION_SHOT'
        : null,
      stimulusAudioBase64: audioData ? audioData.base64 : null,
      stimulusAudioMime: audioData ? audioData.mime : null,
      stimulusAudioFileName: audioData ? audioData.fileName : null,
      dailyMessageLimitOverride
    };

    setSubmitting(action);
    try {
      const created = await createCoTeacherTaskApi(payload);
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
        <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-zinc-600">
          {mode === 'instructor'
            ? 'Choose the exercise / skill / subject'
            : 'What are you studying today?'}
        </label>
        {loadingPresets ? (
          <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading dynamic study presets...
          </div>
        ) : (
          <select
            value={selectedPresetId}
            onChange={(e) => handlePresetChange(e.target.value)}
            className={`w-full rounded-xl border-2 px-3.5 py-2.5 text-sm font-medium outline-none transition ${
              !selectedPresetId
                ? 'border-red-300 bg-red-50/40 text-zinc-700'
                : 'border-zinc-200 bg-white text-zinc-900 focus:border-indigo-700'
            }`}
          >
            <option value="">-- Choose your exercise or skill first --</option>
            {groupedPresets.map(([groupLabel, items]) => (
              <optgroup key={groupLabel} label={groupLabel}>
                {items.map((p) => {
                  const metaBits = [p.marks ? `${p.marks} marks` : '', p.wordsRange || '']
                    .filter(Boolean)
                    .join(', ');
                  return (
                    <option key={p.id} value={p.id}>
                      {p.label}
                      {metaBits ? ` (${metaBits})` : ''}
                    </option>
                  );
                })}
              </optgroup>
            ))}
          </select>
        )}
        {selectedPreset?.description && (
          <p className="mt-1.5 text-xs text-zinc-500">{selectedPreset.description}</p>
        )}
      </div>

      {mode === 'instructor' && selectedPreset && (
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-zinc-600">
            Task title (optional — shown in your dashboard and to students)
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={`e.g. Week 6 — ${selectedPreset.label}`}
            className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-700"
          />
        </div>
      )}

      {/* PHOTO_STIMULUS mode (e.g. Ex1) */}
      {inputMode === 'PHOTO_STIMULUS' && (
        <div className="space-y-4 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-700">
              Instruction line shown above the photo
            </label>
            <input
              type="text"
              value={rubric}
              onChange={(e) => setRubric(e.target.value)}
              className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-indigo-700"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-zinc-700">
              Upload photograph
            </label>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-indigo-300 bg-white px-4 py-4 text-sm font-semibold text-indigo-800 transition hover:bg-indigo-50/50">
              <ImagePlus className="h-4 w-4" />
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

      {/* AUDIO_LISTENING mode (MP3/WAV/M4A + optional questions) */}
      {inputMode === 'AUDIO_LISTENING' && (
        <div className="space-y-4 rounded-xl border border-indigo-100 bg-indigo-50/30 p-4">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-indigo-950">
              Upload Listening Audio (MP3, WAV, M4A, OGG — max 20 MB)
            </label>
            <p className="mb-2 text-xs text-zinc-600">
              The student will get an inline audio player, and EdumenAI automatically transcribes
              the audio privately so it can coach listening comprehension accurately.
            </p>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-indigo-300 bg-white px-4 py-4 text-sm font-semibold text-indigo-900 transition hover:bg-indigo-50">
              <Headphones className="h-4 w-4" />
              {audioData ? `Change audio (${audioData.fileName})` : 'Upload MP3 / Audio file'}
              <input type="file" accept="audio/*" onChange={handleAudioPick} className="hidden" />
            </label>
            {audioData && (
              <div className="mt-3 rounded-xl border border-zinc-200 bg-white p-3">
                <p className="mb-1.5 text-xs font-semibold text-zinc-700">{audioData.fileName}</p>
                <audio controls src={audioData.previewUrl} className="w-full" />
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-700">
              Questions to practice (optional — paste questions or upload screenshot below)
            </label>
            <textarea
              rows={3}
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              placeholder="Paste the listening questions here, or upload a screenshot of the question paper below..."
              className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-700"
            />
          </div>

          <div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-50">
              <ImagePlus className="h-4 w-4 text-indigo-700" />
              {imageData ? 'Change question image/PDF' : 'Optional: Upload question screenshot / PDF'}
              <input
                type="file"
                accept="image/*,application/pdf"
                onChange={handleImagePick}
                className="hidden"
              />
            </label>
            {imageData?.fileName && (
              <span className="ml-2 text-xs text-zinc-600">{imageData.fileName}</span>
            )}
          </div>
        </div>
      )}

      {/* OPEN_STUDY mode (Reading, Speaking, or any subject) */}
      {inputMode === 'OPEN_STUDY' && (
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-700">
              Paste your passage, questions, or study topic
            </label>
            <textarea
              rows={5}
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              placeholder="Paste the reading passage, exam questions, speaking cue card, or topic you want to study..."
              className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-700"
            />
          </div>
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4">
            <p className="text-xs font-bold text-zinc-800">
              Optional: Upload a screenshot, photo, or PDF of the passage / worksheet
            </p>
            <div className="mt-2.5 flex items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-50">
                <ImagePlus className="h-4 w-4 text-indigo-700" />
                {imageData ? `Change file (${imageData.fileName || 'uploaded'})` : 'Upload Image or PDF'}
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={handleImagePick}
                  className="hidden"
                />
              </label>
              {imageData && (
                <button
                  type="button"
                  onClick={() => setImageData(null)}
                  className="text-xs font-medium text-red-600 hover:underline"
                >
                  Remove
                </button>
              )}
            </div>
            {imageData?.previewUrl && (
              <div className="mt-3 overflow-hidden rounded-xl border border-zinc-200 bg-white p-2 text-center">
                <img
                  src={imageData.previewUrl}
                  alt="Study material preview"
                  className="mx-auto max-h-56 rounded-lg object-contain"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* TEXT_AND_BULLETS mode (Writing Ex2/Ex3/Ex4) */}
      {inputMode === 'TEXT_AND_BULLETS' && (
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-700">
              Type or paste the exam question
            </label>
            <textarea
              rows={3}
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              placeholder="Write an article in which you argue that education is the best and most important part of a young person's life."
              className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-700"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-700">
                Line before the bullet points
              </label>
              <input
                type="text"
                value={introLine}
                onChange={(e) => setIntroLine(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-indigo-700"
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
                className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-indigo-700"
              />
            </div>
          </div>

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
                    className="flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-indigo-700"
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
              className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-indigo-400 bg-indigo-50/60 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100/70"
            >
              <Plus className="h-3.5 w-3.5" /> Add bullet
            </button>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4">
            <p className="text-xs font-bold text-zinc-800">
              Or upload a screenshot of the printed question
            </p>
            <div className="mt-2.5 flex items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-50">
                <ImagePlus className="h-4 w-4 text-indigo-700" />
                {imageData ? 'Change screenshot' : 'Upload question screenshot'}
                <input type="file" accept="image/*" onChange={handleImagePick} className="hidden" />
              </label>
              {imageData && (
                <button
                  type="button"
                  onClick={() => setImageData(null)}
                  className="text-xs font-medium text-red-600 hover:underline"
                >
                  Remove
                </button>
              )}
            </div>
            {imageData?.previewUrl && (
              <div className="mt-3 overflow-hidden rounded-xl border border-zinc-200 bg-white p-2 text-center">
                <img
                  src={imageData.previewUrl}
                  alt="Question screenshot preview"
                  className="mx-auto max-h-56 rounded-lg object-contain"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {mode === 'instructor' && selectedPreset && (
        <div className="grid gap-4 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-700">
              Daily message limit for this task
            </label>
            <select
              value={limitMode}
              onChange={(e) => setLimitMode(e.target.value as 'default' | 'unlimited' | 'custom')}
              className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-700"
            >
              <option value="default">
                Platform default ({defaultDailyLimit ? `${defaultDailyLimit} messages/day` : 'Unlimited'})
              </option>
              <option value="unlimited">Open Mode (Unlimited messages)</option>
              <option value="custom">Custom daily cap</option>
            </select>
            {limitMode === 'custom' && (
              <input
                type="number"
                min={1}
                max={100}
                value={customLimit}
                onChange={(e) => setCustomLimit(e.target.value)}
                className="mt-2 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
              />
            )}
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-700">
              Optional past-paper extract
            </label>
            <textarea
              rows={2}
              value={customExtract}
              onChange={(e) => setCustomExtract(e.target.value)}
              placeholder="(Optional) Pin one real past-paper extract for this topic"
              className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-700"
            />
          </div>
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
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-900 to-violet-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-50"
          >
            {submitting === 'start' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {submitting === 'start' && audioData
              ? 'Processing audio & starting session...'
              : 'Start my Co-Teacher session'}
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={submitting !== null || !selectedPreset}
              onClick={() => handleSubmit('save')}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-900 to-violet-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-50"
            >
              {submitting === 'save' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              Create &amp; Share Link
            </button>
            <button
              type="button"
              disabled={submitting !== null || !selectedPreset}
              onClick={() => handleSubmit('preview')}
              className="inline-flex items-center gap-2 rounded-xl border border-indigo-900/30 bg-white px-4 py-2.5 text-sm font-semibold text-indigo-900 transition hover:bg-indigo-50 disabled:opacity-50"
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
