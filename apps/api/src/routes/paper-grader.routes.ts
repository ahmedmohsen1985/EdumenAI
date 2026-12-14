import path from 'node:path';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { User } from '@prisma/client';
import multer from 'multer';
import {
  UpdatePaperGraderGlobalVisibilitySchema,
  UpdatePaperGraderIntegritySchema,
  type UniversalPaperSkill
} from '@edumenai/shared';
import { adminAuthMiddleware, isExplicitAdminAuthorized } from '../middleware/admin-auth.middleware.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { getIntegrityConfig } from '../services/ai-detector.service.js';
import { HttpError } from '../services/exercise.service.js';
import {
  gradeUniversalPaperSubmission,
  preflightUniversalPaper
} from '../services/paper-grader.service.js';
import {
  assertViewerCanAccessPaperGrader,
  createReadingMarkScheme,
  createUniversalPromptExercise,
  deleteReadingMarkScheme,
  deleteUniversalPromptExercise,
  ensureUniversalPaperSeeded,
  extractAndCacheCustomMarkScheme,
  extractReadingMarkSchemeFromPdf,
  getInstructorPaperGraderSettings,
  getPaperGraderIntegrityConfig,
  getPaperGraderVisibilityForViewer,
  listReadingMarkSchemes,
  listUniversalPromptExercises,
  reorderReadingMarkSchemes,
  resolveOptedInWritingPaperInstructorId,
  setAdminPaperGraderVisibility,
  setPaperGraderIntegrityEnabled,
  updateInstructorPaperGraderSettings,
  updateReadingMarkScheme,
  updateUniversalPromptExercise
} from '../services/universal-paper.service.js';

const router = Router();

function isAllowedPdf(file: Express.Multer.File | undefined): boolean {
  if (!file) return false;
  if (file.mimetype === 'application/pdf') return true;
  return path.extname(file.originalname).toLowerCase() === '.pdf';
}

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024 // 20 MB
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

function singlePdfUpload(fieldName: string): RequestHandler {
  return pdfUpload.single(fieldName) as unknown as RequestHandler;
}

const dualPdfUpload = pdfUpload.fields([
  { name: 'pdf', maxCount: 1 },
  { name: 'customMarkSchemePdf', maxCount: 1 }
]) as unknown as RequestHandler;

function extractUploadedPdfFields(req: Request): {
  mainPdf: Express.Multer.File | undefined;
  customMsPdf: Express.Multer.File | undefined;
} {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  return {
    mainPdf: files?.pdf?.[0] ?? req.file,
    customMsPdf: files?.customMarkSchemePdf?.[0]
  };
}

function parseSkillParam(raw: string | undefined): UniversalPaperSkill {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'WRITING' || upper === 'READING' || upper === 'LISTENING') {
    return upper;
  }
  throw new HttpError(400, 'Skill must be WRITING, READING, or LISTENING.', 'INVALID_SKILL');
}

function parseCodeArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) {
          return parsed.map((v) => String(v).trim()).filter(Boolean);
        }
      } catch {
        // Fall through to comma split
      }
    }
    return trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

// ==================== STUDENT / PUBLIC CONFIG, VISIBILITY & SUBMIT ====================

