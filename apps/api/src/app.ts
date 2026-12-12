import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import multer from 'multer';
import { Prisma, type User } from '@prisma/client';
import { ZodError } from 'zod';
import { env, resolveExplicitCorsOrigins } from './config/env.js';
import { logger } from './lib/logger.js';
import { createRateLimiter } from './lib/rate-limit.js';
import { AiServiceError } from './ai-gateway/index.js';
import { HttpError } from './services/exercise.service.js';
import { attachAuthMiddleware } from './middleware/auth.middleware.js';
import healthRoutes from './routes/health.routes.js';
import authRoutes from './routes/auth.routes.js';
import enrollmentsRoutes from './routes/enrollments.routes.js';
import notificationsRoutes from './routes/notifications.routes.js';
import creditsRoutes from './routes/credits.routes.js';
import instructorRoutes from './routes/instructor.routes.js';
import exercisesRoutes from './routes/exercises.routes.js';
import reportsRoutes from './routes/reports.routes.js';
import adminRoutes from './routes/admin.routes.js';
import paperGraderRoutes from './routes/paper-grader.routes.js';
import { partnerKeysRouter, partnerV1Router } from './routes/partner-api.routes.js';
import assistantRoutes from './routes/assistant.routes.js';
import coTeacherRoutes from './routes/co-teacher.routes.js';

const LARGE_JSON_ROUTES = [
  '/api/exercises',
  '/api/admin',
  '/api/instructor',
  '/api/paper-grader',
  '/api/co-teacher',
  '/api/v1/partner'
];

function resolveCorsOptions(): cors.CorsOptions {
  const exposedHeaders = ['Content-Range', 'Accept-Ranges', 'Content-Length'];

  if (env.nodeEnv === 'production') {
    const { origins, derivedFromAppBaseUrl } = resolveExplicitCorsOrigins();
    if (origins.length === 0) {
      throw new Error(
        'FATAL: CORS_ORIGIN must be explicitly configured (non-wildcard) or APP_BASE_URL must be a valid origin in production.'
      );
    }
    if (derivedFromAppBaseUrl) {
      logger.warn(
        { origins },
        'CORS_ORIGIN was unset or wildcard "*" in production; restricting CORS to explicit origin derived from APP_BASE_URL.'
      );
    }
    return {
      origin: origins.length === 1 ? origins[0] : origins,
      credentials: true,
      exposedHeaders
    };
  }

  if (!env.corsOrigin || env.corsOrigin === '*') {
    return { origin: true, credentials: true, exposedHeaders };
  }
  const origins = env.corsOrigin
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0 && o !== '*');
  if (origins.length === 0) {
    return { origin: true, credentials: true, exposedHeaders };
  }
  return {
    origin: origins.length === 1 ? origins[0] : origins,
    credentials: true,
    exposedHeaders
  };
}

