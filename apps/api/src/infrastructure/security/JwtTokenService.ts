import { createHash, randomUUID } from 'node:crypto';
import type { AccessTokenClaims, AuthTokens } from '@analytics/shared';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type Redis from 'ioredis';
import type { User } from '../../domain/entities/User';
import {
  TokenExpiredError,
  TokenReusedError,
  UnauthenticatedError,
} from '../../domain/errors/DomainError';
import type { ILogger } from '../../application/ports/ILogger';
import type {
  IPasswordHasher,
  ITokenService,
} from '../../application/ports/ITokenService';

export interface JwtTokenServiceOptions {
  accessSecret: string;
  refreshSecret: string;
  accessTtl: string;
  refreshTtl: string;
  redis: Redis;
  logger: ILogger;
  keyPrefix: string;
}

/**
 * JWT access tokens plus server-side, rotating refresh tokens.
 *
 * The design problem with pure JWT auth is that a signed token is valid until it
 * expires and cannot be withdrawn — "log out everywhere" is unimplementable, and a
 * stolen 7-day refresh token is a 7-day breach. So:
 *
 *  - **Access tokens are stateless and short-lived** (15 minutes). Verifying one
 *    costs no I/O, which is what keeps per-request auth cheap.
 *  - **Refresh tokens are stateful.** Only a SHA-256 hash of each is stored in
 *    Redis. Presenting a refresh token means the server looks it up, so revocation
 *    is real and immediate.
 *  - **Refresh tokens rotate on every use** and are grouped into a *family*.
 *    Presenting an already-rotated token means two parties hold the same token, so
 *    the entire family is revoked and the user must sign in again. That converts a
 *    silent, indefinite session hijack into one forced re-login.
 *
 * The hash, rather than the token, is stored for the same reason passwords are
 * hashed: a dump of the Redis keyspace must not be a set of usable credentials.
 * SHA-256 with no salt is correct here — the input is 128 bits of entropy from a
 * UUID, so there is no dictionary to attack and the lookup must be by exact digest.
 */
export class JwtTokenService implements ITokenService {
  private readonly accessTtlSec: number;
  private readonly refreshTtlSec: number;

  constructor(private readonly options: JwtTokenServiceOptions) {
    this.accessTtlSec = parseDuration(options.accessTtl);
    this.refreshTtlSec = parseDuration(options.refreshTtl);
  }

  async issue(user: User): Promise<AuthTokens> {
    return this.mint(user, randomUUID());
  }

  verifyAccessToken(token: string): AccessTokenClaims {
    try {
      const payload = jwt.verify(token, this.options.accessSecret, {
        algorithms: ['HS256'],
      });

      if (typeof payload === 'string' || !payload.sub) {
        throw new UnauthenticatedError('Malformed access token');
      }

      return {
        sub: String(payload.sub),
        role: (payload as Record<string, unknown>)['role'] as AccessTokenClaims['role'],
        org: String((payload as Record<string, unknown>)['org']),
        iat: Number(payload.iat),
        exp: Number(payload.exp),
      };
    } catch (err) {
      // Distinguished so the client knows to refresh rather than to re-login.
      if (err instanceof jwt.TokenExpiredError) {
        throw new TokenExpiredError('Access token has expired');
      }
      if (err instanceof jwt.JsonWebTokenError) {
        throw new UnauthenticatedError('Invalid access token');
      }
      throw err;
    }
  }

  async rotate(refreshToken: string, user: User): Promise<AuthTokens> {
    let payload: jwt.JwtPayload;

    try {
      const verified = jwt.verify(refreshToken, this.options.refreshSecret, {
        algorithms: ['HS256'],
      });
      if (typeof verified === 'string') {
        throw new UnauthenticatedError('Malformed refresh token');
      }
      payload = verified;
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) {
        throw new TokenExpiredError('Refresh token has expired; please sign in again');
      }
      throw new UnauthenticatedError('Invalid refresh token');
    }

    const familyId = String(payload['fid'] ?? '');
    const tokenId = String(payload['tid'] ?? '');
    if (!familyId || !tokenId || payload.sub !== user.id) {
      throw new UnauthenticatedError('Invalid refresh token');
    }

    const storeKey = this.tokenKey(tokenId);
    // Atomic read-and-consume. A separate GET then DEL would let two concurrent
    // refreshes both read the token as valid and both succeed, which is exactly
    // the double-use this whole mechanism exists to detect.
    const stored = await this.getAndDelete(storeKey);

    if (stored === null) {
      // Either already rotated, or revoked, or expired. All three mean this token
      // must not be honoured; the first is a leak signal.
      await this.revokeFamily(familyId);
      this.options.logger.warn('Refresh token reuse detected; family revoked', {
        userId: user.id,
        familyId,
      });
      throw new TokenReusedError();
    }

    if (stored !== this.hash(refreshToken)) {
      // A token id whose digest does not match: forged or tampered with.
      await this.revokeFamily(familyId);
      throw new UnauthenticatedError('Invalid refresh token');
    }

