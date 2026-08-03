import {
  UserRole,
  analyticsFilterSchema,
  breakdownQuerySchema,
  exportQuerySchema,
  ingestBatchSchema,
  ingestEventSchema,
  loginSchema,
  ordersQuerySchema,
  paginationSchema,
  refreshSchema,
  registerSchema,
  timeSeriesQuerySchema,
  topProductsQuerySchema,
} from '@analytics/shared';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { Container } from '../../../infrastructure/container';
import { analyticsController } from '../controllers/analyticsController';
import { authController } from '../controllers/authController';
import { eventsController } from '../controllers/eventsController';
import { authenticate, authorize } from '../middleware/authenticate';
import { authLimiter } from '../middleware/rateLimit';
import { validate, validateQuery } from '../middleware/validate';

/**
 * Route table.
 *
 * `asyncHandler` wraps every controller because Express 5 forwards a rejected
 * promise to the error handler only for `async` handlers it recognises — wrapping
 * explicitly makes that guarantee unconditional and keeps every controller free of
 * try/catch boilerplate.
 *
 * Middleware order per route is load-bearing: `authenticate` before `authorize`
 * (there is no role to check without a user), and both before `validate` (an
 * unauthenticated caller should get 401, not a 400 that confirms which fields
 * exist).
 */
export function buildRoutes(container: Container): Router {
  const router = Router();
  const auth = authController(container);
  const analytics = analyticsController(container);
  const events = eventsController(container);

  const requireAuth = authenticate(container.tokens, container.repositories.users);
  const limitAuth = authLimiter({
    windowMs: container.env.RATE_LIMIT_WINDOW_MS,
    max: container.env.RATE_LIMIT_MAX,
    authMax: container.env.AUTH_RATE_LIMIT_MAX,
  });

  // -------------------------------------------------------------------------
  // Auth
  // -------------------------------------------------------------------------

  router.post('/auth/login', limitAuth, validate(loginSchema), asyncHandler(auth.login));
  router.post(
    '/auth/register',
    limitAuth,
    validate(registerSchema),
    asyncHandler(auth.register),
  );
  router.post('/auth/refresh', validate(refreshSchema), asyncHandler(auth.refresh));
  router.post('/auth/logout', validate(refreshSchema), asyncHandler(auth.logout));
  router.get('/auth/me', requireAuth, asyncHandler(auth.me));

  // Tenant list for the admin organization switcher. `authorize` gates the route and
  // the use case re-checks, because this enumerates every customer on the platform.
  router.get(
    '/organizations',
    requireAuth,
    authorize(UserRole.ADMIN),
    asyncHandler(auth.organizations),
  );

  // -------------------------------------------------------------------------
  // Analytics — every route is authenticated and viewer-readable
  // -------------------------------------------------------------------------

  const filterQuery = validate(analyticsFilterSchema, 'query');

  router.get(
    '/analytics/overview',
    requireAuth,
    filterQuery,
    asyncHandler(analytics.overview),
  );

  router.get(
    '/analytics/timeseries',
    requireAuth,
    validateQuery(analyticsFilterSchema, timeSeriesQuerySchema),
    asyncHandler(analytics.timeSeries),
  );

  router.get(
    '/analytics/revenue',
    requireAuth,
    filterQuery,
    asyncHandler(analytics.revenueSeries),
  );
  router.get(
    '/analytics/traffic',
    requireAuth,
    filterQuery,
    asyncHandler(analytics.trafficSeries),
  );
  router.get(
    '/analytics/users',
    requireAuth,
    filterQuery,
    asyncHandler(analytics.userGrowth),
  );
  router.get(
    '/analytics/conversions',
    requireAuth,
    filterQuery,
    asyncHandler(analytics.funnel),
  );
  router.get(
    '/analytics/heatmap',
    requireAuth,
    filterQuery,
    asyncHandler(analytics.heatmap),
  );
  router.get(
    '/analytics/activity',
    requireAuth,
    filterQuery,
    asyncHandler(analytics.activity),
  );

  router.get(
    '/analytics/breakdown',
    requireAuth,
    validateQuery(analyticsFilterSchema, breakdownQuerySchema),
    asyncHandler(analytics.breakdown),
  );

  router.get(
    '/analytics/products',
    requireAuth,
    validateQuery(analyticsFilterSchema, topProductsQuerySchema),
    asyncHandler(analytics.topProducts),
  );

  router.get(
    '/analytics/orders',
    requireAuth,
    validateQuery(analyticsFilterSchema, paginationSchema.and(ordersQuerySchema)),
    asyncHandler(analytics.orders),
  );

  router.get(
    '/analytics/sessions',
    requireAuth,
    validateQuery(analyticsFilterSchema, paginationSchema),
    asyncHandler(analytics.sessions),
  );

  // -------------------------------------------------------------------------
  // Write + export — manager and above
  // -------------------------------------------------------------------------

  router.post(
    '/events',
    requireAuth,
    authorize(UserRole.MANAGER),
    // Accepts either a single event or `{ events: [...] }`, so a browser beacon
    // and a server-side batch importer can both use one endpoint.
    validate(z.union([ingestBatchSchema, ingestEventSchema])),
    asyncHandler(events.ingest),
  );

  router.get(
    '/export',
    requireAuth,
    authorize(UserRole.MANAGER),
    validateQuery(analyticsFilterSchema, exportQuerySchema),
    asyncHandler(events.exportData),
  );

  return router;
}

/**
 * Forwards async rejections to the error handler.
 *
 * Controllers are written as two-argument `(req, res)` functions and never touch
 * `next`, so the rejection plumbing lives here in one place instead of a try/catch
 * in every handler.
 */
type Controller = (req: Request, res: Response) => Promise<void> | void;

function asyncHandler(handler: Controller): RequestHandler {
  return (req, res, next) => {
    void Promise.resolve(handler(req, res)).catch(next);
  };
}
