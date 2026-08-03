import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { ILogger } from '../../../application/ports/ILogger';

/** Header a load balancer or upstream gateway may already have set. */
const REQUEST_ID_HEADER = 'x-request-id';

/**
 * Establishes per-request context: an id, a bound logger, and a start timestamp.
 *
 * An inbound `X-Request-Id` is honoured rather than replaced, so a trace started at
 * the edge stays intact through this service. That is the difference between being
 * able to follow one user's failing request across the whole stack and having two
 * unrelated ids for the same event.
 *
 * The id is validated before being reused: an attacker-supplied value ends up in
 * log lines and response headers, so an unbounded string would allow log injection
 * and header smuggling.
 */
export function requestContext(logger: ILogger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const inbound = req.header(REQUEST_ID_HEADER);
    req.id = isSafeRequestId(inbound) ? inbound : randomUUID();

    req.startedAt = performance.now();
    req.log = logger.child({ requestId: req.id });

    res.setHeader('X-Request-Id', req.id);
    next();
  };
}

/** Conservative allowlist: UUIDs and similar opaque trace ids only. */
function isSafeRequestId(value: string | undefined): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{8,128}$/.test(value);
}

/**
 * Access log.
 *
 * Written manually instead of with `pino-http` so the line carries the fields this
 * system actually cares about — cache outcome and duration — and so it emits once
 * on `finish` rather than needing to be correlated across two entries.
 */
export function accessLog() {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.on('finish', () => {
      const durationMs = Math.round((performance.now() - req.startedAt) * 10) / 10;

      const context = {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs,
        cache: req.cacheStatus ?? 'BYPASS',
        ...(req.user ? { userId: req.user.id, org: req.user.organizationId } : {}),
      };

      // 5xx is our fault and belongs at error level; 4xx is the caller's and would
      // otherwise fill the error budget with routine validation failures.
      if (res.statusCode >= 500) {
        req.log.error('Request failed', undefined, context);
      } else if (res.statusCode >= 400) {
        req.log.warn('Request rejected', context);
      } else {
        req.log.info('Request completed', context);
      }
    });

    next();
  };
}
