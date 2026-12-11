'use client';

import React, { useMemo } from 'react';

const BUILTIN_TECHNIQUE_TAGS = new Set([
  'PROBLEM',
  'MOMENT',
  'FEELING',
  'MEANING',
  'STATE',
  'EXPLAIN',
  'EXAMPLE',
  'IMPACT',
  'RAMP',
  'JARGON',
  'DETAIL',
  'LAYERING',
  'NARRATIVE',
  'SHORT NARRATIVE',
  'RAMPING',
  'PURPOSE STATEMENT',
  'SUBHEADING',
  'PASSIVE',
  'EXPERIENCE ADJ',
  'PILAR',
  'TITCHY',
  'ACTION',
  'SIZE'
]);

// EMOL semantic badge colors (Reading & Listening)
const EMOL_TAG_STYLES: Record<string, string> = {
  ECHO: 'border-sky-200/90 bg-sky-50/90 text-sky-700',
  MIRROR: 'border-purple-200/90 bg-purple-50/90 text-purple-700',
  OPPOSITE: 'border-rose-200/90 bg-rose-50/90 text-rose-700',
  LOGIC: 'border-emerald-200/90 bg-emerald-50/90 text-emerald-700'
};

function resolveTagBadgeClass(raw: string, customTagSet: Set<string>): string | null {
  const upper = raw.trim().toUpperCase();
  if (EMOL_TAG_STYLES[upper]) {
    return EMOL_TAG_STYLES[upper];
  }
  if (
    BUILTIN_TECHNIQUE_TAGS.has(upper) ||
    customTagSet.has(upper) ||
    /^RAMP\s*\d+$/.test(upper)
  ) {
    return 'border-indigo-200/80 bg-indigo-50/90 text-indigo-700';
  }
  return null;
}

// Tokenizes inline bold (**text**), italic (*text*), inline code (`text`),
// bracketed technique/EMOL tags ([LAYERING], [ECHO], etc.), and http(s) URLs without dangerouslySetInnerHTML.
function renderInlineTokens(
  text: string,
  keyPrefix: string,
  customTagSet: Set<string>
): React.ReactNode[] {
  const tokenRegex =
    /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[A-Za-z][A-Za-z0-9\s-]{1,28}\]|https?:\/\/[^\s)]+)/g;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      nodes.push(
        <strong key={key} className="font-semibold text-zinc-950">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      nodes.push(
        <em key={key} className="italic text-zinc-800">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-zinc-900/[0.06] px-1.5 py-0.5 font-mono text-[12px] text-zinc-900"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[') && token.endsWith(']')) {
      const inner = token.slice(1, -1);
      const badgeClass = resolveTagBadgeClass(inner, customTagSet);
      if (badgeClass) {
        nodes.push(
          <span
            key={key}
            className={`mx-0.5 inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide align-baseline ${badgeClass}`}
          >
            {inner}
          </span>
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('http://') || token.startsWith('https://')) {
      nodes.push(
        <a
          key={key}
          href={token}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-zinc-900 underline decoration-zinc-400 underline-offset-2 hover:decoration-zinc-900"
        >
          {token}
        </a>
      );
    } else {
      nodes.push(token);
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

export function AssistantMessageFormatter({
  content,
  highlightTags
}: {
  content: string;
  highlightTags?: readonly string[];
}): React.ReactElement {
  const customTagSet = useMemo(() => {
    const set = new Set<string>();
    if (Array.isArray(highlightTags)) {
      for (const tag of highlightTags) {
        const cleaned = tag.trim().toUpperCase();
        if (cleaned) set.add(cleaned);
      }
    }
    return set;
  }, [highlightTags]);

  const blocks = content
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  return (
    <div className="space-y-2.5 text-[13.5px] leading-relaxed text-zinc-800">
      {blocks.map((block, bIdx) => {
        const lines = block
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);

        // Heading block (# or ## or ###)
        if (lines.length === 1 && /^#{1,3}\s+/.test(lines[0])) {
          const headingText = lines[0].replace(/^#{1,3}\s+/, '');
          return (
            <h4
              key={`h-${bIdx}`}
              className="border-b border-zinc-200/70 pb-1 text-xs font-bold uppercase tracking-wider text-zinc-900"
            >
              {renderInlineTokens(headingText, `h-${bIdx}`, customTagSet)}
            </h4>
          );
        }

        // Numbered steps list
        if (lines.every((l) => /^\d+\.\s+/.test(l))) {
          return (
            <ol key={`ol-${bIdx}`} className="space-y-1.5">
              {lines.map((line, lIdx) => {
                const m = line.match(/^(\d+)\.\s+(.*)$/);
                const num = m ? m[1] : String(lIdx + 1);
                const body = m ? m[2] : line;
                return (
                  <li key={`ol-${bIdx}-${lIdx}`} className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-navy text-[10px] font-bold text-white">
                      {num}
                    </span>
                    <span className="flex-1">
                      {renderInlineTokens(body, `ol-${bIdx}-${lIdx}`, customTagSet)}
                    </span>
                  </li>
                );
              })}
            </ol>
          );
        }

        // Bullet list (- or * or •)
        if (lines.every((l) => /^[-–*•]\s+/.test(l))) {
          return (
            <ul key={`ul-${bIdx}`} className="space-y-1.5">
              {lines.map((line, lIdx) => {
                const body = line.replace(/^[-–*•]\s+/, '');
                return (
                  <li key={`ul-${bIdx}-${lIdx}`} className="flex items-start gap-2">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-500" />
                    <span className="flex-1">
                      {renderInlineTokens(body, `ul-${bIdx}-${lIdx}`, customTagSet)}
                    </span>
                  </li>
                );
              })}
            </ul>
          );
        }

        // Mixed heading line + bullet lines
        if (lines.length > 1 && lines.slice(1).some((l) => /^[-–*•]\s+/.test(l))) {
          return (
            <div key={`mix-${bIdx}`} className="space-y-1.5">
              <p className="font-semibold text-zinc-900">
                {renderInlineTokens(lines[0].replace(/^#{1,3}\s+/, ''), `mix-h-${bIdx}`, customTagSet)}
              </p>
              <ul className="space-y-1">
                {lines.slice(1).map((line, lIdx) => {
                  const isBullet = /^[-–*•]\s+/.test(line);
                  const body = isBullet ? line.replace(/^[-–*•]\s+/, '') : line;
                  return (
                    <li key={`mix-${bIdx}-${lIdx}`} className="flex items-start gap-2">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-400" />
                      <span className="flex-1">
                        {renderInlineTokens(body, `mix-${bIdx}-${lIdx}`, customTagSet)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        }

        // Regular paragraph (preserving single line breaks)
        return (
          <p key={`p-${bIdx}`} className="whitespace-pre-wrap">
            {lines.map((line, lIdx) => (
              <React.Fragment key={`p-${bIdx}-${lIdx}`}>
                {lIdx > 0 && <br />}
                {renderInlineTokens(line, `p-${bIdx}-${lIdx}`, customTagSet)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