export function createApp(): Express {
  const app = express();

  if (env.nodeEnv === 'production' && env.mailProvider === 'console') {
    logger.error(
      'CRITICAL: MAIL_PROVIDER is set to "console" in production. Verification OTP and password reset emails will not be delivered!'
    );
  }

  app.set('trust proxy', env.trustProxyHops);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );
  app.use(cors(resolveCorsOptions()));

  // Opt-in 16mb JSON body limit only on routes that accept base64 media payloads
  app.use(
    LARGE_JSON_ROUTES,
    express.json({ limit: '16mb' }),
    express.urlencoded({ extended: true, limit: '16mb' })
  );
  // Global 2mb body limit for all other routes
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.use(attachAuthMiddleware);

  // Tiered rate limiting — strict IP limits on auth endpoints
  const loginAccountLimiter = createRateLimiter({
    name: 'auth-login-acct',
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyGenerator: (req) => {
      const ip = req.ip || req.socket?.remoteAddress || 'unknown';
      const email =
        req.body && typeof (req.body as { email?: unknown }).email === 'string'
          ? (req.body as { email: string }).email.trim().toLowerCase().slice(0, 120)
          : '';
      return `ip:${ip}:email:${email}`;
    },
    message: 'Too many login attempts for this account. Please try again later.'
  });
  const loginIpLimiter = createRateLimiter({
    name: 'auth-login-ip',
    windowMs: 15 * 60 * 1000,
    max: 60,
    keyBy: 'ip',
    message: 'Too many login requests from this network. Please try again shortly.'
  });
  const registerLimiter = createRateLimiter({
    name: 'auth-register',
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyBy: 'ip',
    message: 'Too many registration attempts. Please try again later.'
  });
  const forgotPasswordLimiter = createRateLimiter({
    name: 'auth-forgot-password',
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyBy: 'ip',
    message: 'Too many password reset requests. Please try again later.'
  });
  const resetPasswordLimiter = createRateLimiter({
    name: 'auth-reset-password',
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyBy: 'ip',
    message: 'Too many password reset attempts. Please try again later.'
  });
  const twoFactorLimiter = createRateLimiter({
    name: 'auth-2fa',
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyBy: 'ip',
    message: 'Too many verification attempts. Please wait before trying again.'
  });
  const resendOtpLimiter = createRateLimiter({
    name: 'auth-resend-otp',
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyBy: 'ip',
    message: 'Too many verification code requests. Please wait before trying again.'
  });

  app.post('/api/auth/login', loginIpLimiter, loginAccountLimiter);
  app.post('/api/auth/register', registerLimiter);
  app.post('/api/auth/forgot-password', forgotPasswordLimiter);
  app.post('/api/auth/reset-password', resetPasswordLimiter);
  app.post('/api/auth/verify-registration', twoFactorLimiter);
  app.post('/api/auth/verify-2fa', twoFactorLimiter);
  app.use('/api/auth/2fa', twoFactorLimiter);
  app.post('/api/auth/resend-otp', resendOtpLimiter);

  // Moderate per-user/IP limits on AI, OCR, Paper Grader, Co-Teacher, and Assistant routes
  const exerciseOcrLimiter = createRateLimiter({
    name: 'ai-exercise-ocr',
    windowMs: 60 * 1000,
    max: 20,
    keyBy: 'userOrIp',
    methods: ['POST']
  });
  const exerciseEvalLimiter = createRateLimiter({
    name: 'ai-exercise-eval',
    windowMs: 60 * 1000,
    max: 12,
    keyBy: 'userOrIp',
    methods: ['POST']
  });
  const exerciseInteractiveLimiter = createRateLimiter({
    name: 'ai-exercise-interactive',
    windowMs: 60 * 1000,
    max: 30,
    keyBy: 'userOrIp',
    methods: ['POST']
  });
  const paperGraderLimiter = createRateLimiter({
    name: 'ai-paper-grader',
    windowMs: 60 * 1000,
    max: 15,
    keyBy: 'userOrIp',
    methods: ['POST']
  });
  const coTeacherLimiter = createRateLimiter({
    name: 'ai-co-teacher',
    windowMs: 60 * 1000,
    max: 30,
    keyBy: 'userOrIp',
    methods: ['POST']
  });
  const assistantLimiter = createRateLimiter({
    name: 'ai-assistant',
    windowMs: 60 * 1000,
    max: 30,
    keyBy: 'userOrIp',
    methods: ['POST']
  });

  app.post('/api/exercises/:code/ocr', exerciseOcrLimiter);
  app.post('/api/exercises/:code/evaluate', exerciseEvalLimiter);
  app.use('/api/exercises/:code/interactive', exerciseInteractiveLimiter);
  app.use('/api/paper-grader', paperGraderLimiter);
  app.use('/api/co-teacher', coTeacherLimiter);
  app.use('/api/assistant', assistantLimiter);

  // Routes
  app.use('/', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/enrollments', enrollmentsRoutes);
  app.use('/api/notifications', notificationsRoutes);
  app.use('/api/credits', creditsRoutes);
  app.use('/api/instructor', instructorRoutes);
  app.use('/api/exercises', exercisesRoutes);
  app.use('/api/paper-grader', paperGraderRoutes);
  app.use('/api/v1/partner', partnerV1Router);
  app.use('/api/partner-keys', partnerKeysRouter);
  app.use('/api/assistant', assistantRoutes);
  app.use('/api/co-teacher', coTeacherRoutes);
  app.use('/api/reports', reportsRoutes);
  app.use('/api/admin', adminRoutes);

  // 404 handler
  app.use((req: Request, res: Response): void => {
    res.status(404).json({
      success: false,
      code: 'NOT_FOUND',
      error: `Route ${req.method} ${req.originalUrl} not found.`
    });
  });

  // Unified error handler
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction): void => {
    if (res.headersSent) {
      next(err);
      return;
    }

    if (err instanceof AiServiceError) {
      const statusCode = err.isQuotaError || err.code === 'QUOTA_EXCEEDED' ? 429 : err.statusCode;
      const authUser = res.locals.authUser as User | undefined;
      const isAdminCaller = Boolean(
        res.locals.adminAuthMode ||
          (authUser?.role === 'ADMIN' && authUser.accountStatus === 'ACTIVE')
      );
      const safeErrorMessage = isAdminCaller
        ? err.message
        : err.isQuotaError || err.code === 'QUOTA_EXCEEDED'
          ? 'The AI service is temporarily busy. Please try again in a moment.'
          : statusCode >= 500
            ? 'AI processing failed. Please try again.'
            : 'Unable to process this request with the AI service. Please check your input and try again.';

      res.status(statusCode).json({
        success: false,
        code: err.code,
        isQuotaError: err.isQuotaError,
        ...(isAdminCaller && err.provider ? { provider: err.provider } : {}),
        ...(isAdminCaller && err.model ? { model: err.model } : {}),
        error: safeErrorMessage
      });
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        error: err.errors.map((e) => `${e.path.join('.') || 'body'}: ${e.message}`).join('; '),
        details: err.errors
      });
      return;
    }

    if (err instanceof multer.MulterError) {
      const statusCode = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      res.status(statusCode).json({
        success: false,
        code: err.code,
        error: err.message
      });
      return;
    }

    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2025') {
        res.status(404).json({
          success: false,
          code: 'NOT_FOUND',
          error: 'Requested record was not found.'
        });
        return;
      }
      if (err.code === 'P2002') {
        res.status(409).json({
          success: false,
          code: 'CONFLICT',
          error: 'A record with that unique identifier already exists.'
        });
        return;
      }
    }

    if (err instanceof HttpError) {
      res.status(err.statusCode).json({
        success: false,
        code: err.code,
        error: err.message
      });
      return;
    }

    const statusCandidate =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? (err as { statusCode?: unknown }).statusCode
        : typeof err === 'object' && err !== null && 'status' in err
          ? (err as { status?: unknown }).status
          : undefined;
    const statusCode =
      typeof statusCandidate === 'number' && statusCandidate >= 400 && statusCandidate < 600
        ? statusCandidate
        : 500;

    logger.error({ err }, 'Unhandled Express error');

    const safeMessage =
      statusCode >= 500 && env.nodeEnv === 'production'
        ? 'Internal server error'
        : err instanceof Error
          ? err.message
          : 'Internal server error';

    res.status(statusCode).json({
      success: false,
      code: statusCode === 400 ? 'BAD_REQUEST' : 'INTERNAL_SERVER_ERROR',
      error: safeMessage
    });
  });

  return app;
}

export default createApp;
