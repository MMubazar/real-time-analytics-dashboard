import { API_PREFIX } from '@analytics/shared';
import compression from 'compression';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { ForbiddenError } from '../../domain/errors/DomainError';
import type { Container } from '../../infrastructure/container';
import { healthController } from './controllers/healthController';
import { accessLog, requestContext } from './middleware/context';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { generalLimiter } from './middleware/rateLimit';
import { buildRoutes } from './routes';
import { buildOpenApiDocument } from './swagger';
import './types';

/**
 * Builds the Express application.
 *
 * Middleware order is the whole design of this file, and it is not arbitrary:
 *
 *  1. `trust proxy` — before anything reads `req.ip`.
 *  2. `helmet` — security headers on every response, including error responses.
 *  3. `requestContext` — everything after this can rely on `req.id` and `req.log`.
 *  4. `cors` — reject cross-origin before spending effort parsing a body.
 *  5. body parsers — with an explicit size limit.
 *  6. `compression` — after parsing, before routes.
 *  7. rate limit → routes → 404 → error handler, which must be last.
 *
 * Exported separately from `main.ts` so integration tests can mount the app with
 * Supertest without opening a port or starting the WebSocket server.
 */
export function createApp(container: Container): Express {
  const app = express();
  const { env } = container;

  // Required for `req.ip` and the rate limiter to see the real client address
  // behind a load balancer. Set to 1 rather than `true`: trusting the entire
  // X-Forwarded-For chain lets a client prepend a fake address and evade limits.
  app.set('trust proxy', 1);
  // The framework banner is free reconnaissance.
  app.disable('x-powered-by');

  app.use(
    helmet({
      // The API serves JSON, and Swagger UI needs inline styles and its own
      // scripts. A restrictive default CSP here would break the docs page while
      // protecting a surface that renders no HTML of its own.
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(requestContext(container.logger));

  app.use(
    cors({
      // A function rather than an array so a rejected origin produces a clear
      // domain error instead of a silently missing CORS header, which is one of
      // the harder frontend bugs to diagnose.
      origin(origin, callback) {
        // No Origin header: same-origin, curl, or a server-side call. Allowed.
        if (!origin) {
          callback(null, true);
          return;
        }
        if (env.CORS_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new ForbiddenError(`Origin '${origin}' is not allowed by CORS policy`));
      },
      credentials: true,
      // `X-Request-Id` is exposed so the browser can read it off a failed response
      // and surface it to the user for support.
      exposedHeaders: ['X-Cache', 'X-Request-Id', 'Content-Disposition'],
    }),
  );

  // 512kb comfortably fits a 500-event batch while refusing a body large enough to
  // be a memory-exhaustion attempt.
  app.use(express.json({ limit: '512kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));

  app.use(
    compression({
      // Below ~1kb, compression costs more in CPU and headers than it saves.
      threshold: 1024,
    }),
  );

  app.use(accessLog());

  app.use(
    generalLimiter({
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      max: env.RATE_LIMIT_MAX,
      authMax: env.AUTH_RATE_LIMIT_MAX,
    }),
  );

  // Unversioned on purpose: orchestrators and uptime probes should not have to
  // track an API version to check liveness.
  app.get('/health', healthController(container));

  const openApiDocument = buildOpenApiDocument(
    process.env['npm_package_version'] ?? '1.0.0',
  );

  app.get('/api/docs.json', (_req, res) => {
    res.json(openApiDocument);
  });

  app.use(
    '/api/docs',
    swaggerUi.serve,
    swaggerUi.setup(openApiDocument, {
      customSiteTitle: 'Analytics API — Reference',
      swaggerOptions: {
        // Endpoints stay collapsed: a fully expanded 18-endpoint document is a
        // wall of text nobody reads.
        docExpansion: 'list',
        persistAuthorization: true,
        tryItOutEnabled: true,
      },
    }),
  );

  app.use(API_PREFIX, buildRoutes(container));

  // Both must come last, and in this order.
  app.use(notFoundHandler());
  app.use(errorHandler());

  return app;
}
