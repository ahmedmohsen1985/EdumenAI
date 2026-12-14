import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  CoTeacherRLSkillSchema,
  CreateCoTeacherExtractSchema,
  CreateCoTeacherPaperSchema,
  CreateCoTeacherPresetSchema,
  CreateCoTeacherTaskSchema,
  ImportCoTeacherRLBankSchema,
  SendCoTeacherMessageSchema,
  StartCoTeacherRLSessionSchema,
  StartCoTeacherSessionSchema,
  UpdateCoTeacherConfigSchema,
  UpdateCoTeacherPaperSchema,
  UpdateCoTeacherPresetSchema,
  UpsertCoTeacherPaperQuestionSchema,
  type CoTeacherAllPromptDefaultsView
} from '@edumenai/shared';
import { AiServiceError, type AiFilePayload } from '../ai-gateway/index.js';
import { logger } from '../lib/logger.js';
import { adminAuthMiddleware } from '../middleware/admin-auth.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { isAllowedAudioUpload, streamAudioAsset } from '../services/audio-asset.service.js';
import {
  createCoTeacherPreset,
  deleteCoTeacherPreset,
  listAdminCoTeacherPresets,
  listPublicCoTeacherPresets,
  updateCoTeacherPreset
} from '../services/co-teacher/co-teacher.presets.js';
import {
  createAdminPlatformTask,
  createCoTeacherExtract,
  createCoTeacherTask,
  deleteAdminPlatformTask,
  deleteCoTeacherExtract,
  deleteCoTeacherTask,
  finishCoTeacherSession,
  generateSessionPdfBuffer,
  getCoTeacherAdminConfig,
  getCoTeacherPublicConfig,
  getCoTeacherSessionById,
  getCoTeacherTaskAudioAsset,
  getCoTeacherTaskByShareCode,
  listAdminPlatformTasks,
  listCoTeacherExtracts,
  listInstructorCoTeacherSessions,
  listInstructorCoTeacherTasks,
  listStudentAvailableTasks,
  listStudentCoTeacherSessions,
  sendCoTeacherMessage,
  startOrResumeCoTeacherSession,
  transcribeCoTeacherHandwriting,
  updateCoTeacherConfig,
  updateCoTeacherExtractStatus
} from '../services/co-teacher/co-teacher.service.js';
import {
  getDefaultCoTeacherClosingPromptTemplate,
  getDefaultCoTeacherCoreTemplate,
  getDefaultCoTeacherExerciseModule,
  getDefaultCoTeacherTranscriptionPrompt
} from '../services/co-teacher/co-teacher.prompts.js';
import { importRLPapersIntoDb } from '../services/co-teacher/co-teacher-rl.importer.js';
import {
  DEFAULT_RL_SUMMARY_PROMPT,
  DEFAULT_RL_SYSTEM_PROMPT_CORE
} from '../services/co-teacher/co-teacher-rl.prompts.js';
import {
  createAdminRLPaper,
  deleteAdminRLPaper,
  deleteAdminRLPaperQuestion,
  getPublicRLPaperDetail,
  getRLPaperAudioAsset,
  listAdminRLPaperQuestions,
  listAdminRLPapers,
  listPublicRLPapers,
  setAdminRLPaperQuestionActive,
  startOrResumeRLSession,
  updateAdminRLPaper,
  uploadAdminRLPaperAudio,
  upsertAdminRLPaperQuestion
} from '../services/co-teacher/co-teacher-rl.service.js';
import { HttpError } from '../services/exercise.service.js';

const router: Router = Router();

const MAX_SCAN_FILES = 4;
const MAX_SCAN_FILE_BYTES = 6 * 1024 * 1024; // 6 MB per file
const MAX_SCAN_TOTAL_BYTES = 16 * 1024 * 1024; // 16 MB combined ceiling

function detectAllowedScanMime(buffer: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }
  // PDF: %PDF-
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return 'application/pdf';
  }
  return null;
}

const scanUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_SCAN_FILE_BYTES,
    files: MAX_SCAN_FILES
  },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'application/pdf'
    ];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new HttpError(400, 'Only JPG, PNG, WebP images or PDF files are supported.', 'INVALID_FILE_TYPE'));
    }
  }
});

function requireActiveUser(res: Response) {
  const user = res.locals.authUser;
  if (!user) {
    throw new HttpError(401, 'Please sign in to use EdumenAI Co-Teacher.', 'AUTH_REQUIRED');
  }
  if (user.accountStatus === 'PENDING_APPROVAL') {
    throw new HttpError(
      403,
      'Your account is pending administrator approval.',
      'ACCOUNT_PENDING_APPROVAL'
    );
  }
  if (user.accountStatus === 'SUSPENDED') {
    throw new HttpError(403, 'Your account is suspended.', 'ACCOUNT_SUSPENDED');
  }
  return user;
}

