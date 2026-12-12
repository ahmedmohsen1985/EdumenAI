import path from 'node:path';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { User } from '@prisma/client';
import multer from 'multer';
import { z } from 'zod';
import {
  AiProviderIdSchema,
  AiTaskTypeSchema,
  CreateTelegramTargetSchema,
  UpdateTelegramTargetSchema,
  UpsertAiProviderConfigSchema,
  UpsertAiTaskRouteSchema,
  UpsertTelegramConfigSchema
} from '@edumenai/shared';
import { adminAuthMiddleware } from '../middleware/admin-auth.middleware.js';
import {
  createExerciseAdmin,
  deleteExerciseAdmin,
  duplicateExerciseAdmin,
  getExerciseAdmin,
  listAllExercisesAdmin,
  publishExerciseAdmin,
  reorderExercisesAdmin,
  saveExerciseDraftAdmin,
  setExerciseVisibilityAdmin
} from '../services/exercise.service.js';
import {
  clearAiProviderApiKey,
  deleteAiTaskRoute,
  listAiProviderConfigs,
  listAiTaskRoutes,
  testAiProviderConnection,
  upsertAiProviderConfig,
  upsertAiTaskRoute
} from '../services/ai-settings.service.js';
import {
  getIntegrityConfig,
  updateIntegrityConfig
} from '../services/ai-detector.service.js';
import {
  createTelegramTarget,
  deleteTelegramTarget,
  getTelegramConfigView,
  listTelegramTargets,
  sendTelegramTestMessage,
  updateTelegramTarget,
  upsertTelegramConfig
} from '../services/telegram.service.js';
import { toAuthUserView } from '../services/auth.service.js';
import {
  createAdminPasswordResetLink,
  createUserAdmin,
  deleteUserAdmin,
  listUsersAdmin,
  updateUserAdmin
} from '../services/user-admin.service.js';
import {
  adjustUserCreditsAdmin,
  getBillingConfig,
  updateBillingConfig
} from '../services/credits.service.js';
import {
  deleteModelPricingOverride,
  listModelPricingOverrides,
  searchOpenRouterModels,
  upsertModelPricingOverride
} from '../services/openrouter-catalog.service.js';
import {
  getTokenConsumptionMetrics,
  resetFinanceCountersAdmin
} from '../services/metrics.service.js';
import {
  buildMetricsCsv,
  buildMetricsWorkbookBuffer
} from '../services/metrics-export.service.js';
import {
  isAllowedAudioUpload,
  MAX_AUDIO_BYTES,
  saveAudioAsset,
  transcribeAudioAsset
} from '../services/audio-asset.service.js';
import { importLegacyHtmlIntoExercise } from '../services/legacy-html-importer.service.js';
import { optimizeLegacyExercisesAdmin } from '../services/writing-prompt-optimizer.service.js';

const router = Router();

router.use(adminAuthMiddleware);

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

const legacyHtmlUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (ext === '.html' || ext === '.htm' || mime === 'text/html' || mime === 'application/xhtml+xml') {
      cb(null, true);
      return;
    }
    const err = new Error('Only HTML files (.html, .htm) are allowed.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    cb(err);
  }
});

const audioUploadMiddleware = audioUpload.fields([
  { name: 'audio', maxCount: 1 },
  { name: 'file', maxCount: 1 }
]) as unknown as RequestHandler;

const legacyHtmlUploadMiddleware = legacyHtmlUpload.single('file') as unknown as RequestHandler;

const TranscribeAudioBodySchema = z
  .object({
    prompt: z.string().max(2000).optional(),
    language: z.string().max(16).optional()
  })
  .optional();

const TelegramTestSchema = z.object({
  chatId: z.string().min(1),
  message: z.string().optional()
});

const PublishExerciseBodySchema = z
  .object({
    versionId: z.string().min(1).optional()
  })
  .optional();

const OptimizeLegacyPromptsBodySchema = z
  .object({
    dryRun: z.boolean().optional(),
    code: z.string().min(1).max(64).optional(),
    publish: z.boolean().optional()
  })
  .optional();

router.get('/auth/check', (_req: Request, res: Response): void => {
  const mode = typeof res.locals.adminAuthMode === 'string' ? res.locals.adminAuthMode : 'key';
  const authUser = res.locals.authUser as User | undefined;
  res.json({
    success: true,
    data: {
      authenticated: true,
      mode,
      user: authUser ? toAuthUserView(authUser) : null
    }
  });
});

