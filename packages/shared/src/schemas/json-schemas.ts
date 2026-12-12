/**
 * Unified Standard JSON Schema for Assessment Marking Reports.
 * Compatible with OpenAI strict json_schema, Anthropic tool input_schema, OpenRouter, and Gemini.
 */
export const MARKING_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    marks: {
      type: 'object',
      additionalProperties: false,
      properties: {
        content: { type: 'integer', description: 'Content & Communication mark out of 8' },
        content_max: { type: 'integer', description: 'Always 8' },
        language: { type: 'integer', description: 'Language mark out of 15' },
        language_max: { type: 'integer', description: 'Always 15' },
        total: { type: 'integer', description: 'Total mark out of 23' },
        total_max: { type: 'integer', description: 'Always 23' }
      },
      required: ['content', 'content_max', 'language', 'language_max', 'total', 'total_max']
    },
    justification: {
      type: 'object',
      additionalProperties: false,
      properties: {
        content: { type: 'string', description: 'Single decisive reason for Content mark' },
        language: { type: 'string', description: 'Single decisive reason for Language mark' }
      },
      required: ['content', 'language']
    },
    errors: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          original: { type: 'string', description: 'Original student text containing the error' },
          correction: { type: 'string', description: 'Corrected version of the error' },
          category: { type: 'string', description: 'Error type (Preposition, Punctuation, Grammar, etc.)' },
          explanation: {
            type: 'string',
            description:
              "Simple A2-B1 one-sentence explanation clearly quoting the student's wrong text and the correct form in single quotes alongside the brief rule (e.g., \"You wrote 'don't', but 'the city' is singular so use 'doesn't'.\")"
          }
        },
        required: ['original', 'correction', 'category', 'explanation']
      }
    },
    content_feedback: {
      type: 'array',
      items: { type: 'string' },
      description: 'Bullet points detailing points covered and expandable points'
    },
    corrected_version: {
      type: 'string',
      description:
        'Full, complete polished student text covering 100% of the student draft from the first word to the very last concluding sentence without cutting off or stopping early. Highlight direct error corrections using plain <mark>word</mark> tags (yellow, no class attribute or quotes) and, whenever Content is below full marks (content < content_max), include 1 to 3 concise, A2-B1 suggested detail or phrasing enhancements tied to content_feedback using plain <ins>phrase</ins> tags (sky blue, no class attribute or quotes). Never tag single letters.'
    }
  },
  required: ['marks', 'justification', 'errors', 'content_feedback', 'corrected_version']
} as const;

export interface MarkingMarksLimits {
  contentMax: number;
  languageMax: number;
  totalMax: number;
}

function normalizePositiveInt(value: unknown, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : fallback;
}

function normalizeNonNegativeInt(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : null;
}

export function deriveDefaultMarkingSplit(totalMax: number): {
  contentMax: number;
  languageMax: number;
} {
  switch (totalMax) {
    case 9:
      return { contentMax: 6, languageMax: 3 };
    case 12:
      return { contentMax: 6, languageMax: 6 };
    case 16:
      return { contentMax: 8, languageMax: 8 };
    case 23:
      return { contentMax: 8, languageMax: 15 };
    default: {
      const contentMax = Math.max(1, Math.round(totalMax / 2));
      const languageMax = Math.max(0, totalMax - contentMax);
      return { contentMax, languageMax };
    }
  }
}

