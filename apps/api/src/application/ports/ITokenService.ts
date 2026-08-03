import type { AccessTokenClaims, AuthTokens } from '@analytics/shared';
import type { User } from '../../domain/entities/User';

export interface RefreshPayload {
  userId: string;
  /**
   * Identifies the token family. Rotation keeps the family id and issues a new
   * token id, so detecting reuse can revoke the whole family in one step.
   */
  familyId: string;
  tokenId: string;
}

/**
 * Token port.
 *
 * Refresh tokens are stored server-side (hashed) rather than being trusted purely
 * on signature, because a stateless refresh token cannot be revoked. That makes
 * logout real and makes stolen-token reuse detectable.
 */
export interface ITokenService {
  /** Issue an access/refresh pair and persist the refresh token's hash. */
  issue(user: User): Promise<AuthTokens>;

  verifyAccessToken(token: string): AccessTokenClaims;

  /**
   * Validate a refresh token and rotate it.
   *
   * Must reject a token that is expired, unknown, or already rotated. A token
   * presented twice means it leaked, so the implementation revokes the entire
   * family and throws `TokenReusedError`.
   */
  rotate(refreshToken: string, user: User): Promise<AuthTokens>;

  /** Invalidate one refresh token. Used by logout. */
  revoke(refreshToken: string): Promise<void>;

  /** Invalidate every refresh token for a user. Used on password change. */
  revokeAllForUser(userId: string): Promise<void>;

  /** Seconds until an access token expires, for the client's refresh timer. */
  accessTokenTtlSec(): number;
}

export interface IPasswordHasher {
  hash(plain: string): Promise<string>;
  /**
   * Must be constant-time with respect to the hash comparison, and must not
   * short-circuit on a missing hash in a way that leaks whether a user exists.
   */
  verify(plain: string, hash: string): Promise<boolean>;
}
