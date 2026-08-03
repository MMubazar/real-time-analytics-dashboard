import { createHash } from 'node:crypto';
import type { AnalyticsQuery } from '../../domain/value-objects/AnalyticsQuery';
import { CacheNamespace } from '../ports/ICacheService';

/**
 * Builds Redis keys for analytics reads.
 *
 * The filter fragment is hashed rather than embedded verbatim: an ISO range plus
 * four dimensions plus a metric list runs well past a comfortable key length, and
 * long keys cost memory on every entry. SHA-1 truncated to 16 hex characters is
 * used because this is a cache-addressing hash and not a security boundary —
 * `AnalyticsQuery.cacheKeyPart()` guarantees the input is canonical, so equivalent
 * queries hash identically and non-equivalent ones effectively never collide.
 *
 * The organization id stays in the key in cleartext. A cross-tenant cache hit is
 * the worst bug this system could have, so that part must be readable when
 * inspecting Redis rather than hidden inside a digest.
 */
export function analyticsCacheKey(
  namespace: CacheNamespace,
  query: AnalyticsQuery,
  extra?: Record<string, string | number | boolean | readonly string[]>,
): string {
  const parts = [query.cacheKeyPart()];

  if (extra) {
    // Sorted so `{a,b}` and `{b,a}` produce one cache entry, not two.
    for (const key of Object.keys(extra).sort()) {
      const value = extra[key];
      parts.push(
        `${key}=${Array.isArray(value) ? [...value].sort().join(',') : String(value)}`,
      );
    }
  }

  const digest = createHash('sha1').update(parts.join('||')).digest('hex').slice(0, 16);
  return `analytics:${CacheNamespace.VERSION}:${query.organizationId}:${namespace}:${digest}`;
}
