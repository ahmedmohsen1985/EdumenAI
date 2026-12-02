import path from 'node:path';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { User } from '@prisma/client';
import multer from 'multer';
import {
  generateReportPdfBytes,
  type MarkingReport,
  type PdfAudienceRole,
  type PersistedReport
} from '@edumenai/shared';
import { prisma } from '../lib/prisma.js';
import {
  deleteReportById,
  getPaperAssetForReport,
  getReportAccessContext,
  listReports
} from '../services/submission.service.js';
import { generateMarkedPaperPdfBuffer } from '../services/paper-pdf-annotator.service.js';
import { runAiContentScreeningForReport } from '../services/ai-detector.service.js';
import {
  dispatchGuardianAndInstructorTelegramReports,
  dispatchStudentTelegramReport,
  hasTeacherTelegramTargets,
  type TelegramStudentInfo
} from '../services/telegram.service.js';
import { isExplicitAdminAuthorized } from '../middleware/admin-auth.middleware.js';

const router = Router();

function isAllowedPdf(file: Express.Multer.File | undefined): boolean {
  if (!file) return false;
  if (file.mimetype === 'application/pdf') return true;
  return path.extname(file.originalname).toLowerCase() === '.pdf';
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024 // 15 MB
  },
  fileFilter: (_req, file, cb) => {
    if (isAllowedPdf(file)) {
      cb(null, true);
      return;
    }
    const err = new Error('Only PDF documents are allowed.') as Error & { statusCode?: number };
    err.statusCode = 400;
    cb(err);
  }
});

function singleFileUpload(fieldName: string): RequestHandler {
  return upload.single(fieldName) as unknown as RequestHandler;
}

function parseTargetIds(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const ids = raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    return ids.length > 0 ? ids : undefined;
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const ids = parsed.filter(
          (item): item is string => typeof item === 'string' && item.trim().length > 0
        );
        return ids.length > 0 ? ids : undefined;
      }
    } catch {
      return raw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    }
  }
  return undefined;
}