    // Same family, new token id — the chain continues.
    return this.mint(user, familyId);
  }

  async revoke(refreshToken: string): Promise<void> {
    try {
      const decoded = jwt.decode(refreshToken);
      if (!decoded || typeof decoded === 'string') return;
      const tokenId = String((decoded as jwt.JwtPayload)['tid'] ?? '');
      if (!tokenId) return;
      await this.options.redis.del(this.tokenKey(tokenId));
    } catch {
      // Logout is idempotent and must never fail. A client that cannot log out
      // would be stuck in a broken session.
    }
  }

  async revokeAllForUser(userId: string): Promise<void> {
    const setKey = this.userFamiliesKey(userId);
    const families = await this.options.redis.smembers(setKey);
    await Promise.all(families.map((familyId) => this.revokeFamily(familyId)));
    await this.options.redis.del(setKey);
  }

  accessTokenTtlSec(): number {
    return this.accessTtlSec;
  }

  private async mint(user: User, familyId: string): Promise<AuthTokens> {
    const tokenId = randomUUID();

    const accessToken = jwt.sign(
      { role: user.role, org: user.organizationId },
      this.options.accessSecret,
      { algorithm: 'HS256', subject: user.id, expiresIn: this.accessTtlSec },
    );

    const refreshToken = jwt.sign(
      { fid: familyId, tid: tokenId },
      this.options.refreshSecret,
      { algorithm: 'HS256', subject: user.id, expiresIn: this.refreshTtlSec },
    );

    // Stored with the same TTL as the token's own expiry, so Redis reclaims it
    // automatically and the keyspace cannot grow with abandoned sessions.
    const pipeline = this.options.redis.pipeline();
    pipeline.set(
      this.tokenKey(tokenId),
      this.hash(refreshToken),
      'EX',
      this.refreshTtlSec,
    );
    pipeline.sadd(this.familyKey(familyId), tokenId);
    pipeline.expire(this.familyKey(familyId), this.refreshTtlSec);
    pipeline.sadd(this.userFamiliesKey(user.id), familyId);
    pipeline.expire(this.userFamiliesKey(user.id), this.refreshTtlSec);
    await pipeline.exec();

    return { accessToken, refreshToken, expiresIn: this.accessTtlSec };
  }

  /** Deletes every token id in a family, then the family record itself. */
  private async revokeFamily(familyId: string): Promise<void> {
    const key = this.familyKey(familyId);
    const tokenIds = await this.options.redis.smembers(key);
    const pipeline = this.options.redis.pipeline();
    for (const id of tokenIds) pipeline.del(this.tokenKey(id));
    pipeline.del(key);
    await pipeline.exec();
  }

  /**
   * Atomically read a key and delete it, returning the previous value.
   *
   * Redis has a `GETDEL` command for exactly this, but only since 6.2 — on 6.0 it
   * fails with "unknown command", which would turn every token refresh into a 500.
   * A Lua script is used instead: `EVAL` has been available since 2.6, and Redis
   * runs the whole script atomically on its single thread, so this has identical
   * semantics with a far wider compatibility floor.
   *
   * MULTI/EXEC would also be atomic, but it returns a nested reply array that has
   * to be unpacked and type-narrowed; the script returns the value directly.
   */
  private async getAndDelete(key: string): Promise<string | null> {
    const script = `
      local value = redis.call('GET', KEYS[1])
      if value then redis.call('DEL', KEYS[1]) end
      return value
    `;
    const result = await this.options.redis.eval(script, 1, key);
    return typeof result === 'string' ? result : null;
  }

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private tokenKey(tokenId: string): string {
    return `${this.options.keyPrefix}:rt:${tokenId}`;
  }

  private familyKey(familyId: string): string {
    return `${this.options.keyPrefix}:rtfam:${familyId}`;
  }

  private userFamiliesKey(userId: string): string {
    return `${this.options.keyPrefix}:rtuser:${userId}`;
  }
}

/** `15m`, `24h`, `7d` → seconds. */
export function parseDuration(input: string): number {
  const match = /^(\d+)([smhd])$/.exec(input);
  if (!match?.[1] || !match[2]) {
    throw new Error(`Invalid duration '${input}'. Expected a form like 15m, 24h, or 7d.`);
  }
  const value = Number(match[1]);
  const multipliers: Record<string, number> = { s: 1, m: 60, h: 3_600, d: 86_400 };
  return value * (multipliers[match[2]] ?? 1);
}

export class BcryptPasswordHasher implements IPasswordHasher {
  constructor(private readonly rounds: number) {}

  async hash(plain: string): Promise<string> {
    return bcrypt.hash(plain, this.rounds);
  }

  async verify(plain: string, hash: string): Promise<boolean> {
    try {
      return await bcrypt.compare(plain, hash);
    } catch {
      // A malformed stored hash must read as "wrong password", not as a 500 that
      // tells an attacker this account's record is unusual.
      return false;
    }
  }
}
