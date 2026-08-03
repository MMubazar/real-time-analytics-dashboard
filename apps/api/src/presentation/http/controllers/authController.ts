import type { LoginInput, RefreshInput, RegisterInput } from '@analytics/shared';
import type { Request, Response } from 'express';
import type { Container } from '../../../infrastructure/container';
import { noContent, ok } from '../respond';
import { requireUser } from './resolveQuery';

/**
 * Auth endpoints.
 *
 * Controllers here are thin by design: unwrap the validated input, call one use
 * case, serialize. No branching on roles, no token handling — that logic lives in
 * the application and infrastructure layers where it can be unit tested without an
 * HTTP server.
 */
export function authController(container: Container) {
  const { useCases, env } = container;

  return {
    async login(req: Request, res: Response): Promise<void> {
      const session = await useCases.login.execute(req.body as LoginInput);
      ok(req, res, session);
    },

    async register(req: Request, res: Response): Promise<void> {
      const session = await useCases.register.execute({
        ...(req.body as RegisterInput),
        defaultOrganizationSlug: env.DEFAULT_ORG_SLUG,
      });
      ok(req, res, session, 201);
    },

    async refresh(req: Request, res: Response): Promise<void> {
      const session = await useCases.refresh.execute(req.body as RefreshInput);
      ok(req, res, session);
    },

    async logout(req: Request, res: Response): Promise<void> {
      await useCases.logout.execute(req.body as RefreshInput);
      noContent(res);
    },

    /**
     * Current user. Served from `req.user`, which `authenticate` has already loaded
     * from the database, so this costs no extra query.
     */
    async me(req: Request, res: Response): Promise<void> {
      ok(req, res, requireUser(req).toAuthenticatedUser());
    },

    /**
     * Tenants this caller may query. Admin-only, enforced inside the use case.
     *
     * Uncached: the tenant list is tiny, changes rarely, and a stale switcher that
     * omits a newly created organization is more confusing than one extra query.
     */
    async organizations(req: Request, res: Response): Promise<void> {
      const data = await useCases.listOrganizations.execute({ user: requireUser(req) });
      req.cacheStatus = 'BYPASS';
      ok(req, res, data);
    },
  };
}
