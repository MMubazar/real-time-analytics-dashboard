import Redis from 'ioredis';
import type { ICacheService } from '../../application/ports/ICacheService';
import type { ILogger } from '../../application/ports/ILogger';

/**
 * Redis-backed cache with tag invalidation.
 *
 * Three decisions worth stating outright:
 *
 * **1. `KEYS` is never used.** The obvious way to invalidate "everything for org X"
 * is `KEYS analytics:*:orgX:*` followed by `DEL`. `KEYS` is O(total keyspace) and
 * blocks Redis's single thread for the whole scan, so on a warm cache it stalls
 * every other client — including the ones that are only trying to read. Instead
 * each cached key is registered in a Redis SET named after its tag, and
 * invalidation is `SMEMBERS` → `DEL` → drop the set. That is O(keys for that tag).
 *
 * **2. A cache failure degrades, it does not fail.** Every method swallows Redis
 * errors and reports a miss. If Redis is down the dashboard gets slower; it does
 * not go offline. The one exception is `invalidateTags`, where a silent failure
 * would serve stale numbers — that gets logged at warn level.
 *
 * **3. Tag sets outlive their entries, so they are trimmed.** A cached value
 * expires on its own TTL, but its id lingers in the tag set. The set is given a TTL
 * comfortably longer than any entry it tracks, and stale ids are pruned on
 * invalidation, so the sets cannot grow without bound.
 */
export class RedisCacheService implements ICacheService {
  private readonly prefix: string;

  constructor(
    private readonly redis: Redis,
    private readonly logger: ILogger,
    prefix = 'analytics',
  ) {
    this.prefix = prefix;
  }

  /** Longest TTL any cached analytics entry uses, plus headroom. */
  private static readonly TAG_SET_TTL_SEC = 3_600;

  private key(raw: string): string {
    return `${this.prefix}:${raw}`;
  }

  private tagKey(tag: string): string {
    return `${this.prefix}:tag:${tag}`;
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.redis.get(this.key(key));
      if (raw === null) return null;
      return JSON.parse(raw) as T;
    } catch (err) {
      // Includes malformed JSON from a previous schema version. Treating it as a
      // miss lets the new code recompute rather than crash on old data.
      this.logger.warn('Cache read failed; treating as miss', {
        key,
        reason: (err as Error).message,
      });
      return null;
    }
  }

  async set<T>(
    key: string,
    value: T,
    ttlSec: number,
    tags: string[] = [],
  ): Promise<void> {
    try {
      const fullKey = this.key(key);
      const payload = JSON.stringify(value);

      // Pipelined so the write and its tag registrations are a single round trip.
      // Without this, an eight-tag entry would cost nine.
      const pipeline = this.redis.pipeline();
      pipeline.set(fullKey, payload, 'EX', ttlSec);

      for (const tag of tags) {
        const tagKey = this.tagKey(tag);
        pipeline.sadd(tagKey, fullKey);
        pipeline.expire(tagKey, RedisCacheService.TAG_SET_TTL_SEC);
      }

      await pipeline.exec();
    } catch (err) {
      // A failed write is not an error the caller can act on: the value was
      // computed successfully and is being returned regardless.
      this.logger.warn('Cache write failed', { key, reason: (err as Error).message });
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.redis.del(this.key(key));
    } catch (err) {
      this.logger.warn('Cache delete failed', { key, reason: (err as Error).message });
    }
  }

  async invalidateTags(tags: string[]): Promise<number> {
    if (tags.length === 0) return 0;

    try {
      const tagKeys = tags.map((tag) => this.tagKey(tag));

      // Union first: an entry tagged both `org:X` and `metric:revenue` must be
      // deleted once, and DEL on an already-deleted key is harmless but wasteful.
      const members = await this.redis.sunion(...tagKeys);

      if (members.length > 0) {
        // Chunked because DEL with tens of thousands of arguments builds an
        // enormous command buffer and blocks Redis for the duration.
        const CHUNK = 500;
        for (let i = 0; i < members.length; i += CHUNK) {
          await this.redis.del(...members.slice(i, i + CHUNK));
        }
      }

      // Drop the sets themselves: their contents are now all deleted.
      await this.redis.del(...tagKeys);

      this.logger.debug('Cache invalidated by tag', {
        tags,
        keysDeleted: members.length,
      });
      return members.length;
    } catch (err) {
      // Logged louder than the others: failing to invalidate means serving numbers
      // that are known to be wrong.
      this.logger.error('Cache invalidation failed; stale entries may be served', err, {
        tags,
      });
      return 0;
    }
  }

  async wrap<T>(
    key: string,
    ttlSec: number,
    producer: () => Promise<T>,
    tags: string[] = [],
  ): Promise<{ value: T; hit: boolean }> {
    const cached = await this.get<T>(key);
    if (cached !== null) {
      return { value: cached, hit: true };
    }

    const value = await producer();

    // Not awaited on the critical path? It is — an un-awaited write can lose the
    // entry if the process exits, and the cost is one pipelined round trip.
    await this.set(key, value, ttlSec, tags);

    return { value, hit: false };
  }

  async isHealthy(): Promise<boolean> {
    try {
      const reply = await this.redis.ping();
      return reply === 'PONG';
    } catch {
      return false;
    }
  }
}

export interface RedisFactoryOptions {
  url: string;
  logger: ILogger;
}

/**
 * Builds a Redis client that reconnects with backoff and does not queue commands
 * while offline.
 *
 * `enableOfflineQueue: false` is the important one: with the default, commands
 * issued during an outage pile up in memory and then fire all at once on
 * reconnect, against requests that have long since timed out. Failing fast instead
 * lets `RedisCacheService` fall through to a cache miss, which is the correct
 * degraded behaviour.
 */
export function createRedis(options: RedisFactoryOptions): Redis {
  const { url, logger } = options;

  const client = new Redis(url, {
    lazyConnect: false,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 2,
    retryStrategy(times) {
      // 100ms, 200ms, … capped at 3s.
      return Math.min(times * 100, 3_000);
    },
  });

  client.on('connect', () => logger.info('Redis connected'));
  client.on('ready', () => logger.debug('Redis ready'));
  client.on('close', () => logger.warn('Redis connection closed'));
  // Errors are logged, not rethrown: an unhandled 'error' event on an ioredis
  // client would take the whole process down over a cache outage.
  client.on('error', (err) => logger.warn('Redis error', { reason: err.message }));

  return client;
}

/**
 * Resolves once the client can accept commands.
 *
 * Needed because `enableOfflineQueue: false` makes a command issued before the
 * socket is writeable throw immediately rather than queue. The API itself does not
 * need this — requests arrive long after boot, and `RedisCacheService` degrades to a
 * miss regardless — but anything that talks to Redis directly on startup does,
 * which in practice means the test harness and one-shot scripts.
 *
 * Resolves rather than rejects on failure: the caller's fallback is to proceed
 * without a cache, and turning a cache outage into a startup crash would be worse
 * than running slowly.
 */
export async function waitForRedisReady(
  client: Redis,
  timeoutMs = 5_000,
): Promise<boolean> {
  if (client.status === 'ready') return true;

  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(finish, timeoutMs);

    function finish(ready = false): void {
      clearTimeout(timer);
      client.off('ready', onReady);
      client.off('error', onError);
      resolve(ready);
    }
    function onReady(): void {
      finish(true);
    }
    function onError(): void {
      finish(false);
    }

    client.once('ready', onReady);
    client.once('error', onError);
  });
}
