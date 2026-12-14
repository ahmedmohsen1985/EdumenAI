'use client';

import React, { useEffect, useState } from 'react';
import type {
  CoTeacherPaperQuestionAdminView,
  CoTeacherPaperSummaryView,
  CoTeacherRLImportResult,
  CoTeacherRLQuestionType,
  CoTeacherRLSkill
} from '@edumenai/shared';
import {
  BookOpen,
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  Plus,
  Save,
  Trash2,
  UploadCloud,
  X
} from 'lucide-react';
import { CoTeacherConfirmModal } from '../co-teacher/CoTeacherConfirmModal';
import { adminFetch } from '../../lib/admin-auth';
import {
  createAdminRLPaperApi,
  deleteAdminRLPaperApi,
  deleteAdminRLPaperQuestionApi,
  fetchAdminRLPaperQuestions,
  fetchAdminRLPapers,
  importAdminRLBankFileApi,
  updateAdminRLPaperApi,
  uploadAdminRLPaperAudioApi,
  upsertAdminRLPaperQuestionApi
} from '../../lib/co-teacher-api';

interface QuestionFormState {
  externalId: string;
  num: string;
  textIndex: number;
  textNumber: number;
  textTitle: string;
  textName: string;
  partIndex: number;
  partIntro: string;
  parasText: string; // "01 | Paragraph text" per line
  questionOrder: number;
  type: CoTeacherRLQuestionType;
  marks: number;
  stem: string;
  optionsText: string; // "A | Option text" per line
  boxes: number;
  boxLabelsText: string; // one label per line
  need: string;
  answerText: string; // "A" or "B, D, F"
  msText: string;
  msLinesText: string;
  teacherMs: string;
  guide: string;
  whyJsonText: string;
  reveal: string;
  ideasText: string; // one idea per line
  hl: string;
  model: string;
  leakBan: string;
  isActive: boolean;
}

function emptyQuestionForm(nextOrder: number): QuestionFormState {
  return {
    externalId: `q${String(nextOrder + 1).padStart(2, '0')}`,
    num: String(nextOrder + 1).padStart(2, '0'),
    textIndex: 0,
    textNumber: 1,
    textTitle: 'Text 1',
    textName: 'Passage 1',
    partIndex: 0,
    partIntro: '',
    parasText: '01 | Enter paragraph text here...',
    questionOrder: nextOrder,
    type: 'MCQ',
    marks: 1,
    stem: '',
    optionsText: 'A | Option A\nB | Option B\nC | Option C',
    boxes: 1,
    boxLabelsText: '',
    need: '',
    answerText: 'A',
    msText: 'A',
    msLinesText: '',
    teacherMs: '',
    guide: '',
    whyJsonText: '{}',
    reveal: '',
    ideasText: '',
    hl: '',
    model: '',
    leakBan: '',
    isActive: true
  };
}

function questionToForm(q: CoTeacherPaperQuestionAdminView): QuestionFormState {
  return {
    externalId: q.externalId,
    num: q.num,
    textIndex: q.textIndex,
    textNumber: q.textNumber,
    textTitle: q.textTitle,
    textName: q.textName,
    partIndex: q.partIndex,
    partIntro: q.partIntro || '',
    parasText: q.paras.map(([n, t]) => `${n ?? ''} | ${t.replace(/\n/g, '\\n')}`).join('\n'),
    questionOrder: q.questionOrder,
    type: q.type,
    marks: q.marks,
    stem: q.stem,
    optionsText: (q.options || []).map(([k, v]) => `${k} | ${v}`).join('\n'),
    boxes: q.boxes,
    boxLabelsText: (q.boxLabels || []).join('\n'),
    need: q.need ? String(q.need) : '',
    answerText: Array.isArray(q.secret.answer)
      ? q.secret.answer.join(', ')
      : q.secret.answer || '',
    msText: q.secret.msText || '',
    msLinesText: (q.secret.ms || []).join('\n'),
    teacherMs: q.secret.teacherMs || '',
    guide: q.secret.guide || '',
    whyJsonText: q.secret.why ? JSON.stringify(q.secret.why, null, 2) : '{}',
    reveal: q.secret.reveal || '',
    ideasText: (q.secret.ideas || []).join('\n'),
    hl: q.secret.hl || '',
    model: q.secret.model || '',
    leakBan: q.secret.leakBan || '',
    isActive: q.isActive
  };
}