function requireInstructorOrAdmin(res: Response) {
  const user = requireActiveUser(res);
  if (user.role !== 'INSTRUCTOR' && user.role !== 'ADMIN') {
    throw new HttpError(403, 'Instructor or Admin access is required.', 'FORBIDDEN');
  }
  return user;
}

function handleAiError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof AiServiceError) {
    logger.warn(
      { code: err.code, provider: err.provider, model: err.model, message: err.message },
      '[CoTeacher] AI gateway error'
    );
    const statusCode = err.isQuotaError || err.code === 'QUOTA_EXCEEDED' ? 429 : 503;
    res.status(statusCode).json({
      success: false,
      code: err.isQuotaError ? 'CO_TEACHER_BUSY' : 'CO_TEACHER_UNAVAILABLE',
      error: err.isQuotaError
        ? 'EdumenAI Co-Teacher is experiencing high demand right now. Please try again in a moment.'
        : 'EdumenAI Co-Teacher is temporarily unavailable. Please try again shortly.'
    });
    return;
  }
  next(err);
}

// Public config & active presets (for dynamic dropdown)
router.get('/config', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await getCoTeacherPublicConfig();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/presets', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await listPublicCoTeacherPresets();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

// Tasks
router.post(
  '/tasks',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const parsed = CreateCoTeacherTaskSchema.parse(req.body ?? {});
      const data = await createCoTeacherTask(user, parsed);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/tasks/available',
  requireAuth,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const data = await listStudentAvailableTasks(user);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/tasks/:shareCode/audio',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const asset = await getCoTeacherTaskAudioAsset(user, String(req.params.shareCode || ''));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      await streamAudioAsset(
        asset.id,
        typeof req.headers.range === 'string' ? req.headers.range : undefined,
        res
      );
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/tasks/:shareCode',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const data = await getCoTeacherTaskByShareCode(user, String(req.params.shareCode || ''));
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/tasks/:id',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireInstructorOrAdmin(res);
      await deleteCoTeacherTask(user, String(req.params.id || ''));
      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }
);

// Sessions (Student & Preview)
router.get(
  '/sessions',
  requireAuth,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const data = await listStudentCoTeacherSessions(user);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/sessions/start',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const parsed = StartCoTeacherSessionSchema.parse(req.body ?? {});
      const data = await startOrResumeCoTeacherSession(user, parsed);
      res.status(201).json({ success: true, data });
    } catch (err) {
      handleAiError(err, res, next);
    }
  }
);

router.get(
  '/sessions/:id',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const data = await getCoTeacherSessionById(user, String(req.params.id || ''));
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/sessions/:id/messages',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const parsed = SendCoTeacherMessageSchema.parse(req.body ?? {});
      const data = await sendCoTeacherMessage(user, String(req.params.id || ''), parsed);
      res.json({ success: true, data });
    } catch (err) {
      handleAiError(err, res, next);
    }
  }
);

router.post(
  '/sessions/:id/transcribe',
  requireAuth,
  scanUpload.array('files', MAX_SCAN_FILES) as unknown as RequestHandler,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const uploaded = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (uploaded.length === 0) {
        throw new HttpError(400, 'Please upload at least one image or PDF.', 'FILES_REQUIRED');
      }
      if (uploaded.length > MAX_SCAN_FILES) {
        throw new HttpError(
          400,
          `Maximum ${MAX_SCAN_FILES} pages per upload.`,
          'TOO_MANY_PAGES'
        );
      }

      const totalBytes = uploaded.reduce((sum, f) => sum + (f.buffer?.byteLength ?? 0), 0);
      if (totalBytes > MAX_SCAN_TOTAL_BYTES) {
        throw new HttpError(
          413,
          'Combined upload size exceeds the 16 MB limit. Please upload fewer or smaller files.',
          'SCAN_PAYLOAD_TOO_LARGE'
        );
      }

      const payloads: AiFilePayload[] = uploaded.map((f) => {
        const verifiedMime = detectAllowedScanMime(f.buffer);
        if (!verifiedMime) {
          throw new HttpError(
            400,
            `File "${f.originalname || 'upload'}" is not a valid JPG, PNG, WebP image or PDF.`,
            'INVALID_FILE_SIGNATURE'
          );
        }
        return {
          base64: f.buffer.toString('base64'),
          mimeType: verifiedMime,
          filename: f.originalname || (verifiedMime === 'application/pdf' ? 'page.pdf' : 'page.jpg')
        };
      });
      const data = await transcribeCoTeacherHandwriting(
        user,
        String(req.params.id || ''),
        payloads
      );
      res.json({ success: true, data });
    } catch (err) {
      handleAiError(err, res, next);
    }
  }
);

