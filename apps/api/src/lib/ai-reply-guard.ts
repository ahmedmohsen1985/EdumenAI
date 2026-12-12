const DEFAULT_MAX_REPLY_CHARS = 6000;

export function clampText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

/**
 * Guards against runaway LLM repetition loops (e.g. a phrase repeated 4+ times)
 * and clamps excessively long assistant outputs.
 */
export function sanitizeAssistantReply(
  raw: string,
  maxChars: number = DEFAULT_MAX_REPLY_CHARS
): {
  reply: string;
  hadRepetitionLoop: boolean;
} {
  let text = raw.trim();
  if (!text) {
    return { reply: '', hadRepetitionLoop: false };
  }

  const loopRegex = /([^\s\n].{11,159}?)(?:[ \t\r\n]*\1){3,}/gs;
  const match = loopRegex.exec(text);
  let hadRepetitionLoop = false;

  if (match && typeof match.index === 'number') {
    hadRepetitionLoop = true;
    const prefix = text.slice(0, match.index).trimEnd();
    const singlePhrase = (match[1] ?? '').trim();
    text = prefix
      ? singlePhrase
        ? `${prefix} ${singlePhrase}`.trim()
        : prefix
      : singlePhrase;
  }

  if (text.length > maxChars) {
    text = clampText(text, maxChars);
  }

  return { reply: text, hadRepetitionLoop };
}
