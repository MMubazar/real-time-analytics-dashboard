import { ErrorCode } from '@analytics/shared';
import type { ApiError } from '@analytics/shared';
import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import {
  isDomainError,
  NotFoundError,
  ValidationError,
} from '../../../domain/errors/DomainError';

/**
 * Terminal error handler.
 *
 * The rule it enforces: a `DomainError` is an expected outcome and its message is
 * safe to show the caller; anything else is a bug and its message is not. An
 * unexpected error's text can contain a Mongo connection string, a file path, or a
 * fragment of a query, so it is logged in full and reported as a bare 500. Leaking
 * internals through error strings is one of the most common ways a service tells an
 * attacker about its own topology.
 */
export function errorHandler() {
  return (err: unknown, req: Request, res: Response, next: NextFunction): void => {
    // Headers already flushed: nothing can be changed, so hand back to Express to
    // destroy the socket rather than throwing "cannot set headers after sent".
    if (res.headersSent) {
      next(err);
      return;
    }

    const normalized = normalize(err);

    if (isDomainError(normalized)) {
      // Expected: 4xx at warn level so genuine faults stay visible in the error log.
      req.log.warn('Handled domain error', {
        code: normalized.code,
        status: normalized.status,
        message: normalized.message,
      });

      const body: ApiError = {
        success: false,
        error: {
          code: normalized.code,
          message: normalized.message,
          ...(normalized.details ? { details: normalized.details } : {}),
        },
        meta: { requestId: req.id },
      };
      res.status(normalized.status).json(body);
      return;
    }

    // Unexpected: log everything, disclose nothing.
    req.log.error('Unhandled error', normalized, {
      method: req.method,
      path: req.originalUrl,
    });

    const body: ApiError = {
      success: false,
      error: {
        code: ErrorCode.INTERNAL,
        // The request id is the bridge: a user can quote it and an operator can
        // find the full stack trace without the message itself revealing anything.
        message: `An unexpected error occurred. Quote request id ${req.id} when reporting this.`,
      },
      meta: { requestId: req.id },
    };
    res.status(500).json(body);
  };
}

/**
 * Translates known third-party error shapes into domain errors.
 *
 * Done here rather than in each adapter so a driver-level failure that escapes a
 * repository still produces a sensible status instead of a 500.
 */
function normalize(err: unknown): unknown {
  if (isDomainError(err)) return err;

  // A Zod error reaching this point means a schema ran outside `validate`.
  if (err instanceof ZodError) {
    return new ValidationError(
      'Request validation failed',
      err.issues.map((issue) => ({
        path: issue.path.length > 0 ? issue.path.join('.') : '(root)',
        message: issue.message,
      })),
    );
  }

  if (typeof err === 'object' && err !== null) {
    const candidate = err as { name?: string; code?: number; type?: string };

    // Mongoose cast failure: a malformed id in the URL is a client error, not ours.
    if (candidate.name === 'CastError') {
      return new ValidationError('A parameter has an invalid format');
    }
    // Unique index violation that a repository did not translate.
    if (candidate.code === 11_000) {
      return new ValidationError('That record already exists');
    }
    // Malformed JSON body — `express.json()` rejects it with this shape.
    if (candidate.type === 'entity.parse.failed') {
      return new ValidationError('Request body is not valid JSON');
    }
    // Body over the configured limit.
    if (candidate.type === 'entity.too.large') {
      return new ValidationError('Request body is too large');
    }
  }

  return err;
}

/** 404 for unmatched routes, so an unknown path returns the standard envelope. */
export function notFoundHandler() {
  return (req: Request, _res: Response, next: NextFunction): void => {
    next(new NotFoundError(`Route ${req.method} ${req.originalUrl}`));
  };
}
