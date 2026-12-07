'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { CoTeacherSessionDetailView } from '@edumenai/shared';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Coins,
  Copy,
  Download,
  Headphones,
  Loader2,
  PlusCircle,
  Send
} from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import {
  finishCoTeacherSessionApi,
  getCoTeacherPdfUrl,
  sendCoTeacherMessageApi
} from '../../lib/co-teacher-api';
import { CoTeacherListeningAudioBox } from './CoTeacherListeningAudioBox';

interface Props {
  initialSession: CoTeacherSessionDetailView;
}

function tokenizeWords(t: string): string[] {
  return (
    String(t || '')
      .toLowerCase()
      .replace(/[\u2019\u2018']/g, "'")
      .match(/[a-z']+/g) || []
  );
}

function renderInlineFormatting(text: string): React.ReactNode {
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={i} className="font-bold">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      return (
        <em key={i} className="italic">
          {tok.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function EvidenceFormattedText({
  text,
  passageWordsString
}: {
  text: string;
  passageWordsString: string;
}): React.ReactElement {
  const quoteRegex = /(?:"|“)([^"“”\n]{12,320})(?:"|”)/g;
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = quoteRegex.exec(text)) !== null) {
    const full = match[0];
    const inner = match[1];
    const start = match.index;

    if (start > lastIdx) {
      parts.push(
        <React.Fragment key={`t-${lastIdx}`}>
          {renderInlineFormatting(text.slice(lastIdx, start))}
        </React.Fragment>
      );
    }

    const segs = inner
      .split(/\.\.\.|…/)
      .map((s) => tokenizeWords(s).join(' '))
      .filter(Boolean);
    const isRealEvidence =
      passageWordsString.length > 2 &&
      segs.length > 0 &&
      segs.every((seg) => passageWordsString.includes(` ${seg} `));

    if (isRealEvidence) {
      parts.push(
        <q
          key={`q-${start}`}
          className="my-1.5 block rounded-r-lg border-l-[3px] border-amber-500 bg-amber-50 px-3 py-1.5 font-serif italic text-amber-950"
        >
          {inner}
        </q>
      );
    } else {
      parts.push(
        <React.Fragment key={`raw-${start}`}>{renderInlineFormatting(full)}</React.Fragment>
      );
    }

    lastIdx = start + full.length;
  }

  if (lastIdx < text.length) {
    parts.push(
      <React.Fragment key={`t-end`}>
        {renderInlineFormatting(text.slice(lastIdx))}
      </React.Fragment>
    );
  }

  return <div className="whitespace-pre-wrap break-words leading-relaxed">{parts}</div>;
}

export function CoTeacherRLSessionWorkspace({ initialSession }: Props): React.ReactElement {
  const router = useRouter();
  const { user, enforceCredits, refreshAuth } = useAuth();
  const [session, setSession] = useState<CoTeacherSessionDetailView>(initialSession);
  const [inputText, setInputText] = useState('');
  const [busy, setBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(
    initialSession.resumed ? 'Welcome back! Your tutoring session was picked up where you left off.' : null
  );

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session.messages.length, busy, finishing]);

  const outOfCredits =
    user?.role !== 'ADMIN' &&
    !session.isPreview &&
    enforceCredits &&
    (user?.creditBalance ?? 0) <= 0;

  const q = session.rlQuestion;
  const isListening = session.rlSkill === 'LISTENING';
  const isActive = session.status === 'ACTIVE';
  const studentFirst = session.studentName.trim().split(/\s+/)[0] || 'You';
  const isStaff = user?.role === 'ADMIN' || user?.role === 'INSTRUCTOR';

  const passageWordsString = useMemo(() => {
    if (!q || !q.paras || q.paras.length === 0) return '';
    const joined = q.paras.map(([, body]) => body).join(' ');
    return ` ${tokenizeWords(joined).join(' ')} `;
  }, [q]);

  const handleSend = async () => {
    const content = inputText.trim();
    if (!content || busy || finishing || !isActive || outOfCredits) return;

    setBusy(true);
    setNotice(null);
    setInputText('');

    const tempId = `temp-${Date.now()}`;
    setSession((prev) => ({
      ...prev,
      messages: [
        ...prev.messages,
        {
          id: tempId,
          role: 'user',
          origin: 'TYPED',
          content,
          rawTranscription: null,
          pageType: null,
          createdAt: new Date().toISOString()
        }
      ]
    }));

    try {
      const result = await sendCoTeacherMessageApi(session.id, { content });
      setSession(result.session);
      void refreshAuth();
    } catch (err) {
      setSession((prev) => ({
        ...prev,
        messages: prev.messages.filter((m) => m.id !== tempId)
      }));
      setInputText(content);
      setNotice(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setBusy(false);
    }
  };

  const handleFinish = async () => {
    if (finishing || busy || !isActive) return;
    setFinishing(true);
    setNotice(null);
    try {
      const updated = await finishCoTeacherSessionApi(session.id);
      setSession(updated);
      void refreshAuth();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not finish session.');
    } finally {
      setFinishing(false);
    }
  };

  const handleCopy = async () => {
    const head = `EdumenAI CO-TEACHER · ${session.rlSeries || ''} ${isListening ? 'Listening' : 'Reading'} · Question ${session.rlQuestionNum || ''}\n\n`;
    const body = session.messages
      .map((m) => `${m.role === 'user' ? studentFirst : 'CO-TEACHER'}: ${m.content}`)
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(head + body);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice('Could not copy conversation.');
    }
  };

  const outcomeBadge = useMemo(() => {
    const o = session.rlOutcome;
    if (o === 'reached') return { label: '✅ Reached the answer', cls: 'bg-emerald-100 text-emerald-800' };
    if (o === 'partly') return { label: '🟡 Partly there', cls: 'bg-amber-100 text-amber-800' };
    if (o === 'stuck') return { label: '🔴 Still stuck', cls: 'bg-rose-100 text-rose-800' };
    return null;
  }, [session.rlOutcome]);

  const backHref = `/co-teacher?skill=${isListening ? 'listening' : 'reading'}`;

  const handleNewQuestion = async () => {
    if (busy || finishing) return;
    if (isActive && session.studentMessageCount >= 1) {
      setFinishing(true);
      try {
        await finishCoTeacherSessionApi(session.id);
        void refreshAuth();
      } catch {
        // Navigate cleanly even if background save fails
      } finally {
        setFinishing(false);
      }
    }
    router.push(backHref);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 px-4 py-6 sm:px-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-zinc-950 px-5 py-4 text-white shadow-sm">
        <div className="flex items-center gap-3">
          <Link
            href={backHref}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-white transition hover:bg-white/20"
            title="Back to Co-Teacher"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
              {isListening ? (
                <Headphones className="h-3.5 w-3.5" />
              ) : (
                <BookOpen className="h-3.5 w-3.5" />
              )}
              <span>
                {session.rlSeries} {isListening ? 'Listening' : 'Reading'} · Question{' '}
                {session.rlQuestionNum}
              </span>
            </div>
            <h1 className="text-base font-extrabold tracking-tight sm:text-lg">
              EdumenAI CO-TEACHER
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isActive && (
            <a
              href={getCoTeacherPdfUrl(session.id, 'student')}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/25"
            >
              <Download className="h-3.5 w-3.5" /> PDF
            </a>
          )}
          {user && user.role !== 'ADMIN' && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-3 py-1 text-xs font-bold text-amber-100">
              <Coins className="h-3.5 w-3.5" /> {user.creditBalance}
            </span>
          )}
        </div>
      </div>

      {/* Listening Recording Player + Task Extract Buttons */}
      {isListening && session.rlPaperHasAudio && session.rlPaperId && (
        <CoTeacherListeningAudioBox
          paperId={session.rlPaperId}
          audioCues={session.rlAudioCues || []}
          audioNote={session.rlAudioNote}
          activeQuestionNum={session.rlQuestionNum}
        />
      )}

      {/* Collapsible Question & Passage Card */}
      {q && (
        <details className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs">
          <summary className="cursor-pointer text-sm font-bold text-indigo-950">
            See the question &amp; {isListening ? 'transcript' : 'passage'} ({q.marks}{' '}
            {q.marks === 1 ? 'mark' : 'marks'})
          </summary>
          <div className="mt-3 space-y-3 border-t border-zinc-100 pt-3">
            <p className="whitespace-pre-wrap text-sm text-zinc-800">
              {q.stem.replace(/\[Gap(?:\s+\d+)?\]/g, '_______')}
            </p>
            {q.options && q.options.length > 0 && (
              <ol className="space-y-1 text-sm text-zinc-700">
                {q.options.map(([letter, text]) => (
                  <li key={letter} className="flex gap-2">
                    <span className="w-5 font-bold text-indigo-900">{letter}</span>
                    <span>{text}</span>
                  </li>
                ))}
              </ol>
            )}

            {q.paras.length > 0 ? (
              <details className="rounded-xl border border-zinc-200 bg-zinc-50/70">
                <summary className="cursor-pointer px-3.5 py-2 text-xs font-bold text-indigo-900">
                  {isListening
                    ? `Transcript of ${q.textTitle} (${q.textName})`
                    : `${q.textTitle}: ${q.textName}`}
                </summary>
                <div className="max-h-72 space-y-2 overflow-y-auto px-4 pb-4 pt-1 font-serif text-sm leading-relaxed text-zinc-800">
                  {q.paras.map(([pNum, body], idx) => (
                    <p key={idx} className={pNum ? '' : 'font-bold text-indigo-950'}>
                      {pNum && (
                        <span className="mr-2 inline-block min-w-[26px] font-sans text-xs font-bold text-amber-700">
                          {isListening ? `Ex ${pNum}` : pNum}
                        </span>
                      )}
                      {body}
                    </p>
                  ))}
                </div>
              </details>
            ) : (
              isListening && (
                <p className="text-xs italic text-zinc-500">
                  The transcript stays hidden until you have answered. Listen to the recording again
                  first.
                </p>
              )
            )}
          </div>
        </details>
      )}

      {notice && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
          {notice}
        </div>
      )}

      {/* Chat Stream */}
      <div className="h-[54vh] min-h-[340px] space-y-3 overflow-y-auto rounded-2xl border border-zinc-200 bg-zinc-50/60 p-4">
        {session.messages.map((m) => {
          const isCoach = m.role === 'assistant';
          return (
            <div key={m.id} className={`flex ${isCoach ? 'justify-start' : 'justify-end'}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm shadow-2xs ${
                  isCoach
                    ? 'rounded-tl-sm border border-indigo-100 bg-white text-zinc-800'
                    : 'rounded-tr-sm bg-indigo-900 text-white'
                }`}
              >
                <div
                  className={`mb-1 text-[10px] font-extrabold uppercase tracking-wider ${
                    isCoach ? 'text-indigo-700' : 'text-indigo-200'
                  }`}
                >
                  {isCoach ? 'CO-TEACHER' : studentFirst}
                </div>
                {isCoach ? (
                  <EvidenceFormattedText
                    text={m.content}
                    passageWordsString={passageWordsString}
                  />
                ) : (
                  <div className="whitespace-pre-wrap break-words leading-relaxed">{m.content}</div>
                )}
              </div>
            </div>
          );
        })}

        {(busy || finishing) && (
          <div className="flex items-center gap-2 text-xs italic text-zinc-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-700" />
            {finishing ? 'Saving your session summary...' : 'Your CO-TEACHER is thinking...'}
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Composer */}
      {isActive && (
        <div className="flex items-end gap-2.5">
          <textarea
            rows={2}
            value={inputText}
            disabled={busy || finishing || outOfCredits}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              outOfCredits
                ? 'Insufficient credits to continue.'
                : 'Type your answer here... (Enter to send, Shift+Enter for new line)'
            }
            className="flex-1 resize-none rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm focus:border-zinc-900 focus:outline-none disabled:bg-zinc-100"
          />
          <button
            type="button"
            disabled={!inputText.trim() || busy || finishing || outOfCredits}
            onClick={() => void handleSend()}
            className="glass-btn-primary inline-flex h-11 items-center gap-1.5 rounded-xl px-5 text-sm font-bold disabled:opacity-40"
          >
            <Send className="h-4 w-4" /> Send
          </button>
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        {isActive && (
          <button
            type="button"
            disabled={finishing || busy}
            onClick={() => void handleFinish()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" /> I&apos;m done
          </button>
        )}
        <button
          type="button"
          disabled={finishing || busy}
          onClick={() => void handleNewQuestion()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-900 bg-white px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-zinc-50 disabled:opacity-50"
        >
          <PlusCircle className="h-4 w-4" /> New question
        </button>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-4 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-50"
        >
          <Copy className="h-3.5 w-3.5" /> {copied ? 'Copied!' : 'Copy chat'}
        </button>
      </div>

      {/* End Summary Card */}
      {!isActive && (
        <div className="space-y-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-extrabold">Session Saved</span>
            {outcomeBadge && (
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${outcomeBadge.cls}`}>
                {outcomeBadge.label}
              </span>
            )}
          </div>
          {session.rlNeedsMarkReview && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>
                Mark review requested: Co-Teacher judged the original answer acceptable and flagged
                it for teacher review.
              </span>
            </div>
          )}
          {session.studentSummary && <p className="text-sm">{session.studentSummary}</p>}
          {isStaff && session.rlReteachNote && (
            <p className="rounded-lg bg-white/80 px-3 py-2 text-xs text-zinc-700">
              <strong>To reteach:</strong> {session.rlReteachNote}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
