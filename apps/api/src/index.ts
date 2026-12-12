import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { getAiRuntimeSummary } from './services/ai-settings.service.js';
import { bootstrapAdminIfConfigured } from './services/auth.service.js';
import { startAiDetectorSweeper } from './services/ai-detector.service.js';

const AUTH_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const AUTH_CLEANUP_INITIAL_DELAY_MS = 30 * 1000;
const SHUTDOWN_FORCE_EXIT_MS = 10 * 1000;

async function purgeExpiredAuthRows(): Promise<void> {
  const now = new Date();
  const [challenges, resetTokens, sessions, trustedDevices] = await Promise.all([
    prisma.authChallenge.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.session.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.trustedDevice.deleteMany({ where: { expiresAt: { lt: now } } })
  ]);
  const total =
    challenges.count + resetTokens.count + sessions.count + trustedDevices.count;
  if (total > 0) {
    logger.info(
      {
        authChallenges: challenges.count,
        passwordResetTokens: resetTokens.count,
        sessions: sessions.count,
        trustedDevices: trustedDevices.count
      },
      'Purged expired authentication records'
    );
  }
}

const app = createApp();

const server = app.listen(env.port, '0.0.0.0', () => {
  logger.info({ port: env.port, host: '0.0.0.0', nodeEnv: env.nodeEnv }, 'EdumenAI API server started');

  void bootstrapAdminIfConfigured().catch((err: unknown) => {
    logger.warn({ err }, 'Failed to bootstrap admin account at startup');
  });

  try {
    startAiDetectorSweeper();
  } catch (err: unknown) {
    logger.warn({ err }, 'Failed to start AI detector stale-job sweeper');
  }

  void getAiRuntimeSummary()
    .then((aiSummary) => {
      logger.info({ ai: aiSummary }, 'Active AI runtime summary');
    })
    .catch((err: unknown) => {
      logger.warn({ err }, 'Failed to load AI runtime summary at startup');
    });
});

// Slightly above common 60s reverse-proxy (Traefik/Cloudflare) keep-alive timeouts
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const initialCleanupTimer = setTimeout(() => {
  void purgeExpiredAuthRows().catch((err: unknown) => {
    logger.warn({ err }, 'Initial expired auth record cleanup failed');
  });
}, AUTH_CLEANUP_INITIAL_DELAY_MS);
initialCleanupTimer.unref();

const dailyCleanupInterval = setInterval(() => {
  void purgeExpiredAuthRows().catch((err: unknown) => {
    logger.warn({ err }, 'Scheduled expired auth record cleanup failed');
  });
}, AUTH_CLEANUP_INTERVAL_MS);
dailyCleanupInterval.unref();

let isShuttingDown = false;

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;

  clearTimeout(initialCleanupTimer);
  clearInterval(dailyCleanupInterval);

  logger.info({ signal }, 'Shutdown signal received, closing HTTP server...');

  const forceExitTimer = setTimeout(() => {
    logger.error({ signal }, 'Graceful shutdown timed out after 10s; forcing exit');
    process.exit(1);
  }, SHUTDOWN_FORCE_EXIT_MS);
  forceExitTimer.unref();

  server.close(() => {
    void prisma
      .$disconnect()
      .then(() => {
        clearTimeout(forceExitTimer);
        logger.info('HTTP server and Prisma disconnected cleanly');
        process.exit(exitCode);
      })
      .catch((err: unknown) => {
        clearTimeout(forceExitTimer);
        logger.error({ err }, 'Error disconnecting Prisma during shutdown');
        process.exit(1);
      });
  });

  if (typeof server.closeIdleConnections === 'function') {
    server.closeIdleConnections();
  }
}

process.on('unhandledRejection', (reason: unknown) => {
  logger.error({ err: reason }, 'Unhandled promise rejection');
});

process.on('uncaughtException', (err: Error) => {
  logger.fatal({ err }, 'Uncaught exception — initiating shutdown');
  void shutdown('uncaughtException', 1);
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

export default app;
