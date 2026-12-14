import {
  generateReportPdfBytes,
  type MarkingReport,
  type PdfAudienceRole,
  type PersistedReport
} from '@edumenai/shared';
import { prisma } from '../lib/prisma.js';
import { generateMarkedPaperPdfBuffer } from './paper-pdf-annotator.service.js';
import { getReportAccessContext } from './submission.service.js';
import {
  dispatchGuardianAndInstructorTelegramReports,
  dispatchStudentTelegramReport,
  hasTeacherTelegramTargets,
  isTelegramDeliveryEnabled,
  type TelegramApiResult,
  type TelegramAssessmentMeta,
  type TelegramStudentInfo,
  type TelegramTargetScope
} from './telegram.service.js';

const AI_SETTLEMENT_POLL_MS = 750;
const AI_SETTLEMENT_MAX_WAIT_MS = 15_000;

async function waitForAiScreeningSettlement(
  reportId: string,
  initialReport: PersistedReport
): Promise<PersistedReport> {
  const status = initialReport.aiDetection?.status;
  if (status !== 'PENDING' && status !== 'PROCESSING') {
    return initialReport;
  }

  const deadline = Date.now() + AI_SETTLEMENT_MAX_WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, AI_SETTLEMENT_POLL_MS));
    const current = await prisma.evaluationReport.findUnique({
      where: { id: reportId },
      select: { aiDetectionStatus: true }
    });
    const nextStatus = current?.aiDetectionStatus;
    if (!nextStatus || (nextStatus !== 'PENDING' && nextStatus !== 'PROCESSING')) {
      break;
    }
  }

  const refreshed = await getReportAccessContext(reportId, null, true);
  return refreshed.report;
}

async function buildPdfForAudience(params: {
  report: PersistedReport;
  sourcePdfBytes: Buffer | null;
  audience: PdfAudienceRole;
  includeIntegrity: boolean;
}): Promise<{ buffer: Buffer; fileName: string }> {
  const { report, sourcePdfBytes, audience, includeIntegrity } = params;
  if (report.paperGradingResult && sourcePdfBytes) {
    return generateMarkedPaperPdfBuffer({
      report,
      grading: report.paperGradingResult,
      sourcePdfBytes,
      includeIntegrity,
      audience
    });
  }
  const res = generateReportPdfBytes(report, { includeIntegrity, audience });
  return {
    buffer: Buffer.from(res.bytes),
    fileName: res.fileName
  };
}

function buildAssessmentMeta(report: PersistedReport): TelegramAssessmentMeta {
  const skill =
    report.interactiveReport?.skill ??
    report.paperGradingResult?.skill ??
    report.exerciseSkill ??
    null;
  const isInteractive = Boolean(report.interactiveReport);
  const isFullPaper = Boolean(report.paperGradingResult);

  let sectionSummary: string | null = null;
  if (report.interactiveReport) {
    const parts = Object.entries(report.interactiveReport.sectionScores)
      .sort(([aKey], [bKey]) => {
        const numA = Number(aKey);
        const numB = Number(bKey);
        if (Number.isFinite(numA) && Number.isFinite(numB)) {
          return numA - numB;
        }
        return aKey.localeCompare(bKey);
      })
      .map(([, sec]) => `${sec.title}: ${sec.earned}/${sec.max}`);
    if (parts.length > 0) {
      sectionSummary = parts.join(' | ');
    }
  } else if (report.paperGradingResult && report.paperGradingResult.questions.length > 0) {
    const totalsByEx = new Map<string, { awarded: number; max: number }>();
    for (const q of report.paperGradingResult.questions) {
      const code = q.exerciseCode.toUpperCase();
      const prev = totalsByEx.get(code) ?? { awarded: 0, max: 0 };
      prev.awarded += q.awardedMarks;
      prev.max += q.maxMarks;
      totalsByEx.set(code, prev);
    }
    const orderedCodes =
      report.paperGradingResult.selectedExerciseCodes.length > 0
        ? report.paperGradingResult.selectedExerciseCodes.map((c) => c.toUpperCase())
        : Array.from(totalsByEx.keys());
    const parts = orderedCodes
      .filter((code) => totalsByEx.has(code))
      .map((code) => {
        const entry = totalsByEx.get(code)!;
        return `${code}: ${entry.awarded}/${entry.max}`;
      });
    if (parts.length > 0) {
      sectionSummary = parts.join(' | ');
    }
  }

  return {
    skill,
    isInteractive,
    isFullPaper,
    sectionSummary
  };
}

