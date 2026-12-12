import { Router, type Request, type Response } from 'express';
import { checkDatabaseHealth } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';

const router = Router();

router.get('/health', async (_req: Request, res: Response): Promise<void> => {
  try {
    const dbHealth = await checkDatabaseHealth();
    const statusCode = dbHealth.connected ? 200 : 503;

    res.status(statusCode).json({
      status: dbHealth.connected ? 'ok' : 'degraded',
      db: dbHealth.connected ? 'connected' : 'error',
      timestamp: new Date().toISOString()
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Health check failed unexpectedly');
    res.status(503).json({
      status: 'degraded',
      db: 'error',
      timestamp: new Date().toISOString()
    });
  }
});

export default router;
