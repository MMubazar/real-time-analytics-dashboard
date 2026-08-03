import { Granularity, UserRole } from '@analytics/shared';
import type { ActivityItem, MetricsTick, RealtimeNotification } from '@analytics/shared';
import type { ICacheService } from '../src/application/ports/ICacheService';
import type { IEventBus } from '../src/application/ports/IEventBus';
import type { ILogger } from '../src/application/ports/ILogger';
import { User } from '../src/domain/entities/User';
import { AnalyticsQuery } from '../src/domain/value-objects/AnalyticsQuery';
import { DateRange } from '../src/domain/value-objects/DateRange';

/**
 * In-memory test doubles.
 *
 * These are the payoff for the dependency inversion: because use cases depend on
 * ports rather than on Mongoose and Redis, their entire behaviour — including the
 * caching branch and the broadcast-failure branch — can be exercised in-process with
 * no I/O. The unit suite runs in milliseconds and cannot be flaky.
 */

/**
 * Cache double that records its calls.
 *
 * Deliberately a real working cache rather than a stub returning null: a stub would
 * make every `wrap` a miss, so the HIT path — and the "did the second call skip the
 * producer" assertion that actually matters — would never run.
 */
export class FakeCache implements ICacheService {
  private readonly store = new Map<string, unknown>();
  private readonly tags = new Map<string, Set<string>>();

  /** Test-visible counters. */
  readonly calls = { get: 0, set: 0, invalidate: 0, producerRuns: 0 };

  async get<T>(key: string): Promise<T | null> {
    this.calls.get += 1;
    return (this.store.get(key) as T | undefined) ?? null;
  }

  async set<T>(
    key: string,
    value: T,
    _ttlSec: number,
    tags: string[] = [],
  ): Promise<void> {
    this.calls.set += 1;
    this.store.set(key, value);
    for (const tag of tags) {
      const set = this.tags.get(tag) ?? new Set<string>();
      set.add(key);
      this.tags.set(tag, set);
    }
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async invalidateTags(tags: string[]): Promise<number> {
    this.calls.invalidate += 1;
    let removed = 0;
    for (const tag of tags) {
      for (const key of this.tags.get(tag) ?? []) {
        if (this.store.delete(key)) removed += 1;
      }
      this.tags.delete(tag);
    }
    return removed;
  }

  async wrap<T>(
    key: string,
    ttlSec: number,
    producer: () => Promise<T>,
    tags: string[] = [],
  ): Promise<{ value: T; hit: boolean }> {
    const cached = await this.get<T>(key);
    if (cached !== null) return { value: cached, hit: true };

    this.calls.producerRuns += 1;
    const value = await producer();
    await this.set(key, value, ttlSec, tags);
    return { value, hit: false };
  }

  async isHealthy(): Promise<boolean> {
    return true;
  }

  size(): number {
    return this.store.size;
  }

  keys(): string[] {
    return [...this.store.keys()];
  }
}

/** Cache double that always misses, for asserting uncached paths. */
export class NullCache implements ICacheService {
  async get<T>(): Promise<T | null> {
    return null;
  }
  async set(): Promise<void> {}
  async del(): Promise<void> {}
  async invalidateTags(): Promise<number> {
    return 0;
  }
  async wrap<T>(
    _key: string,
    _ttl: number,
    producer: () => Promise<T>,
  ): Promise<{ value: T; hit: boolean }> {
    return { value: await producer(), hit: false };
  }
  async isHealthy(): Promise<boolean> {
    return true;
  }
}

/** Event bus double that captures everything published. */
export class FakeEventBus implements IEventBus {
  readonly activity: ActivityItem[] = [];
  readonly ticks: MetricsTick[] = [];
  readonly notifications: RealtimeNotification[] = [];
  /** When set, every publish rejects — for the "ingest survives a dead socket" test. */
  failEverything = false;

  async publishActivity(item: ActivityItem): Promise<void> {
    if (this.failEverything) throw new Error('socket is down');
    this.activity.push(item);
  }

  async publishMetricsTick(tick: MetricsTick): Promise<void> {
    if (this.failEverything) throw new Error('socket is down');
    this.ticks.push(tick);
  }

  async publishNotification(notification: RealtimeNotification): Promise<void> {
    if (this.failEverything) throw new Error('socket is down');
    this.notifications.push(notification);
  }

  async connectionCount(): Promise<number> {
    return 3;
  }
}

/** Logger double that records lines, so warnings can be asserted on. */
export class RecordingLogger implements ILogger {
  readonly lines: { level: string; message: string }[] = [];

  debug(message: string): void {
    this.lines.push({ level: 'debug', message });
  }
  info(message: string): void {
    this.lines.push({ level: 'info', message });
  }
  warn(message: string): void {
    this.lines.push({ level: 'warn', message });
  }
  error(message: string): void {
    this.lines.push({ level: 'error', message });
  }
  child(): ILogger {
    // Returns itself so a child logger's lines land in the same list.
    return this;
  }

  has(level: string, fragment: string): boolean {
    return this.lines.some(
      (line) => line.level === level && line.message.includes(fragment),
    );
  }
}

/** Fixed-instant clock. */
export class StubClock {
  constructor(private current: Date) {}
  now(): Date {
    return new Date(this.current.getTime());
  }
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

export const ORG_A = '6a1111111111111111111111';
export const ORG_B = '6a2222222222222222222222';

export function makeUser(
  overrides: Partial<{
    id: string;
    role: UserRole;
    organizationId: string;
    email: string;
    passwordHash: string;
  }> = {},
): User {
  return new User({
    id: overrides.id ?? '6a0000000000000000000001',
    name: 'Test User',
    email: overrides.email ?? 'test@example.test',
    passwordHash: overrides.passwordHash ?? 'hashed',
    role: overrides.role ?? UserRole.ADMIN,
    organizationId: overrides.organizationId ?? ORG_A,
    organizationName: 'Test Org',
    createdAt: new Date('2026-01-01T00:00:00Z'),
  });
}

export function makeQuery(
  overrides: Partial<{
    organizationId: string;
    from: string;
    to: string;
    granularity: Granularity;
    compare: boolean;
  }> = {},
): AnalyticsQuery {
  return new AnalyticsQuery({
    organizationId: overrides.organizationId ?? ORG_A,
    range: DateRange.create(
      overrides.from ?? '2026-06-01T00:00:00Z',
      overrides.to ?? '2026-06-30T23:59:59Z',
    ),
    granularity: overrides.granularity ?? Granularity.DAY,
    compare: overrides.compare ?? true,
  });
}
