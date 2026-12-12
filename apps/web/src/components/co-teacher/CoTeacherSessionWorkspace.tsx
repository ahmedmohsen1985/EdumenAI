'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { CoTeacherSessionDetailView, CoTeacherTranscribeResult } from '@edumenai/shared';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2
} from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import {
  finishCoTeacherSessionApi,
  getCoTeacherPdfUrl,
  sendCoTeacherMessageApi,
  transcribeCoTeacherPagesApi
} from '../../lib/co-teacher-api';
import { CoTeacherConfirmModal } from './CoTeacherConfirmModal';
import {
  CoTeacherMessageFormatter,
  HandwritingMirrorView
} from './CoTeacherMessageFormatter';
import { CoTeacherRLSessionWorkspace } from './CoTeacherRLSessionWorkspace';

interface Props {
  initialSession: CoTeacherSessionDetailView;
}

export function CoTeacherSessionWorkspace({ initialSession }: Props): React.ReactElement {
  if (initialSession.sessionMode === 'RL_QUESTION' || !initialSession.task) {
    return <CoTeacherRLSessionWorkspace initialSession={initialSession} />;
  }
  return <CoTeacherWritingSessionWorkspace initialSession={initialSession} />;
}

function mergeSessionPreservingStimulus(
  prev: CoTeacherSessionDetailView,
  next: CoTeacherSessionDetailView
): CoTeacherSessionDetailView {
  if (
    next.task &&
    next.task.stimulusImageDataUrl === undefined &&
    prev.task?.stimulusImageDataUrl
  ) {
    return {
      ...next,
      task: {
        ...next.task,
        stimulusImageDataUrl: prev.task.stimulusImageDataUrl
      }
    };
  }
  return next;
}