router.post(
  '/sessions/:id/finish',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const data = await finishCoTeacherSession(user, String(req.params.id || ''));
      res.json({ success: true, data });
    } catch (err) {
      handleAiError(err, res, next);
    }
  }
);

router.get(
  '/sessions/:id/pdf',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const session = await getCoTeacherSessionById(user, String(req.params.id || ''));
      const requested = String(req.query.audience || 'student');
      const audience: 'student' | 'teacher' =
        requested === 'teacher' && (user.role === 'INSTRUCTOR' || user.role === 'ADMIN')
          ? 'teacher'
          : 'student';
      const { buffer, filename } = await generateSessionPdfBuffer(session.id, audience);
      const safeName = filename.replace(/[^\w.\- ]+/g, '_') || 'report.pdf';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  }
);

// Instructor Studio endpoints
router.get(
  '/instructor/tasks',
  requireAuth,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireInstructorOrAdmin(res);
      const data = await listInstructorCoTeacherTasks(user);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/instructor/sessions',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireInstructorOrAdmin(res);
      const classification =
        typeof req.query.classification === 'string' ? req.query.classification : undefined;
      const flaggedOnly = req.query.flaggedOnly === 'true';
      const data = await listInstructorCoTeacherSessions(user, { classification, flaggedOnly });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// Admin Studio endpoints
router.get(
  '/admin/tasks',
  adminAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await listAdminPlatformTasks();
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/tasks',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = CreateCoTeacherTaskSchema.parse(req.body ?? {});
      const data = await createAdminPlatformTask(res.locals.authUser ?? null, parsed);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/admin/tasks/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await deleteAdminPlatformTask(String(req.params.id || ''));
      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/admin/prompts/defaults',
  adminAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data: CoTeacherAllPromptDefaultsView = {
        writingCore: getDefaultCoTeacherCoreTemplate(),
        writingModules: {
          EX1_PHOTO: getDefaultCoTeacherExerciseModule('EX1_PHOTO'),
          EX2_EMAIL: getDefaultCoTeacherExerciseModule('EX2_EMAIL'),
          EX3_BLOG: getDefaultCoTeacherExerciseModule('EX3_BLOG'),
          EX3_REPORT: getDefaultCoTeacherExerciseModule('EX3_REPORT'),
          EX4_ARTICLE: getDefaultCoTeacherExerciseModule('EX4_ARTICLE')
        },
        writingTranscription: getDefaultCoTeacherTranscriptionPrompt(),
        writingClosing: getDefaultCoTeacherClosingPromptTemplate(),
        rlSystemPrompt: DEFAULT_RL_SYSTEM_PROMPT_CORE,
        rlSummaryPrompt: DEFAULT_RL_SUMMARY_PROMPT
      };
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/admin/config',
  adminAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await getCoTeacherAdminConfig();
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/admin/config',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = UpdateCoTeacherConfigSchema.parse(req.body ?? {});
      const data = await updateCoTeacherConfig(parsed);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/admin/extracts',
  adminAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await listCoTeacherExtracts();
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/extracts',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = CreateCoTeacherExtractSchema.parse(req.body ?? {});
      const data = await createCoTeacherExtract(parsed);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/admin/past-paper-extracts/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body ?? {});
      const data = await updateCoTeacherExtractStatus(String(req.params.id || ''), isActive);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/admin/extracts/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await deleteCoTeacherExtract(String(req.params.id || ''));
      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }
);

// Admin Dynamic Presets CRUD
router.get(
  '/admin/presets',
  adminAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await listAdminCoTeacherPresets();
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/presets',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = CreateCoTeacherPresetSchema.parse(req.body ?? {});
      const data = await createCoTeacherPreset(parsed);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/admin/presets/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = UpdateCoTeacherPresetSchema.parse(req.body ?? {});
      const data = await updateCoTeacherPreset(String(req.params.id || ''), parsed);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/admin/presets/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await deleteCoTeacherPreset(String(req.params.id || ''));
      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// Reading & Listening Co-Teacher (Student & Admin Bank)
// ============================================================================

const rlImportUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 45 * 1024 * 1024,
    files: 1
  }
});

const rlAudioUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
    files: 1
  },
  fileFilter: (_req, file, cb) => {
    if (isAllowedAudioUpload(file)) {
      cb(null, true);
    } else {
      cb(
        new HttpError(
          400,
          'Unsupported audio format. Allowed formats: MP3, WAV, M4A, OGG, WEBM.',
          'UNSUPPORTED_AUDIO_TYPE'
        )
      );
    }
  }
});

