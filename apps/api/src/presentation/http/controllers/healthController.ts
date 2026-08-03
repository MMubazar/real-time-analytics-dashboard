import type { Request, Response } from 'express';
import type { Container } from '../../../infrastructure/container';

/**
 * Health endpoint.
 *
 * Reports dependency status but still answers 200 when Redis is down, because the API
 * genuinely still serves traffic without a cache — just more slowly. Returning 503
 * there would make an orchestrator restart healthy instances during a cache outage and
 * turn degraded performance into a real one. MongoDB is different: with no database
 * there is nothing to serve, so that is a genuine 503.
 *
 * Probes come from `container.health` rather than from a direct import of the
 * connection module, because presentation must not reach into persistence.
 */
export function healthController(container: Container) {
  const startedAt = Date.now();

  return async (req: Request, res: Response): Promise<void> => {
    const [redisUp, mongoUp] = await Promise.all([
      container.health.redis(),
      Promise.resolve(container.health.mongo()),
    ]);

    const report = {
      status: mongoUp && redisUp ? ('ok' as const) : ('degraded' as const),
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      version: process.env['npm_package_version'] ?? '1.0.0',
      dependencies: {
        mongodb: mongoUp ? ('up' as const) : ('down' as const),
        redis: redisUp ? ('up' as const) : ('down' as const),
      },
    };

    res.status(mongoUp ? 200 : 503).json({
      success: mongoUp,
      data: report,
      meta: { requestId: req.id, tookMs: 0, cache: 'BYPASS' as const },
    });
  };
}
