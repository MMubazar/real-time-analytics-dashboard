import { ErrorCode } from '@analytics/shared';
import type { FieldError } from '@analytics/shared';

/**
 * Base class for every error the application raises deliberately.
 *
 * Carrying `status` and `code` on the error means the HTTP error handler is a
 * pure translation step with no `instanceof` ladder and no knowledge of business
 * rules. Anything that is NOT a DomainError is treated as an unexpected fault:
 * logged at error level and reported as a generic 500 so internals never leak.
 */
export abstract class DomainError extends Error {
  abstract readonly status: number;
  abstract readonly code: ErrorCode;
  readonly details?: FieldError[];

  protected constructor(message: string, details?: FieldError[]) {
    super(message);
    this.name = new.target.name;
    if (details) this.details = details;
    // Without this the stack trace of a subclass points at this constructor.
    Error.captureStackTrace?.(this, new.target);
  }
}

export class ValidationError extends DomainError {
  readonly status = 400;
  readonly code = ErrorCode.VALIDATION_FAILED;

  constructor(message = 'Request validation failed', details?: FieldError[]) {
    super(message, details);
  }
}

export class UnauthenticatedError extends DomainError {
  readonly status = 401;
  readonly code = ErrorCode.UNAUTHENTICATED;

  constructor(message = 'Authentication required') {
    super(message);
  }
}

export class InvalidCredentialsError extends DomainError {
  readonly status = 401;
  readonly code = ErrorCode.INVALID_CREDENTIALS;

  constructor() {
    // Deliberately does not distinguish "unknown email" from "wrong password":
    // that difference is a user-enumeration oracle.
    super('Incorrect email or password');
  }
}

export class TokenExpiredError extends DomainError {
  readonly status = 401;
  readonly code = ErrorCode.TOKEN_EXPIRED;

  constructor(message = 'Token has expired') {
    super(message);
  }
}

/**
 * Raised when a refresh token that was already rotated is presented again.
 * That usually means the token was stolen, so the whole session family is revoked.
 */
export class TokenReusedError extends DomainError {
  readonly status = 401;
  readonly code = ErrorCode.TOKEN_REUSED;

  constructor() {
    super('Refresh token has already been used; the session was revoked');
  }
}

export class ForbiddenError extends DomainError {
  readonly status = 403;
  readonly code = ErrorCode.FORBIDDEN;

  constructor(message = 'You do not have permission to perform this action') {
    super(message);
  }
}

export class NotFoundError extends DomainError {
  readonly status = 404;
  readonly code = ErrorCode.NOT_FOUND;

  constructor(resource = 'Resource', id?: string) {
    super(id ? `${resource} '${id}' was not found` : `${resource} was not found`);
  }
}

export class ConflictError extends DomainError {
  readonly status = 409;
  readonly code = ErrorCode.CONFLICT;

  constructor(message = 'Resource already exists') {
    super(message);
  }
}

export class RateLimitError extends DomainError {
  readonly status = 429;
  readonly code = ErrorCode.RATE_LIMITED;

  constructor(message = 'Too many requests') {
    super(message);
  }
}

export function isDomainError(err: unknown): err is DomainError {
  return err instanceof DomainError;
}