function CoTeacherWritingSessionWorkspace({ initialSession }: Props): React.ReactElement {
  const { user, enforceCredits, refreshAuth } = useAuth();
  const [session, setSession] = useState<CoTeacherSessionDetailView>(initialSession);
  const outOfCredits =
    user?.role !== 'ADMIN' &&
    !session.isPreview &&
    enforceCredits &&
    (user?.creditBalance ?? 0) <= 0;
  const [inputText, setInputText] = useState('');
  const [busy, setBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [notice, setNotice] = useState<string | null>(
    initialSession.resumed ? 'Welcome back! Your session was picked up where you left off.' : null
  );

  // Handwriting scan state
  const [scanFiles, setScanFiles] = useState<File[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<CoTeacherTranscribeResult | null>(null);
  const [scanEditableText, setScanEditableText] = useState('');
  const [confirmModal, setConfirmModal] = useState<
    | { kind: 'ocr-brackets'; count: number; samples: string[] }
    | { kind: 'finish-session' }
    | null
  >(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sendInFlightRef = useRef<boolean>(false);
  const transcribeInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session.messages.length, busy, finishing]);

  const wordCount = inputText.trim() ? inputText.trim().split(/\s+/).length : 0;
  const isActive = session.status === 'ACTIVE';

  const handleSend = async (
    textOverride?: string,
    origin: 'TYPED' | 'HANDWRITING_SCAN' = 'TYPED',
    rawTranscription?: string | null,
    pageType?: string | null
  ): Promise<boolean> => {
    const content = (textOverride ?? inputText).trim();
    if (!content || sendInFlightRef.current || busy || finishing || !isActive) return false;

    sendInFlightRef.current = true;
    setBusy(true);
    setNotice(null);
    if (!textOverride) setInputText('');

    // Optimistic user bubble
    const tempId = `temp-${Date.now()}`;
    setSession((prev) => ({
      ...prev,
      messages: [
        ...prev.messages,
        {
          id: tempId,
          role: 'user',
          origin,
          content,
          rawTranscription: rawTranscription ?? null,
          pageType: pageType ?? null,
          createdAt: new Date().toISOString()
        }
      ]
    }));

    try {
      const res = await sendCoTeacherMessageApi(session.id, {
        content,
        origin,
        rawTranscription: rawTranscription ?? null,
        pageType: pageType ?? null
      });
      setSession((prev) => mergeSessionPreservingStimulus(prev, res.session));
      refreshAuth().catch(() => undefined);
      return true;
    } catch (err) {
      // Revert optimistic bubble
      setSession((prev) => ({
        ...prev,
        messages: prev.messages.filter((m) => m.id !== tempId)
      }));
      if (!textOverride) setInputText(content);
      setNotice(err instanceof Error ? err.message : 'Message could not be sent. Please try again.');
      return false;
    } finally {
      sendInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleScanFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;
    picked.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    );
    const hasPdf = picked.some((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (hasPdf) {
      const pdf = picked.find((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name))!;
      setScanFiles([pdf]);
    } else {
      setScanFiles((prev) => [...prev, ...picked].slice(0, 8));
    }
    setScanResult(null);
    setNotice(null);
  };

  const handleRunTranscribe = async () => {
    if (scanFiles.length === 0 || transcribeInFlightRef.current || scanning || busy) return;
    transcribeInFlightRef.current = true;
    setScanning(true);
    setNotice(null);
    try {
      const res = await transcribeCoTeacherPagesApi(session.id, scanFiles);
      if (res.rejectedReason) {
        setNotice(res.rejectedReason);
        setScanFiles([]);
        setScanResult(null);
      } else {
        setScanResult(res);
        setScanEditableText(res.cleanText);
        refreshAuth().catch(() => undefined);
      }
    } catch (err) {
      setNotice(
        err instanceof Error
          ? err.message
          : 'Could not read handwriting from those pages. Try again in better light.'
      );
    } finally {
      transcribeInFlightRef.current = false;
      setScanning(false);
    }
  };

  const executeSendScannedText = async () => {
    const clean = scanEditableText.trim();
    if (!clean) return;
    const raw = scanResult?.markedText ?? null;
    const pageType = scanResult?.pageType ?? null;
    const sent = await handleSend(clean, 'HANDWRITING_SCAN', raw, pageType);
    if (sent) {
      setScanFiles([]);
      setScanResult(null);
      setScanEditableText('');
    }
  };

  const handleSendScannedText = async () => {
    const clean = scanEditableText.trim();
    if (!clean) return;
    const leftoverBrackets = clean.match(/\[[^[\]]{1,60}\]/g) || [];
    if (leftoverBrackets.length > 0) {
      setConfirmModal({
        kind: 'ocr-brackets',
        count: leftoverBrackets.length,
        samples: leftoverBrackets.slice(0, 3)
      });
      return;
    }
    await executeSendScannedText();
  };

  const executeFinish = async () => {
    if (busy || finishing || !isActive) return;
    setFinishing(true);
    setNotice(null);
    try {
      const updated = await finishCoTeacherSessionApi(session.id);
      setSession((prev) => mergeSessionPreservingStimulus(prev, updated));
      refreshAuth().catch(() => undefined);
      setNotice('Session complete! Your writing summary is ready below and available as a PDF.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not generate summary. Please try again.');
    } finally {
      setFinishing(false);
    }
  };

  const handleFinish = () => {
    if (busy || finishing || !isActive) return;
    setConfirmModal({ kind: 'finish-session' });
  };

  if (!session.task) {
    return <CoTeacherRLSessionWorkspace initialSession={session} />;
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      {/* Top Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link
          href={
            session.isPreview
              ? user?.role === 'ADMIN'
                ? '/admin/co-teacher'
                : '/instructor/co-teacher'
              : '/co-teacher'
          }
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-600 hover:text-zinc-950"
        >
          <ArrowLeft className="h-4 w-4" />
          {session.isPreview
            ? user?.role === 'ADMIN'
              ? 'Back to Admin Co-Teacher'
              : 'Back to Instructor Co-Teacher'
            : 'Back to Co-Teacher Hub'}
        </Link>
        <div className="flex items-center gap-2">
          {session.isPreview && (
            <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">
              {user?.role === 'ADMIN'
                ? 'Admin Preview (not saved to student reports)'
                : 'Teacher Preview (not saved to student reports)'}
            </span>
          )}
          <span className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-bold text-zinc-900">
            {session.exerciseLabel}
          </span>
        </div>
      </div>

      {/* Main Shell */}
      <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
        {/* Header */}
        <div className="border-b border-brand-gold/30 bg-brand-navy px-4 py-4 text-white sm:px-6 sm:py-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-brand-goldLight" />
                <h1 className="text-lg font-bold tracking-tight">EdumenAI CO-TEACHER</h1>
              </div>
              <p className="mt-0.5 text-xs text-zinc-300">
                One-to-one AI Study &amp; Writing Coach
                {session.task.marks ? ` · ${session.task.marks} marks` : ''}
                {session.task.wordsRange ? ` · ${session.task.wordsRange}` : ''}
                {session.creditsCharged > 0 ? ` · ${session.creditsCharged} credits used` : ''}
              </p>
            </div>
            {(session.status === 'COMPLETED' || session.studentSummary) && (
              <a
                href={getCoTeacherPdfUrl(session.id, 'student')}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur transition hover:bg-white/25"
              >
                <Download className="h-4 w-4" />
                Download Summary PDF
              </a>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-6">
          {/* Task Card */}
          <div className="mb-5 rounded-xl border border-zinc-200 bg-zinc-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-zinc-950">{session.task.title}</h2>
              {session.task.marks && (
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                  {session.task.marks} marks
                </span>
              )}
            </div>
            {session.task.rubric && (
              <p className="mt-2 text-sm text-zinc-700">{session.task.rubric}</p>
            )}
            {session.task.questionText && (
              <p className="mt-2 text-sm font-medium text-zinc-800">{session.task.questionText}</p>
            )}
            {session.task.introLine && (
              <p className="mt-2 text-xs font-semibold text-zinc-600">{session.task.introLine}</p>
            )}
            {session.task.bullets.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-zinc-700">
                {session.task.bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            )}
            {session.task.stimulusImageDataUrl && (
              <div className="mt-3 overflow-hidden rounded-xl border border-zinc-200 bg-white p-2 text-center">
                {session.task.stimulusImageDataUrl.startsWith('data:application/pdf') ? (
                  <a
                    href={session.task.stimulusImageDataUrl}
                    download="question-material.pdf"
                    className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-100"
                  >
                    <FileText className="h-4 w-4" /> Download attached task PDF
                  </a>
                ) : (
                  <img
                    src={session.task.stimulusImageDataUrl}
                    alt={session.task.stimulusKind === 'PHOTO' ? 'Exercise 1 photograph' : 'Question screenshot'}
                    className="mx-auto max-h-72 rounded-lg object-contain"
                  />
                )}
              </div>
            )}
            {session.task.wordTarget && (
              <span className="mt-3 inline-block rounded-full bg-amber-100 px-3 py-0.5 text-xs font-semibold text-amber-900">
                {session.task.wordTarget}
              </span>
            )}
          </div>

          {/* Chat Thread */}
          <div className="mb-5 max-h-[520px] space-y-3 overflow-y-auto rounded-xl border border-zinc-200 bg-zinc-50/60 p-3 sm:p-4">
            {session.messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`min-w-0 max-w-[92%] break-words rounded-2xl px-4 py-3 shadow-xs sm:max-w-[88%] ${
                      isUser
                        ? 'rounded-br-sm bg-brand-navy text-white'
                        : 'rounded-bl-sm border border-zinc-200 bg-white text-zinc-800'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-3 text-[11px] opacity-70">
                      <span className="font-semibold">
                        {isUser ? session.studentName : 'EdumenAI Co-Teacher'}
                      </span>
                      {msg.origin === 'HANDWRITING_SCAN' && (
                        <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px]">
                          Handwritten Scan
                        </span>
                      )}
                    </div>
                    {isUser ? (
                      <p className="whitespace-pre-wrap text-sm leading-relaxed">{msg.content}</p>
                    ) : (
                      <CoTeacherMessageFormatter text={msg.content} />
                    )}
                  </div>
                </div>
              );
            })}
            {(busy || finishing) && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl border border-zinc-200 bg-white px-4 py-2.5 text-xs font-medium text-zinc-600 shadow-xs">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-700" />
                  {finishing
                    ? 'Preparing your writing summary and PDF...'
                    : 'EdumenAI Co-Teacher is reading your writing...'}
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Status Banner if Closed */}
          {session.status === 'TERMINATED_CONDUCT' && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-bold">Session closed</p>
                <p className="text-xs">
                  This session was ended due to conduct rules and your teacher has been notified.
                </p>
              </div>
            </div>
          )}

          {session.status === 'COMPLETED' && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-900">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                <span className="font-semibold">Session complete — your summary is saved!</span>
              </div>
              <a
                href={getCoTeacherPdfUrl(session.id, 'student')}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <Download className="h-3.5 w-3.5" />
                Download PDF
              </a>
            </div>
          )}

          {notice && (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
              {notice}
            </div>
          )}

          {/* Composer + Handwriting Upload */}
          {isActive && (
            <div className="space-y-3">
              {outOfCredits && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
                  Your credit balance is 0. Top up credits or contact your instructor to continue
                  chatting with EdumenAI Co-Teacher.
                </div>
              )}
              <div className="flex flex-col gap-2 sm:flex-row">
                <textarea
                  rows={3}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  disabled={busy || finishing || !session.canSendMessage || outOfCredits}
                  placeholder={
                    outOfCredits
                      ? 'Credit balance is 0.'
                      : session.canSendMessage
                        ? 'Type your reply or paste your draft here... (Enter to send, Shift+Enter for new line)'
                        : 'This session is closed.'
                  }
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  className="flex-1 rounded-xl border-2 border-zinc-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-brand-gold disabled:bg-zinc-100"
                />
                <button
                  type="button"
                  disabled={busy || finishing || !inputText.trim() || !session.canSendMessage || outOfCredits}
                  onClick={() => handleSend()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-brand-gold/25 bg-brand-navy px-5 py-3 text-sm font-semibold text-white transition hover:bg-brand-navyHover disabled:opacity-50 sm:w-auto sm:self-end"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  Send
                </button>
              </div>

              {/* Handwriting Upload Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  {session.task.enableHandwritingOcr && (
                    <>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*,application/pdf"
                        multiple
                        onChange={handleScanFilesSelected}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={busy || finishing || scanning || !session.canSendMessage || outOfCredits}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-900/20 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-100 disabled:opacity-50"
                      >
                        <Camera className="h-4 w-4" />
                        Upload handwritten answer (photos or PDF)
                      </button>
                    </>
                  )}
                  <span className="text-xs text-zinc-500">
                    {wordCount} {wordCount === 1 ? 'word' : 'words'} in reply
                  </span>
                  {user && user.role !== 'ADMIN' && (
                    <span className="text-xs font-medium text-zinc-600">
                      · Credits: <strong>{user.creditBalance}</strong>
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={busy || finishing || session.studentMessageCount < 1}
                  onClick={handleFinish}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-50 sm:w-auto"
                >
                  {finishing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  Finish &amp; get my summary
                </button>
              </div>

              {/* Queued Pages for Transcription */}
              {scanFiles.length > 0 && !scanResult && (
                <div className="rounded-xl border-2 border-amber-300 bg-amber-50/70 p-4">
                  <h4 className="text-sm font-bold text-amber-900">
                    Queued handwritten pages ({scanFiles.length})
                  </h4>
                  <p className="mt-0.5 text-xs text-amber-800">
                    Pages are transcribed in order as one continuous piece, verbatim with your exact
                    spelling and punctuation.
                  </p>
                  <div className="mt-2.5 space-y-1.5">
                    {scanFiles.map((f, idx) => (
                      <div
                        key={`${f.name}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs"
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2 font-medium text-zinc-700">
                          <span className="shrink-0 rounded bg-brand-navy px-1.5 py-0.5 text-[11px] font-bold text-white">
                            {idx + 1}
                          </span>
                          <FileText className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                          <span className="truncate">{f.name}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setScanFiles(scanFiles.filter((_, i) => i !== idx))}
                          className="text-red-600 hover:text-red-800"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={scanning}
                      onClick={handleRunTranscribe}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-navy px-4 py-2 text-xs font-semibold text-white hover:bg-brand-navyHover disabled:opacity-50"
                    >
                      {scanning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Type out my answer ({scanFiles.length}{' '}
                      {scanFiles.length === 1 ? 'page' : 'pages'})
                    </button>
                    <button
                      type="button"
                      disabled={scanning}
                      onClick={() => setScanFiles([])}
                      className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Mirror View + Editable Checked Transcription */}
              {scanResult && (
                <div className="space-y-3 rounded-xl border-2 border-amber-400 bg-amber-50/70 p-4">
                  <HandwritingMirrorView
                    markedText={scanResult.markedText}
                    doubtCount={scanResult.doubtCount}
                  />
                  <div>
                    <h4 className="text-sm font-bold text-amber-950">
                      Check this against your paper before sending
                    </h4>
                    <p className="mt-0.5 text-xs text-amber-900">
                      Crossed-out words were removed and insertions were added. Fix only words that
                      were misread — <strong>do not tidy up your own spelling or punctuation</strong>
                      .
                    </p>
                    <textarea
                      rows={6}
                      value={scanEditableText}
                      onChange={(e) => setScanEditableText(e.target.value)}
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="off"
                      className="mt-2 w-full rounded-xl border border-amber-300 bg-white p-3 text-sm leading-relaxed outline-none focus:border-brand-gold"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy || !scanEditableText.trim()}
                      onClick={handleSendScannedText}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-navy px-4 py-2 text-xs font-semibold text-white hover:bg-brand-navyHover disabled:opacity-50"
                    >
                      This matches my paper, send it
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setScanResult(null);
                        setScanFiles([]);
                        setScanEditableText('');
                      }}
                      className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <CoTeacherConfirmModal
        open={confirmModal !== null}
        title={
          confirmModal?.kind === 'ocr-brackets'
            ? 'Unclear bracketed marks detected'
            : 'Finish session & generate summary?'
        }
        description={
          confirmModal?.kind === 'ocr-brackets' ? (
            <span>
              There{' '}
              {confirmModal.count === 1
                ? 'is 1 unclear bracketed mark'
                : `are ${confirmModal.count} unclear bracketed marks`}{' '}
              (<code className="rounded bg-zinc-100 px-1 py-0.5 text-xs">{confirmModal.samples.join(', ')}</code>) in your edited text. Send it to Co-Teacher anyway?
            </span>
          ) : (
            'This will close your active writing chat, generate your feedback summary, and prepare your downloadable PDF report.'
          )
        }
        confirmLabel={
          confirmModal?.kind === 'ocr-brackets' ? 'Send to Co-Teacher' : 'Finish & get summary'
        }
        cancelLabel={confirmModal?.kind === 'ocr-brackets' ? 'Go back & edit' : 'Keep writing'}
        tone={confirmModal?.kind === 'ocr-brackets' ? 'amber' : 'indigo'}
        busy={finishing}
        onCancel={() => {
          if (!finishing) setConfirmModal(null);
        }}
        onConfirm={() => {
          if (confirmModal?.kind === 'ocr-brackets') {
            setConfirmModal(null);
            void executeSendScannedText();
          } else if (confirmModal?.kind === 'finish-session') {
            void executeFinish().finally(() => setConfirmModal(null));
          }
        }}
      />
    </div>
  );
}
