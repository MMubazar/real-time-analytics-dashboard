import type { AuthSession, LoginInput } from '@analytics/shared';
import { InvalidCredentialsError } from '../../../domain/errors/DomainError';
import type { IUserRepository } from '../../../domain/repositories/IUserRepository';
import type { ILogger } from '../../ports/ILogger';
import type { IPasswordHasher, ITokenService } from '../../ports/ITokenService';
import type { UseCase } from '../UseCase';

/**
 * A dummy bcrypt hash of a random string, used to equalize timing when the email
 * is unknown. Without it, a missing user returns in ~0ms while an existing user
 * costs a full bcrypt verification, which is a reliable account-enumeration
 * oracle even though both paths return the same error message.
 */
const TIMING_EQUALIZER_HASH =
  '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

export class LoginUseCase implements UseCase<LoginInput, AuthSession> {
  constructor(
    private readonly users: IUserRepository,
    private readonly hasher: IPasswordHasher,
    private readonly tokens: ITokenService,
    private readonly logger: ILogger,
  ) {}

  async execute(input: LoginInput): Promise<AuthSession> {
    const user = await this.users.findByEmail(input.email);

    if (!user) {
      // Burn a comparable amount of time, then fail identically to a bad password.
      await this.hasher.verify(input.password, TIMING_EQUALIZER_HASH);
      this.logger.warn('Login failed: unknown email', { email: input.email });
      throw new InvalidCredentialsError();
    }

    const ok = await this.hasher.verify(input.password, user.passwordHash);
    if (!ok) {
      this.logger.warn('Login failed: bad password', { userId: user.id });
      throw new InvalidCredentialsError();
    }

    const tokens = await this.tokens.issue(user);

    // Best-effort bookkeeping: a failed write here must not deny a valid login.
    try {
      await this.users.touchLastLogin(user.id);
    } catch (err) {
      this.logger.warn('Could not record last login', {
        userId: user.id,
        reason: (err as Error).message,
      });
    }

    this.logger.info('Login succeeded', { userId: user.id, role: user.role });
    return { user: user.toAuthenticatedUser(), tokens };
  }
}
