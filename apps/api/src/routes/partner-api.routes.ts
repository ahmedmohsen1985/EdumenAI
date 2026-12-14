import path from 'node:path';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { PartnerApiKey, User } from '@prisma/client';
import multer from 'multer';
import type { UniversalPaperSkill } from '@edumenai/shared';
import { adminAuthMiddleware } from '../middleware/admin-auth.middleware.js';
import { requireRole } from '../middleware/auth.middleware.js';
import { requirePartnerApiKey } from '../middleware/partner-auth.middleware.js';
import { HttpError } from '../services/exercise.service.js';
import {
  buildPartnerOpenApiSpec,
  createPartnerApiKey,
  deletePartnerApiKey,
  getPartnerCatalog,
  listPartnerApiKeys,
  rotatePartnerApiKey,
  runPartnerGradePaper,
  runPartnerGradeSingle,
  runPartnerOcr,
  updatePartnerApiKey
} from '../services/partner-api.service.js';

const ALLOWED_IMAGE_AND_PDF_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/heic',
  'image/heif',
  'application/pdf'
];
const ALLOWED_IMAGE_AND_PDF_EXT = [
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.heic',
  '.heif'
];

function isAllowedMediaFile(file: Express.Multer.File | undefined): boolean {
  if (!file) return false;
  if (ALLOWED_IMAGE_AND_PDF_TYPES.includes(file.mimetype)) return true;
  const ext = path.extname(file.originalname).toLowerCase();
  return ALLOWED_IMAGE_AND_PDF_EXT.includes(ext);
}

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (isAllowedMediaFile(file)) {
      cb(null, true);
      return;
    }
    const err = new Error('Only image files or PDF documents are allowed.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    cb(err);
  }
});

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isPdf =
      file.mimetype === 'application/pdf' ||
      path.extname(file.originalname).toLowerCase() === '.pdf';
    if (isPdf) {
      cb(null, true);
      return;
    }
    const err = new Error('Only PDF documents are allowed.') as Error & { statusCode?: number };
    err.statusCode = 400;
    cb(err);
  }
});

const singleMediaUpload = (fieldName: string): RequestHandler =>
  mediaUpload.single(fieldName) as unknown as RequestHandler;

const singlePdfUpload = (fieldName: string): RequestHandler =>
  pdfUpload.single(fieldName) as unknown as RequestHandler;

function optionalStimulusUpload(fieldName: string): RequestHandler {
  const mw = singleMediaUpload(fieldName);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.is('multipart/form-data')) {
      mw(req, res, next);
      return;
    }
    next();
  };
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

function parseSkill(raw: unknown): UniversalPaperSkill {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'WRITING' || upper === 'READING') {
    return upper;
  }
  throw new HttpError(400, 'Skill must be WRITING or READING.', 'INVALID_SKILL');
}

// ==================== EXTERNAL STATELESS PARTNER API (/api/v1/partner) ====================

export const partnerV1Router = Router();

partnerV1Router.get('/openapi.json', (req: Request, res: Response): void => {
  const host = req.get('host') || 'localhost:4000';
  const spec = buildPartnerOpenApiSpec(`${req.protocol}://${host}`);
  res.json(spec);
});

