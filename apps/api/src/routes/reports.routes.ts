import { Router, type NextFunction, type Request, type Response } from 'express';
import type { User } from '@prisma/client';
import {
  deleteReportById,
  getPaperAssetForReport,
  getReportAccessContext,
  listReports
} from '../services/submission.service.js';
import { generateMarkedPaperPdfBuffer } from '../services/paper-pdf-annotator.service.js';
import { runAiContentScreeningForReport } from '../services/ai-detector.service.js';
import { dispatchReportToTelegramById } from '../services/report-telegram-dispatch.service.js';
import { isExplicitAdminAuthorized } from '../middleware/admin-auth.middleware.js';

const router = Router();

function isActiveAdminUser(user: User | undefined): boolean {
  return Boolean(user && user.role === 'ADMIN' && user.accountStatus === 'ACTIVE');
}

function isActiveStaffUser(user: User | undefined): boolean {
  return Boolean(
    user &&
      user.accountStatus === 'ACTIVE' &&
      (user.role === 'ADMIN' || user.role === 'INSTRUCTOR')
  );
}

function sanitizeAsciiFileName(raw: string | null | undefined, fallback: string): string {
  const cleaned = String(raw ?? '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._]+/, '')
    .slice(0, 120);
  return cleaned || fallback;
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
      isActiveAdminUser(authUser) ||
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

    const isAdminCaller = Boolean(authorizedAdmin || isActiveAdminUser(authUser));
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

    const isStaff = Boolean(authorizedAdmin || isActiveStaffUser(authUser));
    const pdf = await generateMarkedPaperPdfBuffer({
      report: asset.report,
      grading: asset.report.paperGradingResult,
      sourcePdfBytes: asset.sourcePdf,
      includeIntegrity: isStaff,
      audience: isStaff ? 'instructor' : 'student'
    });

    const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
    const safeFileName = sanitizeAsciiFileName(pdf.fileName, 'marked-paper.pdf');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeFileName}"`);
    res.send(pdf.buffer);
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:id/send-telegram',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const reportId = String(req.params.id || '');
      const authUser = res.locals.authUser as User | undefined;
      const authorizedAdmin = isExplicitAdminAuthorized(req, res);

      // Authorize caller access without ever leaking privileged Integrity fields to response
      const ctx = await getReportAccessContext(reportId, authUser ?? null, authorizedAdmin);
      const body = (req.body ?? {}) as Record<string, unknown>;

      const studentTelegram = authorizedAdmin
        ? typeof body.studentTelegram === 'string' && body.studentTelegram.trim()
          ? body.studentTelegram.trim()
          : typeof body.telegramId === 'string' && body.telegramId.trim()
            ? body.telegramId.trim()
            : ctx.studentTelegramId || undefined
        : ctx.studentTelegramId || undefined;

      const ownerId = ctx.submissionInstructorId ?? ctx.exerciseOwnerId ?? null;
      const canSelectTargets =
        authorizedAdmin || (authUser?.role === 'INSTRUCTOR' && authUser.id === ownerId);
      const targetIds = canSelectTargets ? parseTargetIds(body.targetIds) : undefined;

      const dispatched = await dispatchReportToTelegramById({
        reportId,
        studentTelegramOverride: studentTelegram,
        targetIdsOverride: targetIds,
        respectTemplateDisable: false
      });

      res.json({
        success: true,
        data: {
          skipped: Boolean(dispatched.skipped),
          skipReason: dispatched.skipReason ?? null,
          targets: dispatched.targets,
          student: dispatched.student,
          parent: dispatched.parent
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
