import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { User } from '@prisma/client';
import multer from 'multer';
import { z } from 'zod';
import {
  CreateTelegramTargetSchema,
  UpdateTelegramTargetSchema
} from '@edumenai/shared';
import { requireRole } from '../middleware/auth.middleware.js';
import {
  cloneOfficialExerciseInstructor,
  createExerciseInstructor,
  deleteExerciseInstructor,
  duplicateExerciseInstructor,
  getExerciseInstructor,
  listExercisesForInstructor,
  publishExerciseInstructor,
  saveClonedExerciseConfigInstructor,
  saveExerciseDraftInstructor,
  setExerciseVisibilityInstructor
} from '../services/exercise.service.js';
import {
  getInstructorOverviewStats,
  listReports
} from '../services/submission.service.js';
import { getBillingConfig } from '../services/credits.service.js';
import {
  getInstructorAiPreferences,
  updateInstructorAiPreferences
} from '../services/instructor-ai.service.js';
import { searchOpenRouterModels } from '../services/openrouter-catalog.service.js';
import {
  createTelegramTarget,
  deleteTelegramTarget,
  getInstructorTelegramStatus,
  listTelegramTargets,
  sendTelegramTestMessage,
  updateTelegramTarget
} from '../services/telegram.service.js';
import {
  getAudioAssetById,
  isAllowedAudioUpload,
  MAX_AUDIO_BYTES,
  saveAudioAsset,
  transcribeAudioAsset
} from '../services/audio-asset.service.js';

const router = Router();

router.use(requireRole('INSTRUCTOR', 'ADMIN'));

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_BYTES },
  fileFilter: (_req, file, cb) => {
    if (isAllowedAudioUpload(file)) {
      cb(null, true);
      return;
    }
    const err = new Error(
      'Only MP3, WAV, M4A, OGG, or WEBM audio files are allowed.'
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    cb(err);
  }
});

const audioUploadMiddleware = audioUpload.fields([
  { name: 'audio', maxCount: 1 },
  { name: 'file', maxCount: 1 }
]) as unknown as RequestHandler;

const TranscribeAudioBodySchema = z
  .object({
    prompt: z.string().max(2000).optional(),
    language: z.string().max(16).optional()
  })
  .optional();

const PublishExerciseBodySchema = z
  .object({
    versionId: z.string().min(1).optional()
  })
  .optional();

const TelegramTestSchema = z.object({
  chatId: z.string().trim().min(1),
  message: z.string().max(1000).optional()
});

function parseBoundedInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number
): number {
  if (typeof raw !== 'string') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

router.get('/overview', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const stats = await getInstructorOverviewStats(reqUser.id);
    res.json({ success: true, data: stats });
  } catch (err) {
    next(err);
  }
});

router.get('/submissions', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const exerciseCode =
      typeof req.query.exerciseCode === 'string' && req.query.exerciseCode.trim()
        ? req.query.exerciseCode.trim()
        : undefined;
    const studentId =
      typeof req.query.studentId === 'string' && req.query.studentId.trim()
        ? req.query.studentId.trim()
        : undefined;
    const search =
      typeof req.query.search === 'string' && req.query.search.trim()
        ? req.query.search.trim()
        : undefined;
    const flaggedOnly = req.query.flaggedOnly === 'true';
    const limit = parseBoundedInt(req.query.limit, 25, 1, 100);
    const offset = parseBoundedInt(req.query.offset, 0, 0, 100_000);

    const data = await listReports({
      viewerUser: reqUser,
      exerciseCode,
      studentId,
      search,
      flaggedOnly,
      limit,
      offset
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/exercises', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const data = await listExercisesForInstructor(reqUser.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/exercises', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const created = await createExerciseInstructor(reqUser.id, req.body);
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

router.get('/exercises/:code', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const detail = await getExerciseInstructor(reqUser.id, req.params.code ?? '');
    res.json({ success: true, data: detail });
  } catch (err) {
    next(err);
  }
});

router.post('/exercises/clone-official/:code', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const cloned = await cloneOfficialExerciseInstructor(
      reqUser.id,
      req.params.code ?? '',
      req.body
    );
    res.status(201).json({ success: true, data: cloned });
  } catch (err) {
    next(err);
  }
});

router.put('/exercises/:code/clone-config', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const saved = await saveClonedExerciseConfigInstructor(
      reqUser.id,
      req.params.code ?? '',
      req.body
    );
    res.json({ success: true, data: saved });
  } catch (err) {
    next(err);
  }
});

router.put('/exercises/:code/draft', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const saved = await saveExerciseDraftInstructor(
      reqUser.id,
      req.params.code ?? '',
      req.body
    );
    res.json({ success: true, data: saved });
  } catch (err) {
    next(err);
  }
});

router.post('/exercises/:code/publish', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const parsed = PublishExerciseBodySchema.parse(req.body);
    const published = await publishExerciseInstructor(
      reqUser.id,
      req.params.code ?? '',
      parsed?.versionId
    );
    res.json({ success: true, data: published });
  } catch (err) {
    next(err);
  }
});