router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authUser = res.locals.authUser as User | undefined;
    const isAdminOverride = isExplicitAdminAuthorized(req, res);

    const exerciseCode =
      typeof req.query.exerciseCode === 'string' && req.query.exerciseCode.trim()
        ? req.query.exerciseCode.trim()
        : undefined;
    const studentId =
      typeof req.query.studentId === 'string' && req.query.studentId.trim()
        ? req.query.studentId.trim()
        : undefined;
    const instructorId =
      typeof req.query.instructorId === 'string' && req.query.instructorId.trim()
        ? req.query.instructorId.trim()
        : undefined;
    const search =
      typeof req.query.search === 'string' && req.query.search.trim()
        ? req.query.search.trim()
        : undefined;
    const flaggedOnly = req.query.flaggedOnly === 'true';
    const includePreview = req.query.includePreview === 'true' && isAdminOverride;
    const limit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 20;
    const offset = typeof req.query.offset === 'string' ? Number.parseInt(req.query.offset, 10) : 0;

    const data = await listReports({
      viewerUser: authUser ?? null,
      isAdminOverride,
      exerciseCode,
      studentId,
      instructorId,
      search,
      flaggedOnly,
      includePreview,
      limit: Number.isFinite(limit) ? limit : 20,
      offset: Number.isFinite(offset) ? offset : 0
    });

    res.json({
      success: true,
      data
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authUser = res.locals.authUser as User | undefined;
    const isAdminOverride = isExplicitAdminAuthorized(req, res);
    const ctx = await getReportAccessContext(
      String(req.params.id || ''),
      authUser ?? null,
      isAdminOverride
    );
    res.json({
      success: true,
      data: ctx.report
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/ai-detect', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reportId = String(req.params.id || '');
    const authUser = res.locals.authUser as User | undefined;
    const authorizedAdmin = isExplicitAdminAuthorized(req, res);

    if (!authorizedAdmin && !authUser) {
      res.status(401).json({
        success: false,
        code: 'AUTH_REQUIRED',
        error: 'Authentication is required.'
      });
      return;
    }

    const isAllowedStaff =
      authorizedAdmin ||
      authUser?.role === 'ADMIN' ||
      (authUser?.role === 'INSTRUCTOR' && authUser.accountStatus === 'ACTIVE');

    if (!isAllowedStaff) {
      res.status(403).json({
        success: false,
        code: 'FORBIDDEN',
        error: 'Only instructors and administrators can run AI content screening.'
      });
      return;
    }

    await getReportAccessContext(reportId, authUser ?? null, authorizedAdmin);
    const rawData = await runAiContentScreeningForReport(reportId, {
      manual: true,
      suppressTelegram: true,
      requestedByUser: authUser ?? null,
      isAdminOverride: authorizedAdmin
    });

    const isAdminCaller = Boolean(authorizedAdmin || authUser?.role === 'ADMIN');
    const data = isAdminCaller
      ? rawData
      : {
          ...rawData,
          provider: null,
          model: null,
          tokens: null,
          latencyMs: null
        };

    res.json({
      success: true,
      data
    });
  } catch (err) {
    next(err);
  }
});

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

router.get('/:id/marked-pdf', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reportId = String(req.params.id || '');
    const authUser = res.locals.authUser as User | undefined;
    const authorizedAdmin = isExplicitAdminAuthorized(req, res);

    const asset = await getPaperAssetForReport(reportId, authUser ?? null, authorizedAdmin);
    if (!asset || !asset.report.paperGradingResult) {
      res.status(404).json({
        success: false,
        code: 'MARKED_PDF_UNAVAILABLE',
        error: 'No marked paper PDF is available for this report.'
      });
      return;
    }

    const isStaff = Boolean(
      authorizedAdmin || authUser?.role === 'ADMIN' || authUser?.role === 'INSTRUCTOR'
    );
    const pdf = await generateMarkedPaperPdfBuffer({
      report: asset.report,
      grading: asset.report.paperGradingResult,
      sourcePdfBytes: asset.sourcePdf,
      includeIntegrity: isStaff,
      audience: isStaff ? 'instructor' : 'student'
    });

    const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${pdf.fileName}"`);
    res.send(pdf.buffer);
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:id/send-telegram',
  singleFileUpload('pdf'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const reportId = String(req.params.id || '');
      const authUser = res.locals.authUser as User | undefined;
      const authorizedAdmin = isExplicitAdminAuthorized(req, res);

      // Authorize caller access without ever leaking privileged Integrity fields to response
      const ctx = await getReportAccessContext(reportId, authUser ?? null, authorizedAdmin);

      // Load full report (+ raw source PDF if paper grader report) server-side
      const [privilegedCtx, privilegedAsset] = await Promise.all([
        getReportAccessContext(reportId, null, true),
        getPaperAssetForReport(reportId, null, true)
      ]);
      const baseReport = privilegedCtx.report;
      const sourcePdfBytes = privilegedAsset?.sourcePdf ?? null;
      const body = (req.body ?? {}) as Record<string, unknown>;

      const studentTelegram = authorizedAdmin
        ? typeof body.studentTelegram === 'string' && body.studentTelegram.trim()
          ? body.studentTelegram.trim()
          : typeof body.telegramId === 'string' && body.telegramId.trim()
            ? body.telegramId.trim()
            : ctx.studentTelegramId || undefined
        : ctx.studentTelegramId || undefined;

      const parentTelegramId = ctx.parentTelegramId || undefined;
      const ownerId = ctx.submissionInstructorId ?? ctx.exerciseOwnerId ?? null;
      const canSelectTargets =
        authorizedAdmin || (authUser?.role === 'INSTRUCTOR' && authUser.id === ownerId);
      const targetIds = canSelectTargets ? parseTargetIds(body.targetIds) : undefined;
      const exerciseTitle = baseReport.exerciseTitle || baseReport.exerciseCode.toUpperCase();

      const studentInfo: TelegramStudentInfo = {
        name: baseReport.studentName,
        ...(baseReport.studentClass ? { className: baseReport.studentClass } : {}),
        ...(baseReport.studentSchool ? { school: baseReport.studentSchool } : {}),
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

      // 1. Send clean Student PDF immediately (never includes Integrity data)
      const studentDispatchPromise = (async () => {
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
          exerciseTitle
        });
      })();

      // 2. For Parent & Instructor: wait briefly for AI screening settlement, then build & send Integrity PDFs
      const cleanedParent = parentTelegramId?.trim() || '';
      const hasParentRecipient = Boolean(
        cleanedParent &&
          /^-?\d+$/.test(cleanedParent) &&
          cleanedParent !== (studentTelegram?.trim() || '')
      );
      const hasInstructorTargets = await hasTeacherTelegramTargets(targetIds, { ownerId });

      const staffAndGuardianPromise = (async () => {
        if (!hasParentRecipient && !hasInstructorTargets) {
          return {
            targets: [] as Array<{ chatId: string; ok: boolean; error?: string }>,
            parent: null
          };
        }

        const settledReport = await waitForAiScreeningSettlement(reportId, baseReport);

        const [parentPdf, instructorPdf] = await Promise.all([
          hasParentRecipient
            ? buildPdfForAudience({
                report: settledReport,
                sourcePdfBytes,
                audience: 'parent',
                includeIntegrity: true
              })
            : Promise.resolve(null),
          hasInstructorTargets
            ? buildPdfForAudience({
                report: settledReport,
                sourcePdfBytes,
                audience: 'instructor',
                includeIntegrity: true
              })
            : Promise.resolve(null)
        ]);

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
          targetIds,
          exerciseTitle,
          ownerId
        });
      })();

      const [studentResult, staffAndGuardianResult] = await Promise.all([
        studentDispatchPromise,
        staffAndGuardianPromise
      ]);

      res.json({
        success: true,
        data: {
          targets: staffAndGuardianResult.targets,
          student: studentResult,
          parent: staffAndGuardianResult.parent
        }
      });
    } catch (err) {
      next(err);
    }
  }
);

router.delete('/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authUser = res.locals.authUser as User | undefined;
    const data = await deleteReportById(
      String(req.params.id || ''),
      authUser,
      isExplicitAdminAuthorized(req, res)
    );
    res.json({
      success: true,
      data
    });
  } catch (err) {
    next(err);
  }
});

export default router;
