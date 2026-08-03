import type { AuthSession } from '@analytics/shared';
import { UnauthenticatedError } from '../../../domain/errors/DomainError';
import type { IUserRepository } from '../../../domain/repositories/IUserRepository';
import type { ILogger } from '../../ports/ILogger';
import type { ITokenService } from '../../ports/ITokenService';
import type { UseCase } from '../UseCase';

export interface RefreshInputData {
  refreshToken: string;
}

/**
 * Exchange a refresh token for a new pair, rotating the old one.
 *
 * The user is re-read from the database on every refresh rather than trusted from
 * the token claims, so a role change or deactivation takes effect within one
 * access-token lifetime instead of persisting for the refresh token's full week.
 */
export class RefreshSessionUseCase implements UseCase<RefreshInputData, AuthSession> {
  constructor(
    private readonly users: IUserRepository,
    private readonly tokens: ITokenService,
    private readonly logger: ILogger,
  ) {}

  async execute(input: RefreshInputData): Promise<AuthSession> {
    // `peek` only decodes; validity and reuse are decided by `rotate` below.
    const claims = this.decodeUserId(input.refreshToken);
    const user = await this.users.findById(claims);
    if (!user) {
      this.logger.warn('Refresh rejected: user no longer exists', { userId: claims });
      throw new UnauthenticatedError('Session is no longer valid');
    }

    const tokens = await this.tokens.rotate(input.refreshToken, user);
    this.logger.debug('Rotated refresh token', { userId: user.id });
    return { user: user.toAuthenticatedUser(), tokens };
  }

  /**
   * Pulls the subject out of the refresh token without asserting trust.
   *
   * `ITokenService.rotate` performs the real verification; this only needs enough
   * information to load the user first, and a forged token simply fails there.
   */
  private decodeUserId(refreshToken: string): string {
    const parts = refreshToken.split('.');
    if (parts.length !== 3 || !parts[1]) {
      throw new UnauthenticatedError('Malformed refresh token');
    }
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
        sub?: string;
      };
      if (!payload.sub) throw new Error('missing sub');
      return payload.sub;
    } catch {
      throw new UnauthenticatedError('Malformed refresh token');
    }
  }
}

export class LogoutUseCase implements UseCase<RefreshInputData, void> {
  constructor(
    private readonly tokens: ITokenService,
    private readonly logger: ILogger,
  ) {}

  async execute(input: RefreshInputData): Promise<void> {
    // Logout is idempotent: revoking an unknown or expired token still succeeds,
    // so a client that lost track of its token can always reach a clean state.
    await this.tokens.revoke(input.refreshToken);
    this.logger.debug('Refresh token revoked');
  }
}