partnerV1Router.get(
  '/catalog',
  requirePartnerApiKey('catalog:read'),
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const owner = res.locals.partnerOwner as User;
      const data = await getPartnerCatalog(owner);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

partnerV1Router.post(
  '/ocr',
  requirePartnerApiKey('ocr'),
  singleMediaUpload('file'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.file) {
        res.status(400).json({
          success: false,
          code: 'MISSING_FILE',
          error: 'An image or PDF file is required under field "file".'
        });
        return;
      }

      const owner = res.locals.partnerOwner as User;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const exerciseCode =
        typeof body.exerciseCode === 'string' && body.exerciseCode.trim()
          ? body.exerciseCode.trim()
          : undefined;
      const promptKey =
        typeof body.promptKey === 'string' && body.promptKey.trim()
          ? body.promptKey.trim()
          : undefined;

      const data = await runPartnerOcr({
        owner,
        fileBuffer: req.file.buffer,
        mimeType: req.file.mimetype || 'application/octet-stream',
        exerciseCode,
        promptKey
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

partnerV1Router.post(
  '/grade/single',
  requirePartnerApiKey('grade:single'),
  optionalStimulusUpload('stimulus'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const partnerKey = res.locals.partnerKey as PartnerApiKey | undefined;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const wantsIntegrity =
        body.includeIntegrity === true || body.includeIntegrity === 'true';
      if (wantsIntegrity && !partnerKey?.scopes.includes('integrity')) {
        res.status(403).json({
          success: false,
          code: 'INSUFFICIENT_SCOPE',
          error:
            'API key is missing required scope: "integrity". Enable the integrity scope on this Partner API key to run AI content screening.'
        });
        return;
      }

      const owner = res.locals.partnerOwner as User;
      const data = await runPartnerGradeSingle({
        owner,
        rawInput: req.body ?? {},
        stimulusFile: req.file
          ? {
              buffer: req.file.buffer,
              mimeType: req.file.mimetype || 'image/jpeg',
              originalname: req.file.originalname || 'stimulus.jpg'
            }
          : null
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

partnerV1Router.post(
  '/grade/paper',
  requirePartnerApiKey('grade:paper'),
  singlePdfUpload('pdf'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    req.setTimeout(240_000);
    try {
      const partnerKey = res.locals.partnerKey as PartnerApiKey | undefined;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const includeIntegrity =
        body.includeIntegrity === true || body.includeIntegrity === 'true';
      if (includeIntegrity && !partnerKey?.scopes.includes('integrity')) {
        res.status(403).json({
          success: false,
          code: 'INSUFFICIENT_SCOPE',
          error:
            'API key is missing required scope: "integrity". Enable the integrity scope on this Partner API key to run AI content screening.'
        });
        return;
      }

      if (!req.file) {
        res.status(400).json({
          success: false,
          code: 'MISSING_FILE',
          error: 'A student exam script PDF is required under field "pdf".'
        });
        return;
      }

      const owner = res.locals.partnerOwner as User;
      const skill = parseSkill(body.skill);
      const selectedExerciseCodes = parseCodeArray(body.selectedExerciseCodes);
      const markSchemeId =
        typeof body.markSchemeId === 'string' && body.markSchemeId.trim()
          ? body.markSchemeId.trim()
          : null;
      const confirmUnreadablePaperCode =
        body.confirmUnreadablePaperCode === true || body.confirmUnreadablePaperCode === 'true';

      const data = await runPartnerGradePaper({
        owner,
        pdfBuffer: req.file.buffer,
        fileName: req.file.originalname || 'exam-script.pdf',
        skill,
        selectedExerciseCodes,
        markSchemeId,
        confirmUnreadablePaperCode,
        includeIntegrity
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// ==================== PARTNER API KEY MANAGEMENT (/api/partner-keys) ====================

export const partnerKeysRouter = Router();

partnerKeysRouter.get(
  '/admin',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const viewerUser = (res.locals.authUser as User | undefined) ?? null;
      const ownerIdFilter =
        typeof req.query.ownerId === 'string' && req.query.ownerId.trim()
          ? req.query.ownerId.trim()
          : undefined;
      const data = await listPartnerApiKeys({
        viewerUser,
        isAdminScope: true,
        ownerIdFilter
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

partnerKeysRouter.post(
  '/admin',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const viewerUser = (res.locals.authUser as User | undefined) ?? null;
      const data = await createPartnerApiKey({
        viewerUser,
        isAdminScope: true,
        rawInput: req.body ?? {}
      });
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

const handleAdminUpdate = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const viewerUser = (res.locals.authUser as User | undefined) ?? null;
    const data = await updatePartnerApiKey({
      id: String(req.params.id || ''),
      viewerUser,
      isAdminScope: true,
      rawInput: req.body ?? {}
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

partnerKeysRouter.patch('/admin/:id', adminAuthMiddleware, handleAdminUpdate);
partnerKeysRouter.put('/admin/:id', adminAuthMiddleware, handleAdminUpdate);

partnerKeysRouter.post(
  '/admin/:id/rotate',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const viewerUser = (res.locals.authUser as User | undefined) ?? null;
      const data = await rotatePartnerApiKey({
        id: String(req.params.id || ''),
        viewerUser,
        isAdminScope: true
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

partnerKeysRouter.delete(
  '/admin/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const viewerUser = (res.locals.authUser as User | undefined) ?? null;
      const data = await deletePartnerApiKey({
        id: String(req.params.id || ''),
        viewerUser,
        isAdminScope: true
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

partnerKeysRouter.get(
  '/my',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const viewerUser = res.locals.authUser as User;
      const data = await listPartnerApiKeys({
        viewerUser,
        isAdminScope: false
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

partnerKeysRouter.post(
  '/my',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const viewerUser = res.locals.authUser as User;
      const data = await createPartnerApiKey({
        viewerUser,
        isAdminScope: false,
        rawInput: req.body ?? {}
      });
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

const handleMyUpdate = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const viewerUser = res.locals.authUser as User;
    const data = await updatePartnerApiKey({
      id: String(req.params.id || ''),
      viewerUser,
      isAdminScope: false,
      rawInput: req.body ?? {}
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

partnerKeysRouter.patch('/my/:id', requireRole('INSTRUCTOR', 'ADMIN'), handleMyUpdate);
partnerKeysRouter.put('/my/:id', requireRole('INSTRUCTOR', 'ADMIN'), handleMyUpdate);

partnerKeysRouter.post(
  '/my/:id/rotate',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const viewerUser = res.locals.authUser as User;
      const data = await rotatePartnerApiKey({
        id: String(req.params.id || ''),
        viewerUser,
        isAdminScope: false
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

partnerKeysRouter.delete(
  '/my/:id',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const viewerUser = res.locals.authUser as User;
      const data = await deletePartnerApiKey({
        id: String(req.params.id || ''),
        viewerUser,
        isAdminScope: false
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);
