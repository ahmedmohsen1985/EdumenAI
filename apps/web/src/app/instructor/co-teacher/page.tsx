'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type {
  CoTeacherPublicConfigView,
  CoTeacherSessionSummaryView,
  CoTeacherTaskView
} from '@edumenai/shared';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  HeartHandshake,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Trash2
} from 'lucide-react';
import { CoTeacherTaskBuilderForm } from '../../../components/co-teacher/CoTeacherTaskBuilderForm';
import { InstructorShell } from '../../../components/instructor/InstructorShell';
import {
  deleteCoTeacherTaskApi,
  fetchCoTeacherPublicConfig,
  fetchInstructorCoTeacherSessions,
  fetchInstructorCoTeacherTasks,
  getCoTeacherPdfUrl,
  startCoTeacherSessionApi
} from '../../../lib/co-teacher-api';

export default function InstructorCoTeacherPage(): React.ReactElement {
  const router = useRouter();
  const [tab, setTab] = useState<'tasks' | 'sessions'>('tasks');
  const [showBuilder, setShowBuilder] = useState(false);
  const [config, setConfig] = useState<CoTeacherPublicConfigView | null>(null);
  const [tasks, setTasks] = useState<CoTeacherTaskView[]>([]);
  const [sessions, setSessions] = useState<CoTeacherSessionSummaryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [filterCls, setFilterCls] = useState<string>('');
  const [flaggedOnly, setFlaggedOnly] = useState<boolean>(false);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cfg, tList, sList] = await Promise.all([
        fetchCoTeacherPublicConfig(),
        fetchInstructorCoTeacherTasks(),
        fetchInstructorCoTeacherSessions({
          classification: filterCls || undefined,
          flaggedOnly
        })
      ]);
      setConfig(cfg);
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

  const handleDeleteTask = async (taskId: string) => {
    if (!window.confirm('Archive this Co-Teacher task? Existing student sessions remain preserved.')) {
      return;
    }
    try {
      await deleteCoTeacherTaskApi(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete task.');
    }
  };

  return (
    <InstructorShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-zinc-950">
              <Sparkles className="h-6 w-6 text-indigo-700" />
              Co-Teacher Studio
            </h1>
            <p className="mt-1 text-sm text-zinc-600">
              Create guided Oxford AQA writing tasks, share clean links with students, preview as a
              student, and review session reports &amp; safety alerts.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setTab('tasks');
              setShowBuilder((v) => !v);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-950 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-indigo-900"
          >
            <Plus className="h-4 w-4" />
            {showBuilder ? 'Close Task Builder' : 'New Co-Teacher Task'}
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 border-b border-zinc-200 pb-2">
          <button
            type="button"
            onClick={() => setTab('tasks')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              tab === 'tasks'
                ? 'bg-indigo-950 text-white'
                : 'text-zinc-600 hover:bg-zinc-100'
            }`}
          >
            My Tasks ({tasks.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('sessions')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              tab === 'sessions'
                ? 'bg-indigo-950 text-white'
                : 'text-zinc-600 hover:bg-zinc-100'
            }`}
          >
            Student Sessions &amp; Reports ({sessions.length})
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
            {error}
          </div>
        )}

        {showBuilder && tab === 'tasks' && (
          <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs">
            <h2 className="mb-4 text-base font-bold text-zinc-950">Create Co-Teacher Task</h2>
            <CoTeacherTaskBuilderForm
              mode="instructor"
              defaultDailyLimit={config?.defaultDailyMessageLimit}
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
            <Loader2 className="h-4 w-4 animate-spin text-indigo-700" />
            Loading Co-Teacher data...
          </div>
        ) : tab === 'tasks' ? (
          <div className="space-y-3">
            {tasks.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
                No Co-Teacher tasks created yet. Click <strong>New Co-Teacher Task</strong> above to
                build your first worksheet.
              </div>
            ) : (
              tasks.map((task) => (
                <div
                  key={task.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-bold text-indigo-900">
                        {task.exerciseLabel}
                      </span>
                      <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-semibold text-zinc-600">
                        {task.effectiveDailyLimit
                          ? `${task.effectiveDailyLimit} msgs/day`
                          : 'Open mode (unlimited)'}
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
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-900 hover:bg-indigo-100 disabled:opacity-50"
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
                      onClick={() => handleDeleteTask(task.id)}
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
                value={filterCls}
                onChange={(e) => setFilterCls(e.target.value)}
                className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700"
              >
                <option value="">All classifications</option>
                <option value="EXCELLENT">🟢 Excellent</option>
                <option value="AVERAGE">🟡 Average</option>
                <option value="NEEDS_SUPPORT">🔴 Needs Support</option>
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

            {sessions.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
                No matching student sessions yet.
              </div>
            ) : (
              <div className="space-y-3">
                {sessions.map((s) => (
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
                        {s.taskTitle} · {s.exerciseLabel} · {s.sessionDay} ·{' '}
                        {s.studentMessageCount} msgs · {s.status}
                      </p>
                      {s.wellbeingNote && (
                        <p className="text-xs font-medium text-amber-900">{s.wellbeingNote}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <Link
                        href={`/co-teacher/session/${s.id}`}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> View Transcript
                      </Link>
                      <a
                        href={getCoTeacherPdfUrl(s.id, 'teacher')}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-950 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-900"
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
    </InstructorShell>
  );
}