// Stream Listening paper audio using shared ExerciseAudioAsset service (authenticated + nosniff + Range)
router.get(
  '/rl/papers/:paperId/audio',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const isAdmin = user.role === 'ADMIN';
      const cfg = isAdmin ? undefined : await getCoTeacherAdminConfig();
      const asset = await getRLPaperAudioAsset(
        String(req.params.paperId || ''),
        isAdmin,
        cfg
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      await streamAudioAsset(
        asset.id,
        typeof req.headers.range === 'string' ? req.headers.range : undefined,
        res
      );
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/rl/papers',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const rawSkill = typeof req.query.skill === 'string' ? req.query.skill.toUpperCase() : undefined;
      const skill = rawSkill ? CoTeacherRLSkillSchema.parse(rawSkill) : undefined;
      const isAdmin = user.role === 'ADMIN';
      const cfg = isAdmin ? undefined : await getCoTeacherAdminConfig();
      const data = await listPublicRLPapers(skill, { isAdmin, config: cfg });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/rl/papers/:paperId',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const isAdmin = user.role === 'ADMIN';
      const cfg = isAdmin ? undefined : await getCoTeacherAdminConfig();
      const data = await getPublicRLPaperDetail(String(req.params.paperId || ''), {
        isAdmin,
        config: cfg
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/rl/sessions/start',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireActiveUser(res);
      const cfg = await getCoTeacherAdminConfig();
      const parsed = StartCoTeacherRLSessionSchema.parse(req.body ?? {});
      const data = await startOrResumeRLSession(user, cfg, parsed);
      res.status(201).json({ success: true, data });
    } catch (err) {
      handleAiError(err, res, next);
    }
  }
);

router.get(
  '/admin/rl/defaults',
  adminAuthMiddleware,
  async (_req: Request, res: Response): Promise<void> => {
    res.json({
      success: true,
      data: {
        systemPrompt: DEFAULT_RL_SYSTEM_PROMPT_CORE,
        summaryPrompt: DEFAULT_RL_SUMMARY_PROMPT
      }
    });
  }
);

router.get(
  '/admin/rl/papers',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawSkill = typeof req.query.skill === 'string' ? req.query.skill.toUpperCase() : undefined;
      const skill = rawSkill ? CoTeacherRLSkillSchema.parse(rawSkill) : undefined;
      const data = await listAdminRLPapers(skill);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/rl/papers',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = CreateCoTeacherPaperSchema.parse(req.body ?? {});
      const data = await createAdminRLPaper(parsed);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/admin/rl/papers/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = UpdateCoTeacherPaperSchema.parse(req.body ?? {});
      const data = await updateAdminRLPaper(String(req.params.id || ''), parsed);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/admin/rl/papers/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await deleteAdminRLPaper(String(req.params.id || ''));
      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/rl/papers/:id/audio',
  adminAuthMiddleware,
  rlAudioUpload.single('file') as unknown as RequestHandler,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const uploaded = req.file as Express.Multer.File | undefined;
      if (!uploaded) {
        throw new HttpError(400, 'Please select an audio file (MP3/WAV).', 'AUDIO_REQUIRED');
      }
      const data = await uploadAdminRLPaperAudio(String(req.params.id || ''), {
        buffer: uploaded.buffer,
        fileName: uploaded.originalname || 'listening.mp3',
        mimeType: uploaded.mimetype || 'audio/mpeg'
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/admin/rl/papers/:id/questions',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await listAdminRLPaperQuestions(String(req.params.id || ''));
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/rl/papers/:id/questions',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = UpsertCoTeacherPaperQuestionSchema.parse(req.body ?? {});
      const data = await upsertAdminRLPaperQuestion(String(req.params.id || ''), parsed);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/admin/rl/questions/:questionId',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body ?? {});
      const data = await setAdminRLPaperQuestionActive(
        String(req.params.questionId || ''),
        isActive
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/admin/rl/questions/:questionId',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await deleteAdminRLPaperQuestion(String(req.params.questionId || ''));
      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/rl/import',
  adminAuthMiddleware,
  rlImportUpload.single('file') as unknown as RequestHandler,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const uploadedFile = req.file as Express.Multer.File | undefined;
      const content = uploadedFile
        ? uploadedFile.buffer.toString('utf8')
        : typeof req.body?.content === 'string'
          ? req.body.content
          : '';
      const skillFilter =
        typeof req.body?.skillFilter === 'string'
          ? req.body.skillFilter.toUpperCase()
          : 'ALL';
      const overwriteRaw = req.body?.overwriteExisting;
      const overwriteExisting =
        overwriteRaw === undefined
          ? true
          : overwriteRaw === true || overwriteRaw === 'true';

      const parsed = ImportCoTeacherRLBankSchema.parse({
        content,
        skillFilter,
        overwriteExisting
      });
      const data = await importRLPapersIntoDb(parsed);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
