import { UserRole } from '@analytics/shared';
import type { AuthSession, RegisterInput } from '@analytics/shared';
import { ConflictError, NotFoundError } from '../../../domain/errors/DomainError';
import type {
  IOrganizationRepository,
  IUserRepository,
} from '../../../domain/repositories/IUserRepository';
import type { ILogger } from '../../ports/ILogger';
import type { IPasswordHasher, ITokenService } from '../../ports/ITokenService';
import type { UseCase } from '../UseCase';

export interface RegisterOptions extends RegisterInput {
  /**
   * Fallback tenant for self-service sign-ups that do not create an organization.
   * Supplied by the container from configuration.
   */
  defaultOrganizationSlug: string;
}

/**
 * Self-service registration.
 *
 * Whoever creates an organization becomes its admin; anyone joining an existing
 * organization starts as a viewer. That keeps the privileged path explicit instead
 * of letting the client nominate its own role, which would be a trivial
 * privilege-escalation vector.
 */
export class RegisterUseCase implements UseCase<RegisterOptions, AuthSession> {
  constructor(
    private readonly users: IUserRepository,
    private readonly organizations: IOrganizationRepository,
    private readonly hasher: IPasswordHasher,
    private readonly tokens: ITokenService,
    private readonly logger: ILogger,
  ) {}

  async execute(input: RegisterOptions): Promise<AuthSession> {
    const existing = await this.users.findByEmail(input.email);
    if (existing) {
      throw new ConflictError('An account with that email already exists');
    }

    let organizationId: string;
    let role: UserRole;

    if (input.organizationName) {
      const organization = await this.organizations.create(input.organizationName);
      organizationId = organization.id;
      role = UserRole.ADMIN;
    } else {
      const fallback = await this.organizations.findBySlug(input.defaultOrganizationSlug);
      if (!fallback) {
        // Only reachable when the database was never seeded.
        throw new NotFoundError('Default organization', input.defaultOrganizationSlug);
      }
      organizationId = fallback.id;
      role = UserRole.VIEWER;
    }

    const passwordHash = await this.hasher.hash(input.password);
    const user = await this.users.create({
      name: input.name,
      email: input.email,
      passwordHash,
      role,
      organizationId,
    });

    const tokens = await this.tokens.issue(user);
    this.logger.info('Registered new user', { userId: user.id, role, organizationId });
    return { user: user.toAuthenticatedUser(), tokens };
  }
}
