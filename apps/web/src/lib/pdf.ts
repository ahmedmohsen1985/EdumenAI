import {
  buildReportPdfDocument,
  type GenerateReportPdfOptions,
  type PdfAudienceRole
} from '@edumenai/shared';
import type { jsPDF } from 'jspdf';
import type { PersistedReport } from '@edumenai/shared';

export type { GenerateReportPdfOptions, PdfAudienceRole };

export interface GeneratedPdfResult {
  doc: jsPDF;
  blob: Blob;
  fileName: string;
}

/** Browser wrapper that builds the shared PDF report and produces a downloadable Blob. */
export function generateReportPdf(
  report: PersistedReport,
  options?: GenerateReportPdfOptions
): GeneratedPdfResult {
  const { doc, fileName } = buildReportPdfDocument(report, options);
  const blob = doc.output('blob');
  return { doc, blob, fileName };
}
