'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type {
  CoTeacherPublicConfigView,
  CoTeacherSessionSummaryView,
  CoTeacherTaskView
} from '@edumenai/shared';
import {
  ArrowRight,
  BookOpen,
  Clock,
  Headphones,
  Loader2,
  LogIn,
  MessageSquare,
  PenTool,
  ShieldCheck,
  Sparkles
} from 'lucide-react';
import { useAuth } from '../../components/auth/AuthProvider';
import { CoTeacherRLWizard } from '../../components/co-teacher/CoTeacherRLWizard';
import { CoTeacherTaskBuilderForm } from '../../components/co-teacher/CoTeacherTaskBuilderForm';
import {
  fetchAvailableCoTeacherTasks,
  fetchCoTeacherPublicConfig,
  listMyCoTeacherSessions,
  startCoTeacherSessionApi
} from '../../lib/co-teacher-api';

export default function CoTeacherHubPage(): React.ReactElement {
  const router = useRouter();
  const { user, isLoading: authLoading } = useAuth();
  const [config, setConfig] = useState<CoTeacherPublicConfigView | null>(null);
  const [tasks, setTasks] = useState<CoTeacherTaskView[]>([]);
  const [sessions, setSessions] = useState<CoTeacherSessionSummaryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [showBuilder, setShowBuilder] = useState(false);
  const [activeSkillTab, setActiveSkillTab] = useState<'WRITING' | 'READING' | 'LISTENING'>(
    'WRITING'
  );
  const [initialPaperKey, setInitialPaperKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const startInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const skillParam = (params.get('skill') || '').toUpperCase();
    const paperParam = params.get('paper');
    if (paperParam) setInitialPaperKey(paperParam);
    if (skillParam === 'READING' || skillParam === 'LISTENING' || skillParam === 'WRITING') {
      setActiveSkillTab(skillParam);
    }
  }, []);

  const userId = user?.id ?? null;
  const userRole = user?.role ?? null;

  useEffect(() => {
    if (authLoading) return;
    if (!userId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [cfg, availableTasks, mySessions] = await Promise.all([
          fetchCoTeacherPublicConfig(),
          fetchAvailableCoTeacherTasks(),
          listMyCoTeacherSessions()
        ]);
        if (cancelled) return;
        setConfig(cfg);
        setTasks(availableTasks);
        setSessions(mySessions);
        if (availableTasks.length === 0) {
          setShowBuilder(true);
        }
        // If current tab is disabled for non-admins, switch to first enabled skill
        if (userRole !== 'ADMIN') {
          setActiveSkillTab((prev) => {
            if (prev === 'WRITING' && cfg.enableWriting) return prev;
            if (prev === 'READING' && cfg.enableReading) return prev;
            if (prev === 'LISTENING' && cfg.enableListening) return prev;
            if (cfg.enableWriting) return 'WRITING';
            if (cfg.enableReading) return 'READING';
            if (cfg.enableListening) return 'LISTENING';
            return prev;
          });
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load Co-Teacher.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authLoading, userId, userRole]);

  const handleStartTask = async (taskId: string) => {
    if (startInFlightRef.current || startingId !== null) return;
    startInFlightRef.current = true;
    setStartingId(taskId);
    setError(null);
    try {
      const session = await startCoTeacherSessionApi({ taskId });
      router.push(`/co-teacher/session/${session.id}`);
    } catch (err) {
      startInFlightRef.current = false;
      setError(err instanceof Error ? err.message : 'Could not start session.');
      setStartingId(null);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        <div className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-6">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
          <span className="text-sm font-medium text-zinc-700">Loading EdumenAI Co-Teacher...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center sm:px-6">
        <div className="glass-panel-strong rounded-2xl p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-navy text-brand-goldLight ring-1 ring-brand-gold/30">
            <Sparkles className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-xl font-extrabold text-brand-navy">EdumenAI Co-Teacher</h1>
          <p className="mt-2 text-sm text-zinc-600">
            Sign in to start your one-to-one personalised AI coaching session.
          </p>
          <Link
            href="/login?next=/co-teacher"
            className="glass-btn-primary mt-6 inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold"
          >
            <LogIn className="h-4 w-4" /> Sign In
          </Link>
        </div>
      </div>
    );
  }

  if (config && !config.isEnabled && user.role !== 'ADMIN') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center">
        <div className="rounded-2xl border border-zinc-200 bg-white p-8">
          <h1 className="text-lg font-bold text-zinc-900">Co-Teacher is currently paused</h1>
          <p className="mt-2 text-sm text-zinc-600">
            Your administrator has temporarily disabled Co-Teacher sessions. Please check back soon.
          </p>
        </div>
      </div>
    );
  }

  if (
    config &&
    user.role !== 'ADMIN' &&
    !config.enableWriting &&
    !config.enableReading &&
    !config.enableListening
  ) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center">
        <div className="rounded-2xl border border-zinc-200 bg-white p-8">
          <h1 className="text-lg font-bold text-zinc-900">Co-Teacher modules paused</h1>
          <p className="mt-2 text-sm text-zinc-600">
            All Co-Teacher skill modules are currently paused by an administrator.
          </p>
        </div>
      </div>
    );
  }

  const teacherTasks = tasks.filter((t) => t.createdByRole === 'INSTRUCTOR');
  const platformTasks = tasks.filter((t) => t.createdByRole === 'ADMIN');

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      {/* Hero */}
      <div className="rounded-2xl border border-brand-gold/30 bg-brand-navy p-6 text-white shadow-glass-lg sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-gold/30 bg-white/10 px-3 py-1 text-xs font-semibold text-zinc-100">
                <Sparkles className="h-3.5 w-3.5 text-brand-goldLight" /> One-to-One AI Study Coach
              </span>
            </div>
            <h1 className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">
              EdumenAI CO-TEACHER
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-zinc-300">
              Your one-to-one intelligent AI study coach. Guided questions, detailed corrections,
              handwriting OCR, and personalised PDF summaries for every session.
            </p>
          </div>
        </div>
      </div>

      {/* Dynamic Skill Tabs */}
      <div className="flex flex-wrap gap-2">
        {(config?.enableWriting !== false || user.role === 'ADMIN') && (
          <button
            type="button"
            onClick={() => setActiveSkillTab('WRITING')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition ${
              activeSkillTab === 'WRITING'
                ? 'bg-brand-navy text-white ring-1 ring-brand-gold/30 shadow-sm'
                : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            <PenTool className="h-4 w-4" /> Writing
            {config?.enableWriting === false && (
              <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] text-amber-950">
                Hidden
              </span>
            )}
          </button>
        )}
        {(config?.enableReading !== false || user.role === 'ADMIN') && (
          <button
            type="button"
            onClick={() => setActiveSkillTab('READING')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition ${
              activeSkillTab === 'READING'
                ? 'bg-brand-navy text-white ring-1 ring-brand-gold/30 shadow-sm'
                : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            <BookOpen className="h-4 w-4" /> Reading
            {config?.enableReading === false && (
              <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] text-amber-950">
                Hidden
              </span>
            )}
          </button>
        )}
        {(config?.enableListening !== false || user.role === 'ADMIN') && (
          <button
            type="button"
            onClick={() => setActiveSkillTab('LISTENING')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition ${
              activeSkillTab === 'LISTENING'
                ? 'bg-brand-navy text-white ring-1 ring-brand-gold/30 shadow-sm'
                : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            <Headphones className="h-4 w-4" /> Listening
            {config?.enableListening === false && (
              <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] text-amber-950">
                Hidden
              </span>
            )}
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </div>
      )}

      {/* READING / LISTENING WIZARD */}
      {(activeSkillTab === 'READING' || activeSkillTab === 'LISTENING') && (
        <CoTeacherRLWizard
          skill={activeSkillTab}
          initialPaperKey={initialPaperKey}
        />
      )}

      {/* WRITING: Self-Setup Builder */}
      {activeSkillTab === 'WRITING' &&
        config?.allowStudentSelfSetup &&
        (teacherTasks.length === 0 && platformTasks.length === 0 ? (
          <div className="glass-panel rounded-2xl p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-zinc-950">Create Your Own Writing Task</h2>
              <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-700">
                Private Personal Practice
              </span>
            </div>
            <p className="mb-4 mt-1 text-xs text-zinc-500">
              Choose your exercise, type the question or upload a screenshot/photo, and start your
              private one-to-one coaching session (only visible to you).
            </p>
            <CoTeacherTaskBuilderForm
              mode="student"
              onTaskCreated={(task) => handleStartTask(task.id)}
            />
          </div>
        ) : showBuilder ? (
          <div className="glass-panel rounded-2xl p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-zinc-950">Create Your Own Writing Task</h2>
                <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-700">
                  Private Personal Practice
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowBuilder(false)}
                className="rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              >
                Hide
              </button>
            </div>
            <p className="mb-4 mt-1 text-xs text-zinc-500">
              Choose your exercise, type the question or upload a screenshot/photo, and start your
              private one-to-one coaching session (only visible to you).
            </p>
            <CoTeacherTaskBuilderForm
              mode="student"
              onTaskCreated={(task) => handleStartTask(task.id)}
            />
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3.5 shadow-xs sm:px-5 sm:py-4">
            <div>
              <h2 className="text-sm font-bold text-zinc-950">Want to practice your own question?</h2>
              <p className="text-xs text-zinc-500">
                Start a private personal writing session from your own prompt or photo.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowBuilder(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-zinc-800 transition hover:bg-zinc-50"
            >
              + Create Your Own Writing Task
            </button>
          </div>
        ))}

      {/* WRITING: Tasks from Your Teacher (enrolled students only) */}
      {activeSkillTab === 'WRITING' && user?.role === 'STUDENT' && teacherTasks.length > 0 && (
        <div className="glass-panel rounded-2xl p-4 sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-bold text-zinc-950">
              <BookOpen className="h-4 w-4 text-zinc-800" />
              Tasks from Your Teacher
            </h2>
            <span className="text-xs text-zinc-500">{teacherTasks.length} available</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {teacherTasks.map((t) => (
              <div
                key={t.id}
                className="flex flex-col justify-between rounded-xl border border-zinc-200/80 bg-white/80 p-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-zinc-900/10 px-2.5 py-0.5 text-[11px] font-bold text-zinc-900">
                      {t.exerciseLabel}
                    </span>
                  </div>
                  <h3 className="mt-2 text-sm font-bold text-zinc-900">{t.title}</h3>
                  {t.ownerName && (
                    <p className="mt-0.5 text-xs text-zinc-500">Set by {t.ownerName}</p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={startingId !== null}
                  onClick={() => handleStartTask(t.id)}
                  className="glass-btn-primary mt-4 inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {startingId === t.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ArrowRight className="h-3.5 w-3.5" />
                  )}
                  Start / Resume Session
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* WRITING: Platform Writing Practice (Admin-published official tasks) */}
      {activeSkillTab === 'WRITING' && platformTasks.length > 0 && (
        <div className="glass-panel rounded-2xl p-4 sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-bold text-zinc-950">
              <Sparkles className="h-4 w-4 text-zinc-700" />
              Platform Writing Practice
            </h2>
            <span className="text-xs text-zinc-500">{platformTasks.length} available</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {platformTasks.map((t) => (
              <div
                key={t.id}
                className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white/90 p-4"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-bold text-zinc-900">
                      {t.exerciseLabel}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                      <ShieldCheck className="h-3 w-3" />
                      EdumenAI Official
                    </span>
                  </div>
                  <h3 className="mt-2 text-sm font-bold text-zinc-900">{t.title}</h3>
                </div>
                <button
                  type="button"
                  disabled={startingId !== null}
                  onClick={() => handleStartTask(t.id)}
                  className="glass-btn-primary mt-4 inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {startingId === t.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ArrowRight className="h-3.5 w-3.5" />
                  )}
                  Start / Resume Session
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Sessions */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-zinc-950">
          <Clock className="h-4 w-4 text-zinc-700" />
          My Co-Teacher Sessions
        </h2>
        {sessions.length === 0 ? (
          <p className="text-sm text-zinc-500">You have not started any Co-Teacher sessions yet.</p>
        ) : (
          <div className="divide-y divide-zinc-100">
            {sessions.map((s) => {
              const skillBadge =
                s.sessionMode === 'RL_QUESTION'
                  ? s.rlSkill === 'LISTENING'
                    ? 'Listening'
                    : 'Reading'
                  : 'Writing';
              const showExerciseLabel =
                Boolean(s.exerciseLabel) &&
                !s.taskTitle.toLowerCase().startsWith(s.exerciseLabel.toLowerCase());
              return (
                <Link
                  key={s.id}
                  href={`/co-teacher/session/${s.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 transition hover:bg-zinc-50/70"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-zinc-900">{s.taskTitle}</p>
                      <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-700">
                        {skillBadge}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {showExerciseLabel ? `${s.exerciseLabel} · ` : ''}
                      {s.sessionDay} · {s.studentMessageCount}{' '}
                      {s.studentMessageCount === 1 ? 'message' : 'messages'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        s.status === 'COMPLETED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : s.status === 'TERMINATED_CONDUCT'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-zinc-100 text-zinc-800'
                      }`}
                    >
                      {s.status}
                    </span>
                    <MessageSquare className="h-4 w-4 text-zinc-400" />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
