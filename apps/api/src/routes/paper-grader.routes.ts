import path from 'node:path';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { User } from '@prisma/client';
import multer from 'multer';
import type { UniversalPaperSkill } from '@edumenai/shared';
import { adminAuthMiddleware, isExplicitAdminAuthorized } from '../middleware/admin-auth.middleware.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../services/exercise.service.js';
import {
  gradeUniversalPaperSubmission,
  preflightUniversalPaper
} from '../services/paper-grader.service.js';
import {
  createReadingMarkScheme,
  createUniversalPromptExercise,
  deleteReadingMarkScheme,
  deleteUniversalPromptExercise,
  extractReadingMarkSchemeFromPdf,
  listReadingMarkSchemes,
  listUniversalPromptExercises,
  reorderReadingMarkSchemes,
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

// ==================== STUDENT / PUBLIC CONFIG & SUBMIT ====================

router.get('/config/:skill', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const skill = parseSkillParam(req.params.skill);
    const authUser = res.locals.authUser as User | undefined;
    const isAdmin = isExplicitAdminAuthorized(req, res);
    const instructorId =
      typeof req.query.instructorId === 'string' && req.query.instructorId.trim()
        ? req.query.instructorId.trim()
        : null;

    const [exercises, markSchemes] = await Promise.all([
      listUniversalPromptExercises(skill, { onlyActive: true, includePrompts: false }),
      skill === 'READING' || skill === 'LISTENING'
        ? listReadingMarkSchemes({
            viewerUser: authUser ?? null,
            isAdmin,
            instructorId,
            onlyActive: true,
            includeSections: false
          })
        : Promise.resolve([])
    ]);

    res.json({
      success: true,
      data: {
        skill,
        exercises: exercises.map((ex) => ({ ...ex, prompts: [] })),
        markSchemes
      }
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/preflight',
  requireAuth,
  singlePdfUpload('pdf'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      if (authUser.accountStatus !== 'ACTIVE') {
        throw new HttpError(403, 'Your account must be active to verify exam papers.', 'ACCOUNT_NOT_ACTIVE');
      }

      if (!req.file?.buffer) {
        throw new HttpError(400, 'Please attach a PDF file to verify.', 'PDF_REQUIRED');
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const skill = parseSkillParam(typeof body.skill === 'string' ? body.skill : '');
      const instructorId =
        typeof body.instructorId === 'string' && body.instructorId.trim()
          ? body.instructorId.trim()
          : null;
      const markSchemeId =
        typeof body.markSchemeId === 'string' && body.markSchemeId.trim()
          ? body.markSchemeId.trim()
          : null;

      const data = await preflightUniversalPaper({
        user: authUser,
        skill,
        pdfBuffer: req.file.buffer,
        fileName: req.file.originalname || `paper-${skill.toLowerCase()}.pdf`,
        instructorId,
        markSchemeId,
        isAdminOverride: isExplicitAdminAuthorized(req, res)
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
  singlePdfUpload('pdf'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      if (authUser.accountStatus !== 'ACTIVE') {
        throw new HttpError(403, 'Your account must be active to submit assessments.', 'ACCOUNT_NOT_ACTIVE');
      }

      if (!req.file?.buffer) {
        throw new HttpError(400, 'Please attach a completed exam PDF file.', 'PDF_REQUIRED');
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const skill = parseSkillParam(typeof body.skill === 'string' ? body.skill : '');
      const selectedExerciseCodes = parseCodeArray(body.selectedExerciseCodes);
      const instructorId =
        typeof body.instructorId === 'string' && body.instructorId.trim()
          ? body.instructorId.trim()
          : null;
      const markSchemeId =
        typeof body.markSchemeId === 'string' && body.markSchemeId.trim()
          ? body.markSchemeId.trim()
          : null;
      const confirmUnreadablePaperCode =
        body.confirmUnreadablePaperCode === true || body.confirmUnreadablePaperCode === 'true';

      const data = await gradeUniversalPaperSubmission({
        user: authUser,
        skill,
        selectedExerciseCodes,
        pdfBuffer: req.file.buffer,
        fileName: req.file.originalname || `paper-${skill.toLowerCase()}.pdf`,
        instructorId,
        markSchemeId,
        confirmUnreadablePaperCode,
        isAdminOverride: isExplicitAdminAuthorized(req, res)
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

// ==================== ADMIN: UNIVERSAL PROMPTS & MARK SCHEMES ====================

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

// ==================== INSTRUCTOR: PRIVATE READING MARK SCHEMES ====================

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
