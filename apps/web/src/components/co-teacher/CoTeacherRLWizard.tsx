'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CO_TEACHER_RL_CONCERNS,
  type CoTeacherPaperQuestionPublicView,
  type CoTeacherPaperSummaryView,
  type CoTeacherRLConcern,
  type CoTeacherRLSkill
} from '@edumenai/shared';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Headphones,
  Loader2,
  Sparkles
} from 'lucide-react';
import {
  fetchPublicRLPaperDetail,
  fetchPublicRLPapers,
  startCoTeacherRLSessionApi
} from '../../lib/co-teacher-api';
import { CoTeacherListeningAudioBox } from './CoTeacherListeningAudioBox';

interface Props {
  skill: CoTeacherRLSkill;
  initialPaperKey?: string | null;
}

const CONCERN_ICONS: Record<CoTeacherRLConcern, string> = {
  hint: '🤔',
  why: '❌',
  mark: '🙋',
  ms: '📄',
  find: '🔍',
  word: '💬',
  next: '🎯',
  other: '✏️'
};

const CONCERN_ORDER: CoTeacherRLConcern[] = [
  'hint',
  'why',
  'mark',
  'ms',
  'find',
  'word',
  'next',
  'other'
];

function formatStem(stem: string): React.ReactNode {
  const parts = stem.split(/(\[Gap(?:\s+\d+)?\])/g);
  return parts.map((part, idx) =>
    /^\[Gap(?:\s+\d+)?\]$/.test(part) ? (
      <span
        key={idx}
        className="mx-1 inline-block min-w-[70px] border-b-2 border-indigo-700 px-1 text-center font-bold text-indigo-900"
      >
        _______
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export function CoTeacherRLWizard({
  skill,
  initialPaperKey
}: Props): React.ReactElement {
  const router = useRouter();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [papers, setPapers] = useState<CoTeacherPaperSummaryView[]>([]);
  const [loadingPapers, setLoadingPapers] = useState(true);
  const [selectedPaperId, setSelectedPaperId] = useState<string>('');
  const [questions, setQuestions] = useState<CoTeacherPaperQuestionPublicView[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string>('');

  const [concern, setConcern] = useState<CoTeacherRLConcern | ''>('');
  const [mcqAnswer, setMcqAnswer] = useState('');
  const [pickAnswers, setPickAnswers] = useState<string[]>([]);
  const [writtenAnswer, setWrittenAnswer] = useState('');
  const [mark, setMark] = useState('');
  const [targetWord, setTargetWord] = useState('');
  const [note, setNote] = useState('');

  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load papers for this skill
  useEffect(() => {
    let cancelled = false;
    setLoadingPapers(true);
    setError(null);
    setSelectedPaperId('');
    setQuestions([]);
    setSelectedQuestionId('');
    setStep(1);
    setConcern('');

    fetchPublicRLPapers(skill)
      .then((list) => {
        if (cancelled) return;
        setPapers(list);
        if (initialPaperKey) {
          const matched = list.find(
            (p) => p.id === initialPaperKey || p.fileKey === initialPaperKey
          );
          if (matched) {
            setSelectedPaperId(matched.id);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load past papers.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPapers(false);
      });

    return () => {
      cancelled = true;
    };
  }, [skill, initialPaperKey]);

  // Load questions when paper changes
  useEffect(() => {
    if (!selectedPaperId) {
      setQuestions([]);
      setSelectedQuestionId('');
      return;
    }
    let cancelled = false;
    setLoadingQuestions(true);
    setError(null);
    setSelectedQuestionId('');

    fetchPublicRLPaperDetail(selectedPaperId)
      .then((detail) => {
        if (cancelled) return;
        setQuestions(detail.questions);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load paper questions.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingQuestions(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPaperId]);

  const selectedPaper = useMemo(
    () => papers.find((p) => p.id === selectedPaperId) ?? null,
    [papers, selectedPaperId]
  );

  const selectedQuestion = useMemo(
    () => questions.find((q) => q.id === selectedQuestionId) ?? null,
    [questions, selectedQuestionId]
  );

  // Reset answer inputs when selected question changes
  useEffect(() => {
    setMcqAnswer('');
    setWrittenAnswer('');
    setMark('');
    setTargetWord('');
    setNote('');
    if (selectedQuestion && selectedQuestion.type === 'PICK') {
      setPickAnswers(Array.from({ length: selectedQuestion.need || 2 }, () => ''));
    } else {
      setPickAnswers([]);
    }
  }, [selectedQuestion]);

  // Group papers by year for clean rows (June | November | Specimen)
  const groupedPapersByYear = useMemo(() => {
    const byYear: Record<string, Array<{ session: string; paper: CoTeacherPaperSummaryView }>> = {};
    const other: CoTeacherPaperSummaryView[] = [];
    const sessOrder: Record<string, number> = { june: 0, november: 1, specimen: 2 };

    for (const p of papers) {
      const m = p.series.match(/^(Specimen|June|November)\s+(\d{4})$/i);
      if (m) {
        const sess = m[1];
        const yr = m[2];
        byYear[yr] = byYear[yr] || [];
        byYear[yr].push({ session: sess, paper: p });
      } else {
        other.push(p);
      }
    }

    const sortedYears = Object.keys(byYear)
      .sort((a, b) => Number(b) - Number(a))
      .map((yr) => ({
        year: yr,
        items: byYear[yr].sort(
          (a, b) =>
            (sessOrder[a.session.toLowerCase()] ?? 9) - (sessOrder[b.session.toLowerCase()] ?? 9)
        )
      }));

    return { sortedYears, other };
  }, [papers]);

  // Group questions by textIndex (Text 1 / Task 1 ...)
  const groupedQuestions = useMemo(() => {
    const map = new Map<
      number,
      { textTitle: string; textName: string; items: CoTeacherPaperQuestionPublicView[] }
    >();
    for (const q of questions) {
      const existing = map.get(q.textIndex);
      if (existing) {
        existing.items.push(q);
      } else {
        map.set(q.textIndex, {
          textTitle: q.textTitle,
          textName: q.textName,
          items: [q]
        });
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, val]) => val);
  }, [questions]);

  const readFinalAnswer = (): string => {
    if (!selectedQuestion) return '';
    if (selectedQuestion.type === 'MCQ') return mcqAnswer.trim();
    if (selectedQuestion.type === 'PICK') {
      return pickAnswers.filter(Boolean).join(' and ');
    }
    return writtenAnswer.trim();
  };

  const handleStart = async () => {
    if (!selectedQuestion || !concern) return;
    const meta = CO_TEACHER_RL_CONCERNS[concern];
    const finalAnswer = meta.showAnswerBlock ? readFinalAnswer() : '';
    const finalMark = meta.showAnswerBlock ? mark : '';

    if (meta.needsAnswer && !finalAnswer) {
      setError('Please enter or select the answer you wrote.');
      return;
    }
    if (meta.needsAnswer && !finalMark) {
      setError('Please tap the mark you got.');
      return;
    }
    if (concern === 'word' && !targetWord.trim()) {
      setError('Please type the word or phrase you do not understand.');
      return;
    }

    setStarting(true);
    setError(null);
    try {
      const session = await startCoTeacherRLSessionApi({
        paperQuestionId: selectedQuestion.id,
        concern,
        answer: finalAnswer || null,
        mark: finalMark || null,
        word: targetWord.trim() || null,
        note: note.trim() || null
      });
      router.push(`/co-teacher/session/${session.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Co-Teacher session.');
      setStarting(false);
    }
  };

  if (loadingPapers) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-6">
        <Loader2 className="h-5 w-5 animate-spin text-indigo-700" />
        <span className="text-sm font-medium text-zinc-700">
          Loading {skill === 'LISTENING' ? 'Listening' : 'Reading'} past papers...
        </span>
      </div>
    );
  }

  if (papers.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-10 text-center">
        {skill === 'LISTENING' ? (
          <Headphones className="mx-auto h-8 w-8 text-zinc-400" />
        ) : (
          <BookOpen className="mx-auto h-8 w-8 text-zinc-400" />
        )}
        <h3 className="mt-3 text-base font-bold text-zinc-900">
          No {skill === 'LISTENING' ? 'Listening' : 'Reading'} past papers published yet
        </h3>
        <p className="mt-1 text-sm text-zinc-600">
          Your administrator can import or add past papers from the Admin Co-Teacher panel.
        </p>
      </div>
    );
  }

  const concernMeta = concern ? CO_TEACHER_RL_CONCERNS[concern] : null;

  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs">
      {/* Step dots */}
      <div className="mb-5 flex items-center justify-center gap-2">
        {[1, 2, 3].map((dot) => (
          <span
            key={dot}
            className={`h-2 rounded-full transition-all ${
              step === dot
                ? 'w-7 bg-indigo-900'
                : step > dot
                  ? 'w-2.5 bg-indigo-300'
                  : 'w-2.5 bg-zinc-200'
            }`}
          />
        ))}
      </div>

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <span>{error}</span>
        </div>
      )}

      {/* Listening Recording Player + Task Extract Buttons */}
      {selectedPaper && selectedPaper.skill === 'LISTENING' && selectedPaper.hasAudio && (
        <div className="mb-5">
          <CoTeacherListeningAudioBox
            paperId={selectedPaper.id}
            audioCues={selectedPaper.audioCues}
            audioNote={selectedPaper.audioNote}
            activeQuestionNum={selectedQuestion?.num}
          />
        </div>
      )}

      {/* STEP 1: Choose Paper + Question */}
      {step === 1 && (
        <div className="space-y-5">
          <div className="text-center">
            <h2 className="text-xl font-extrabold text-indigo-950">Which question?</h2>
            <p className="mt-1 text-sm text-zinc-600">
              Pick the {skill === 'LISTENING' ? 'Listening' : 'Reading'} exam series and question number.
            </p>
          </div>

          {/* Exam series rows */}
          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-zinc-500">
              1. Exam Series
            </label>
            <div className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50/60 p-3.5">
              {groupedPapersByYear.sortedYears.map((row) => (
                <div key={row.year} className="flex flex-wrap items-center gap-2">
                  <span className="w-12 text-xs font-extrabold text-zinc-500">{row.year}</span>
                  {row.items.map(({ session: sessLabel, paper }) => {
                    const active = selectedPaperId === paper.id;
                    return (
                      <button
                        key={paper.id}
                        type="button"
                        onClick={() => setSelectedPaperId(paper.id)}
                        className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                          active
                            ? 'border-indigo-900 bg-indigo-900 text-white shadow-xs'
                            : 'border-zinc-300 bg-white text-zinc-800 hover:border-indigo-400 hover:bg-indigo-50/50'
                        }`}
                      >
                        {sessLabel}
                      </button>
                    );
                  })}
                </div>
              ))}
              {groupedPapersByYear.other.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="w-12 text-xs font-extrabold text-zinc-500">Other</span>
                  {groupedPapersByYear.other.map((paper) => {
                    const active = selectedPaperId === paper.id;
                    return (
                      <button
                        key={paper.id}
                        type="button"
                        onClick={() => setSelectedPaperId(paper.id)}
                        className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                          active
                            ? 'border-indigo-900 bg-indigo-900 text-white shadow-xs'
                            : 'border-zinc-300 bg-white text-zinc-800 hover:border-indigo-400'
                        }`}
                      >
                        {paper.series}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Question numbers grid */}
          {selectedPaperId && (
            <div>
              <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-zinc-500">
                2. Question Number
              </label>
              {loadingQuestions ? (
                <div className="flex items-center gap-2 py-4 text-sm text-zinc-600">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-700" /> Loading questions...
                </div>
              ) : (
                <div className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50/60 p-4">
                  {groupedQuestions.map((grp) => (
                    <div key={`${grp.textTitle}-${grp.textName}`}>
                      <div className="mb-1.5 text-xs font-bold text-indigo-950">
                        {grp.textTitle}{' '}
                        {grp.textName && (
                          <span className="font-normal text-zinc-500">— {grp.textName}</span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {grp.items.map((q) => {
                          const active = selectedQuestionId === q.id;
                          return (
                            <button
                              key={q.id}
                              type="button"
                              onClick={() => setSelectedQuestionId(q.id)}
                              className={`min-w-[46px] rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                                active
                                  ? 'border-indigo-900 bg-indigo-900 text-white'
                                  : 'border-zinc-300 bg-white text-zinc-800 hover:border-indigo-400'
                              }`}
                            >
                              {q.num}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Question preview card */}
          {selectedQuestion && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-indigo-950">
                  {selectedQuestion.paperSeries}{' '}
                  {selectedQuestion.paperSkill === 'LISTENING' ? 'Listening' : 'Reading'} · Question{' '}
                  {selectedQuestion.num}
                </h3>
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                  {selectedQuestion.marks} {selectedQuestion.marks === 1 ? 'mark' : 'marks'}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-800">
                {formatStem(selectedQuestion.stem)}
              </p>
              {selectedQuestion.options && selectedQuestion.options.length > 0 && (
                <ol className="mt-2.5 space-y-1 text-sm text-zinc-700">
                  {selectedQuestion.options.map(([letter, text]) => (
                    <li key={letter} className="flex gap-2">
                      <span className="w-5 font-bold text-indigo-900">{letter}</span>
                      <span>{text}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          <div className="flex justify-end pt-2">
            <button
              type="button"
              disabled={!selectedQuestion}
              onClick={() => {
                setError(null);
                setStep(2);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-950 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-indigo-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: What do you need? */}
      {step === 2 && selectedQuestion && (
        <div className="mx-auto max-w-2xl space-y-5">
          <div className="text-center">
            <h2 className="text-xl font-extrabold text-indigo-950">What do you need?</h2>
            <p className="mt-1 text-sm text-zinc-600">
              I will not give you the answer. I will show you the evidence and help you find it.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {CONCERN_ORDER.map((cKey) => {
              const item = CO_TEACHER_RL_CONCERNS[cKey];
              return (
                <button
                  key={cKey}
                  type="button"
                  onClick={() => {
                    setConcern(cKey);
                    setError(null);
                    setStep(3);
                  }}
                  className="flex flex-col items-start gap-1 rounded-xl border-2 border-zinc-200 bg-white p-3.5 text-left transition hover:-translate-y-0.5 hover:border-indigo-900 hover:bg-indigo-50/30"
                >
                  <span className="text-xl">{CONCERN_ICONS[cKey]}</span>
                  <span className="text-sm font-bold text-indigo-950">{item.title}</span>
                  <span className="text-xs text-zinc-500">{item.subtitle}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-600 hover:text-indigo-900"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: Answer / Word / Optional Note */}
      {step === 3 && selectedQuestion && concernMeta && (
        <div className="mx-auto max-w-xl space-y-4">
          <div className="text-center">
            <h2 className="text-xl font-extrabold text-indigo-950">{concernMeta.step3Title}</h2>
            <p className="mt-1 text-xs font-medium text-zinc-500">
              {selectedQuestion.paperSeries}{' '}
              {selectedQuestion.paperSkill === 'LISTENING' ? 'Listening' : 'Reading'} · Q
              {selectedQuestion.num} ({selectedQuestion.marks}{' '}
              {selectedQuestion.marks === 1 ? 'mark' : 'marks'})
            </p>
          </div>

          {concernMeta.showAnswerBlock && (
            <div className="space-y-4 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-700">
                  What did you write?
                </label>
                {selectedQuestion.type === 'MCQ' && selectedQuestion.options ? (
                  <div className="flex flex-wrap gap-2">
                    {selectedQuestion.options.map(([letter]) => (
                      <button
                        key={letter}
                        type="button"
                        onClick={() => setMcqAnswer(letter)}
                        className={`rounded-full border-2 px-4 py-1.5 text-sm font-bold transition ${
                          mcqAnswer === letter
                            ? 'border-indigo-900 bg-indigo-900 text-white'
                            : 'border-zinc-300 bg-white text-zinc-800 hover:border-indigo-400'
                        }`}
                      >
                        {letter}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setMcqAnswer('(left blank)')}
                      className={`rounded-full border-2 px-4 py-1.5 text-sm font-bold transition ${
                        mcqAnswer === '(left blank)'
                          ? 'border-indigo-900 bg-indigo-900 text-white'
                          : 'border-zinc-300 bg-white text-zinc-800 hover:border-indigo-400'
                      }`}
                    >
                      Blank
                    </button>
                  </div>
                ) : selectedQuestion.type === 'PICK' && selectedQuestion.options ? (
                  <div className="space-y-2">
                    {pickAnswers.map((val, idx) => (
                      <select
                        key={idx}
                        value={val}
                        onChange={(e) => {
                          const next = [...pickAnswers];
                          next[idx] = e.target.value;
                          setPickAnswers(next);
                        }}
                        className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">Letter {idx + 1}</option>
                        {selectedQuestion.options!.map(([letter]) => (
                          <option key={letter} value={letter}>
                            {letter}
                          </option>
                        ))}
                      </select>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selectedQuestion.boxes > 1 &&
                      selectedQuestion.boxLabels &&
                      selectedQuestion.boxLabels.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedQuestion.boxLabels.map((lbl, idx) => (
                            <span
                              key={idx}
                              className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-900"
                            >
                              Line {idx + 1}: {lbl}
                            </span>
                          ))}
                        </div>
                      )}
                    <textarea
                      rows={selectedQuestion.boxes > 1 ? Math.min(selectedQuestion.boxes + 1, 5) : 3}
                      value={writtenAnswer}
                      onChange={(e) => setWrittenAnswer(e.target.value)}
                      placeholder={
                        selectedQuestion.boxes > 1
                          ? 'Write each of your answers on a new line, exactly as you wrote them.'
                          : 'Copy your answer exactly as you wrote it.'
                      }
                      className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm focus:border-indigo-700 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-700">Your mark</label>
                <div className="flex flex-wrap gap-2">
                  {Array.from({ length: selectedQuestion.marks + 1 }, (_, i) => String(i)).map(
                    (mVal) => (
                      <button
                        key={mVal}
                        type="button"
                        onClick={() => setMark(mVal)}
                        className={`rounded-full border-2 px-3.5 py-1.5 text-xs font-bold transition ${
                          mark === mVal
                            ? 'border-indigo-900 bg-indigo-900 text-white'
                            : 'border-zinc-300 bg-white text-zinc-800 hover:border-indigo-400'
                        }`}
                      >
                        {mVal} / {selectedQuestion.marks}
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() => setMark('not marked')}
                    className={`rounded-full border-2 px-3.5 py-1.5 text-xs font-bold transition ${
                      mark === 'not marked'
                        ? 'border-indigo-900 bg-indigo-900 text-white'
                        : 'border-zinc-300 bg-white text-zinc-800 hover:border-indigo-400'
                    }`}
                  >
                    Not marked
                  </button>
                </div>
              </div>
            </div>
          )}

          {concern === 'word' && (
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-700">Which word?</label>
              <input
                type="text"
                value={targetWord}
                onChange={(e) => setTargetWord(e.target.value)}
                placeholder="e.g. sluggish"
                className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm focus:border-indigo-700 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-700">
              Anything to add? <span className="font-normal text-zinc-400">(optional)</span>
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                concern === 'other' ? 'Write your question here.' : 'Write it in your own words.'
              }
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm focus:border-indigo-700 focus:outline-none"
            />
          </div>

          <button
            type="button"
            disabled={starting}
            onClick={() => void handleStart()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-950 to-violet-950 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:opacity-95 disabled:opacity-60"
          >
            {starting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Starting with Co-Teacher...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" /> Start with my CO-TEACHER
              </>
            )}
          </button>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-600 hover:text-indigo-900"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
