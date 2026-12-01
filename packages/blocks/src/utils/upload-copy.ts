export type UploadFileMode = 'images' | 'pdf' | 'both';
export type UploadCopyKind = 'media' | 'ocr';

export interface ResolvedUploadFileMode {
  acceptList: string[];
  acceptsImages: boolean;
  acceptsPdf: boolean;
  mode: UploadFileMode;
}

export interface MediaUploadCopy {
  badge: string;
  dropzoneTitle: string;
  unsupportedError: string;
  defaultDescription: string;
}

export interface OcrUploadCopy {
  defaultDescription: string;
  unsupportedError: string;
}

const DEFAULT_ACCEPT_LIST = ['image/*', 'application/pdf'];

export const MEDIA_UPLOAD_DEFAULT_DESCRIPTIONS: Record<UploadFileMode, string> = {
  images:
    'Upload an image stimulus for the AI Examiner to reference while grading your response.',
  pdf: 'Upload a PDF stimulus for the AI Examiner to reference while grading your response.',
  both: 'Upload an image or PDF stimulus for the AI Examiner to reference while grading your response.'
};

export const OCR_UPLOAD_DEFAULT_DESCRIPTIONS: Record<UploadFileMode, string> = {
  images: 'Upload an image for AI extraction.',
  pdf: 'Upload a PDF document for AI extraction.',
  both: 'Upload an image or PDF for AI extraction.'
};

const MEDIA_UPLOAD_COPY: Record<UploadFileMode, MediaUploadCopy> = {
  images: {
    badge: 'Direct Image Stimulus',
    dropzoneTitle: 'Drop an image here, or click to browse',
    unsupportedError: 'Unsupported file type. Please upload an image (JPG, PNG, or WebP).',
    defaultDescription: MEDIA_UPLOAD_DEFAULT_DESCRIPTIONS.images
  },
  pdf: {
    badge: 'Direct PDF Stimulus',
    dropzoneTitle: 'Drop a PDF here, or click to browse',
    unsupportedError: 'Unsupported file type. Please upload a PDF document.',
    defaultDescription: MEDIA_UPLOAD_DEFAULT_DESCRIPTIONS.pdf
  },
  both: {
    badge: 'Direct Visual / PDF Stimulus',
    dropzoneTitle: 'Drop an image or PDF here, or click to browse',
    unsupportedError: 'Unsupported file type. Please upload an image or PDF.',
    defaultDescription: MEDIA_UPLOAD_DEFAULT_DESCRIPTIONS.both
  }
};

const OCR_UPLOAD_COPY: Record<UploadFileMode, OcrUploadCopy> = {
  images: {
    defaultDescription: OCR_UPLOAD_DEFAULT_DESCRIPTIONS.images,
    unsupportedError: 'Unsupported file type. Please upload an image (JPG, PNG, WEBP, HEIC).'
  },
  pdf: {
    defaultDescription: OCR_UPLOAD_DEFAULT_DESCRIPTIONS.pdf,
    unsupportedError: 'Unsupported file type. Please upload a PDF document.'
  },
  both: {
    defaultDescription: OCR_UPLOAD_DEFAULT_DESCRIPTIONS.both,
    unsupportedError: 'Unsupported file type. Please upload an image (JPG, PNG, WEBP) or PDF.'
  }
};

/** Resolve image/PDF acceptance flags from an upload block's `accept` array. */
export function resolveUploadFileMode(
  accept?: readonly string[] | null
): ResolvedUploadFileMode {
  const normalizedList =
    Array.isArray(accept) && accept.length > 0
      ? accept.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
      : DEFAULT_ACCEPT_LIST;

  const effectiveList = normalizedList.length > 0 ? normalizedList : DEFAULT_ACCEPT_LIST;
  const rawAcceptsImages = effectiveList.some((entry) => {
    const lower = entry.trim().toLowerCase();
    return lower.startsWith('image/') || lower === 'image/*';
  });
  const rawAcceptsPdf = effectiveList.some((entry) =>
    entry.trim().toLowerCase().includes('pdf')
  );

  if (!rawAcceptsImages && !rawAcceptsPdf) {
    return {
      acceptList: effectiveList,
      acceptsImages: true,
      acceptsPdf: true,
      mode: 'both'
    };
  }

  const mode: UploadFileMode =
    rawAcceptsImages && rawAcceptsPdf ? 'both' : rawAcceptsImages ? 'images' : 'pdf';

  return {
    acceptList: effectiveList,
    acceptsImages: rawAcceptsImages,
    acceptsPdf: rawAcceptsPdf,
    mode
  };
}

/** Canonical accept list corresponding to a simplified selector mode. */
export function acceptListForMode(mode: UploadFileMode): string[] {
  if (mode === 'images') return ['image/*'];
  if (mode === 'pdf') return ['application/pdf'];
  return ['image/*', 'application/pdf'];
}

export function getMediaUploadCopy(mode: UploadFileMode): MediaUploadCopy {
  return MEDIA_UPLOAD_COPY[mode];
}

export function getOcrUploadCopy(mode: UploadFileMode): OcrUploadCopy {
  return OCR_UPLOAD_COPY[mode];
}

export function isCanonicalUploadDescription(
  description: string | undefined,
  kind: UploadCopyKind
): boolean {
  const trimmed = (description ?? '').trim();
  if (!trimmed) return true;
  const bank =
    kind === 'media'
      ? Object.values(MEDIA_UPLOAD_DEFAULT_DESCRIPTIONS)
      : Object.values(OCR_UPLOAD_DEFAULT_DESCRIPTIONS);
  return bank.includes(trimmed);
}

/**
 * Return the right helper description for runtime display: if the author never
 * customized it beyond a canonical default, dynamically match the active file mode.
 */
export function resolveDynamicUploadDescription(
  description: string | undefined,
  mode: UploadFileMode,
  kind: UploadCopyKind
): string {
  const trimmed = (description ?? '').trim();
  if (isCanonicalUploadDescription(trimmed, kind)) {
    return kind === 'media'
      ? MEDIA_UPLOAD_DEFAULT_DESCRIPTIONS[mode]
      : OCR_UPLOAD_DEFAULT_DESCRIPTIONS[mode];
  }
  return trimmed;
}
