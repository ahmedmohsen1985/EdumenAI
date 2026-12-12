'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { CoTeacherSessionDetailView, CoTeacherSessionSummaryView, CoTeacherTaskView } from '@edumenai/shared';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileText,
  HeartHandshake,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import { CoTeacherConfirmModal } from '../../../components/co-teacher/CoTeacherConfirmModal';
import { CoTeacherTaskBuilderForm } from '../../../components/co-teacher/CoTeacherTaskBuilderForm';
import { InstructorShell } from '../../../components/instructor/InstructorShell';
import {
  deleteCoTeacherTaskApi,
  fetchCoTeacherSession,
  fetchInstructorCoTeacherSessions,
  fetchInstructorCoTeacherTasks,
  getCoTeacherPdfUrl,
  startCoTeacherSessionApi
} from '../../../lib/co-teacher-api';

export default function InstructorCoTeacherPage(): React.ReactElement {
  const router = useRouter();
  const [tab, setTab] = useState<'sessions' | 'tasks'>('sessions');
  const [showBuilder, setShowBuilder] = useState(false);
  const [tasks, setTasks] = useState<CoTeacherTaskView[]>([]);
  const [sessions, setSessions] = useState<CoTeacherSessionSummaryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [skillFilter, setSkillFilter] = useState<'ALL' | 'WRITING' | 'READING' | 'LISTENING'>('ALL');
  const [filterCls, setFilterCls] = useState<string>('');
  const [flaggedOnly, setFlaggedOnly] = useState<boolean>(false);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<CoTeacherTaskView | null>(null);
  const [archivingTask, setArchivingTask] = useState(false);

  // Read-only Diagnostic & Transcript modal
  const [modalOpen, setModalOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState<CoTeacherSessionDetailView | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [tList, sList] = await Promise.all([
        fetchInstructorCoTeacherTasks(),
        fetchInstructorCoTeacherSessions({
          classification: filterCls || undefined,
          flaggedOnly
        })
      ]);
      setTasks(tList);
      setSessions(sList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Co-Teacher studio data.');
    } finally {
      setLoading(false);
    }
  }, [filterCls, flaggedOnly]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredSessions = useMemo(() => {
    if (skillFilter === 'ALL') return sessions;
    if (skillFilter === 'WRITING') {
      return sessions.filter((s) => s.sessionMode === 'WRITING_TASK');
    }
    return sessions.filter(
      (s) => s.sessionMode === 'RL_QUESTION' && s.rlSkill === skillFilter
    );
  }, [sessions, skillFilter]);

  const handleOpenDiagnostic = async (sessionId: string) => {
    setModalOpen(true);
    setDetailLoading(true);
    setSelectedDetail(null);
    try {
      const detail = await fetchCoTeacherSession(sessionId);
      setSelectedDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load session diagnostic report.');
      setModalOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCopyLink = (shareCode: string) => {
    const url = `${window.location.origin}/co-teacher/t/${shareCode}`;
    navigator.clipboard.writeText(url).catch(() => undefined);
    setCopiedCode(shareCode);
    setTimeout(() => setCopiedCode(null), 2500);
  };

  const handlePreviewTask = async (taskId: string) => {
    setPreviewingId(taskId);
    setError(null);
    try {
      const session = await startCoTeacherSessionApi({ taskId, isPreview: true });
      router.push(`/co-teacher/session/${session.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start preview session.');
      setPreviewingId(null);
    }
  };

  const handleDeleteTask = (task: CoTeacherTaskView) => {
    setArchiveTarget(task);
  };

  const executeArchiveTask = async () => {
    if (!archiveTarget) return;
    setArchivingTask(true);
    setError(null);
    try {
      await deleteCoTeacherTaskApi(archiveTarget.id);
      setTasks((prev) => prev.filter((t) => t.id !== archiveTarget.id));
      setArchiveTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete task.');
    } finally {
      setArchivingTask(false);
    }
  };

  return (
    <InstructorShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-zinc-950">
              <Sparkles className="h-6 w-6 text-zinc-700" />
              Co-Teacher Studio
            </h1>
            <p className="mt-1 text-sm text-zinc-600">
              Review student Writing &amp; Reading/Listening diagnostic reports, safety flags, and
              mark-review requests — or create quick Writing Co-Teacher tasks with shared links.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setTab('tasks');
              setShowBuilder((v) => !v);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-brand-navy px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-navyHover"
          >
            <Plus className="h-4 w-4" />
            {showBuilder ? 'Close Task Builder' : 'Quick Co-Teacher Task'}
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-2">
          <button
            type="button"
            onClick={() => setTab('sessions')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              tab === 'sessions'
                ? 'bg-brand-navy text-white'
                : 'text-zinc-600 hover:bg-zinc-100'
            }`}
          >
            Student Sessions &amp; Reports ({sessions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('tasks')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              tab === 'tasks'
                ? 'bg-brand-navy text-white'
                : 'text-zinc-600 hover:bg-zinc-100'
            }`}
          >
            Quick Co-Teacher Tasks ({tasks.length})
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
            {error}
          </div>
        )}

        {showBuilder && tab === 'tasks' && (
          <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs sm:p-6">
            <h2 className="mb-4 text-base font-bold text-zinc-950">Create Quick Co-Teacher Task</h2>
            <CoTeacherTaskBuilderForm
              mode="instructor"
              onTaskCreated={(created, action) => {
                setTasks((prev) => [created, ...prev]);
                setShowBuilder(false);
                if (action === 'preview') {
                  handlePreviewTask(created.id);
                }
              }}
            />
          </div>
        )}

        {loading ? (
          <div className="flex items-center gap-2.5 rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600">
            <Loader2 className="h-4 w-4 animate-spin text-zinc-700" />
            Loading Co-Teacher data...
          </div>
        ) : tab === 'tasks' ? (
          <div className="space-y-3">
            {tasks.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
                No Co-Teacher tasks created yet. Click <strong>Quick Co-Teacher Task</strong> above
                to build a shareable Writing worksheet.
              </div>
            ) : (
              tasks.map((task) => (
                <div
                  key={task.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-bold text-zinc-900">
                        {task.exerciseLabel}
                      </span>
                      <span className="text-xs text-zinc-400">
                        {task.sessionCount ?? 0} sessions
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-zinc-950">{task.title}</h3>
                    <p className="font-mono text-xs text-zinc-500">
                      /co-teacher/t/{task.shareCode}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyLink(task.shareCode)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                    >
                      {copiedCode === task.shareCode ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied!
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" /> Copy Student Link
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={previewingId === task.id}
                      onClick={() => handlePreviewTask(task.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-100 px-3 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-200 disabled:opacity-50"
                    >
                      {previewingId === task.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(task)}
                      className="rounded-xl p-2 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                      title="Archive task"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Filters */}
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 bg-white p-3.5">
              <select
                value={skillFilter}
                onChange={(e) =>
                  setSkillFilter(e.target.value as 'ALL' | 'WRITING' | 'READING' | 'LISTENING')
                }
                className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 sm:w-auto"
              >
                <option value="ALL">All skills</option>
                <option value="WRITING">Writing</option>
                <option value="READING">Reading</option>
                <option value="LISTENING">Listening</option>
              </select>
              <select
                value={filterCls}
                onChange={(e) => setFilterCls(e.target.value)}
                className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 sm:w-auto"
              >
                <option value="">All classifications</option>
                <option value="EXCELLENT">Excellent</option>
                <option value="AVERAGE">Average</option>
                <option value="NEEDS_SUPPORT">Needs Support</option>
              </select>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-zinc-700">
                <input
                  type="checkbox"
                  checked={flaggedOnly}
                  onChange={(e) => setFlaggedOnly(e.target.checked)}
                  className="rounded border-zinc-300"
                />
                Wellbeing / Conduct alerts only
              </label>
            </div>

            {filteredSessions.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
                No matching student sessions yet.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredSessions.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-zinc-950">{s.studentName}</span>
                        {s.studentClass && (
                          <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-semibold text-zinc-600">
                            {s.studentClass}
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            s.sessionMode === 'RL_QUESTION'
                              ? s.rlSkill === 'LISTENING'
                                ? 'bg-brand-navy text-white'
                                : 'bg-sky-100 text-sky-900'
                              : 'bg-zinc-100 text-zinc-900'
                          }`}
                        >
                          {s.sessionMode === 'RL_QUESTION'
                            ? `${s.rlSkill === 'LISTENING' ? 'Listening' : 'Reading'} Q${s.rlQuestionNum || ''}`
                            : 'Writing'}
                        </span>
                        {s.classification && (
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              s.classification === 'EXCELLENT'
                                ? 'bg-emerald-100 text-emerald-800'
                                : s.classification === 'NEEDS_SUPPORT'
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {s.classification.replace('_', ' ')}
                          </span>
                        )}
                        {s.rlOutcome && (
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              s.rlOutcome === 'reached'
                                ? 'bg-emerald-100 text-emerald-800'
                                : s.rlOutcome === 'stuck'
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {s.rlOutcome === 'reached'
                              ? 'Reached Target'
                              : s.rlOutcome === 'stuck'
                                ? 'Needs Reteach'
                                : s.rlOutcome === 'partly'
                                  ? 'Partly Understood'
                                  : s.rlOutcome}
                          </span>
                        )}
                        {s.rlNeedsMarkReview && (
                          <span className="rounded-full bg-orange-100 px-2.5 py-0.5 text-[11px] font-bold text-orange-900">
                            Mark Review Needed
                          </span>
                        )}
                        {s.wellbeingFlagged && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                            <HeartHandshake className="h-3 w-3" /> Wellbeing Note
                          </span>
                        )}
                        {s.conductCount > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-bold text-red-800">
                            <AlertTriangle className="h-3 w-3" /> Conduct ({s.conductCount})
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-600">
                        {s.sessionMode === 'RL_QUESTION'
                          ? `${s.rlSeries || 'Past Paper'} · Q${s.rlQuestionNum || '?'} · ${s.rlConcern || 'hint'}`
                          : `${s.taskTitle} · ${s.exerciseLabel}`}{' '}
                        · {s.sessionDay} · {s.studentMessageCount} msgs · {s.status}
                      </p>
                      {s.rlReteachNote && (
                        <p className="text-xs font-medium text-zinc-900">
                          Reteach: {s.rlReteachNote}
                        </p>
                      )}
                      {s.wellbeingNote && (
                        <p className="text-xs font-medium text-amber-900">{s.wellbeingNote}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleOpenDiagnostic(s.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                      >
                        <FileText className="h-3.5 w-3.5" /> Diagnostic &amp; Transcript
                      </button>
                      <a
                        href={getCoTeacherPdfUrl(s.id, 'teacher')}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-brand-navy px-3 py-2 text-xs font-semibold text-white hover:bg-brand-navyHover"
                      >
                        <Download className="h-3.5 w-3.5" /> Teacher PDF
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Read-only Diagnostic & Transcript Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3.5 sm:px-5 sm:py-4">
              <div className="min-w-0">
                <h2 className="text-base font-extrabold text-zinc-950">
                  {selectedDetail
                    ? `${selectedDetail.studentName} — Teacher Diagnostic Report`
                    : 'Loading Diagnostic Report...'}
                </h2>
                {selectedDetail && (
                  <p className="text-xs text-zinc-500">
                    {selectedDetail.sessionMode === 'RL_QUESTION'
                      ? `${selectedDetail.rlSkill} · ${selectedDetail.rlSeries} · Q${selectedDetail.rlQuestionNum}`
                      : `${selectedDetail.taskTitle} · ${selectedDetail.exerciseLabel}`}{' '}
                    · {selectedDetail.sessionDay}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {selectedDetail && (
                  <a
                    href={getCoTeacherPdfUrl(selectedDetail.id, 'teacher')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-navyHover"
                  >
                    <Download className="h-3.5 w-3.5" /> Teacher PDF
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    setSelectedDetail(null);
                  }}
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
              {detailLoading || !selectedDetail ? (
                <div className="flex items-center justify-center gap-2 py-12 text-sm text-zinc-600">
                  <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
                  Loading session diagnostic &amp; transcript...
                </div>
              ) : (
                <>
                  {/* Diagnostic Summary */}
                  {selectedDetail.sessionMode === 'WRITING_TASK' ? (
                    selectedDetail.teacherReportParsed ? (
                      <div className="grid gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs sm:grid-cols-2">
                        <div>
                          <span className="font-bold text-zinc-950">Classification: </span>
                          <span className="font-semibold text-zinc-800">
                            {selectedDetail.teacherReportParsed.classification}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-zinc-950">Student Level: </span>
                          <span className="text-zinc-800">
                            {selectedDetail.teacherReportParsed.studentLevel}
                          </span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="font-bold text-zinc-950">Overall Performance: </span>
                          <span className="text-zinc-800">
                            {selectedDetail.teacherReportParsed.overallPerformance}
                          </span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="font-bold text-zinc-950">Bullet Development: </span>
                          <span className="text-zinc-800">
                            {selectedDetail.teacherReportParsed.bulletDevelopment}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-zinc-950">Strengths: </span>
                          <span className="text-zinc-800">
                            {selectedDetail.teacherReportParsed.strengths}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-zinc-950">Weaknesses: </span>
                          <span className="text-zinc-800">
                            {selectedDetail.teacherReportParsed.weaknesses}
                          </span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="font-bold text-zinc-950">Repeated Errors: </span>
                          <span className="text-zinc-800">
                            {selectedDetail.teacherReportParsed.repeatedErrors}
                          </span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="font-bold text-zinc-950">
                            Recommended Follow-Up:{' '}
                          </span>
                          <span className="text-zinc-800">
                            {selectedDetail.teacherReportParsed.recommendedFollowUp}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-zinc-950">Motivation Level: </span>
                          <span className="text-zinc-800">
                            {selectedDetail.teacherReportParsed.motivationLevel}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-zinc-950">Behavioural Concerns: </span>
                          <span className="text-zinc-800">
                            {selectedDetail.teacherReportParsed.behaviouralConcerns}
                          </span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="font-bold text-zinc-950">Wellbeing Note: </span>
                          <span className="text-zinc-800">
                            {selectedDetail.teacherReportParsed.wellbeingNote}
                          </span>
                        </div>
                      </div>
                    ) : selectedDetail.teacherReportRaw ? (
                      <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-800">
                        <pre className="whitespace-pre-wrap font-sans">
                          {selectedDetail.teacherReportRaw}
                        </pre>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-4 text-xs text-zinc-600">
                        Session has not finished yet. The diagnostic report is generated once the
                        student completes the session.
                      </div>
                    )
                  ) : (
                    <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50/50 p-4 text-xs">
                      <div className="flex flex-wrap gap-3">
                        <span>
                          <strong className="text-sky-950">Outcome:</strong>{' '}
                          {selectedDetail.rlOutcome || 'In progress'}
                        </span>
                        <span>
                          <strong className="text-sky-950">Concern:</strong>{' '}
                          {selectedDetail.rlConcern || 'N/A'}
                        </span>
                        {selectedDetail.rlInitialMark && (
                          <span>
                            <strong className="text-sky-950">Self-Mark:</strong>{' '}
                            {selectedDetail.rlInitialMark}
                          </span>
                        )}
                        {selectedDetail.rlNeedsMarkReview && (
                          <span className="rounded bg-orange-100 px-2 py-0.5 font-bold text-orange-900">
                            Mark Review Requested
                          </span>
                        )}
                      </div>
                      {selectedDetail.rlInitialAnswer && (
                        <p className="text-zinc-800">
                          <strong className="text-sky-950">Student Answer:</strong>{' '}
                          {selectedDetail.rlInitialAnswer}
                        </p>
                      )}
                      {selectedDetail.rlReteachNote && (
                        <p className="text-zinc-950">
                          <strong>Reteach Note:</strong> {selectedDetail.rlReteachNote}
                        </p>
                      )}
                      {(selectedDetail.studentSummary || selectedDetail.teacherReportRaw) && (
                        <p className="whitespace-pre-wrap text-zinc-800">
                          <strong className="text-sky-950">Summary:</strong>{' '}
                          {selectedDetail.studentSummary || selectedDetail.teacherReportRaw}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Read-only Transcript */}
                  <div>
                    <h3 className="mb-2.5 text-xs font-extrabold uppercase tracking-wider text-zinc-600">
                      Read-Only Transcript ({selectedDetail.messages.length} turns)
                    </h3>
                    <div className="space-y-2.5">
                      {selectedDetail.messages.map((m) => (
                        <div
                          key={m.id}
                          className={`rounded-xl border p-3 text-xs ${
                            m.role === 'user'
                              ? 'border-zinc-200 bg-zinc-100/80 text-zinc-900'
                              : 'border-zinc-200 bg-zinc-50 text-zinc-800'
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between text-[11px] font-bold text-zinc-500">
                            <span>
                              {m.role === 'user' ? selectedDetail.studentName : 'EdumenAI Co-Teacher'}
                              {m.origin === 'HANDWRITING_SCAN' ? ' · [Handwriting Scan]' : ''}
                            </span>
                            <span>{new Date(m.createdAt).toLocaleTimeString()}</span>
                          </div>
                          <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <CoTeacherConfirmModal
        open={archiveTarget !== null}
        title="Archive Co-Teacher task?"
        description={
          archiveTarget ? (
            <span>
              Archive <strong>{archiveTarget.title}</strong>? Students will no longer see it as an
              active task, while existing student sessions and reports remain preserved.
            </span>
          ) : null
        }
        confirmLabel="Archive Task"
        tone="danger"
        busy={archivingTask}
        onCancel={() => {
          if (!archivingTask) setArchiveTarget(null);
        }}
        onConfirm={() => {
          void executeArchiveTask();
        }}
      />
    </InstructorShell>
  );
}