export function resolveDefaultMarkingLimits(
  limits: Partial<MarkingMarksLimits> = {}
): MarkingMarksLimits {
  const explicitContent = normalizeNonNegativeInt(limits.contentMax);
  const explicitLanguage = normalizeNonNegativeInt(limits.languageMax);
  const explicitTotal =
    limits.totalMax !== undefined && limits.totalMax !== null
      ? normalizePositiveInt(limits.totalMax, 0) || null
      : null;

  if (explicitContent !== null && explicitLanguage !== null) {
    const totalMax = explicitTotal ?? Math.max(1, explicitContent + explicitLanguage);
    return {
      contentMax: Math.min(explicitContent, totalMax),
      languageMax: Math.min(explicitLanguage, totalMax),
      totalMax
    };
  }

  if (explicitTotal !== null) {
    const split = deriveDefaultMarkingSplit(explicitTotal);
    const contentMax =
      explicitContent !== null
        ? Math.min(explicitContent, explicitTotal)
        : explicitLanguage !== null
          ? Math.max(0, explicitTotal - Math.min(explicitLanguage, explicitTotal))
          : split.contentMax;
    const languageMax =
      explicitLanguage !== null
        ? Math.min(explicitLanguage, explicitTotal)
        : explicitContent !== null
          ? Math.max(0, explicitTotal - contentMax)
          : split.languageMax;
    return { contentMax, languageMax, totalMax: explicitTotal };
  }

  const contentMax = explicitContent ?? 8;
  const languageMax = explicitLanguage ?? 15;
  const totalMax = Math.max(1, contentMax + languageMax);
  return { contentMax, languageMax, totalMax };
}

export function buildMarkingJsonSchema(
  limits: Partial<MarkingMarksLimits> = {}
): Record<string, unknown> {
  const { contentMax, languageMax, totalMax } = resolveDefaultMarkingLimits(limits);

  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      marks: {
        type: 'object',
        additionalProperties: false,
        properties: {
          content: {
            type: 'integer',
            description: `Content & Communication mark out of ${contentMax}`
          },
          content_max: { type: 'integer', description: `Always ${contentMax}` },
          language: {
            type: 'integer',
            description: `Language mark out of ${languageMax}`
          },
          language_max: { type: 'integer', description: `Always ${languageMax}` },
          total: { type: 'integer', description: `Total mark out of ${totalMax}` },
          total_max: { type: 'integer', description: `Always ${totalMax}` }
        },
        required: ['content', 'content_max', 'language', 'language_max', 'total', 'total_max']
      },
      justification: {
        type: 'object',
        additionalProperties: false,
        properties: {
          content: { type: 'string', description: 'Single decisive reason for Content mark' },
          language: { type: 'string', description: 'Single decisive reason for Language mark' }
        },
        required: ['content', 'language']
      },
      errors: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            original: { type: 'string', description: 'Original student text containing the error' },
            correction: { type: 'string', description: 'Corrected version of the error' },
            category: { type: 'string', description: 'Error type (Preposition, Punctuation, Grammar, etc.)' },
            explanation: {
              type: 'string',
              description:
                "Simple A2-B1 one-sentence explanation clearly quoting the student's wrong text and the correct form in single quotes alongside the brief rule (e.g., \"You wrote 'don't', but 'the city' is singular so use 'doesn't'.\")"
            }
          },
          required: ['original', 'correction', 'category', 'explanation']
        }
      },
      content_feedback: {
        type: 'array',
        items: { type: 'string' },
        description: 'Bullet points detailing points covered and expandable points'
      },
      corrected_version: {
        type: 'string',
        description:
          'Full, complete polished student text covering 100% of the student draft from the first word to the very last concluding sentence without cutting off or stopping early. Highlight direct error corrections using plain <mark>word</mark> tags (yellow, no class attribute or quotes) and, whenever Content is below full marks (content < content_max), include 1 to 3 concise, A2-B1 suggested detail or phrasing enhancements tied to content_feedback using plain <ins>phrase</ins> tags (sky blue, no class attribute or quotes). Never tag single letters.'
      }
    },
    required: ['marks', 'justification', 'errors', 'content_feedback', 'corrected_version']
  };
}

export function isLegacyEx4MarkingSchema(
  schema: Record<string, unknown> | null | undefined
): boolean {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return false;
  const props = schema.properties;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return false;
  const marks = (props as Record<string, unknown>).marks;
  if (!marks || typeof marks !== 'object' || Array.isArray(marks)) return false;
  const marksProps = (marks as Record<string, unknown>).properties;
  if (!marksProps || typeof marksProps !== 'object' || Array.isArray(marksProps)) return false;
  const totalMaxProp = (marksProps as Record<string, unknown>).total_max;
  if (!totalMaxProp || typeof totalMaxProp !== 'object' || Array.isArray(totalMaxProp)) return false;
  return (totalMaxProp as Record<string, unknown>).description === 'Always 23';
}

