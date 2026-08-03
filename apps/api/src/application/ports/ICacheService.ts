/**
 * Cache port. Use cases talk to this and never to Redis, which is what lets the
 * use-case tests swap in an in-memory map and still exercise the caching branch.
 */
export interface ICacheService {
  get<T>(key: string): Promise<T | null>;

  /**
   * @param ttlSec Expiry in seconds. Required: an analytics cache entry with no
   *   TTL is a stale-forever entry waiting to happen.
   * @param tags Invalidation groups. Every key is registered against its tags so
   *   `invalidateTags` can delete precisely, without a `KEYS` scan.
   */
  set<T>(key: string, value: T, ttlSec: number, tags?: string[]): Promise<void>;

  del(key: string): Promise<void>;

  /**
   * Delete every key registered under any of these tags.
   *
   * Implementations must not use `KEYS`/pattern matching: that is O(keyspace) and
   * blocks the Redis event loop. The tag sets exist precisely to avoid it.
   */
  invalidateTags(tags: string[]): Promise<number>;

  /**
   * Cache-aside in one call: return the cached value, or run `producer`, store the
   * result, and return it.
   *
   * `hit` is reported back so the HTTP layer can set `X-Cache` without the use
   * case having to thread that detail through its return type.
   */
  wrap<T>(
    key: string,
    ttlSec: number,
    producer: () => Promise<T>,
    tags?: string[],
  ): Promise<{ value: T; hit: boolean }>;

  /** Liveness probe for the health endpoint. */
  isHealthy(): Promise<boolean>;
}

/** Cache-key namespaces. Bump `VERSION` to invalidate every entry at once. */
export const CacheNamespace = {
  VERSION: 'v1',
  OVERVIEW: 'overview',
  TIMESERIES: 'timeseries',
  TRAFFIC: 'traffic',
  FUNNEL: 'funnel',
  HEATMAP: 'heatmap',
  PRODUCTS: 'products',
  ORDERS: 'orders',
  SESSIONS: 'sessions',
  USERS: 'users',
  BREAKDOWN: 'breakdown',
} as const;
export type CacheNamespace = (typeof CacheNamespace)[keyof typeof CacheNamespace];

/**
 * The tag every analytics entry for a tenant carries. Ingesting an event for that
 * tenant invalidates exactly this group and nothing belonging to anyone else.
 */
export function orgTag(organizationId: string): string {
  return `org:${organizationId}`;
}
