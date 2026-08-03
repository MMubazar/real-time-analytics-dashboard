import type { Request } from 'express';
import type { User } from '../../domain/entities/User';
import type { ILogger } from '../../application/ports/ILogger';

/**
 * Request-scoped state added by middleware.
 *
 * Declared as a module augmentation rather than by casting at each call site, so
 * `req.user` is typed everywhere and a controller that reads it before
 * `authenticate` has run is a compile error rather than a runtime `undefined`.
 */
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by `requestId`. Present on every request. */
      id: string;
      /** Child logger bound to the request id. Present on every request. */
      log: ILogger;
      /** Set by `authenticate`. Absent on public routes. */
      user?: User;
      /** Set by cache-aware controllers so the response wrapper can emit `X-Cache`. */
      cacheStatus?: 'HIT' | 'MISS' | 'BYPASS';
      /** High-resolution start time, for the `tookMs` field. */
      startedAt: number;
    }
  }
}

/** A request that has passed through `authenticate`. */
export interface AuthenticatedRequest extends Request {
  user: User;
}

export {};
