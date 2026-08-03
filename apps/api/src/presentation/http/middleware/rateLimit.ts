import { ErrorCode } from '@analytics/shared';
import type { ApiError } from '@analytics/shared';
import rateLimit, { type RateLimitRequestHandler } from 'express-rate-limit';
import type { Request, Response } from 'express';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  authMax: number;
}

/**
 * Rate limiters.
 *
 * Two tiers, because the two endpoint classes are abused differently:
 *
 *  - **General API**: keyed by user id when authenticated, falling back to IP.
 *    Keying purely by IP would throttle an entire office behind one NAT as though
 *    it were a single client.
 *  - **Auth endpoints**: a much tighter budget keyed by IP *and* the submitted
 *    email. IP alone lets an attacker spray one password across thousands of
 *    accounts from a rotating pool; email alone lets them lock a victim out. Both
 *    together make credential stuffing expensive without giving anyone a way to
 *    deny service to a specific account from a single address.
 */
export function generalLimiter(options: RateLimitOptions): RateLimitRequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req: Request) => req.user?.id ?? ipKey(req),
    // Health checks and docs must stay reachable while the API is being hammered,
    // or an operator loses visibility exactly when they need it.
    skip: (req: Request) => req.path === '/health' || req.path.startsWith('/api/docs'),
    handler: limitHandler,
  });
}

export function authLimiter(options: RateLimitOptions): RateLimitRequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.authMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const email =
        typeof req.body === 'object' && req.body !== null
          ? String((req.body as { email?: unknown }).email ?? '').toLowerCase()
          : '';
      return `${ipKey(req)}:${email}`;
    },
    // A successful login should not consume the budget: a legitimate user signing
    // in repeatedly is not an attack, and counting successes would lock out shared
    // office addresses during a normal morning.
    skipSuccessfulRequests: true,
    handler: limitHandler,
  });
}

function limitHandler(req: Request, res: Response): void {
  req.log.warn('Rate limit exceeded', { path: req.originalUrl });

  const body: ApiError = {
    success: false,
    error: {
      code: ErrorCode.RATE_LIMITED,
      message: 'Too many requests. Please slow down and try again shortly.',
    },
    meta: { requestId: req.id },
  };
  res.status(429).json(body);
}

/**
 * Client key from the request IP.
 *
 * `req.ip` already respects `trust proxy`, which `app.ts` sets deliberately. Reading
 * `X-Forwarded-For` directly would let any client spoof its own identity and reset
 * its own limit by sending a made-up header.
 */
function ipKey(req: Request): string {
  return req.ip ?? 'unknown';
}
