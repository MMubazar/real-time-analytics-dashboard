import { UserRole } from '@analytics/shared';
import type { OrganizationSummary } from '@analytics/shared';
import type { User } from '../../../domain/entities/User';
import { ForbiddenError } from '../../../domain/errors/DomainError';
import type { IOrganizationRepository } from '../../../domain/repositories/IUserRepository';
import type { UseCase } from '../UseCase';

export interface ListOrganizationsRequest {
  user: User;
}

/**
 * Tenants the caller may query.
 *
 * Admin-only, and the check lives here rather than only on the route: this endpoint
 * enumerates every tenant on the platform, so it leaks the customer list to anyone
 * who reaches it. That is exactly the kind of rule that should sit next to the code
 * producing the data, not solely in a middleware someone could forget to attach.
 *
 * A non-admin has nothing to choose between — they are pinned to their own tenant —
 * so this returns 403 rather than a single-item list. Returning their own
 * organization would imply a switcher that cannot switch.
 */
export class ListOrganizationsUseCase implements UseCase<
  ListOrganizationsRequest,
  OrganizationSummary[]
> {
  constructor(private readonly organizations: IOrganizationRepository) {}

  async execute(request: ListOrganizationsRequest): Promise<OrganizationSummary[]> {
    if (!request.user.hasAtLeastRole(UserRole.ADMIN)) {
      throw new ForbiddenError('Only administrators may list organizations');
    }

    const all = await this.organizations.list();
    return all.map((organization) => ({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      currency: organization.currency,
    }));
  }
}
