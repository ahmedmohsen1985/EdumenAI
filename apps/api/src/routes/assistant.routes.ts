import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  AssistantChatRequestSchema,
  CreateAssistantKnowledgeEntrySchema,
  CreateAssistantProfileSchema,
  UpdateAssistantConfigSchema,
  UpdateAssistantKnowledgeEntrySchema,
  UpdateAssistantProfileSchema
} from '@edumenai/shared';
import { AiServiceError } from '../ai-gateway/index.js';
import { logger } from '../lib/logger.js';
import { adminAuthMiddleware } from '../middleware/admin-auth.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import {
  createKnowledgeEntry,
  deleteKnowledgeEntry,
  listKnowledgeEntries,
  updateKnowledgeEntry
} from '../services/assistant-knowledge.service.js';
import {
  createAssistantProfile,
  deleteAssistantProfile,
  getAssistantAdminConfig,
  getAssistantPublicConfig,
  listAssistantProfilesAdmin,
  runAssistantChat,
  updateAssistantConfig,
  updateAssistantProfile
} from '../services/assistant.service.js';
import { HttpError } from '../services/exercise.service.js';

const router: Router = Router();

// Public/authenticated widget config + enabled profiles (never exposes systemPrompt or model overrides)
router.get('/config', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await getAssistantPublicConfig();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

// Interactive multi-turn chat (authenticated ACTIVE users only)
router.post(
  '/chat',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = res.locals.authUser;
      if (!user) {
        throw new HttpError(401, 'Please sign in to use Ask EdumenAI.', 'AUTH_REQUIRED');
      }
      if (user.accountStatus === 'PENDING_APPROVAL') {
        throw new HttpError(
          403,
          'Your account is pending administrator approval.',
          'ACCOUNT_PENDING_APPROVAL'
        );
      }

      const parsed = AssistantChatRequestSchema.parse(req.body ?? {});
      const data = await runAssistantChat({
        user,
        profileSlug: parsed.profileSlug,
        messages: parsed.messages
      });

      res.json({ success: true, data });
    } catch (err) {
      if (err instanceof AiServiceError) {
        logger.warn(
          {
            code: err.code,
            provider: err.provider,
            model: err.model,
            message: err.message
          },
          '[Assistant] AI gateway error during chat'
        );
        const statusCode = err.isQuotaError || err.code === 'QUOTA_EXCEEDED' ? 429 : 503;
        res.status(statusCode).json({
          success: false,
          code: err.isQuotaError ? 'ASSISTANT_BUSY' : 'ASSISTANT_UNAVAILABLE',
          error: err.isQuotaError
            ? 'Ask EdumenAI is experiencing high demand right now. Please try again in a moment.'
            : 'Ask EdumenAI is temporarily unavailable. Please try again shortly.'
        });
        return;
      }
      next(err);
    }
  }
);

// Admin-only global assistant settings (master enable toggle & context window)
router.get(
  '/admin/config',
  adminAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await getAssistantAdminConfig();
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
      const input = UpdateAssistantConfigSchema.parse(req.body ?? {});
      const data = await updateAssistantConfig(input);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// Admin-only dynamic Assistant Profiles CRUD
router.get(
  '/admin/profiles',
  adminAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await listAssistantProfilesAdmin();
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/profiles',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const input = CreateAssistantProfileSchema.parse(req.body ?? {});
      const data = await createAssistantProfile(input);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/admin/profiles/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = String(req.params.id || '');
      const input = UpdateAssistantProfileSchema.parse(req.body ?? {});
      const data = await updateAssistantProfile(id, input);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/admin/profiles/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = String(req.params.id || '');
      const data = await deleteAssistantProfile(id);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// Admin-only Knowledge Base CRUD per assistant profile (zero-token dynamic retrieval)
router.get(
  '/admin/profiles/:profileId/knowledge',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const profileId = String(req.params.profileId || '');
      const data = await listKnowledgeEntries(profileId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/admin/profiles/:profileId/knowledge',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const profileId = String(req.params.profileId || '');
      const input = CreateAssistantKnowledgeEntrySchema.parse(req.body ?? {});
      const data = await createKnowledgeEntry(profileId, input);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/admin/profiles/:profileId/knowledge/:entryId',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const profileId = String(req.params.profileId || '');
      const entryId = String(req.params.entryId || '');
      const input = UpdateAssistantKnowledgeEntrySchema.parse(req.body ?? {});
      const data = await updateKnowledgeEntry(profileId, entryId, input);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/admin/profiles/:profileId/knowledge/:entryId',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const profileId = String(req.params.profileId || '');
      const entryId = String(req.params.entryId || '');
      const data = await deleteKnowledgeEntry(profileId, entryId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
