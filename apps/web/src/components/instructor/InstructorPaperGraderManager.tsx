'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { UniversalPaperSkill } from '@edumenai/shared';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck2,
  Headphones,
  Loader2,
  PenTool,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  ShieldOff,
  UserCheck,
  Users
} from 'lucide-react';
import {
  fetchInstructorPaperGraderSettings,
  updateInstructorPaperGraderSettings,
  type InstructorApprovedStudentView,
  type InstructorPaperGraderSkillSetting
} from '../../lib/paper-grader-api';
import { PageEntrance } from '../ui/MotionPrimitives';

interface SkillDraftState {
  isVisible: boolean;
  integrityEnabled: boolean;
  assignedStudentIds: string[];
  note: string;
  searchQuery: string;
}

const SKILL_META: ReadonlyArray<{
  skill: UniversalPaperSkill;
  title: string;
  code: string;
  description: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    skill: 'WRITING',
    title: 'Writing Full-Paper Grader',
    code: '9280/W',
    description:
      'Control whether your enrolled students see the Writing Paper Grader and assign it directly to specific students.',
    Icon: PenTool
  },
  {
    skill: 'READING',
    title: 'Reading Full-Paper Grader',
    code: '9280/R',
    description:
      'Manage Reading Paper Grader visibility for your roster and assign targeted students with a custom note.',
    Icon: BookOpen
  },
  {
    skill: 'LISTENING',
    title: 'Listening Full-Paper Grader',
    code: '9280/L',
    description:
      'Manage Listening Paper Grader visibility for your roster and assign Tasks 1–5 practice to selected students.',
    Icon: Headphones
  }
];

function buildDraftFromSetting(setting: InstructorPaperGraderSkillSetting): SkillDraftState {
  const firstNote = setting.assignedStudents.find((s) => s.note && s.note.trim())?.note ?? '';
  return {
    isVisible: setting.isVisible,
    integrityEnabled: setting.skill === 'WRITING' ? Boolean(setting.integrityEnabled) : false,
    assignedStudentIds: setting.assignedStudents.map((s) => s.studentId),
    note: firstNote,
    searchQuery: ''
  };
}

function areArraysEqualUnordered(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((item) => setA.has(item));
}