export function AdminCoTeacherRLBankPanel(): React.ReactElement {
  const [skillFilterView, setSkillFilterView] = useState<'ALL' | CoTeacherRLSkill>('ALL');
  const [papers, setPapers] = useState<CoTeacherPaperSummaryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Import state
  const [importSkill, setImportSkill] = useState<'ALL' | CoTeacherRLSkill>('ALL');
  const [importOverwrite, setImportOverwrite] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<CoTeacherRLImportResult | null>(null);

  // New paper form
  const [showNewPaper, setShowNewPaper] = useState(false);
  const [newPaperSkill, setNewPaperSkill] = useState<CoTeacherRLSkill>('READING');
  const [newPaperSeries, setNewPaperSeries] = useState('');
  const [newPaperSubject, setNewPaperSubject] = useState('Oxford AQA IGCSE ESL (9280)');
  const [creatingPaper, setCreatingPaper] = useState(false);

  // Selected paper & questions
  const [selectedPaper, setSelectedPaper] = useState<CoTeacherPaperSummaryView | null>(null);
  const [questions, setQuestions] = useState<CoTeacherPaperQuestionAdminView[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<QuestionFormState | null>(null);
  const [savingQuestion, setSavingQuestion] = useState(false);
  const [togglingQuestionId, setTogglingQuestionId] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<
    | { kind: 'paper'; paper: CoTeacherPaperSummaryView }
    | { kind: 'question'; question: CoTeacherPaperQuestionAdminView }
    | null
  >(null);
  const [deletingConfirm, setDeletingConfirm] = useState(false);

  const loadPapers = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAdminRLPapers(
        skillFilterView === 'ALL' ? undefined : skillFilterView
      );
      setPapers(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load papers.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPapers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skillFilterView]);

  const openPaperQuestions = async (paper: CoTeacherPaperSummaryView) => {
    setSelectedPaper(paper);
    setEditingQuestion(null);
    setLoadingQuestions(true);
    setError(null);
    try {
      const list = await fetchAdminRLPaperQuestions(paper.id);
      setQuestions(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load paper questions.');
    } finally {
      setLoadingQuestions(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    setError(null);
    setMessage(null);
    setImportResult(null);
    try {
      const res = await importAdminRLBankFileApi({
        file,
        skillFilter: importSkill,
        overwriteExisting: importOverwrite
      });
      setImportResult(res);
      setMessage(
        `Imported ${res.papersImported} new papers, updated ${res.papersUpdated} papers (${res.questionsUpserted} questions upserted).`
      );
      await loadPapers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleCreatePaper = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPaperSeries.trim()) return;
    setCreatingPaper(true);
    setError(null);
    try {
      await createAdminRLPaperApi({
        skill: newPaperSkill,
        series: newPaperSeries.trim(),
        subject: newPaperSubject.trim() || 'Oxford AQA IGCSE ESL (9280)',
        isActive: true
      });
      setNewPaperSeries('');
      setShowNewPaper(false);
      setMessage('Paper created.');
      await loadPapers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create paper.');
    } finally {
      setCreatingPaper(false);
    }
  };

  const handleTogglePaper = async (paper: CoTeacherPaperSummaryView) => {
    setError(null);
    try {
      const updated = await updateAdminRLPaperApi(paper.id, { isActive: !paper.isActive });
      setPapers((prev) => prev.map((p) => (p.id === paper.id ? updated : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not toggle paper visibility.');
    }
  };

  const handleToggleQuestion = async (q: CoTeacherPaperQuestionAdminView) => {
    setTogglingQuestionId(q.id);
    setError(null);
    try {
      const nextActive = !q.isActive;
      const res = await adminFetch<{ success?: boolean; data?: CoTeacherPaperQuestionAdminView }>(
        `/api/co-teacher/admin/rl/questions/${encodeURIComponent(q.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive: nextActive })
        }
      );
      const updated = res?.data ?? { ...q, isActive: nextActive };
      setQuestions((prev) => prev.map((item) => (item.id === q.id ? updated : item)));
      await loadPapers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not toggle question visibility.');
    } finally {
      setTogglingQuestionId(null);
    }
  };

  const handleDeletePaper = (paper: CoTeacherPaperSummaryView) => {
    setConfirmTarget({ kind: 'paper', paper });
  };

  const executeConfirmDelete = async () => {
    if (!confirmTarget) return;
    setDeletingConfirm(true);
    setError(null);
    try {
      if (confirmTarget.kind === 'paper') {
        const { paper } = confirmTarget;
        await deleteAdminRLPaperApi(paper.id);
        if (selectedPaper?.id === paper.id) {
          setSelectedPaper(null);
          setQuestions([]);
        }
        setMessage('Paper deleted.');
        await loadPapers();
      } else if (confirmTarget.kind === 'question' && selectedPaper) {
        const { question } = confirmTarget;
        await deleteAdminRLPaperQuestionApi(question.id);
        setMessage('Question deleted.');
        await openPaperQuestions(selectedPaper);
        await loadPapers();
      }
      setConfirmTarget(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : confirmTarget.kind === 'paper'
            ? 'Could not delete paper.'
            : 'Failed to delete question.'
      );
    } finally {
      setDeletingConfirm(false);
    }
  };

  const handleCopyDirectLink = async (paper: CoTeacherPaperSummaryView) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const url = `${origin}/co-teacher?skill=${paper.skill.toLowerCase()}&paper=${encodeURIComponent(paper.fileKey)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(paper.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setError('Could not copy link.');
    }
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPaper || !editingQuestion) return;
    setSavingQuestion(true);
    setError(null);

    try {
      const paras: Array<[string | null, string]> = editingQuestion.parasText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const sep = line.indexOf('|');
          if (sep === -1) return [null, line.replace(/\\n/g, '\n')];
          const num = line.slice(0, sep).trim();
          const body = line.slice(sep + 1).trim().replace(/\\n/g, '\n');
          return [num || null, body];
        });

      const options: Array<[string, string]> | null =
        editingQuestion.type === 'MCQ' || editingQuestion.type === 'PICK'
          ? editingQuestion.optionsText
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean)
              .map((line) => {
                const sep = line.indexOf('|');
                if (sep === -1) return [line.slice(0, 1).toUpperCase(), line];
                return [line.slice(0, sep).trim(), line.slice(sep + 1).trim()];
              })
          : null;

      let whyObj: Record<string, string> | null = null;
      if (editingQuestion.whyJsonText.trim() && editingQuestion.whyJsonText.trim() !== '{}') {
        whyObj = JSON.parse(editingQuestion.whyJsonText) as Record<string, string>;
      }

      const answerVal =
        editingQuestion.type === 'PICK'
          ? editingQuestion.answerText
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean)
          : editingQuestion.answerText.trim() || null;

      const msArray = editingQuestion.msLinesText
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean);

      const boxLabelsArray = editingQuestion.boxLabelsText
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean);

      const ideasArray = editingQuestion.ideasText
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean);

      await upsertAdminRLPaperQuestionApi(selectedPaper.id, {
        externalId: editingQuestion.externalId.trim(),
        num: editingQuestion.num.trim(),
        textIndex: editingQuestion.textIndex,
        textNumber: editingQuestion.textNumber,
        textTitle: editingQuestion.textTitle.trim(),
        textName: editingQuestion.textName.trim(),
        partIndex: editingQuestion.partIndex,
        partIntro: editingQuestion.partIntro.trim() || null,
        paras,
        questionOrder: editingQuestion.questionOrder,
        type: editingQuestion.type,
        marks: editingQuestion.marks,
        stem: editingQuestion.stem.trim(),
        options,
        boxes: editingQuestion.boxes,
        boxLabels: boxLabelsArray.length > 0 ? boxLabelsArray : null,
        need: editingQuestion.need ? Number(editingQuestion.need) : null,
        secret: {
          answer: answerVal,
          msText: editingQuestion.msText.trim(),
          ms: msArray.length > 0 ? msArray : null,
          teacherMs: editingQuestion.teacherMs.trim() || null,
          guide: editingQuestion.guide.trim() || null,
          why: whyObj,
          reveal: editingQuestion.reveal.trim() || null,
          ideas: ideasArray.length > 0 ? ideasArray : null,
          hl: editingQuestion.hl.trim() || null,
          model: editingQuestion.model.trim() || null,
          leakBan: editingQuestion.leakBan.trim() || null
        },
        isActive: editingQuestion.isActive
      });

      setEditingQuestion(null);
      setMessage('Question saved.');
      await openPaperQuestions(selectedPaper);
      await loadPapers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save question.');
    } finally {
      setSavingQuestion(false);
    }
  };

  const handleDeleteQuestion = (q: CoTeacherPaperQuestionAdminView) => {
    if (!selectedPaper) return;
    setConfirmTarget({ kind: 'question', question: q });
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {message}
        </div>
      )}

      {/* Smart HTML / JSON Importer */}
      <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="flex items-center gap-2 text-base font-extrabold text-zinc-950">
              <UploadCloud className="h-5 w-5 text-zinc-700" />
              Smart Import (HTML or JSON Past-Paper Bank)
            </h3>
            <p className="mt-1 text-xs text-zinc-600">
              Upload a Co-Teacher HTML file (with EMBEDDED_BANK) or a structured JSON paper file.
              The server extracts only the structured questions into PostgreSQL — HTML is discarded
              and all mark schemes &amp; anti-leak rules remain strictly server-side.
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <select
            value={importSkill}
            onChange={(e) => setImportSkill(e.target.value as 'ALL' | CoTeacherRLSkill)}
            className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-bold text-zinc-800"
          >
            <option value="ALL">Import All (Reading + Listening)</option>
            <option value="READING">Reading Papers Only</option>
            <option value="LISTENING">Listening Papers Only</option>
          </select>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-700">
            <input
              type="checkbox"
              checked={importOverwrite}
              onChange={(e) => setImportOverwrite(e.target.checked)}
              className="rounded border-zinc-300"
            />
            Overwrite existing papers
          </label>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-brand-navy px-4 py-2 text-xs font-bold text-white transition hover:bg-brand-navyHover">
            {importing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Importing...
              </>
            ) : (
              <>
                <UploadCloud className="h-4 w-4" /> Choose HTML / JSON File
              </>
            )}
            <input
              type="file"
              accept=".html,.htm,.json"
              disabled={importing}
              onChange={handleImportFile}
              className="hidden"
            />
          </label>
        </div>

        {importResult && (
          <div className="mt-3 rounded-xl border border-zinc-200 bg-white p-3 text-xs text-zinc-700">
            <strong>Import Summary:</strong> {importResult.papersImported} new ·{' '}
            {importResult.papersUpdated} updated · {importResult.questionsUpserted} questions ·{' '}
            {importResult.skippedPapers} skipped.
          </div>
        )}
      </div>

      {/* Papers Header & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['ALL', 'READING', 'LISTENING'] as const).map((sk) => (
            <button
              key={sk}
              type="button"
              onClick={() => setSkillFilterView(sk)}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                skillFilterView === sk
                  ? 'bg-brand-navy text-white'
                  : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
              }`}
            >
              {sk === 'ALL' ? 'All Papers' : sk === 'READING' ? 'Reading' : 'Listening'}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowNewPaper((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-brand-navy bg-white px-3.5 py-2 text-xs font-bold text-zinc-950 hover:bg-zinc-100"
        >
          <Plus className="h-3.5 w-3.5" /> Add Paper Manually
        </button>
      </div>

      {/* Manual Create Paper Form */}
      {showNewPaper && (
        <form
          onSubmit={handleCreatePaper}
          className="grid gap-3 rounded-2xl border border-zinc-200 bg-white p-4 sm:grid-cols-4"
        >
          <select
            value={newPaperSkill}
            onChange={(e) => setNewPaperSkill(e.target.value as CoTeacherRLSkill)}
            className="rounded-xl border border-zinc-300 px-3 py-2 text-xs font-bold"
          >
            <option value="READING">Reading</option>
            <option value="LISTENING">Listening</option>
          </select>
          <input
            type="text"
            required
            placeholder="Series (e.g. June 2027)"
            value={newPaperSeries}
            onChange={(e) => setNewPaperSeries(e.target.value)}
            className="rounded-xl border border-zinc-300 px-3 py-2 text-xs"
          />
          <input
            type="text"
            placeholder="Subject"
            value={newPaperSubject}
            onChange={(e) => setNewPaperSubject(e.target.value)}
            className="rounded-xl border border-zinc-300 px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={creatingPaper}
            className="rounded-xl bg-brand-navy px-4 py-2 text-xs font-bold text-white hover:bg-brand-navyHover disabled:opacity-50"
          >
            {creatingPaper ? 'Saving...' : 'Create Paper'}
          </button>
        </form>
      )}

      {/* Papers List */}
      {loading ? (
        <div className="flex items-center gap-2 py-8 text-sm text-zinc-600">
          <Loader2 className="h-4 w-4 animate-spin text-zinc-700" /> Loading papers...
        </div>
      ) : papers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
          No Reading or Listening papers yet. Upload your CoTeacher HTML or JSON file above.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {papers.map((paper) => {
            const isSelected = selectedPaper?.id === paper.id;
            return (
              <div
                key={paper.id}
                className={`flex min-w-0 flex-col justify-between rounded-2xl border p-4 transition ${
                  isSelected
                    ? 'border-brand-navy bg-zinc-50'
                    : 'border-zinc-200 bg-white'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        paper.skill === 'LISTENING'
                          ? 'bg-brand-navy text-white'
                          : 'bg-sky-100 text-sky-900'
                      }`}
                    >
                      {paper.skill === 'LISTENING' ? (
                        <Headphones className="h-3 w-3" />
                      ) : (
                        <BookOpen className="h-3 w-3" />
                      )}
                      {paper.skill}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleTogglePaper(paper)}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        paper.isActive
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-zinc-200 text-zinc-600'
                      }`}
                      title="Toggle visibility for students"
                    >
                      {paper.isActive ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                      {paper.isActive ? 'Visible' : 'Hidden'}
                    </button>
                  </div>
                  <h4 className="mt-2 text-sm font-extrabold text-zinc-900">{paper.series}</h4>
                  <p className="text-xs text-zinc-500">
                    {paper.questionCount} questions · {paper.fileKey}
                  </p>
                  {paper.skill === 'LISTENING' && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                          paper.hasAudio
                            ? 'bg-sky-100 text-sky-900'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        <Headphones className="h-3 w-3" />
                        {paper.hasAudio
                          ? `MP3 Ready${
                              paper.audioCues.length > 0
                                ? ` · ${paper.audioCues.reduce((s, g) => s + g.items.length, 0)} extracts`
                                : ''
                            }`
                          : 'No MP3 yet'}
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-3">
                  <button
                    type="button"
                    onClick={() => void openPaperQuestions(paper)}
                    className="inline-flex items-center gap-1 rounded-lg bg-brand-navy px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-brand-navyHover"
                  >
                    <Edit3 className="h-3 w-3" /> Questions
                  </button>
                  {paper.skill === 'LISTENING' && (
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-[11px] font-bold text-sky-900 hover:bg-sky-100">
                      <UploadCloud className="h-3 w-3" /> MP3
                      <input
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={async (ev) => {
                          const f = ev.target.files?.[0];
                          ev.target.value = '';
                          if (!f) return;
                          try {
                            const updated = await uploadAdminRLPaperAudioApi(paper.id, f);
                            setPapers((prev) =>
                              prev.map((p) => (p.id === paper.id ? updated : p))
                            );
                            setMessage(`Uploaded MP3 for ${paper.series}.`);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'MP3 upload failed.');
                          }
                        }}
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyDirectLink(paper)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50"
                  >
                    {copiedId === paper.id ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Link
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeletePaper(paper)}
                    className="ml-auto inline-flex items-center rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                    title="Delete paper"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Selected Paper Questions Drawer */}
      {selectedPaper && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 pb-3">
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-zinc-950">
                {selectedPaper.series} ({selectedPaper.skill}) — Questions
              </h3>
              <p className="text-xs text-zinc-500">
                Manage questions, mark schemes, marking notes, and anti-leak rules.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setEditingQuestion(emptyQuestionForm(questions.length))}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-navy px-3.5 py-1.5 text-xs font-bold text-white hover:bg-brand-navyHover"
              >
                <Plus className="h-3.5 w-3.5" /> Add Question
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedPaper(null);
                  setEditingQuestion(null);
                }}
                className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Question Editor Form */}
          {editingQuestion && (
            <form
              onSubmit={handleSaveQuestion}
              className="mt-4 space-y-3 rounded-xl border border-zinc-200 bg-zinc-50/80 p-4"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-zinc-950">
                  Editing Question {editingQuestion.num} ({editingQuestion.externalId})
                </h4>
                <button
                  type="button"
                  onClick={() => setEditingQuestion(null)}
                  className="text-xs font-semibold text-zinc-500 hover:text-zinc-800"
                >
                  Cancel
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    External ID
                  </label>
                  <input
                    type="text"
                    required
                    value={editingQuestion.externalId}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, externalId: e.target.value })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">Q Number</label>
                  <input
                    type="text"
                    required
                    value={editingQuestion.num}
                    onChange={(e) => setEditingQuestion({ ...editingQuestion, num: e.target.value })}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">Type</label>
                  <select
                    value={editingQuestion.type}
                    onChange={(e) =>
                      setEditingQuestion({
                        ...editingQuestion,
                        type: e.target.value as CoTeacherRLQuestionType
                      })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-bold"
                  >
                    <option value="MCQ">MCQ / True-False</option>
                    <option value="PICK">Pick Multiple</option>
                    <option value="WRITTEN">Written / Gaps</option>
                    <option value="EXPLAIN">Explain (Own Words)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">Marks</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={editingQuestion.marks}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, marks: Number(e.target.value) || 1 })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    Text / Task Title
                  </label>
                  <input
                    type="text"
                    value={editingQuestion.textTitle}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, textTitle: e.target.value })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    Text / Task Name
                  </label>
                  <input
                    type="text"
                    value={editingQuestion.textName}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, textName: e.target.value })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                  Question Stem
                </label>
                <textarea
                  rows={2}
                  required
                  value={editingQuestion.stem}
                  onChange={(e) => setEditingQuestion({ ...editingQuestion, stem: e.target.value })}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>

              {(editingQuestion.type === 'MCQ' || editingQuestion.type === 'PICK') && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                      Options (one per line: Letter | Text)
                    </label>
                    <textarea
                      rows={4}
                      value={editingQuestion.optionsText}
                      onChange={(e) =>
                        setEditingQuestion({ ...editingQuestion, optionsText: e.target.value })
                      }
                      className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                      Correct Answer ({editingQuestion.type === 'PICK' ? 'e.g. B, D, F' : 'e.g. A'})
                    </label>
                    <input
                      type="text"
                      value={editingQuestion.answerText}
                      onChange={(e) =>
                        setEditingQuestion({ ...editingQuestion, answerText: e.target.value })
                      }
                      className="mb-2 w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                      Why wrong options are wrong (JSON)
                    </label>
                    <textarea
                      rows={2}
                      value={editingQuestion.whyJsonText}
                      onChange={(e) =>
                        setEditingQuestion({ ...editingQuestion, whyJsonText: e.target.value })
                      }
                      className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    Mark Scheme Text (Secret)
                  </label>
                  <textarea
                    rows={2}
                    value={editingQuestion.msText}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, msText: e.target.value })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    Key Evidence Quote (Secret)
                  </label>
                  <textarea
                    rows={2}
                    value={editingQuestion.reveal}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, reveal: e.target.value })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                  Examiner Marking Notes / Guide (Secret)
                </label>
                <textarea
                  rows={3}
                  value={editingQuestion.guide}
                  onChange={(e) =>
                    setEditingQuestion({ ...editingQuestion, guide: e.target.value })
                  }
                  className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    Teacher Mark Scheme (teacherMs — Secret)
                  </label>
                  <textarea
                    rows={2}
                    value={editingQuestion.teacherMs}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, teacherMs: e.target.value })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    Model Answer (model — Secret)
                  </label>
                  <textarea
                    rows={2}
                    value={editingQuestion.model}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, model: e.target.value })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    Supporting Ideas (ideas — one per line, Secret)
                  </label>
                  <textarea
                    rows={2}
                    value={editingQuestion.ideasText}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, ideasText: e.target.value })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    Multi-Box Input Labels (boxLabels — one per line)
                  </label>
                  <textarea
                    rows={2}
                    value={editingQuestion.boxLabelsText}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, boxLabelsText: e.target.value })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    Anti-Leak Regex (leakBan)
                  </label>
                  <input
                    type="text"
                    value={editingQuestion.leakBan}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, leakBan: e.target.value })
                    }
                    placeholder="\b(word1|word2)\b"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-600">
                    Passage Paragraphs (num | text per line)
                  </label>
                  <textarea
                    rows={2}
                    value={editingQuestion.parasText}
                    onChange={(e) =>
                      setEditingQuestion({ ...editingQuestion, parasText: e.target.value })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={savingQuestion}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-navy px-4 py-2 text-xs font-bold text-white hover:bg-brand-navyHover disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" /> {savingQuestion ? 'Saving...' : 'Save Question'}
                </button>
              </div>
            </form>
          )}

          {/* Questions Table */}
          {loadingQuestions ? (
            <div className="flex items-center gap-2 py-6 text-xs text-zinc-600">
              <Loader2 className="h-4 w-4 animate-spin text-zinc-700" /> Loading questions...
            </div>
          ) : (
            <div className="mt-4 max-h-[420px] divide-y divide-zinc-100 overflow-y-auto">
              {questions.map((q) => (
                <div key={q.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-zinc-200 px-1.5 py-0.5 text-[11px] font-extrabold text-zinc-950">
                        Q{q.num}
                      </span>
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-bold text-zinc-700">
                        {q.type}
                      </span>
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                        {q.marks}m
                      </span>
                      <span className="text-[11px] text-zinc-500">
                        {q.textTitle}: {q.textName}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-zinc-800">{q.stem}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={togglingQuestionId === q.id}
                      onClick={() => void handleToggleQuestion(q)}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold transition disabled:opacity-50 ${
                        q.isActive
                          ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                          : 'bg-zinc-200 text-zinc-600 hover:bg-zinc-300'
                      }`}
                      title="Toggle question visibility for students"
                    >
                      {q.isActive ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                      {q.isActive ? 'Active' : 'Hidden'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingQuestion(questionToForm(q))}
                      className="rounded-lg border border-zinc-200 px-2 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteQuestion(q)}
                      className="rounded-lg p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <CoTeacherConfirmModal
        open={confirmTarget !== null}
        title={
          confirmTarget?.kind === 'paper'
            ? `Delete "${confirmTarget.paper.series} (${confirmTarget.paper.skill})"?`
            : confirmTarget?.kind === 'question'
              ? `Delete Question ${confirmTarget.question.num}?`
              : ''
        }
        description={
          confirmTarget?.kind === 'paper'
            ? 'This permanently removes this Reading/Listening paper and all its questions from the bank.'
            : 'This permanently removes this question and its mark scheme from the paper.'
        }
        confirmLabel={confirmTarget?.kind === 'paper' ? 'Delete Paper' : 'Delete Question'}
        tone="danger"
        busy={deletingConfirm}
        onCancel={() => {
          if (!deletingConfirm) setConfirmTarget(null);
        }}
        onConfirm={() => {
          void executeConfirmDelete();
        }}
      />
    </div>
  );
}
