import { ROLE_RANK, UserRole } from '@analytics/shared';
import type { NextFunction, Request, Response } from 'express';
import type { ITokenService } from '../../../application/ports/ITokenService';
import type { IUserRepository } from '../../../domain/repositories/IUserRepository';
import { ForbiddenError, UnauthenticatedError } from '../../../domain/errors/DomainError';

/**
 * Verifies the bearer token and loads the user.
 *
 * The user is re-read from the database on every request rather than reconstructed
 * from the token claims. That costs one indexed lookup, and it buys correctness: a
 * role downgrade or a deactivated account takes effect immediately instead of
 * lingering until the access token expires. Trusting the claims would mean a
 * demoted admin keeps admin powers for up to fifteen minutes.
 */
export function authenticate(tokens: ITokenService, users: IUserRepository) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = bearerToken(req);
      if (!token) {
        throw new UnauthenticatedError(
          'Provide a bearer token in the Authorization header',
        );
      }

      // Throws TokenExpiredError on expiry, which the client uses as its signal to
      // hit /auth/refresh rather than bouncing the user to the login screen.
      const claims = tokens.verifyAccessToken(token);

      const user = await users.findById(claims.sub);
      if (!user) {
        throw new UnauthenticatedError('Account no longer exists');
      }

      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Role gate.
 *
 * Compares rank rather than testing set membership, so `authorize(MANAGER)` admits
 * admins automatically. Enumerating roles at each call site would mean every new
 * privileged role required auditing every route.
 */
export function authorize(minimumRole: UserRole) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      // Indicates a misordered route definition, not a client error.
      next(new UnauthenticatedError('Authentication required'));
      return;
    }

    if (ROLE_RANK[user.role] < ROLE_RANK[minimumRole]) {
      next(
        new ForbiddenError(
          `This action requires the ${minimumRole} role or higher; your role is ${user.role}`,
        ),
      );
      return;
    }

    next();
  };
}

/** Convenience gates for the two most common cases. */
export const requireAdmin = authorize(UserRole.ADMIN);
export const requireManager = authorize(UserRole.MANAGER);

function bearerToken(req: Request): string | undefined {
  const header = req.header('authorization');
  if (!header) return undefined;

  const [scheme, value] = header.split(' ');
  // Case-insensitive because some clients send `bearer`.
  if (scheme?.toLowerCase() !== 'bearer' || !value) return undefined;
  return value.trim() || undefined;
}
