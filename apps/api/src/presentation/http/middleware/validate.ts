import type { NextFunction, Request, Response } from 'express';
import type { ZodError } from 'zod';
import { type ZodType } from 'zod';
import { ValidationError } from '../../../domain/errors/DomainError';

/** Which part of the request to validate. */
type Source = 'body' | 'query' | 'params';

/**
 * Zod validation middleware.
 *
 * The parsed result **replaces** the original value, so downstream code sees
 * coerced, defaulted, trimmed data rather than raw strings. That is the whole
 * point: without the write-back, a controller reading `req.query.page` would still
 * get `"2"` instead of `2`, and every controller would re-coerce by hand.
 *
 * Unknown keys are stripped by Zod's default behaviour rather than rejected, so
 * adding a query parameter to the client does not 400 against an older API.
 */
export function validate<T>(schema: ZodType<T>, source: Source = 'body') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[source]);

    if (!result.success) {
      next(new ValidationError('Request validation failed', toFieldErrors(result.error)));
      return;
    }

    // Express 5 defines `query` as a getter, so assigning to it throws. The parsed
    // value is redefined as a plain property instead. `body` and `params` are
    // ordinary properties and can be assigned directly.
    if (source === 'query') {
      Object.defineProperty(req, 'query', {
        value: result.data,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    } else {
      req[source] = result.data as never;
    }

    next();
  };
}

/**
 * Validates several parts of one request.
 *
 * Analytics endpoints take a filter, a pagination block, and endpoint-specific
 * options, all in the query string. Merging them into one schema per route would
 * duplicate the filter definition on every route; composing here keeps one
 * definition of each.
 */
export function validateQuery<A, B>(a: ZodType<A>, b: ZodType<B>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const first = a.safeParse(req.query);
    if (!first.success) {
      next(new ValidationError('Request validation failed', toFieldErrors(first.error)));
      return;
    }

    const second = b.safeParse(req.query);
    if (!second.success) {
      next(new ValidationError('Request validation failed', toFieldErrors(second.error)));
      return;
    }

    Object.defineProperty(req, 'query', {
      value: { ...first.data, ...second.data },
      writable: true,
      configurable: true,
      enumerable: true,
    });

    next();
  };
}

/** Flattens a ZodError into the wire format the client renders next to fields. */
function toFieldErrors(error: ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : '(root)',
    message: issue.message,
  }));
}