export interface DispatchReportToTelegramResult {
  skipped?: boolean;
  skipReason?: 'TELEGRAM_DISABLED' | 'TEMPLATE_DISABLED';
  targets: Array<{ chatId: string; ok: boolean; error?: string }>;
  student: TelegramApiResult | null;
  parent: TelegramApiResult | null;
}

export async function dispatchReportToTelegramById(params: {
  reportId: string;
  studentTelegramOverride?: string;
  targetIdsOverride?: string[];
  respectTemplateDisable?: boolean;
}): Promise<DispatchReportToTelegramResult> {
  const privilegedCtx = await getReportAccessContext(params.reportId, null, true);

  if (params.respectTemplateDisable && !privilegedCtx.templateEnableTelegramSend) {
    return {
      skipped: true,
      skipReason: 'TEMPLATE_DISABLED',
      targets: [],
      student: null,
      parent: null
    };
  }

  if (!(await isTelegramDeliveryEnabled())) {
    return {
      skipped: true,
      skipReason: 'TELEGRAM_DISABLED',
      targets: [],
      student: null,
      parent: null
    };
  }

  const baseReport = privilegedCtx.report;
  // Load the source PDF directly (avoids a redundant heavy getReportAccessContext call)
  const paperAsset = baseReport.hasMarkedPdf
    ? await prisma.paperSubmissionAsset.findUnique({
        where: { submissionId: baseReport.submissionId },
        select: { sourcePdf: true }
      })
    : null;
  const sourcePdfBytes = paperAsset ? Buffer.from(paperAsset.sourcePdf) : null;
  const studentTelegram =
    params.studentTelegramOverride?.trim() || privilegedCtx.studentTelegramId?.trim() || undefined;
  const parentTelegramId = privilegedCtx.parentTelegramId?.trim() || undefined;
  const studentPhone = privilegedCtx.studentPhone?.trim() || undefined;
  const parentPhone = privilegedCtx.parentPhone?.trim() || undefined;
  const allowSameParentAndStudentId =
    privilegedCtx.studentRole === 'ADMIN' || privilegedCtx.studentRole === 'INSTRUCTOR';

  const exerciseOwnerId = privilegedCtx.exerciseOwnerId ?? null;
  const submissionInstructorIds = privilegedCtx.submissionInstructorIds;
  const templateTargetIds = privilegedCtx.templateTelegramTargetIds;
  const hasExplicitOverride = Boolean(
    params.targetIdsOverride && params.targetIdsOverride.length > 0
  );

  const targetScopes: TelegramTargetScope[] = [];
  if (hasExplicitOverride) {
    targetScopes.push({
      ownerId: exerciseOwnerId,
      targetIds: params.targetIdsOverride
    });
    if (
      privilegedCtx.submissionInstructorId &&
      privilegedCtx.submissionInstructorId !== exerciseOwnerId
    ) {
      targetScopes.push({
        ownerId: privilegedCtx.submissionInstructorId,
        targetIds: params.targetIdsOverride
      });
    }
    if (exerciseOwnerId === null && submissionInstructorIds.length > 0) {
      for (const instId of submissionInstructorIds) {
        targetScopes.push({ ownerId: instId });
      }
    }
  } else if (submissionInstructorIds.length > 0) {
    for (const instId of submissionInstructorIds) {
      const instTargetIds =
        exerciseOwnerId !== null && exerciseOwnerId === instId ? templateTargetIds : undefined;
      targetScopes.push({ ownerId: instId, targetIds: instTargetIds });
    }
    if (exerciseOwnerId !== null && !submissionInstructorIds.includes(exerciseOwnerId)) {
      targetScopes.push({ ownerId: exerciseOwnerId, targetIds: templateTargetIds });
    }
    if (exerciseOwnerId === null && templateTargetIds && templateTargetIds.length > 0) {
      targetScopes.push({ ownerId: null, targetIds: templateTargetIds });
    }
  } else {
    targetScopes.push({
      ownerId: exerciseOwnerId,
      targetIds: templateTargetIds
    });
  }

  const exerciseTitle = baseReport.exerciseTitle || baseReport.exerciseCode.toUpperCase();
  const assessmentMeta = buildAssessmentMeta(baseReport);

  const studentInfo: TelegramStudentInfo = {
    name: baseReport.studentName,
    ...(baseReport.studentClass ? { className: baseReport.studentClass } : {}),
    ...(baseReport.studentSchool ? { school: baseReport.studentSchool } : {}),
    ...(studentPhone ? { phone: studentPhone } : {}),
    ...(parentPhone ? { parentPhone } : {}),
    ...(studentTelegram ? { telegram: studentTelegram } : {}),
    ...(parentTelegramId ? { parentTelegramId } : {})
  };

  const evaluation: MarkingReport = {
    marks: baseReport.marks,
    justification: baseReport.justification,
    errors: baseReport.errors,
    content_feedback: baseReport.contentFeedback,
    corrected_version: baseReport.correctedVersion
  };

  // 1. Dispatch clean Student PDF immediately (never includes Integrity data)
  const studentDispatchPromise = (async (): Promise<TelegramApiResult | null> => {
    const cleanedStudent = studentTelegram?.trim();
    if (!cleanedStudent || !/^-?\d+$/.test(cleanedStudent)) {
      return null;
    }
    const stuPdf = await buildPdfForAudience({
      report: baseReport,
      sourcePdfBytes,
      audience: 'student',
      includeIntegrity: false
    });
    return dispatchStudentTelegramReport({
      studentInfo,
      evaluation,
      pdfBuffer: stuPdf.buffer,
      fileName: stuPdf.fileName,
      exerciseTitle,
      assessmentMeta
    });
  })();

  // 2. Dispatch Guardian & Instructor PDFs (with Integrity when available, plus matching ID support for Admin/Instructor testing)
  const cleanedParent = parentTelegramId?.trim() || '';
  const hasParentRecipient = Boolean(
    cleanedParent &&
      /^-?\d+$/.test(cleanedParent) &&
      (allowSameParentAndStudentId || cleanedParent !== (studentTelegram?.trim() || ''))
  );
  const hasInstructorTargets = await hasTeacherTelegramTargets(undefined, {
    targetScopes
  });

  const staffAndGuardianPromise = (async (): Promise<{
    targets: Array<{ chatId: string; ok: boolean; error?: string }>;
    parent: TelegramApiResult | null;
  }> => {
    if (!hasParentRecipient && !hasInstructorTargets) {
      return {
        targets: [],
        parent: null
      };
    }

    const settledReport = await waitForAiScreeningSettlement(params.reportId, baseReport);

    // Generate sequentially to cap peak memory (PDF generation is CPU/RAM heavy)
    const parentPdf = hasParentRecipient
      ? await buildPdfForAudience({
          report: settledReport,
          sourcePdfBytes,
          audience: 'parent',
          includeIntegrity: true
        })
      : null;
    const instructorPdf = hasInstructorTargets
      ? await buildPdfForAudience({
          report: settledReport,
          sourcePdfBytes,
          audience: 'instructor',
          includeIntegrity: true
        })
      : null;

    return dispatchGuardianAndInstructorTelegramReports({
      studentInfo,
      evaluation,
      ...(parentPdf
        ? {
            parentPdfBuffer: parentPdf.buffer,
            parentFileName: parentPdf.fileName
          }
        : {}),
      ...(instructorPdf
        ? {
            instructorPdfBuffer: instructorPdf.buffer,
            instructorFileName: instructorPdf.fileName
          }
        : {}),
      integrityReport: settledReport,
      exerciseTitle,
      targetScopes,
      allowSameParentAndStudentId,
      assessmentMeta
    });
  })();

  const [studentResult, staffAndGuardianResult] = await Promise.all([
    studentDispatchPromise,
    staffAndGuardianPromise
  ]);

  return {
    targets: staffAndGuardianResult.targets,
    student: studentResult,
    parent: staffAndGuardianResult.parent
  };
}
