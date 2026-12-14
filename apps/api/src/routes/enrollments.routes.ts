import { Router, type NextFunction, type Request, type Response } from 'express';
import type { User } from '@prisma/client';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import {
  deleteEnrollment,
  listMyEnrollments,
  listMyEnrollmentsPaginated,
  requestInstructorEnrollment,
  respondToEnrollment
} from '../services/enrollment.service.js';
import { HttpError } from '../services/exercise.service.js';

const router = Router();

router.get('/my', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authUser = res.locals.authUser as User;
    const isPaginated =
      req.query.paginated !== undefined ||
      req.query.limit !== undefined ||
      req.query.offset !== undefined ||
      req.query.status !== undefined ||
      req.query.search !== undefined;

    if (!isPaginated) {
      const data = await listMyEnrollments(authUser);
      res.json({ success: true, data });
      return;
    }

    const rawStatus =
      typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
    let status: 'PENDING' | 'APPROVED' | 'REJECTED' | undefined;
    if (rawStatus) {
      if (rawStatus === 'PENDING' || rawStatus === 'APPROVED' || rawStatus === 'REJECTED') {
        status = rawStatus;
      } else {
        throw new HttpError(
          400,
          'status must be one of PENDING, APPROVED, or REJECTED.',
          'VALIDATION_ERROR'
        );
      }
    }

    const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const rawOffset = typeof req.query.offset === 'string' ? Number(req.query.offset) : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;

    const data = await listMyEnrollmentsPaginated(authUser, {
      status,
      search,
      ...(rawLimit !== undefined && Number.isFinite(rawLimit) ? { limit: rawLimit } : {}),
      ...(rawOffset !== undefined && Number.isFinite(rawOffset) ? { offset: rawOffset } : {})
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/request',
  requireRole('STUDENT'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      const data = await requestInstructorEnrollment(authUser, req.body);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/:id/respond',
  requireRole('INSTRUCTOR', 'ADMIN'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      const id = String(req.params.id || '');
      const data = await respondToEnrollment(authUser, id, req.body);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/:id',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = res.locals.authUser as User;
      const id = String(req.params.id || '');
      const data = await deleteEnrollment(authUser, id);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