router.post('/exercises/:code/duplicate', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const duplicated = await duplicateExerciseInstructor(
      reqUser.id,
      req.params.code ?? '',
      req.body
    );
    res.status(201).json({ success: true, data: duplicated });
  } catch (err) {
    next(err);
  }
});

router.patch('/exercises/:code/visibility', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const data = await setExerciseVisibilityInstructor(reqUser.id, req.params.code ?? '', req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.delete('/exercises/:code', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const deleted = await deleteExerciseInstructor(reqUser.id, req.params.code ?? '');
    res.json({ success: true, data: deleted });
  } catch (err) {
    next(err);
  }
});

router.get('/telegram', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const [config, targets] = await Promise.all([
      getInstructorTelegramStatus(),
      listTelegramTargets({ ownerId: reqUser.id })
    ]);
    res.json({ success: true, data: { config, targets } });
  } catch (err) {
    next(err);
  }
});

router.post('/telegram/targets', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const input = CreateTelegramTargetSchema.parse(req.body ?? {});
    const target = await createTelegramTarget(input, { ownerId: reqUser.id });
    res.status(201).json({ success: true, data: target });
  } catch (err) {
    next(err);
  }
});

router.put('/telegram/targets/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const input = UpdateTelegramTargetSchema.parse(req.body ?? {});
    const target = await updateTelegramTarget(req.params.id ?? '', input, {
      ownerId: reqUser.id
    });
    res.json({ success: true, data: target });
  } catch (err) {
    next(err);
  }
});

router.delete('/telegram/targets/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const deleted = await deleteTelegramTarget(req.params.id ?? '', { ownerId: reqUser.id });
    res.json({ success: true, data: deleted });
  } catch (err) {
    next(err);
  }
});

router.post('/telegram/test', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const parsed = TelegramTestSchema.parse(req.body ?? {});

    if (reqUser.role !== 'ADMIN') {
      const ownedTargets = await listTelegramTargets({ ownerId: reqUser.id });
      const requestedChatId = parsed.chatId.trim();
      const ownsChat = ownedTargets.some((t) => t.chatId.trim() === requestedChatId);
      if (!ownsChat) {
        res.status(403).json({
          success: false,
          code: 'FORBIDDEN',
          error: 'You can only send test messages to Telegram targets you have configured.'
        });
        return;
      }
    }

    const result = await sendTelegramTestMessage(parsed.chatId, parsed.message);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

router.get('/ai/preferences', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const data = await getInstructorAiPreferences(reqUser.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.put('/ai/preferences', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const reqUser = res.locals.authUser as User;
    const data = await updateInstructorAiPreferences(reqUser.id, req.body ?? {});
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/ai/models', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const rawCapability = typeof req.query.capability === 'string' ? req.query.capability : 'all';
    const capability =
      rawCapability === 'vision' || rawCapability === 'evaluation' ? rawCapability : 'all';
    const refresh = req.query.refresh === 'true';
    const selectedModel =
      typeof req.query.selectedModel === 'string' && req.query.selectedModel.trim()
        ? req.query.selectedModel.trim()
        : undefined;
    const billingConfig = await getBillingConfig();

    const data = await searchOpenRouterModels({
      query,
      capability,
      refresh,
      selectedModel,
      forInstructor: true,
      billingConfig
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

// Listening Audio Upload & AI Transcription
router.post(
  '/audio/upload',
  audioUploadMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const reqUser = res.locals.authUser as User;
      const filesMap = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
      const file = filesMap.audio?.[0] ?? filesMap.file?.[0] ?? req.file;
      if (!file) {
        res.status(400).json({
          success: false,
          code: 'NO_AUDIO_FILE',
          error: 'No audio file provided (expected multipart field "audio" or "file").'
        });
        return;
      }

      const data = await saveAudioAsset({
        buffer: file.buffer,
        fileName: file.originalname || 'listening-audio.mp3',
        mimeType: file.mimetype,
        createdById: reqUser.id
      });

      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/audio/:assetId/transcribe',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const reqUser = res.locals.authUser as User;
      const assetId = String(req.params.assetId || '');
      const asset = await getAudioAssetById(assetId);
      if (
        reqUser.role !== 'ADMIN' &&
        (!asset.createdById || asset.createdById !== reqUser.id)
      ) {
        res.status(403).json({
          success: false,
          code: 'FORBIDDEN',
          error: 'You can only transcribe audio assets you uploaded.'
        });
        return;
      }

      const parsedBody = TranscribeAudioBodySchema.parse(req.body);
      const result = await transcribeAudioAsset(assetId, reqUser.id, parsedBody);
      res.json({
        success: true,
        data: {
          assetId: result.assetId,
          transcript: result.transcript,
          provider: result.provider,
          model: result.model
        }
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
