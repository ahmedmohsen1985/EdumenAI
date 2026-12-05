import { Router, type NextFunction, type Request, type Response } from 'express';
import type { User } from '@prisma/client';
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
  saveExerciseDraftAdmin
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
import { getTokenConsumptionMetrics } from '../services/metrics.service.js';
import {
  buildMetricsCsv,
  buildMetricsWorkbookBuffer
} from '../services/metrics-export.service.js';

const router = Router();

router.use(adminAuthMiddleware);

const TelegramTestSchema = z.object({
  chatId: z.string().min(1),
  message: z.string().optional()
});

const PublishExerciseBodySchema = z
  .object({
    versionId: z.string().min(1).optional()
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