router.get('/visibility', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authUser = res.locals.authUser as User | undefined;
    const isAdmin = isExplicitAdminAuthorized(req, res);
    const data = await getPaperGraderVisibilityForViewer(authUser ?? null, isAdmin);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/config/:skill', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const skill = parseSkillParam(req.params.skill);
    const authUser = res.locals.authUser as User | undefined;
    const isAdmin = isExplicitAdminAuthorized(req, res);
    const visibility = await assertViewerCanAccessPaperGrader(skill, authUser ?? null, isAdmin);

    const instructorId =
      typeof req.query.instructorId === 'string' && req.query.instructorId.trim()
        ? req.query.instructorId.trim()
        : null;
    const hasInstructorIdsParam = req.query.instructorIds !== undefined;
    const instructorIds = hasInstructorIdsParam ? parseCodeArray(req.query.instructorIds) : undefined;

    const [exercises, markSchemes, integrityCfg, seeded] = await Promise.all([
      listUniversalPromptExercises(skill, { onlyActive: true, includePrompts: false }),
      skill === 'READING' || skill === 'LISTENING'
        ? listReadingMarkSchemes({
            viewerUser: authUser ?? null,
            isAdmin,
            instructorId,
            ...(instructorIds !== undefined ? { instructorIds } : {}),
            onlyActive: true,
            includeSections: false
          })
        : Promise.resolve([]),
      getIntegrityConfig(),
      ensureUniversalPaperSeeded()
    ]);

    const systemExercise =
      skill === 'WRITING'
        ? seeded.writingExercise
        : skill === 'LISTENING'
          ? seeded.listeningExercise
          : seeded.readingExercise;

    let effectiveInstructorIds =
      instructorIds !== undefined
        ? instructorIds
        : instructorId
          ? [instructorId]
          : [];
    if (effectiveInstructorIds.length === 0 && authUser?.role === 'INSTRUCTOR' && !isAdmin) {
      effectiveInstructorIds = [authUser.id];
    }

    let effectiveIntegrityEnabled = false;
    if (skill === 'WRITING') {
      if (effectiveInstructorIds.length > 0) {
        effectiveIntegrityEnabled =
          (await resolveOptedInWritingPaperInstructorId(effectiveInstructorIds)) !== null;
      } else {
        effectiveIntegrityEnabled =
          integrityCfg.aiDetectorEnabled && systemExercise.integrityEnabled;
      }
    }

    res.json({
      success: true,
      data: {
        skill,
        exercises: exercises.map((ex) => ({ ...ex, prompts: [] })),
        markSchemes,
        visibility,
        integrityEnabled: effectiveIntegrityEnabled
      }
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/custom-mark-scheme/extract',
  requireAuth,
  singlePdfUpload('pdf'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      if (authUser.accountStatus !== 'ACTIVE') {
        throw new HttpError(
          403,
          'Your account must be active to extract a custom Mark Scheme.',
          'ACCOUNT_NOT_ACTIVE'
        );
      }

      if (!req.file?.buffer) {
        throw new HttpError(
          400,
          'Please upload a Reading or Listening Mark Scheme PDF.',
          'PDF_REQUIRED'
        );
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const skill = parseSkillParam(typeof body.skill === 'string' ? body.skill : '');
      if (skill !== 'READING' && skill !== 'LISTENING') {
        throw new HttpError(
          400,
          'Custom Mark Schemes are supported only for READING or LISTENING.',
          'INVALID_SKILL'
        );
      }

      const isAdmin = isExplicitAdminAuthorized(req, res);
      await assertViewerCanAccessPaperGrader(skill, authUser, isAdmin);

      const data = await extractAndCacheCustomMarkScheme(
        req.file.buffer,
        req.file.originalname || `custom-mark-scheme-${skill.toLowerCase()}.pdf`,
        skill,
        authUser
      );

      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/preflight',
  requireAuth,
  dualPdfUpload,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      if (authUser.accountStatus !== 'ACTIVE') {
        throw new HttpError(403, 'Your account must be active to verify exam papers.', 'ACCOUNT_NOT_ACTIVE');
      }

      const { mainPdf, customMsPdf } = extractUploadedPdfFields(req);
      if (!mainPdf?.buffer) {
        throw new HttpError(400, 'Please attach a PDF file to verify.', 'PDF_REQUIRED');
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const skill = parseSkillParam(typeof body.skill === 'string' ? body.skill : '');
      const isAdmin = isExplicitAdminAuthorized(req, res);
      await assertViewerCanAccessPaperGrader(skill, authUser, isAdmin);

      const instructorId =
        typeof body.instructorId === 'string' && body.instructorId.trim()
          ? body.instructorId.trim()
          : null;
      const instructorIds = parseCodeArray(body.instructorIds);
      const markSchemeId =
        typeof body.markSchemeId === 'string' && body.markSchemeId.trim()
          ? body.markSchemeId.trim()
          : null;
      const customMarkSchemeToken =
        typeof body.customMarkSchemeToken === 'string' && body.customMarkSchemeToken.trim()
          ? body.customMarkSchemeToken.trim()
          : null;

      const data = await preflightUniversalPaper({
        user: authUser,
        skill,
        pdfBuffer: mainPdf.buffer,
        fileName: mainPdf.originalname || `paper-${skill.toLowerCase()}.pdf`,
        instructorId,
        instructorIds,
        markSchemeId,
        customMarkSchemeToken,
        customMarkSchemePdfBuffer: customMsPdf?.buffer ?? null,
        customMarkSchemeFileName: customMsPdf?.originalname ?? null,
        isAdminOverride: isAdmin
      });

      res.json({
        success: true,
        data
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/submit',
  requireAuth,
  dualPdfUpload,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      if (authUser.accountStatus !== 'ACTIVE') {
        throw new HttpError(403, 'Your account must be active to submit assessments.', 'ACCOUNT_NOT_ACTIVE');
      }

      const { mainPdf, customMsPdf } = extractUploadedPdfFields(req);
      if (!mainPdf?.buffer) {
        throw new HttpError(400, 'Please attach a completed exam PDF file.', 'PDF_REQUIRED');
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const skill = parseSkillParam(typeof body.skill === 'string' ? body.skill : '');
      const isAdmin = isExplicitAdminAuthorized(req, res);
      await assertViewerCanAccessPaperGrader(skill, authUser, isAdmin);

      const selectedExerciseCodes = parseCodeArray(body.selectedExerciseCodes);
      const instructorId =
        typeof body.instructorId === 'string' && body.instructorId.trim()
          ? body.instructorId.trim()
          : null;
      const instructorIds = parseCodeArray(body.instructorIds);
      const markSchemeId =
        typeof body.markSchemeId === 'string' && body.markSchemeId.trim()
          ? body.markSchemeId.trim()
          : null;
      const customMarkSchemeToken =
        typeof body.customMarkSchemeToken === 'string' && body.customMarkSchemeToken.trim()
          ? body.customMarkSchemeToken.trim()
          : null;
      const confirmUnreadablePaperCode =
        body.confirmUnreadablePaperCode === true || body.confirmUnreadablePaperCode === 'true';

      const data = await gradeUniversalPaperSubmission({
        user: authUser,
        skill,
        selectedExerciseCodes,
        pdfBuffer: mainPdf.buffer,
        fileName: mainPdf.originalname || `paper-${skill.toLowerCase()}.pdf`,
        instructorId,
        instructorIds,
        markSchemeId,
        customMarkSchemeToken,
        customMarkSchemePdfBuffer: customMsPdf?.buffer ?? null,
        customMarkSchemeFileName: customMsPdf?.originalname ?? null,
        confirmUnreadablePaperCode,
        isAdminOverride: isAdmin
      });

      res.json({
        success: true,
        data
      });
    } catch (err) {
      next(err);
    }
  }
);

// ==================== ADMIN: VISIBILITY, UNIVERSAL PROMPTS & MARK SCHEMES ====================

router.patch(
  '/admin/visibility/:skill',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const skill = parseSkillParam(req.params.skill);
      const parsed = UpdatePaperGraderGlobalVisibilitySchema.parse(req.body ?? {});
      const data = await setAdminPaperGraderVisibility(skill, parsed.isVisible);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/admin/integrity',
  adminAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await getPaperGraderIntegrityConfig();
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/admin/integrity/:skill',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const skill = parseSkillParam(req.params.skill);
      const parsed = UpdatePaperGraderIntegritySchema.parse(req.body ?? {});
      const data = await setPaperGraderIntegrityEnabled(skill, parsed.integrityEnabled);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/admin/prompts',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawSkill = typeof req.query.skill === 'string' ? req.query.skill : undefined;
      const skill = rawSkill ? parseSkillParam(rawSkill) : undefined;
      const data = await listUniversalPromptExercises(skill, { onlyActive: false });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/prompts',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await createUniversalPromptExercise(req.body);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/admin/prompts/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await updateUniversalPromptExercise(String(req.params.id || ''), req.body);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/admin/prompts/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await deleteUniversalPromptExercise(String(req.params.id || ''));
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/admin/mark-schemes',
  adminAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await listReadingMarkSchemes({ isAdmin: true, onlyActive: false });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/mark-schemes',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await createReadingMarkScheme(req.body, null);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/admin/mark-schemes/reorder',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User | undefined;
      const data = await reorderReadingMarkSchemes(req.body, authUser ?? null, true);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/admin/mark-schemes/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User | undefined;
      const data = await updateReadingMarkScheme(
        String(req.params.id || ''),
        req.body,
        authUser ?? null,
        true
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/admin/mark-schemes/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User | undefined;
      const data = await deleteReadingMarkScheme(
        String(req.params.id || ''),
        authUser ?? null,
        true
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/mark-schemes/extract',
  adminAuthMiddleware,
  singlePdfUpload('pdf'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.file?.buffer) {
        throw new HttpError(400, 'Please upload a Reading or Listening Mark Scheme PDF.', 'PDF_REQUIRED');
      }
      const data = await extractReadingMarkSchemeFromPdf(
        req.file.buffer,
        req.file.originalname || 'mark-scheme.pdf'
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// ==================== INSTRUCTOR: SETTINGS, ASSIGNMENTS & PRIVATE READING MARK SCHEMES ====================

router.get(
  '/instructor/settings',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      const data = await getInstructorPaperGraderSettings(authUser.id);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/instructor/settings/:skill',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      const skill = parseSkillParam(req.params.skill);
      const data = await updateInstructorPaperGraderSettings(authUser.id, skill, req.body ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/instructor/mark-schemes',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      const data = await listReadingMarkSchemes({
        viewerUser: authUser,
        isAdmin: authUser.role === 'ADMIN',
        onlyActive: false
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/instructor/mark-schemes',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      const ownerId = authUser.role === 'ADMIN' ? null : authUser.id;
      const data = await createReadingMarkScheme(req.body, ownerId);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/instructor/mark-schemes/reorder',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      const data = await reorderReadingMarkSchemes(
        req.body,
        authUser,
        authUser.role === 'ADMIN'
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/instructor/mark-schemes/:id',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      const data = await updateReadingMarkScheme(
        String(req.params.id || ''),
        req.body,
        authUser,
        authUser.role === 'ADMIN'
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/instructor/mark-schemes/:id',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      const data = await deleteReadingMarkScheme(
        String(req.params.id || ''),
        authUser,
        authUser.role === 'ADMIN'
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/instructor/mark-schemes/extract',
  requireRole('INSTRUCTOR', 'ADMIN'),
  singlePdfUpload('pdf'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      if (!req.file?.buffer) {
        throw new HttpError(400, 'Please upload a Reading or Listening Mark Scheme PDF.', 'PDF_REQUIRED');
      }
      const data = await extractReadingMarkSchemeFromPdf(
        req.file.buffer,
        req.file.originalname || 'mark-scheme.pdf',
        { actorUser: authUser }
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// Helper export used cleanly if health/startup needs prisma warm
export { prisma };
export default router;