export function InstructorPaperGraderManager(): React.ReactElement {
  const [settingsBySkill, setSettingsBySkill] = useState<
    Partial<Record<UniversalPaperSkill, InstructorPaperGraderSkillSetting>>
  >({});
  const [draftsBySkill, setDraftsBySkill] = useState<
    Partial<Record<UniversalPaperSkill, SkillDraftState>>
  >({});
  const [approvedStudents, setApprovedStudents] = useState<InstructorApprovedStudentView[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [savingSkill, setSavingSkill] = useState<UniversalPaperSkill | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const applyPayload = useCallback(
    (payload: {
      skills: InstructorPaperGraderSkillSetting[];
      approvedStudents: InstructorApprovedStudentView[];
    }) => {
      const nextSettings: Partial<Record<UniversalPaperSkill, InstructorPaperGraderSkillSetting>> =
        {};
      const nextDrafts: Partial<Record<UniversalPaperSkill, SkillDraftState>> = {};
      for (const s of payload.skills) {
        nextSettings[s.skill] = s;
        nextDrafts[s.skill] = buildDraftFromSetting(s);
      }
      setSettingsBySkill(nextSettings);
      setDraftsBySkill(nextDrafts);
      setApprovedStudents(payload.approvedStudents);
    },
    []
  );

  const loadSettings = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const payload = await fetchInstructorPaperGraderSettings();
      applyPayload(payload);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load instructor Full-Paper Grader settings.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [applyPayload]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const sortedApprovedStudents = useMemo(() => {
    return [...approvedStudents].sort((a, b) =>
      (a.name || a.email).localeCompare(b.name || b.email)
    );
  }, [approvedStudents]);

  const updateDraft = (
    skill: UniversalPaperSkill,
    updater: (prev: SkillDraftState) => SkillDraftState
  ): void => {
    setDraftsBySkill((prev) => {
      const current = prev[skill] ?? {
        isVisible: true,
        integrityEnabled: false,
        assignedStudentIds: [],
        note: '',
        searchQuery: ''
      };
      return {
        ...prev,
        [skill]: updater(current)
      };
    });
  };

  const toggleStudentAssignment = (skill: UniversalPaperSkill, studentId: string): void => {
    updateDraft(skill, (prev) => {
      const exists = prev.assignedStudentIds.includes(studentId);
      return {
        ...prev,
        assignedStudentIds: exists
          ? prev.assignedStudentIds.filter((id) => id !== studentId)
          : [...prev.assignedStudentIds, studentId]
      };
    });
  };

  const handleSaveSkill = async (skill: UniversalPaperSkill): Promise<void> => {
    const draft = draftsBySkill[skill];
    if (!draft) return;
    setSavingSkill(skill);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await updateInstructorPaperGraderSettings(skill, {
        isVisible: draft.isVisible,
        ...(skill === 'WRITING' ? { integrityEnabled: draft.integrityEnabled } : {}),
        assignedStudentIds: draft.assignedStudentIds,
        note: draft.note.trim() ? draft.note.trim() : null
      });
      if ('skills' in res && Array.isArray(res.skills)) {
        applyPayload(res);
      } else {
        await loadSettings();
      }
      const label =
        skill === 'WRITING' ? 'Writing' : skill === 'READING' ? 'Reading' : 'Listening';
      setStatusMessage(
        `Saved ${label} Full-Paper Grader visibility & assignments (${draft.assignedStudentIds.length} assigned). Newly assigned students have been notified.`
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to save Full-Paper Grader settings and assignments.'
      );
    } finally {
      setSavingSkill(null);
    }
  };

  return (
    <PageEntrance className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="glass-pill">
            <FileCheck2 className="h-3.5 w-3.5 text-brand-gold" />
            Instructor Paper Grader Controls
          </span>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-brand-navy sm:text-3xl">
            Full-Paper Grader Visibility &amp; Assignments
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-zinc-600">
            Control which Full-Paper Grader skills your approved students can see, or hide a skill
            from general access while assigning it directly to specific students.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadSettings()}
          disabled={isLoading}
          className="glass-btn-secondary !rounded-full !px-4 !py-2 text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>{statusMessage}</span>
        </div>
      )}

      {isLoading ? (
        <div className="glass-panel-strong flex items-center justify-center py-20 text-sm text-zinc-600">
          <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-brand-navy" />
          Loading Full-Paper Grader settings...
        </div>
      ) : (
        <div className="space-y-6">
          {SKILL_META.map(({ skill, title, code, description, Icon }) => {
            const saved = settingsBySkill[skill];
            const draft = draftsBySkill[skill] ?? {
              isVisible: true,
              integrityEnabled: false,
              assignedStudentIds: [],
              note: '',
              searchQuery: ''
            };
            const globalVisible = saved?.globalVisible ?? true;
            const savedIds = saved?.assignedStudents.map((s) => s.studentId) ?? [];
            const savedNote =
              saved?.assignedStudents.find((s) => s.note && s.note.trim())?.note ?? '';
            const isDirty =
              saved !== undefined &&
              (draft.isVisible !== saved.isVisible ||
                (skill === 'WRITING' &&
                  draft.integrityEnabled !== Boolean(saved.integrityEnabled)) ||
                !areArraysEqualUnordered(draft.assignedStudentIds, savedIds) ||
                draft.note.trim() !== savedNote.trim());

            const query = draft.searchQuery.trim().toLowerCase();
            const matchingStudents = query
              ? sortedApprovedStudents.filter((st) => {
                  const hay = [st.name, st.email, st.className, st.school]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                  return hay.includes(query);
                })
              : sortedApprovedStudents;

            const isSavingThis = savingSkill === skill;

            return (
              <section key={skill} className="glass-card rounded-3xl p-5 sm:p-6">
                {/* Skill Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-900/[0.06] pb-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-navy text-white shadow-sm">
                      <Icon className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-bold tracking-tight text-brand-navy sm:text-lg">
                          {title}
                        </h2>
                        <span className="glass-pill font-mono text-[11px]">{code}</span>
                        {isDirty && (
                          <span className="rounded-full border border-brand-gold/50 bg-brand-gold/15 px-2.5 py-0.5 text-[11px] font-semibold text-brand-navy">
                            Unsaved changes
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-zinc-600">{description}</p>
                    </div>
                  </div>

                  <Link
                    href={`/exercises/paper-grader/${skill.toLowerCase()}`}
                    className="glass-btn-secondary !rounded-full !px-3.5 !py-1.5 text-xs"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Preview Grader
                  </Link>
                </div>

                {/* Global Admin Hidden Notice */}
                {!globalVisible && (
                  <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-xs text-amber-950">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div>
                      <span className="font-bold">
                        Hidden globally by Admin — only instructors/admins can preview.
                      </span>{' '}
                      Students will not see this skill until the platform administrator re-enables
                      global visibility.
                    </div>
                  </div>
                )}

                {/* Visibility Toggle Row */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-900/[0.08] bg-white/80 px-4 py-3.5">
                  <div className="flex items-center gap-3">
                    <span
                      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                        draft.isVisible
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-amber-300 bg-amber-50 text-amber-800'
                      }`}
                    >
                      {draft.isVisible ? (
                        <Eye className="h-4 w-4" />
                      ) : (
                        <EyeOff className="h-4 w-4" />
                      )}
                    </span>
                    <div>
                      <div className="text-sm font-bold text-zinc-950">
                        {draft.isVisible ? 'Visible to My Students' : 'Hidden from My Students'}
                      </div>
                      <p className="text-xs text-zinc-500">
                        {draft.isVisible
                          ? 'All of your approved students can access this skill in their Exercises Hub.'
                          : 'Hidden from your general roster — only students explicitly assigned below retain access.'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      updateDraft(skill, (prev) => ({ ...prev, isVisible: !prev.isVisible }))
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                      draft.isVisible
                        ? 'border-zinc-300 bg-white text-zinc-800 hover:border-amber-400 hover:bg-amber-50'
                        : 'border-brand-navy bg-brand-navy text-white hover:bg-brand-navyHover'
                    }`}
                  >
                    {draft.isVisible ? (
                      <>
                        <EyeOff className="h-3.5 w-3.5" />
                        Hide from My Students
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" />
                        Show to My Students
                      </>
                    )}
                  </button>
                </div>

                {/* Writing AI Content Detection Opt-In */}
                {skill === 'WRITING' && (
                  <div className="mt-4 rounded-2xl border border-zinc-900/[0.08] bg-white/80 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <span
                          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                            draft.integrityEnabled
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-zinc-200 bg-zinc-100 text-zinc-600'
                          }`}
                        >
                          {draft.integrityEnabled ? (
                            <ShieldCheck className="h-4 w-4" />
                          ) : (
                            <ShieldOff className="h-4 w-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-zinc-950">
                              AI Content Detection (Writing Full-Paper)
                            </span>
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                draft.integrityEnabled
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-zinc-200 bg-zinc-100 text-zinc-600'
                              }`}
                            >
                              {draft.integrityEnabled ? 'Active' : 'Off · Default'}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-zinc-500">
                            Controls background AI content screening when your students select you on
                            Writing Full-Paper PDFs and for your Partner API Writing Paper calls
                            (independent of the platform global setting).
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          updateDraft(skill, (prev) => ({
                            ...prev,
                            integrityEnabled: !prev.integrityEnabled
                          }))
                        }
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                          draft.integrityEnabled
                            ? 'border-zinc-300 bg-white text-zinc-800 hover:border-amber-400 hover:bg-amber-50'
                            : 'border-brand-navy bg-brand-navy text-white hover:bg-brand-navyHover'
                        }`}
                      >
                        {draft.integrityEnabled ? (
                          <>
                            <ShieldOff className="h-3.5 w-3.5" />
                            Disable AI Detection
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Enable AI Detection
                          </>
                        )}
                      </button>
                    </div>

                    {draft.integrityEnabled ? (
                      <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-950">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                        <div>
                          <span className="font-bold">Credit Billing Notice:</span> AI Content
                          Detection credits will be deducted from your instructor credit balance
                          whenever your students submit a Writing Full-Paper PDF selecting you (and
                          on your Partner API Writing Paper requests with{' '}
                          <code className="font-mono text-[11px]">includeIntegrity: true</code>).
                        </div>
                      </div>
                    ) : (
                      <p className="mt-2.5 text-[11px] text-zinc-500">
                        Off by default — zero AI Content Detection credits are deducted from your
                        balance unless you enable this.
                      </p>
                    )}
                  </div>
                )}

                {/* Student Assignment Section */}
                <div className="mt-4 rounded-2xl border border-zinc-900/[0.08] bg-white/75 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4 text-brand-navy" />
                      <h3 className="text-sm font-bold text-zinc-950">Student Assignments</h3>
                      <span className="inline-flex items-center gap-1 rounded-full border border-brand-gold/40 bg-brand-gold/15 px-2.5 py-0.5 text-[11px] font-bold text-brand-navy">
                        {draft.assignedStudentIds.length} assigned
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={sortedApprovedStudents.length === 0}
                        onClick={() =>
                          updateDraft(skill, (prev) => ({
                            ...prev,
                            assignedStudentIds: sortedApprovedStudents.map((s) => s.id)
                          }))
                        }
                        className="rounded-full border border-zinc-900/10 bg-white px-3 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        disabled={draft.assignedStudentIds.length === 0}
                        onClick={() =>
                          updateDraft(skill, (prev) => ({
                            ...prev,
                            assignedStudentIds: []
                          }))
                        }
                        className="rounded-full border border-zinc-900/10 bg-white px-3 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  {sortedApprovedStudents.length === 0 ? (
                    <div className="mt-3 rounded-xl border border-dashed border-zinc-300 bg-zinc-50/70 px-4 py-5 text-center text-xs text-zinc-600">
                      You have no approved students in your roster yet.{' '}
                      <Link
                        href="/instructor/students"
                        className="font-semibold text-brand-navy underline hover:text-brand-gold"
                      >
                        Manage student enrollments
                      </Link>
                      .
                    </div>
                  ) : (
                    <>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                          <input
                            type="text"
                            value={draft.searchQuery}
                            onChange={(e) =>
                              updateDraft(skill, (prev) => ({
                                ...prev,
                                searchQuery: e.target.value
                              }))
                            }
                            placeholder="Search students by name, email, class..."
                            className="glass-input !py-2 !pl-8 !text-xs"
                          />
                        </div>

                        <input
                          type="text"
                          value={draft.note}
                          maxLength={300}
                          onChange={(e) =>
                            updateDraft(skill, (prev) => ({ ...prev, note: e.target.value }))
                          }
                          placeholder="Optional assignment note (e.g. Complete by Friday)"
                          className="glass-input !py-2 !text-xs"
                        />
                      </div>

                      <div className="mt-3 max-h-60 space-y-1.5 overflow-y-auto pr-1">
                        {matchingStudents.length === 0 ? (
                          <p className="py-4 text-center text-xs text-zinc-500">
                            No approved students match &ldquo;{draft.searchQuery}&rdquo;.
                          </p>
                        ) : (
                          matchingStudents.map((student) => {
                            const checked = draft.assignedStudentIds.includes(student.id);
                            return (
                              <label
                                key={student.id}
                                className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2 text-xs transition ${
                                  checked
                                    ? 'border-brand-navy/30 bg-brand-navy/[0.04]'
                                    : 'border-zinc-200/80 bg-white hover:bg-zinc-50'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleStudentAssignment(skill, student.id)}
                                    className="h-4 w-4 rounded border-zinc-300 text-brand-navy focus:ring-brand-gold"
                                  />
                                  <div className="min-w-0">
                                    <div className="truncate font-semibold text-zinc-950">
                                      {student.name || student.email}
                                    </div>
                                    <div className="truncate text-[11px] text-zinc-500">
                                      {student.email}
                                      {student.className ? ` · Class ${student.className}` : ''}
                                      {student.school ? ` · ${student.school}` : ''}
                                    </div>
                                  </div>
                                </div>

                                {checked && (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-navy px-2 py-0.5 text-[10px] font-semibold text-white">
                                    <UserCheck className="h-3 w-3 text-brand-goldLight" />
                                    Assigned
                                  </span>
                                )}
                              </label>
                            );
                          })
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* Save Footer */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-[11px] text-zinc-500">
                    Saving notifies any newly assigned students with a direct link to this paper
                    grader.
                  </p>
                  <button
                    type="button"
                    disabled={isSavingThis}
                    onClick={() => void handleSaveSkill(skill)}
                    className="glass-btn-primary !rounded-full !px-5 !py-2 text-xs font-bold"
                  >
                    {isSavingThis ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Save Settings &amp; Assignments
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </PageEntrance>
  );
}
