'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  HelpCircle,
  Loader2,
  PencilLine,
  Sparkles,
  XCircle
} from 'lucide-react';
import {
  ComprehensionSectionPropsSchema,
  type ComprehensionParagraph,
  type ComprehensionPart,
  type ComprehensionQuestion,
  type InteractiveQuestionState,
  type TemplateBlock
} from '@edumenai/shared';
import type { BlockDefinition, BlockRuntimeContext } from '../types.js';

interface ExplainHighlight {
  num: string;
  hl: string;
}

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  apos: "'",
  nbsp: '\u00A0',
  rsquo: '\u2019',
  lsquo: '\u2018',
  rdquo: '\u201D',
  ldquo: '\u201C',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026'
};

function decodeHtmlEntities(input: string): string {
  return input.replace(/&([a-zA-Z0-9#]+);/g, (full, entity: string) => {
    const key = entity.toLowerCase();
    if (key in ENTITY_MAP) {
      return ENTITY_MAP[key]!;
    }
    if (key.startsWith('#x')) {
      const code = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (key.startsWith('#')) {
      const code = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return full;
  });
}

function renderTextWithHighlights(
  text: string,
  highlights: readonly ExplainHighlight[],
  matchedSet: Set<string>,
  keyPrefix: string
): React.ReactNode {
  const decoded = decodeHtmlEntities(text);
  if (highlights.length === 0) {
    return decoded;
  }

  let nodes: Array<string | React.ReactElement> = [decoded];

  for (const item of highlights) {
    if (!item.hl || matchedSet.has(`${item.num}:${item.hl}`)) continue;
    const nextNodes: Array<string | React.ReactElement> = [];
    let matchedHere = false;

    for (let idx = 0; idx < nodes.length; idx += 1) {
      const part = nodes[idx];
      if (typeof part !== 'string' || matchedHere) {
        nextNodes.push(part!);
        continue;
      }
      const pos = part.indexOf(item.hl);
      if (pos < 0) {
        nextNodes.push(part);
        continue;
      }
      matchedHere = true;
      matchedSet.add(`${item.num}:${item.hl}`);
      const before = part.slice(0, pos);
      const hit = part.slice(pos, pos + item.hl.length);
      const after = part.slice(pos + item.hl.length);
      if (before) nextNodes.push(before);
      nextNodes.push(
        <mark
          key={`${keyPrefix}-hl-${item.num}-${idx}`}
          title={`Inference question ${item.num}`}
          className="rounded bg-amber-200/80 px-1 py-0.5 font-medium text-zinc-950 ring-1 ring-amber-300/80"
        >
          {hit}
          <sup className="ml-0.5 text-[10px] font-bold text-amber-900">Q{item.num}</sup>
        </mark>
      );
      if (after) nextNodes.push(after);
    }

    nodes = nextNodes;
  }

  return nodes.length === 1 && typeof nodes[0] === 'string' ? nodes[0] : nodes;
}

type InlineTagName = 'b' | 'strong' | 'i' | 'em' | 'u' | 'sup' | 'sub' | 'mark';

function renderSafeInlineHtml(
  raw: string,
  highlights: readonly ExplainHighlight[] = []
): React.ReactNode {
  if (!raw) return null;
  const matchedSet = new Set<string>();
  const tokenRegex = /<\/?([a-zA-Z0-9]+)(?:\s[^>]*)?\/?>/g;

  interface StackFrame {
    tag: InlineTagName | 'root' | 'block';
    children: React.ReactNode[];
  }

  const stack: StackFrame[] = [{ tag: 'root', children: [] }];
  let lastIndex = 0;
  let keyCounter = 0;
  let match: RegExpExecArray | null;

  const pushText = (txt: string): void => {
    if (!txt) return;
    const segments = txt.split('\n');
    segments.forEach((seg, idx) => {
      if (idx > 0) {
        stack[stack.length - 1]!.children.push(<br key={`nl-${keyCounter++}`} />);
      }
      if (seg) {
        stack[stack.length - 1]!.children.push(
          <React.Fragment key={`txt-${keyCounter++}`}>
            {renderTextWithHighlights(seg, highlights, matchedSet, `t${keyCounter}`)}
          </React.Fragment>
        );
      }
    });
  };

  while ((match = tokenRegex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      pushText(raw.slice(lastIndex, match.index));
    }

    const fullTag = match[0];
    const tagName = (match[1] ?? '').toLowerCase();
    const isClosing = fullTag.startsWith('</');
    const isSelfClosing = fullTag.endsWith('/>') || tagName === 'br';

    if (tagName === 'br' && !isClosing) {
      stack[stack.length - 1]!.children.push(<br key={`br-${keyCounter++}`} />);
    } else if (
      tagName === 'b' ||
      tagName === 'strong' ||
      tagName === 'i' ||
      tagName === 'em' ||
      tagName === 'u' ||
      tagName === 'sup' ||
      tagName === 'sub' ||
      tagName === 'mark'
    ) {
      if (!isClosing && !isSelfClosing) {
        stack.push({ tag: tagName, children: [] });
      } else if (isClosing && stack.length > 1) {
        const frame = stack.pop()!;
        const key = `el-${keyCounter++}`;
        let element: React.ReactNode;
        switch (frame.tag) {
          case 'b':
          case 'strong':
            element = (
              <strong key={key} className="font-bold text-zinc-950">
                {frame.children}
              </strong>
            );
            break;
          case 'i':
          case 'em':
            element = (
              <em key={key} className="italic">
                {frame.children}
              </em>
            );
            break;
          case 'u':
            element = (
              <span key={key} className="underline">
                {frame.children}
              </span>
            );
            break;
          case 'sup':
            element = <sup key={key}>{frame.children}</sup>;
            break;
          case 'sub':
            element = <sub key={key}>{frame.children}</sub>;
            break;
          case 'mark':
            element = (
              <mark
                key={key}
                className="rounded bg-amber-200/80 px-1 py-0.5 font-medium text-zinc-950"
              >
                {frame.children}
              </mark>
            );
            break;
          default:
            element = <React.Fragment key={key}>{frame.children}</React.Fragment>;
        }
        stack[stack.length - 1]!.children.push(element);
      }
    } else if (tagName === 'p' || tagName === 'div') {
      if (!isClosing && !isSelfClosing) {
        stack.push({ tag: 'block', children: [] });
      } else if (isClosing && stack.length > 1) {
        const frame = stack.pop()!;
        stack[stack.length - 1]!.children.push(
          <span key={`blk-${keyCounter++}`} className="block">
            {frame.children}
          </span>
        );
      }
    }

    lastIndex = match.index + fullTag.length;
  }

  if (lastIndex < raw.length) {
    pushText(raw.slice(lastIndex));
  }

  // Close any unclosed formatting frames safely
  while (stack.length > 1) {
    const frame = stack.pop()!;
    stack[stack.length - 1]!.children.push(
      <React.Fragment key={`unclosed-${keyCounter++}`}>{frame.children}</React.Fragment>
    );
  }

  return stack[0]!.children;
}

function resolveUnlockedParagraphs(
  ctx: BlockRuntimeContext,
  sectionNumber: number,
  blockId: string,
  partId: string,
  partIdx: number
): ComprehensionParagraph[] | null {
  const unlocked = ctx.interactiveState?.unlockedTranscripts;
  if (!unlocked) return null;

  const bySection = unlocked[String(sectionNumber)] ?? unlocked[blockId];
  if (!bySection) return null;

  const paras = bySection[partId] ?? bySection[String(partIdx)];
  return Array.isArray(paras) && paras.length > 0 ? paras : null;
}

function getWrittenBoxIds(q: ComprehensionQuestion): string[] {
  return q.boxes && q.boxes.length > 0 ? q.boxes : [q.id];
}

function QuestionCard({
  blockId,
  q,
  ctx
}: {
  blockId: string;
  q: ComprehensionQuestion;
  ctx: BlockRuntimeContext;
}): React.ReactElement {
  const qState: InteractiveQuestionState | undefined = ctx.interactiveState?.questions?.[q.id];
  const isMarked = Boolean(qState);
  const stage = ctx.interactiveState?.stage;

  const [isEditingRetry, setIsEditingRetry] = useState<boolean>(false);
  const [retryDraft, setRetryDraft] = useState<string>('');
  const [retryLocalError, setRetryLocalError] = useState<string | null>(null);
  const [localRetrying, setLocalRetrying] = useState<boolean>(false);

  const isRetryingThis = localRetrying || ctx.retryingQuestionId === q.id;

  let cardSurfaceClass = 'border-zinc-200/90 bg-white';
  if (qState) {
    if (qState.status === 'corrected') {
      cardSurfaceClass = 'border-sky-300 bg-sky-50/45';
    } else if (qState.firstEarned >= q.marks) {
      cardSurfaceClass = 'border-emerald-300 bg-emerald-50/45';
    } else if (qState.firstEarned > 0) {
      cardSurfaceClass = 'border-amber-300 bg-amber-50/45';
    } else {
      cardSurfaceClass = 'border-rose-300 bg-rose-50/45';
    }
  }

  const correctLetters = new Set<string>(
    qState?.correctAnswer
      ? Array.isArray(qState.correctAnswer)
        ? qState.correctAnswer
        : [qState.correctAnswer]
      : q.answer
        ? Array.isArray(q.answer)
          ? q.answer
          : [q.answer]
        : []
  );

  const selectedMcq = typeof ctx.values[q.id] === 'string' ? (ctx.values[q.id] as string) : '';
  const selectedPick = Array.isArray(ctx.values[q.id])
    ? (ctx.values[q.id] as unknown[]).map(String)
    : [];
  const pickNeed = q.need ?? 1;

  const handleTogglePick = (letter: string): void => {
    if (isMarked || ctx.isSubmitting) return;
    const exists = selectedPick.includes(letter);
    if (exists) {
      ctx.setValue(
        q.id,
        selectedPick.filter((item) => item !== letter).sort()
      );
      return;
    }
    if (selectedPick.length >= pickNeed) {
      return;
    }
    ctx.setValue(q.id, [...selectedPick, letter].sort());
  };

  const handleOpenRetry = (): void => {
    const latestAnswer = qState?.boxes?.[0]?.answer ?? '';
    setRetryDraft(latestAnswer);
    setRetryLocalError(null);
    setIsEditingRetry(true);
  };

  const handleSubmitRetry = async (): Promise<void> => {
    if (!ctx.onRetryInference) return;
    const trimmed = retryDraft.trim();
    if (!trimmed) {
      setRetryLocalError('Please write your corrected answer before checking.');
      return;
    }
    setRetryLocalError(null);
    setLocalRetrying(true);
    try {
      await ctx.onRetryInference(q.id, trimmed);
      setIsEditingRetry(false);
    } catch (err: unknown) {
      setRetryLocalError(
        err instanceof Error ? err.message : 'Unable to check your corrected answer.'
      );
    } finally {
      setLocalRetrying(false);
    }
  };

  const writtenBoxIds = getWrittenBoxIds(q);

  return (
    <div
      className={`rounded-xl border p-4 shadow-sm transition-colors duration-200 ${cardSurfaceClass}`}
    >
      {/* Question Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span className="mt-0.5 inline-flex h-6 min-w-[1.75rem] shrink-0 items-center justify-center rounded-md bg-zinc-900 px-1.5 text-xs font-bold text-white">
            {q.num}
          </span>
          <div className="min-w-0 flex-1 text-sm font-medium leading-relaxed text-zinc-900">
            {renderSafeInlineHtml(q.stem)}
          </div>
        </div>
        <span className="shrink-0 whitespace-nowrap rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-600">
          [{q.marks} {q.marks === 1 ? 'mark' : 'marks'}]
        </span>
      </div>

      {/* Answer Controls */}
      <div className="mt-3.5 space-y-2">
        {(q.type === 'mcq' || q.type === 'pick') && (
          <div className="space-y-2">
            {q.type === 'pick' && !isMarked && (
              <p className="text-xs font-medium text-zinc-500">
                Select {pickNeed} {pickNeed === 1 ? 'option' : 'options'} ({selectedPick.length}/
                {pickNeed} selected)
              </p>
            )}
            {(q.options ?? []).map((opt) => {
              const isChosen =
                q.type === 'mcq' ? selectedMcq === opt.label : selectedPick.includes(opt.label);
              const isCorrectOption = isMarked && correctLetters.has(opt.label);
              const isWrongChosen = isMarked && isChosen && !isCorrectOption;
              const isPickCapped =
                !isMarked && q.type === 'pick' && !isChosen && selectedPick.length >= pickNeed;

              let optClass =
                'border-zinc-200/90 bg-white/85 text-zinc-800 hover:border-zinc-400 hover:bg-white';
              if (isCorrectOption) {
                optClass = 'border-emerald-400 bg-emerald-50/90 text-emerald-950';
              } else if (isWrongChosen) {
                optClass = 'border-rose-300 bg-rose-50/90 text-rose-950';
              } else if (isChosen) {
                optClass = 'border-zinc-900 bg-zinc-900/[0.04] text-zinc-950 ring-1 ring-zinc-900/20';
              }

              return (
                <label
                  key={opt.label}
                  className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm transition-colors ${
                    isMarked || ctx.isSubmitting || isPickCapped
                      ? 'cursor-default'
                      : 'cursor-pointer'
                  } ${optClass}`}
                >
                  <input
                    type={q.type === 'mcq' ? 'radio' : 'checkbox'}
                    name={`${blockId}-${q.id}`}
                    value={opt.label}
                    checked={isChosen}
                    disabled={isMarked || ctx.isSubmitting || isPickCapped}
                    onChange={() => {
                      if (q.type === 'mcq') {
                        ctx.setValue(q.id, opt.label);
                      } else {
                        handleTogglePick(opt.label);
                      }
                    }}
                    className="mt-1 h-4 w-4 shrink-0 accent-zinc-900"
                  />
                  <span className="min-w-0 flex-1 leading-snug">
                    <strong className="mr-1.5 font-bold">{opt.label}</strong>
                    {renderSafeInlineHtml(opt.text)}
                  </span>
                </label>
              );
            })}
          </div>
        )}

        {q.type === 'written' && (
          <div className="space-y-2.5">
            {writtenBoxIds.map((boxId, idx) => {
              const preText = q.boxPre?.[idx];
              const boxLabel =
                q.boxLabels?.[idx] ?? (writtenBoxIds.length > 1 ? String(idx + 1) : null);
              const val = typeof ctx.values[boxId] === 'string' ? (ctx.values[boxId] as string) : '';
              const boxResult = qState?.boxes?.[idx];
              const boxGood = boxResult ? boxResult.mark >= 1 : null;

              return (
                <div key={boxId} className="space-y-1">
                  {preText && (
                    <div className="text-xs font-medium text-zinc-600">
                      {renderSafeInlineHtml(preText)}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    {boxLabel && (
                      <span className="inline-flex min-w-[2.25rem] shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-100 px-2.5 py-2 text-xs font-bold text-zinc-700">
                        {boxLabel}
                      </span>
                    )}
                    <input
                      type="text"
                      value={val}
                      disabled={isMarked || ctx.isSubmitting}
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={220}
                      placeholder="Write your answer..."
                      onChange={(e) => ctx.setValue(boxId, e.target.value)}
                      className={`glass-input min-w-0 flex-1 !py-2 ${
                        boxGood === true
                          ? '!border-emerald-400 !bg-emerald-50/40'
                          : boxGood === false
                            ? '!border-rose-400 !bg-rose-50/40'
                            : ''
                      }`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {q.type === 'explain' && (
          <textarea
            value={typeof ctx.values[q.id] === 'string' ? (ctx.values[q.id] as string) : ''}
            disabled={isMarked || ctx.isSubmitting}
            rows={3}
            autoComplete="off"
            spellCheck={false}
            maxLength={600}
            placeholder="Explain in your own words..."
            onPaste={(e) => e.preventDefault()}
            onChange={(e) => ctx.setValue(q.id, e.target.value)}
            className={`glass-input min-h-[84px] resize-y ${
              qState?.boxes?.[0]
                ? qState.boxes[0].mark >= q.marks
                  ? '!border-emerald-400 !bg-emerald-50/40'
                  : '!border-amber-300 !bg-white/90'
                : ''
            }`}
          />
        )}
      </div>

      {/* Marked Feedback & Results */}
      {qState && (
        <div className="mt-4 space-y-2.5 border-t border-zinc-200/80 pt-3.5 text-xs">
          {/* Exam Mark + Status Pill */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-2.5 py-1 text-xs font-bold text-white">
              Exam mark: {qState.firstEarned} / {q.marks}
            </span>

            <div className="flex flex-wrap items-center gap-1.5">
              {qState.status === 'corrected' && (
                <span className="inline-flex items-center gap-1 rounded-full border border-sky-300 bg-sky-100/80 px-2.5 py-0.5 font-semibold text-sky-900">
                  <Sparkles className="h-3 w-3" />
                  Corrected by you ({qState.earnedNow} / {q.marks})
                </span>
              )}
              {(qState.status === 'revealed' || qState.status === 'shown') && (
                <span className="inline-flex items-center gap-1 rounded-full border border-zinc-300 bg-zinc-100 px-2.5 py-0.5 font-semibold text-zinc-700">
                  <Eye className="h-3 w-3" />
                  Answer shown
                </span>
              )}
            </div>
          </div>

          {/* MCQ / Pick explanations */}
          {(q.type === 'mcq' || q.type === 'pick') && (
            <div className="space-y-1.5">
              {(qState.why ?? []).map((reason, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-rose-200/80 bg-rose-50/80 px-3 py-2 text-rose-900"
                >
                  <strong>Why not {reason}</strong>
                </div>
              ))}
              {(qState.status === 'shown' || qState.status === 'revealed') && (
                <>
                  {correctLetters.size > 0 && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 font-medium text-emerald-950">
                      <strong>
                        Correct {q.type === 'mcq' ? 'answer' : 'answers'}:
                      </strong>{' '}
                      {Array.from(correctLetters).join(', ')}
                    </div>
                  )}
                  {qState.reveal && (
                    <div className="rounded-lg border border-zinc-200 bg-white/80 px-3 py-2 text-zinc-700">
                      {qState.reveal}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Written per-box results */}
          {q.type === 'written' && (
            <div className="space-y-2">
              {qState.boxes.map((b, i) => {
                const label =
                  q.boxLabels?.[i] ??
                  (qState.boxes.length > 1 ? `Answer ${i + 1}` : 'Your answer');
                const good = b.mark >= 1;
                return (
                  <div
                    key={b.id || i}
                    className={`rounded-lg border px-3 py-2 ${
                      good
                        ? 'border-emerald-200 bg-emerald-50/80 text-emerald-950'
                        : 'border-rose-200 bg-rose-50/80 text-rose-950'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      {good ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                      )}
                      <span>
                        {label} [{b.mark}]: &ldquo;{b.answer || '—'}&rdquo;
                      </span>
                    </div>
                    {b.feedback && <p className="mt-1 leading-relaxed text-zinc-700">{b.feedback}</p>}
                  </div>
                );
              })}

              {(qState.msText || q.msText) && (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/90 px-3 py-2 text-zinc-800">
                  <strong>Mark scheme:</strong> {qState.msText || q.msText}
                </div>
              )}
            </div>
          )}

          {/* Explain feedback + 2-try inline retry + attempts + mark scheme/model answer */}
          {q.type === 'explain' && (
            <div className="space-y-2.5">
              {qState.boxes.map((b, i) => {
                const good = b.mark >= q.marks;
                return (
                  <div
                    key={b.id || i}
                    className={`rounded-lg border px-3 py-2 ${
                      good
                        ? 'border-emerald-200 bg-emerald-50/80 text-emerald-950'
                        : b.mark > 0
                          ? 'border-amber-200 bg-amber-50/80 text-amber-950'
                          : 'border-rose-200 bg-rose-50/80 text-rose-950'
                    }`}
                  >
                    <div className="font-semibold">
                      [{b.mark} / {q.marks}] Your answer: &ldquo;{b.answer || '—'}&rdquo;
                    </div>
                    {b.feedback && (
                      <p className="mt-1 leading-relaxed text-zinc-700">{b.feedback}</p>
                    )}
                  </div>
                );
              })}

              {qState.attempts && qState.attempts.length > 1 && (
                <div className="rounded-lg border border-zinc-200 bg-white/80 px-3 py-2 text-zinc-700">
                  <div className="mb-1 font-semibold text-zinc-900">Your attempts:</div>
                  <ul className="space-y-1">
                    {qState.attempts.map((att, idx) => (
                      <li key={idx}>
                        <span className="font-semibold">{att.label}</span> [{att.mark}/{q.marks}]:{' '}
                        &ldquo;{att.answer}&rdquo;
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 2-Try Inline Inference Correction */}
              {qState.status === 'open' && stage === 'correcting' && (
                <div className="rounded-xl border border-amber-300/90 bg-amber-50/90 p-3 text-amber-950">
                  {!isEditingRetry ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-medium">
                        <HelpCircle className="h-4 w-4 shrink-0 text-amber-700" />
                        <span>
                          Think again and correct your answer. Tries left:{' '}
                          <strong>{Math.max(0, qState.maxTries - qState.tries)}</strong>
                        </span>
                      </div>
                      {ctx.onRetryInference && (
                        <button
                          type="button"
                          onClick={handleOpenRetry}
                          className="glass-btn-primary !px-3 !py-1.5 !text-xs"
                        >
                          <PencilLine className="h-3.5 w-3.5" />
                          Correct my answer
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="font-semibold text-amber-950">
                        Revise your answer in your own words, then check it:
                      </div>
                      <textarea
                        value={retryDraft}
                        onChange={(e) => setRetryDraft(e.target.value)}
                        onPaste={(e) => e.preventDefault()}
                        disabled={isRetryingThis}
                        rows={3}
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={600}
                        placeholder="Write your corrected answer..."
                        className="glass-input min-h-[80px] resize-y !bg-white"
                      />
                      {retryLocalError && (
                        <p className="font-medium text-rose-700">{retryLocalError}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isRetryingThis || !retryDraft.trim()}
                          onClick={() => void handleSubmitRetry()}
                          className="glass-btn-primary !px-3.5 !py-1.5 !text-xs"
                        >
                          {isRetryingThis ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              Checking...
                            </>
                          ) : (
                            'Check my new answer'
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={isRetryingThis}
                          onClick={() => {
                            setIsEditingRetry(false);
                            setRetryLocalError(null);
                          }}
                          className="glass-btn-secondary !px-3 !py-1.5 !text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(qState.status === 'revealed' ||
                qState.status === 'corrected' ||
                qState.status === 'full' ||
                qState.status === 'shown') && (
                <div className="space-y-1.5 rounded-lg border border-zinc-200 bg-zinc-50/90 px-3 py-2.5 text-zinc-800">
                  {(qState.msText || q.teacherMs || q.msText) && (
                    <div>
                      <strong>Mark scheme:</strong> {qState.msText || q.teacherMs || q.msText}
                    </div>
                  )}
                  {(qState.modelAnswer || q.model) && (
                    <div>
                      <strong>Model answer:</strong> {qState.modelAnswer || q.model}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ComprehensionPartRow({
  blockId,
  sectionNumber,
  hideTranscriptUntilMarked,
  transcriptHidden,
  part,
  partIdx,
  ctx
}: {
  blockId: string;
  sectionNumber: number;
  hideTranscriptUntilMarked: boolean;
  transcriptHidden?: boolean;
  part: ComprehensionPart;
  partIdx: number;
  ctx: BlockRuntimeContext;
}): React.ReactElement {
  const explainHighlights: ExplainHighlight[] = part.questions
    .filter((q) => q.type === 'explain' && typeof q.hl === 'string' && q.hl.trim().length > 0)
    .map((q) => ({ num: q.num, hl: q.hl!.trim() }));

  const unlockedParas = resolveUnlockedParagraphs(ctx, sectionNumber, blockId, part.id, partIdx);
  const hasUnlocked = Boolean(unlockedParas && unlockedParas.length > 0);
  const hiddenForStudent =
    !ctx.isPreview && !hasUnlocked && (Boolean(transcriptHidden) || hideTranscriptUntilMarked);

  const parasToRender: ComprehensionParagraph[] = hasUnlocked
    ? unlockedParas!
    : hiddenForStudent
      ? []
      : part.paras;

  const showDashedTranscriptBox =
    (Boolean(transcriptHidden) || hideTranscriptUntilMarked) && parasToRender.length === 0;

  return (
    <div className="grid grid-cols-1 gap-0 border-b border-zinc-200/70 last:border-b-0 lg:grid-cols-2">
      {/* Left Sticky Passage / Transcript Column */}
      <div className="min-w-0 border-b border-zinc-200/70 bg-zinc-50/50 p-4 sm:p-5 lg:border-b-0 lg:border-r lg:border-zinc-200/70">
        <div className="space-y-3.5 lg:sticky lg:top-20 lg:max-h-[calc(100vh-140px)] lg:overflow-y-auto lg:pr-2">
          {part.intro && (
            <div className="rounded-xl border border-zinc-200/80 bg-white/85 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-zinc-600">
              {renderSafeInlineHtml(part.intro)}
            </div>
          )}

          {part.header && (
            <div className="border-b border-zinc-200/70 pb-2 text-sm font-bold text-zinc-900">
              {renderSafeInlineHtml(part.header)}
            </div>
          )}

          {ctx.isPreview && (hideTranscriptUntilMarked || transcriptHidden) && parasToRender.length > 0 && (
            <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/70 px-3 py-1.5 text-[11px] font-medium text-amber-900">
              Transcript hidden from students until marked (shown in preview).
            </div>
          )}

          {showDashedTranscriptBox ? (
            <div className="rounded-xl border border-dashed border-zinc-300 bg-white/75 px-4 py-6 text-center text-sm italic text-zinc-500">
              The transcript of this task appears here after your answers are marked.
            </div>
          ) : (
            <div className="space-y-3">
              {parasToRender.map((para, pIdx) =>
                para.number === null ? (
                  <div
                    key={pIdx}
                    className="pt-1 text-xs font-bold uppercase tracking-wider text-zinc-700"
                  >
                    {renderSafeInlineHtml(para.html, explainHighlights)}
                  </div>
                ) : (
                  <div
                    key={pIdx}
                    className="flex items-start gap-2.5 text-sm leading-relaxed text-zinc-800"
                  >
                    <span className="mt-0.5 inline-flex h-5 min-w-[1.5rem] shrink-0 items-center justify-center rounded bg-zinc-200/85 px-1.5 text-[11px] font-bold text-zinc-700">
                      {para.number}
                    </span>
                    <div className="min-w-0 flex-1 break-words">
                      {renderSafeInlineHtml(para.html, explainHighlights)}
                    </div>
                  </div>
                )
              )}
            </div>
          )}

          {part.footer && (
            <div className="border-t border-zinc-200/70 pt-2 text-xs text-zinc-500">
              {renderSafeInlineHtml(part.footer)}
            </div>
          )}
        </div>
      </div>

      {/* Right Questions Column */}
      <div className="min-w-0 space-y-4 bg-white/55 p-4 sm:p-5">
        {part.instruction && (
          <div className="rounded-xl border border-zinc-200/90 bg-zinc-100/80 px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-zinc-700">
            {renderSafeInlineHtml(part.instruction)}
          </div>
        )}

        {part.questions.map((q) => (
          <QuestionCard key={q.id} blockId={blockId} q={q} ctx={ctx} />
        ))}
      </div>
    </div>
  );
}

function ComprehensionSectionRuntime({
  block,
  ctx
}: {
  block: TemplateBlock;
  ctx: BlockRuntimeContext;
}): React.ReactElement {
  const parsed = ComprehensionSectionPropsSchema.safeParse(block.props ?? {});
  const props = parsed.success
    ? parsed.data
    : {
        sectionNumber: 1,
        title: 'Text 1',
        name: 'Reading Passage',
        lead: '',
        hideTranscriptUntilMarked: false,
        transcriptHidden: false,
        parts: []
      };

  const sectionTotalMarks = props.parts.reduce(
    (sum, part) => sum + part.questions.reduce((qSum, q) => qSum + q.marks, 0),
    0
  );

  return (
    <div className="rounded-2xl border border-zinc-200/90 bg-white/90 shadow-glass ring-1 ring-zinc-900/[0.04]">
      {/* Section Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-2xl border-b border-zinc-800 bg-zinc-900 px-4 py-3 text-white sm:px-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex shrink-0 items-center rounded-md bg-white/15 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-white">
            {props.title}
          </span>
          <h3 className="text-base font-bold tracking-tight text-white">{props.name}</h3>
        </div>

        <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-zinc-200">
          {sectionTotalMarks} {sectionTotalMarks === 1 ? 'mark' : 'marks'}
        </span>
      </div>

      {/* Optional Italic Lead Banner */}
      {props.lead && props.lead.trim() && (
        <div className="border-b border-zinc-200/80 bg-zinc-50/90 px-4 py-2.5 text-sm italic text-zinc-600 sm:px-5">
          {props.lead}
        </div>
      )}

      {/* Parts Split-Screen Body */}
      {props.parts.length > 0 ? (
        <div>
          {props.parts.map((part, idx) => (
            <ComprehensionPartRow
              key={part.id || idx}
              blockId={block.id}
              sectionNumber={props.sectionNumber}
              hideTranscriptUntilMarked={props.hideTranscriptUntilMarked}
              transcriptHidden={props.transcriptHidden}
              part={part}
              partIdx={idx}
              ctx={ctx}
            />
          ))}
        </div>
      ) : (
        <div className="px-5 py-8 text-center text-sm italic text-zinc-400">
          No parts or questions configured in this section yet.
        </div>
      )}
    </div>
  );
}

export const comprehensionSectionBlockDefinition: BlockDefinition = {
  type: 'comprehension_section',
  name: 'Comprehension Section',
  description:
    'Split-screen reading/listening passage or transcript with MCQ, pick, written & explain questions.',
  category: 'content',
  icon: 'BookOpenCheck',
  defaultWidth: 'full',
  defaultProps: {
    sectionNumber: 1,
    title: 'Text 1',
    name: 'Reading Passage',
    lead: '',
    hideTranscriptUntilMarked: false,
    parts: [
      {
        id: 'part_1',
        intro: 'Read the text and answer the questions.',
        instruction: 'Answer all questions.',
        paras: [
          {
            number: '01',
            html: 'Enter passage or transcript paragraph 1 here.'
          }
        ],
        questions: [
          {
            id: 'q01',
            num: '01',
            type: 'written',
            marks: 1,
            stem: 'Sample short-answer question?',
            boxes: ['q01'],
            ms: ['Sample mark scheme point'],
            msText: 'Sample mark scheme point'
          }
        ]
      }
    ]
  },
  propsSchema: ComprehensionSectionPropsSchema,
  RuntimeComponent: ComprehensionSectionRuntime
};