// Exercise Studio CRUD & Publishing
router.get('/exercises', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await listAllExercisesAdmin();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/exercises', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await createExerciseAdmin(req.body);
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.put('/exercises/reorder', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await reorderExercisesAdmin(req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/exercises/optimize-legacy-prompts', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsedBody = OptimizeLegacyPromptsBodySchema.parse(req.body);
    const data = await optimizeLegacyExercisesAdmin({
      dryRun: parsedBody?.dryRun ?? false,
      code: parsedBody?.code,
      publish: parsedBody?.publish ?? true
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/exercises/:code', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await getExerciseAdmin(String(req.params.code || ''));
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.put('/exercises/:code/draft', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const code = String(req.params.code || '');
    const data = await saveExerciseDraftAdmin(code, req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/exercises/:code/publish', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const code = String(req.params.code || '');
    const parsedBody = PublishExerciseBodySchema.parse(req.body);
    const data = await publishExerciseAdmin(code, parsedBody?.versionId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.patch('/exercises/:code/visibility', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const code = String(req.params.code || '');
    const data = await setExerciseVisibilityAdmin(code, req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.delete('/exercises/:code', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const code = String(req.params.code || '');
    const data = await deleteExerciseAdmin(code);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/exercises/:code/duplicate', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const code = String(req.params.code || '');
    const data = await duplicateExerciseAdmin(code, req.body);
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/exercises/:code/import-legacy-html',
  (req: Request, res: Response, next: NextFunction): void => {
    if (req.is('multipart/form-data')) {
      legacyHtmlUploadMiddleware(req, res, next);
      return;
    }
    next();
  },
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const code = String(req.params.code || '');
      const authUser = res.locals.authUser as User | undefined;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const htmlContent = req.file
        ? req.file.buffer.toString('utf8')
        : typeof body.html === 'string'
          ? body.html
          : '';

      if (!htmlContent.trim()) {
        res.status(400).json({
          success: false,
          code: 'MISSING_HTML',
          error: 'Provide an .html file upload or JSON { html } payload.'
        });
        return;
      }

      const publish = body.publish === true || body.publish === 'true';
      const data = await importLegacyHtmlIntoExercise(code, htmlContent, {
        createdById: authUser?.id ?? null,
        publish
      });

      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// Listening Audio Assets & Transcription
router.post(
  '/audio/upload',
  audioUploadMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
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

      const authUser = res.locals.authUser as User | undefined;
      const data = await saveAudioAsset({
        buffer: file.buffer,
        fileName: file.originalname || 'listening-audio.mp3',
        mimeType: file.mimetype,
        createdById: authUser?.id ?? null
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
      const assetId = String(req.params.assetId || '');
      const authUser = res.locals.authUser as User | undefined;
      const parsedBody = TranscribeAudioBodySchema.parse(req.body);
      const result = await transcribeAudioAsset(assetId, authUser?.id ?? null, parsedBody);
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

// AI Settings
router.get('/settings/ai', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const [providers, routes] = await Promise.all([
      listAiProviderConfigs(),
      listAiTaskRoutes()
    ]);
    res.json({
      success: true,
      data: {
        providers,
        routes
      }
    });
  } catch (err) {
    next(err);
  }
});

router.put('/settings/ai/providers/:provider', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const provider = AiProviderIdSchema.parse(req.params.provider);
    const input = UpsertAiProviderConfigSchema.parse({
      ...(req.body ?? {}),
      provider
    });
    const data = await upsertAiProviderConfig(input);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.delete('/settings/ai/providers/:provider/key', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const provider = AiProviderIdSchema.parse(req.params.provider);
    const data = await clearAiProviderApiKey(provider);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/settings/ai/providers/:provider/test', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const provider = AiProviderIdSchema.parse(req.params.provider);
    const rawBodyKey = (req.body as Record<string, unknown> | undefined)?.apiKey;
    const overrideKey =
      typeof rawBodyKey === 'string' && rawBodyKey.trim().length > 0
        ? rawBodyKey.trim()
        : undefined;
    const data = await testAiProviderConnection(provider, overrideKey);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.put('/settings/ai/routes/:taskType', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const taskType = AiTaskTypeSchema.parse(req.params.taskType);
    const input = UpsertAiTaskRouteSchema.parse({
      ...(req.body ?? {}),
      taskType
    });
    const data = await upsertAiTaskRoute(input);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.delete('/settings/ai/routes/:taskType', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const taskType = AiTaskTypeSchema.parse(req.params.taskType);
    await deleteAiTaskRoute(taskType);
    res.json({ success: true, data: { deleted: true, taskType } });
  } catch (err) {
    next(err);
  }
});

router.get('/settings/ai/models', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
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
      forInstructor: false,
      billingConfig
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

// Telegram Settings
router.get('/settings/telegram', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const [config, targets] = await Promise.all([
      getTelegramConfigView(),
      listTelegramTargets({ ownerId: null })
    ]);
    res.json({
      success: true,
      data: {
        config,
        targets
      }
    });
  } catch (err) {
    next(err);
  }
});

router.put('/settings/telegram', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const input = UpsertTelegramConfigSchema.parse(req.body ?? {});
    const data = await upsertTelegramConfig(input);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/settings/telegram/targets', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const input = CreateTelegramTargetSchema.parse(req.body ?? {});
    const data = await createTelegramTarget(input, { ownerId: null });
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.put('/settings/telegram/targets/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = String(req.params.id || '');
    const input = UpdateTelegramTargetSchema.parse(req.body ?? {});
    const data = await updateTelegramTarget(id, input, { ownerId: null });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.delete('/settings/telegram/targets/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = String(req.params.id || '');
    await deleteTelegramTarget(id, { ownerId: null });
    res.json({ success: true, data: { deleted: true, id } });
  } catch (err) {
    next(err);
  }
});

router.post('/settings/telegram/test', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const input = TelegramTestSchema.parse(req.body ?? {});
    const data = await sendTelegramTestMessage(input.chatId, input.message);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

// User Management & Instructor Approvals
router.get('/users', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const role = typeof req.query.role === 'string' ? req.query.role : undefined;
    const accountStatus =
      typeof req.query.accountStatus === 'string' ? req.query.accountStatus : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const limit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined;
    const offset =
      typeof req.query.offset === 'string' ? Number.parseInt(req.query.offset, 10) : undefined;

    const data = await listUsersAdmin({
      role,
      accountStatus,
      search,
      limit: Number.isFinite(limit) ? limit : undefined,
      offset: Number.isFinite(offset) ? offset : undefined
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/users', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await createUserAdmin(req.body);
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = String(req.params.id || '');
    const actorUser = res.locals.authUser as User | undefined;
    const data = await updateUserAdmin(id, req.body, actorUser?.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/reset-link', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = String(req.params.id || '');
    const data = await createAdminPasswordResetLink(id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.delete('/users/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = String(req.params.id || '');
    const actorUser = res.locals.authUser as User | undefined;
    const data = await deleteUserAdmin(id, actorUser?.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

// Billing Config, User Credit Adjustment & Token Metrics
router.get('/settings/billing', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await getBillingConfig();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.put('/settings/billing', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await updateBillingConfig(req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/settings/billing/models', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await listModelPricingOverrides();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.put('/settings/billing/models', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await upsertModelPricingOverride(req.body ?? {});
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.delete('/settings/billing/models/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await deleteModelPricingOverride(String(req.params.id || ''));
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/credits', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = String(req.params.id || '');
    const actorUser = res.locals.authUser as User | undefined;
    const data = await adjustUserCreditsAdmin(id, actorUser?.id ?? null, req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/metrics/tokens', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const rawDays = typeof req.query.days === 'string' ? Number.parseInt(req.query.days, 10) : 30;
    const days = Number.isFinite(rawDays) ? rawDays : 30;
    const model =
      typeof req.query.model === 'string' && req.query.model.trim()
        ? req.query.model.trim()
        : null;
    const data = await getTokenConsumptionMetrics(days, model);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/metrics/tokens/export', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const rawDays = typeof req.query.days === 'string' ? Number.parseInt(req.query.days, 10) : 30;
    const days = Number.isFinite(rawDays) ? rawDays : 30;
    const model =
      typeof req.query.model === 'string' && req.query.model.trim()
        ? req.query.model.trim()
        : null;
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
    const metrics = await getTokenConsumptionMetrics(days, model);
    const dateSlug = new Date().toISOString().slice(0, 10);

    if (format === 'xlsx') {
      const buffer = await buildMetricsWorkbookBuffer(metrics);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="edumenai-ai-metrics-${dateSlug}.xlsx"`
      );
      res.send(buffer);
      return;
    }

    const csv = buildMetricsCsv(metrics);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="edumenai-ai-metrics-${dateSlug}.csv"`
    );
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

router.post('/metrics/reset', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const actorUser = res.locals.authUser as User | undefined;
    const data = await resetFinanceCountersAdmin(req.body ?? {}, actorUser?.id ?? null);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

// Academic Integrity & AI Content Detector Settings
router.get('/settings/integrity', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await getIntegrityConfig();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.put('/settings/integrity', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await updateIntegrityConfig(req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default router;
