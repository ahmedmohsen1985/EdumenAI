'use client';

import React from 'react';

interface InlineToken {
  kind: 'p' | 'h' | 'e' | 'f';
  text: string;
}

function parseMarks(line: string): InlineToken[] {
  const out: InlineToken[] = [];
  const re = /\[\[([hef])\]\]([\s\S]*?)\[\[\/\1\]\]/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    if (match.index > last) {
      out.push({ kind: 'p', text: line.slice(last, match.index) });
    }
    out.push({ kind: match[1] as 'h' | 'e' | 'f', text: match[2] });
    last = match.index + match[0].length;
  }
  if (last < line.length) {
    out.push({ kind: 'p', text: line.slice(last) });
  }
  return out;
}

export function CoTeacherMessageFormatter({ text }: { text: string }): React.ReactElement {
  const lines = String(text || '').split('\n');
  return (
    <div className="space-y-1.5 text-[14.5px] leading-relaxed whitespace-pre-wrap">
      {lines.map((line, lineIdx) => {
        if (!line.trim()) {
          return <div key={lineIdx} className="h-1.5" />;
        }
        const tokens = parseMarks(line);
        return (
          <p key={lineIdx} className="break-words">
            {tokens.map((tk, idx) => {
              if (tk.kind === 'h') {
                return (
                  <span
                    key={idx}
                    className="inline-block rounded-md bg-indigo-950/10 px-2 py-0.5 font-bold text-indigo-950"
                  >
                    {tk.text}
                  </span>
                );
              }
              if (tk.kind === 'e') {
                return (
                  <span
                    key={idx}
                    className="rounded bg-red-50 px-1 font-semibold text-red-700 underline decoration-red-500 decoration-2 underline-offset-2"
                  >
                    {tk.text}
                  </span>
                );
              }
              if (tk.kind === 'f') {
                return (
                  <span
                    key={idx}
                    className="rounded bg-emerald-50 px-1 font-semibold text-emerald-800"
                  >
                    {tk.text}
                  </span>
                );
              }
              return <React.Fragment key={idx}>{tk.text}</React.Fragment>;
            })}
          </p>
        );
      })}
    </div>
  );
}

interface MirrorToken {
  kind: 'text' | 'del' | 'ins' | 'doubt';
  text: string;
  tip?: string;
}

function parseMirrorTokens(marked: string): MirrorToken[] {
  const out: MirrorToken[] = [];
  const re =
    /\[-(.*?)-?\]|\[\+(.*?)\+?\]|\[illegible\]|\[unclear:\s*([^/\]]*?)\s*\/\s*[^\]]*?\]|\[\?\s*(.*?)\s*\?\]/gi;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(marked)) !== null) {
    if (m.index > last) {
      out.push({ kind: 'text', text: marked.slice(last, m.index) });
    }
    if (m[1] !== undefined) {
      out.push({ kind: 'del', text: m[1] });
    } else if (m[2] !== undefined) {
      out.push({ kind: 'ins', text: m[2] });
    } else if (m[0].toLowerCase() === '[illegible]') {
      out.push({
        kind: 'doubt',
        text: 'not readable',
        tip: 'This word could not be read. Type what you wrote in the box below.'
      });
    } else if (m[3] !== undefined) {
      out.push({
        kind: 'doubt',
        text: m[3],
        tip: 'Two readings were possible. Check your paper.'
      });
    } else if (m[4] !== undefined) {
      out.push({
        kind: 'doubt',
        text: m[4],
        tip: 'Check this word against your paper.'
      });
    }
    last = m.index + m[0].length;
  }
  if (last < marked.length) {
    out.push({ kind: 'text', text: marked.slice(last) });
  }
  return out;
}

export function HandwritingMirrorView({
  markedText,
  doubtCount
}: {
  markedText: string;
  doubtCount: number;
}): React.ReactElement {
  const tokens = parseMirrorTokens(markedText);
  return (
    <div className="rounded-xl border border-amber-300 bg-[#FFFDF8] p-4 shadow-sm">
      <h4 className="text-sm font-bold text-amber-800">Your page, mirrored</h4>
      <p className="mt-0.5 text-xs text-zinc-500">
        This is what your paper says, exactly as you wrote it. Nothing has been corrected.
      </p>
      <div className="mt-3 whitespace-pre-wrap font-serif text-[15px] leading-8 text-zinc-800">
        {tokens.map((tk, idx) => {
          if (tk.kind === 'del') {
            return (
              <del key={idx} className="text-red-700 decoration-red-600 decoration-2">
                {tk.text}
              </del>
            );
          }
          if (tk.kind === 'ins') {
            return (
              <ins
                key={idx}
                className="border-b border-dotted border-sky-700 text-sky-800 no-underline"
              >
                {tk.text}
              </ins>
            );
          }
          if (tk.kind === 'doubt') {
            return (
              <span
                key={idx}
                title={tk.tip}
                className="cursor-help rounded bg-amber-100 px-1 font-bold text-red-700 underline decoration-red-600 decoration-2"
              >
                {tk.text}
              </span>
            );
          }
          return <React.Fragment key={idx}>{tk.text}</React.Fragment>;
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-4 border-t border-dashed border-amber-200 pt-2.5 text-xs text-zinc-500">
        <span>
          <del className="text-red-700">crossed out</del> you deleted this
        </span>
        <span>
          <ins className="border-b border-dotted border-sky-700 text-sky-800 no-underline">
            inserted
          </ins>{' '}
          you added this
        </span>
        <span>
          <span className="rounded bg-amber-100 px-1 font-semibold text-red-700">
            check this word
          </span>{' '}
          could not read clearly
        </span>
      </div>
      {doubtCount > 0 && (
        <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
          {doubtCount === 1
            ? '1 word could not be read with full confidence. Find the shaded word above and fix it in the box below before sending.'
            : `${doubtCount} words could not be read with full confidence. Find the shaded words above and fix them in the box below before sending.`}
        </p>
      )}
    </div>
  );
}