/**
 * Unified Structured JSON Schema for Calibrated Two-Step Forensic OCR Transcription.
 * Calibrates to the student's handwriting style before auditing genuine errors to avoid both autocorrect and phantom gibberish.
 */
export const TRANSCRIPTION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    pages_detected: {
      type: 'integer',
      description: 'Total count of handwritten exam pages visible in the uploaded file.'
    },
    writer_handwriting_profile: {
      type: 'string',
      description: 'Brief calibration note describing THIS writer\'s penmanship quirks observed in unambiguous words (e.g. short ascender stems, narrow closed loops, fast cursive ligatures) so messy strokes are decoded as their intended letters.'
    },
    genuine_spelling_errors: {
      type: 'array',
      items: { type: 'string' },
      description: 'ONLY unmistakable genuine spelling errors (clearly extra/doubled letters, omitted letters, wrong vowels) and unexpected mid-sentence capitals actually written by the student; never invent errors from messy cursive letterforms.'
    },
    transcription: {
      type: 'string',
      description:
        'Complete verbatim transcription across all pages. Separate every distinct or indented handwritten paragraph with a blank line (\\n\\n); NEVER merge separate paragraphs into one block. Only join text across a page break when the bottom of one page clearly continues mid-sentence without indentation onto the next page. Keep genuine spelling/grammar/punctuation/case errors verbatim, decode messy penmanship accurately, and omit crossed-out text.'
    }
  },
  required: ['pages_detected', 'writer_handwriting_profile', 'genuine_spelling_errors', 'transcription']
} as const;

/**
 * Structured JSON Schema for Background AI Content Detection & Academic Integrity Screening.
 */
export const AI_DETECTION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    overall_probability: {
      type: 'integer',
      description:
        'Estimated percentage probability (0 to 100) that the submission contains substantial AI-generated or AI-rewritten phrasing.'
    },
    confidence: {
      type: 'string',
      enum: ['LOW', 'MEDIUM', 'HIGH'],
      description: 'Confidence level in the probabilistic estimate given text length and ESL context.'
    },
    stylometric_score: {
      type: 'integer',
      description: '0-100 stylometric uniformity / formulaic LLM phrasing indicator.'
    },
    burstiness_score: {
      type: 'integer',
      description:
        '0-100 AI-likeness indicator derived from low sentence-length variance and uniform structural rhythm (higher = more AI-like uniformity).'
    },
    perplexity_score: {
      type: 'integer',
      description:
        '0-100 AI-likeness indicator derived from predictable token transitions and generic polish (higher = lower human perplexity / more AI-like).'
    },
    summary: {
      type: 'string',
      description:
        'Concise 1-3 sentence neutral educator screening note explaining the statistical signals observed.'
    },
    flagged_sections: {
      type: 'array',
      description:
        'Up to 5 short verbatim excerpts from the student text that exhibit strong AI-assisted patterns (empty array if mostly human).',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          excerpt: {
            type: 'string',
            description: 'Verbatim excerpt copied from the student submission (max 400 chars).'
          },
          probability: {
            type: 'integer',
            description: 'Estimated AI-assistance probability (0 to 100) for this specific passage.'
          },
          signal_type: {
            type: 'string',
            enum: ['stylometric', 'burstiness', 'perplexity', 'mixed'],
            description: 'Primary statistical signal observed in this passage.'
          },
          reason: {
            type: 'string',
            description: 'Brief pedagogical explanation of the statistical indicator in this excerpt.'
          }
        },
        required: ['excerpt', 'probability', 'signal_type', 'reason']
      }
    }
  },
  required: [
    'overall_probability',
    'confidence',
    'stylometric_score',
    'burstiness_score',
    'perplexity_score',
    'summary',
    'flagged_sections'
  ]
} as const;
