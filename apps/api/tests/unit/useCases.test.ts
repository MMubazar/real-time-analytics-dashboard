import { EventType, MetricKey, UserRole } from '@analytics/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IEventRepository } from '../../src/domain/repositories/IEventRepository';
import type { IOrderRepository } from '../../src/domain/repositories/IOrderRepository';
import type { ISessionRepository } from '../../src/domain/repositories/ISessionRepository';
import type { IUserAnalyticsRepository } from '../../src/domain/repositories/IProductRepository';
import type { IUserRepository } from '../../src/domain/repositories/IUserRepository';
import {
  ForbiddenError,
  InvalidCredentialsError,
  ValidationError,
} from '../../src/domain/errors/DomainError';
import { GetConversionFunnelUseCase } from '../../src/application/use-cases/analytics/GetConversionFunnelUseCase';
import { GetDashboardOverviewUseCase } from '../../src/application/use-cases/analytics/GetDashboardOverviewUseCase';
import { GetSessionHeatmapUseCase } from '../../src/application/use-cases/analytics/GetSessionHeatmapUseCase';
import { GetTimeSeriesUseCase } from '../../src/application/use-cases/analytics/GetTimeSeriesUseCase';
import { ListOrdersUseCase } from '../../src/application/use-cases/analytics/ListOrdersUseCase';
import { LoginUseCase } from '../../src/application/use-cases/auth/LoginUseCase';
import { IngestEventsUseCase } from '../../src/application/use-cases/events/IngestEventsUseCase';
import { ExportDataUseCase } from '../../src/application/use-cases/export/ExportDataUseCase';
import { ListOrganizationsUseCase } from '../../src/application/use-cases/organizations/ListOrganizationsUseCase';
import {
  FakeCache,
  FakeEventBus,
  NullCache,
  ORG_A,
  ORG_B,
  RecordingLogger,
  StubClock,
  makeQuery,
  makeUser,
} from '../fakes';

// ---------------------------------------------------------------------------
// Repository stubs
// ---------------------------------------------------------------------------

function orderRepo(overrides: Partial<IOrderRepository> = {}): IOrderRepository {
  return {
    insertMany: vi.fn(async () => 0),
    revenueTotals: vi.fn(async () => ({ revenue: 0, orders: 0, customers: 0 })),
    revenueTotalsWithComparison: vi.fn(async () => ({
      current: { revenue: 1000, orders: 10, customers: 8 },
      previous: { revenue: 800, orders: 8, customers: 7 },
    })),
    revenueSeries: vi.fn(async () => []),
    breakdown: vi.fn(async () => []),
    topProducts: vi.fn(async () => []),
    page: vi.fn(async () => ({ items: [], total: 0 })),
    listForExport: vi.fn(async () => []),
    ...overrides,
  };
}

function sessionRepo(overrides: Partial<ISessionRepository> = {}): ISessionRepository {
  const empty = {
    sessions: 0,
    bounced: 0,
    converted: 0,
    totalDurationSec: 0,
    totalPageViews: 0,
  };
  return {
    insertMany: vi.fn(async () => 0),
    totals: vi.fn(async () => empty),
    totalsWithComparison: vi.fn(async () => ({
      current: { ...empty, sessions: 500, bounced: 200, converted: 10 },
      previous: { ...empty, sessions: 400, bounced: 180, converted: 8 },
    })),
    series: vi.fn(async () => []),
    breakdown: vi.fn(async () => []),
    heatmap: vi.fn(async () => []),
    page: vi.fn(async () => ({ items: [], total: 0 })),
    listForExport: vi.fn(async () => []),
    ...overrides,
  };
}

function eventRepo(overrides: Partial<IEventRepository> = {}): IEventRepository {
  return {
    insertMany: vi.fn(async (events) => events.length),
    trafficTotals: vi.fn(async () => ({
      pageviews: 3000,
      clicks: 500,
      signups: 20,
      eventSessions: 480,
    })),
    countSeries: vi.fn(async () => []),
    breakdown: vi.fn(async () => []),
    funnel: vi.fn(async () => []),
    recentActivity: vi.fn(async () => []),
    countActiveVisitors: vi.fn(async () => 12),
    ...overrides,
  };
}

function userAnalyticsRepo(
  overrides: Partial<IUserAnalyticsRepository> = {},
): IUserAnalyticsRepository {
  return {
    growth: vi.fn(async () => []),
    totalsWithComparison: vi.fn(async () => ({
      current: { newUsers: 40, activeUsers: 120 },
      previous: { newUsers: 30, activeUsers: 100 },
    })),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

describe('LoginUseCase', () => {
  const tokens = {
    issue: vi.fn(async () => ({
      accessToken: 'a',
      refreshToken: 'r',
      expiresIn: 900,
    })),
    verifyAccessToken: vi.fn(),
    rotate: vi.fn(),
    revoke: vi.fn(),
    revokeAllForUser: vi.fn(),
    accessTokenTtlSec: () => 900,
  };

  beforeEach(() => vi.clearAllMocks());

  it('issues a session for correct credentials', async () => {
    const user = makeUser({ email: 'a@b.test' });
    const users = {
      findByEmail: vi.fn(async () => user),
      touchLastLogin: vi.fn(async () => {}),
    };
    const hasher = { hash: vi.fn(), verify: vi.fn(async () => true) };

    const result = await new LoginUseCase(
      users as unknown as IUserRepository,
      hasher,
      tokens,
      new RecordingLogger(),
    ).execute({ email: 'a@b.test', password: 'Password123!' });

    expect(result.user.email).toBe('a@b.test');
    expect(result.tokens.accessToken).toBe('a');
  });

  it('rejects a wrong password', async () => {
    const users = { findByEmail: vi.fn(async () => makeUser()), touchLastLogin: vi.fn() };
    const hasher = { hash: vi.fn(), verify: vi.fn(async () => false) };

    await expect(
      new LoginUseCase(
        users as unknown as IUserRepository,
        hasher,
        tokens,
        new RecordingLogger(),
      ).execute({ email: 'a@b.test', password: 'wrong' }),
    ).rejects.toThrow(InvalidCredentialsError);
  });

  /**
   * The account-enumeration guard.
   *
   * An unknown email must cost roughly the same as a known one. If the use case
   * returned before hashing, response time alone would reveal which addresses have
   * accounts — the error message being identical would not help.
   */
  it('still performs a hash comparison for an unknown email', async () => {
    const users = { findByEmail: vi.fn(async () => null), touchLastLogin: vi.fn() };
    const hasher = { hash: vi.fn(), verify: vi.fn(async () => false) };

    await expect(
      new LoginUseCase(
        users as unknown as IUserRepository,
        hasher,
        tokens,
        new RecordingLogger(),
      ).execute({ email: 'nobody@nowhere.test', password: 'x'.repeat(12) }),
    ).rejects.toThrow(InvalidCredentialsError);

    expect(hasher.verify).toHaveBeenCalledTimes(1);
  });

  it('gives the same error for unknown email and wrong password', async () => {
    const hasher = { hash: vi.fn(), verify: vi.fn(async () => false) };
    const logger = new RecordingLogger();

    const unknown = await new LoginUseCase(
      {
        findByEmail: async () => null,
        touchLastLogin: vi.fn(),
      } as unknown as IUserRepository,
      hasher,
      tokens,
      logger,
    )
      .execute({ email: 'a@b.test', password: 'x'.repeat(12) })
      .catch((e: Error) => e.message);

    const wrongPassword = await new LoginUseCase(
      {
        findByEmail: async () => makeUser(),
        touchLastLogin: vi.fn(),
      } as unknown as IUserRepository,
      hasher,
      tokens,
      logger,
    )
      .execute({ email: 'a@b.test', password: 'x'.repeat(12) })
      .catch((e: Error) => e.message);

    expect(unknown).toBe(wrongPassword);
  });

  it('succeeds even when recording the last login fails', async () => {
    const users = {
      findByEmail: vi.fn(async () => makeUser()),
      // A bookkeeping write must never deny a valid sign-in.
      touchLastLogin: vi.fn(async () => {
        throw new Error('write concern timeout');
      }),
    };
    const hasher = { hash: vi.fn(), verify: vi.fn(async () => true) };
    const logger = new RecordingLogger();

    const result = await new LoginUseCase(
      users as unknown as IUserRepository,
      hasher,
      tokens,
      logger,
    ).execute({ email: 'a@b.test', password: 'Password123!' });

    expect(result.tokens.accessToken).toBe('a');
    expect(logger.has('warn', 'Could not record last login')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

describe('GetDashboardOverviewUseCase', () => {
  const build = (cache = new FakeCache()) =>
    new GetDashboardOverviewUseCase(
      orderRepo(),
      sessionRepo(),
      eventRepo(),
      userAnalyticsRepo(),
      cache,
      new StubClock(new Date('2026-07-01T00:00:00Z')),
      30,
    );

  it('returns all eight KPIs with derived ratios', async () => {
    const { data } = await build().execute(makeQuery());
    expect(data.metrics).toHaveLength(8);

    const byKey = new Map(data.metrics.map((m) => [m.key, m]));
    expect(byKey.get(MetricKey.REVENUE)?.value).toBe(1000);
    expect(byKey.get(MetricKey.ORDERS)?.value).toBe(10);
    expect(byKey.get(MetricKey.SESSIONS)?.value).toBe(500);
    // 10 orders / 500 sessions = 2%
    expect(byKey.get(MetricKey.CONVERSION_RATE)?.value).toBe(2);
    // 1000 / 10 = 100
    expect(byKey.get(MetricKey.AVG_ORDER_VALUE)?.value).toBe(100);
    // 200 / 500 = 40%
    expect(byKey.get(MetricKey.BOUNCE_RATE)?.value).toBe(40);
  });

  it('marks bounce rate as a metric where lower is better', async () => {
    const { data } = await build().execute(makeQuery());
    const bounce = data.metrics.find((m) => m.key === MetricKey.BOUNCE_RATE);
    // Inverted direction, so the UI colours a fall as good.
    expect(bounce?.higherIsBetter).toBe(false);
    expect(
      data.metrics.filter((m) => m.higherIsBetter === false).map((m) => m.key),
    ).toEqual([MetricKey.BOUNCE_RATE]);
  });

  it('computes period-over-period change', async () => {
    const { data } = await build().execute(makeQuery({ compare: true }));
    const revenue = data.metrics.find((m) => m.key === MetricKey.REVENUE);
    // 1000 vs 800 = +25%
    expect(revenue?.previous).toBe(800);
    expect(revenue?.changePct).toBe(25);
  });

  it('reports null rather than zero change when comparison is off', async () => {
    const { data } = await build().execute(makeQuery({ compare: false }));
    for (const metric of data.metrics) {
      expect(metric.previous).toBeNull();
      // Zero would assert "flat", which is a different and false claim.
      expect(metric.changePct).toBeNull();
    }
  });

  it('skips the extra traffic query when comparison is off', async () => {
    const events = eventRepo();
    const useCase = new GetDashboardOverviewUseCase(
      orderRepo(),
      sessionRepo(),
      events,
      userAnalyticsRepo(),
      new NullCache(),
      new StubClock(new Date()),
      30,
    );

    await useCase.execute(makeQuery({ compare: false }));
    expect(events.trafficTotals).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    await useCase.execute(makeQuery({ compare: true }));
    expect(events.trafficTotals).toHaveBeenCalledTimes(2);
  });

  it('serves the second identical request from cache', async () => {
    const cache = new FakeCache();
    const useCase = build(cache);

    const first = await useCase.execute(makeQuery());
    const second = await useCase.execute(makeQuery());

    expect(first.cacheHit).toBe(false);
    expect(second.cacheHit).toBe(true);
    // The expensive work ran exactly once.
    expect(cache.calls.producerRuns).toBe(1);
  });

  it('does not serve one tenant from another tenant cache entry', async () => {
    const cache = new FakeCache();
    const useCase = build(cache);

    await useCase.execute(makeQuery({ organizationId: ORG_A }));
    const other = await useCase.execute(makeQuery({ organizationId: ORG_B }));

    // The single most dangerous possible bug in a multi-tenant analytics system.
    expect(other.cacheHit).toBe(false);
    expect(cache.calls.producerRuns).toBe(2);
    expect(cache.keys().some((k) => k.includes(ORG_A))).toBe(true);
    expect(cache.keys().some((k) => k.includes(ORG_B))).toBe(true);
  });

  it('re-queries when any filter changes', async () => {
    const cache = new FakeCache();
    const useCase = build(cache);

    await useCase.execute(makeQuery());
    await useCase.execute(
      makeQuery({ from: '2026-05-01T00:00:00Z', to: '2026-05-31T00:00:00Z' }),
    );
    expect(cache.calls.producerRuns).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Time series
// ---------------------------------------------------------------------------

describe('GetTimeSeriesUseCase', () => {
  it('zero-fills every bucket in the range', async () => {
    // Only one bucket has data; the rest must still appear or the chart shifts left.
    const orders = orderRepo({
      revenueSeries: vi.fn(async () => [
        { t: new Date('2026-06-03T00:00:00Z'), values: { revenue: 500, orders: 5 } },
      ]),
    });

    const { data } = await new GetTimeSeriesUseCase(
      orders,
      sessionRepo(),
      eventRepo(),
      new NullCache(),
      60,
    ).execute({
      query: makeQuery({ from: '2026-06-01T00:00:00Z', to: '2026-06-05T00:00:00Z' }),
      metrics: [MetricKey.REVENUE],
    });

    expect(data.points).toHaveLength(5);
    expect(data.points.map((p) => p.values[MetricKey.REVENUE])).toEqual([
      0, 0, 500, 0, 0,
    ]);
    // Dates stay aligned to their real buckets.
    expect(data.points[2]?.t).toBe('2026-06-03T00:00:00.000Z');
  });

  it('only queries the collections the requested metrics need', async () => {
    const orders = orderRepo();
    const sessions = sessionRepo();
    const events = eventRepo();

    await new GetTimeSeriesUseCase(orders, sessions, events, new NullCache(), 60).execute(
      {
        query: makeQuery({ compare: false }),
        metrics: [MetricKey.REVENUE],
      },
    );

    expect(orders.revenueSeries).toHaveBeenCalled();
    // Revenue alone must not scan sessions or events.
    expect(sessions.series).not.toHaveBeenCalled();
    expect(events.countSeries).not.toHaveBeenCalled();
  });

  it('queries both collections for a ratio metric that spans them', async () => {
    const orders = orderRepo();
    const sessions = sessionRepo();

    await new GetTimeSeriesUseCase(
      orders,
      sessions,
      eventRepo(),
      new NullCache(),
      60,
    ).execute({
      query: makeQuery({ compare: false }),
      metrics: [MetricKey.CONVERSION_RATE],
    });

    // Conversion rate is orders over sessions, so one source is not enough.
    expect(orders.revenueSeries).toHaveBeenCalled();
    expect(sessions.series).toHaveBeenCalled();
  });

  it('derives bounce rate per bucket from that bucket own numerator', async () => {
    const sessions = sessionRepo({
      series: vi.fn(async () => [
        { t: new Date('2026-06-01T00:00:00Z'), values: { sessions: 100, bounced: 25 } },
        { t: new Date('2026-06-02T00:00:00Z'), values: { sessions: 10, bounced: 8 } },
      ]),
    });

    const { data } = await new GetTimeSeriesUseCase(
      orderRepo(),
      sessions,
      eventRepo(),
      new NullCache(),
      60,
    ).execute({
      query: makeQuery({
        from: '2026-06-01T00:00:00Z',
        to: '2026-06-02T00:00:00Z',
        compare: false,
      }),
      metrics: [MetricKey.BOUNCE_RATE],
    });

    // 25/100 and 8/10 — not the average of the two rates.
    expect(data.points[0]?.values[MetricKey.BOUNCE_RATE]).toBe(25);
    expect(data.points[1]?.values[MetricKey.BOUNCE_RATE]).toBe(80);
  });

  it('strips helper numerators from the response', async () => {
    const sessions = sessionRepo({
      series: vi.fn(async () => [
        { t: new Date('2026-06-01T00:00:00Z'), values: { sessions: 100, bounced: 25 } },
      ]),
    });

    const { data } = await new GetTimeSeriesUseCase(
      orderRepo(),
      sessions,
      eventRepo(),
      new NullCache(),
      60,
    ).execute({
      query: makeQuery({
        from: '2026-06-01T00:00:00Z',
        to: '2026-06-01T00:00:00Z',
        compare: false,
      }),
      metrics: [MetricKey.BOUNCE_RATE],
    });

    // `bounced` was pulled through only to derive the rate.
    expect(Object.keys(data.points[0]?.values ?? {})).toEqual([MetricKey.BOUNCE_RATE]);
  });

  it('returns an index-aligned previous series when comparing', async () => {
    const { data } = await new GetTimeSeriesUseCase(
      orderRepo(),
      sessionRepo(),
      eventRepo(),
      new NullCache(),
      60,
    ).execute({
      query: makeQuery({
        from: '2026-06-01T00:00:00Z',
        to: '2026-06-05T00:00:00Z',
        compare: true,
      }),
      metrics: [MetricKey.REVENUE],
    });

    expect(data.previousPoints).toHaveLength(data.points.length);
  });
});

// ---------------------------------------------------------------------------
// Funnel
// ---------------------------------------------------------------------------

describe('GetConversionFunnelUseCase', () => {
  const build = (rows: { stage: EventType; sessions: number }[]) =>
    new GetConversionFunnelUseCase(
      eventRepo({ funnel: vi.fn(async () => rows) }),
      new NullCache(),
      300,
    );

  it('computes stage-over-stage and overall conversion', async () => {
    const { data } = await build([
      { stage: EventType.PAGEVIEW, sessions: 1000 },
      { stage: EventType.ADD_TO_CART, sessions: 250 },
      { stage: EventType.CHECKOUT_START, sessions: 100 },
      { stage: EventType.PURCHASE, sessions: 40 },
    ]).execute(makeQuery());

    expect(data.stages.map((s) => s.sessions)).toEqual([1000, 250, 100, 40]);
    expect(data.stages[1]?.conversionFromPrevPct).toBe(25);
    expect(data.stages[1]?.dropOff).toBe(750);
    expect(data.overallConversionPct).toBe(4);
  });

  /**
   * Real event streams are not monotonic: a visitor can start checkout from a saved
   * cart with no pageview in the window. Unclamped, drop-off goes negative and the
   * funnel renders wider at the bottom than the top.
   */
  it('clamps a stage that exceeds the one above it', async () => {
    const { data } = await build([
      { stage: EventType.PAGEVIEW, sessions: 100 },
      { stage: EventType.ADD_TO_CART, sessions: 500 },
      { stage: EventType.CHECKOUT_START, sessions: 90 },
      { stage: EventType.PURCHASE, sessions: 10 },
    ]).execute(makeQuery());

    expect(data.stages[1]?.sessions).toBe(100);
    expect(data.stages.every((s) => s.dropOff >= 0)).toBe(true);
    expect(data.stages[1]?.conversionFromPrevPct).toBeLessThanOrEqual(100);

    const counts = data.stages.map((s) => s.sessions);
    expect(counts.every((n, i) => i === 0 || counts[i - 1]! >= n)).toBe(true);
  });

  it('returns a zeroed funnel instead of dividing by zero on no data', async () => {
    const { data } = await build([]).execute(makeQuery());
    expect(data.stages).toHaveLength(4);
    expect(data.stages.every((s) => s.sessions === 0)).toBe(true);
    expect(data.overallConversionPct).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Heatmap
// ---------------------------------------------------------------------------

describe('GetSessionHeatmapUseCase', () => {
  it('always returns the full 168-cell grid', async () => {
    const { data } = await new GetSessionHeatmapUseCase(
      sessionRepo({ heatmap: vi.fn(async () => [{ dow: 2, hour: 14, value: 42 }]) }),
      new NullCache(),
      300,
    ).execute(makeQuery());

    // A sparse grid would shift later cells into the wrong slot.
    expect(data.cells).toHaveLength(168);
    expect(data.max).toBe(42);
    expect(data.cells.find((c) => c.dow === 2 && c.hour === 14)?.value).toBe(42);
    expect(data.cells.filter((c) => c.value === 0)).toHaveLength(167);
  });

  it('reports max 0 for an empty range without dividing by zero', async () => {
    const { data } = await new GetSessionHeatmapUseCase(
      sessionRepo({ heatmap: vi.fn(async () => []) }),
      new NullCache(),
      300,
    ).execute(makeQuery());

    expect(data.max).toBe(0);
    expect(data.cells).toHaveLength(168);
  });
});

// ---------------------------------------------------------------------------
// Sort allowlist
// ---------------------------------------------------------------------------

describe('ListOrdersUseCase sort allowlist', () => {
  it('rejects a column that is not on the allowlist', async () => {
    const useCase = new ListOrdersUseCase(orderRepo(), new NullCache(), 60);

    // Not merely unsupported: an arbitrary field reaching `$sort` allows an
    // unindexed in-memory sort and probes for internal field names.
    await expect(
      useCase.execute({
        query: makeQuery(),
        page: { page: 1, pageSize: 25, sortBy: 'passwordHash', sortDir: 'desc' },
        filters: {},
      }),
    ).rejects.toThrow(ValidationError);
  });

  it('accepts allowlisted columns', async () => {
    const useCase = new ListOrdersUseCase(orderRepo(), new NullCache(), 60);
    for (const sortBy of ['createdAt', 'total', 'status', 'orderNumber', 'country']) {
      await expect(
        useCase.execute({
          query: makeQuery(),
          page: { page: 1, pageSize: 25, sortBy, sortDir: 'desc' },
          filters: {},
        }),
      ).resolves.toBeDefined();
    }
  });

  it('computes pagination metadata correctly', async () => {
    const orders = orderRepo({ page: vi.fn(async () => ({ items: [], total: 57 })) });
    const { data } = await new ListOrdersUseCase(orders, new NullCache(), 60).execute({
      query: makeQuery(),
      page: { page: 2, pageSize: 25, sortDir: 'desc' },
      filters: {},
    });

    expect(data.pagination).toMatchObject({
      page: 2,
      pageSize: 25,
      total: 57,
      totalPages: 3,
      hasNext: true,
      hasPrev: true,
    });
  });

  it('reports one page rather than zero for an empty result', async () => {
    const orders = orderRepo({ page: vi.fn(async () => ({ items: [], total: 0 })) });
    const { data } = await new ListOrdersUseCase(orders, new NullCache(), 60).execute({
      query: makeQuery(),
      page: { page: 1, pageSize: 25, sortDir: 'desc' },
      filters: {},
    });
    // "Page 1 of 0" is nonsense in a pager.
    expect(data.pagination.totalPages).toBe(1);
    expect(data.pagination.hasNext).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Ingest
// ---------------------------------------------------------------------------

describe('IngestEventsUseCase', () => {
  const input = (type: EventType, revenue?: number) => ({
    type,
    sessionId: 'sess-1',
    country: 'US' as const,
    region: 'north_america' as const,
    device: 'desktop' as const,
    browser: 'Chrome',
    ...(revenue !== undefined ? { revenue } : {}),
  });

  it('persists events and reports how many were accepted', async () => {
    const events = eventRepo();
    const result = await new IngestEventsUseCase(
      events,
      new FakeCache(),
      new FakeEventBus(),
      new StubClock(new Date('2026-07-01T12:00:00Z')),
      new RecordingLogger(),
    ).execute({
      organizationId: ORG_A,
      events: [input(EventType.PAGEVIEW), input(EventType.PURCHASE, 99.5)],
    });

    expect(result).toEqual({ accepted: 2, rejected: 0 });
    expect(events.insertMany).toHaveBeenCalledOnce();
  });

  /**
   * The invalidation is not optional. Without it the socket would push a delta onto
   * the KPI cards while a cached aggregate kept serving the old total, so the
   * dashboard would visibly disagree with itself.
   */
  it('invalidates only the ingesting tenant cache', async () => {
    const cache = new FakeCache();
    await cache.set('analytics:v1:' + ORG_A + ':overview:x', { v: 1 }, 30, [
      `org:${ORG_A}`,
    ]);
    await cache.set('analytics:v1:' + ORG_B + ':overview:y', { v: 2 }, 30, [
      `org:${ORG_B}`,
    ]);

    await new IngestEventsUseCase(
      eventRepo(),
      cache,
      new FakeEventBus(),
      new StubClock(new Date()),
      new RecordingLogger(),
    ).execute({ organizationId: ORG_A, events: [input(EventType.PAGEVIEW)] });

    expect(await cache.get('analytics:v1:' + ORG_A + ':overview:x')).toBeNull();
    // The other tenant's entry must survive.
    expect(await cache.get('analytics:v1:' + ORG_B + ':overview:y')).toEqual({ v: 2 });
  });

  it('publishes metric deltas and an active-visitor count', async () => {
    const bus = new FakeEventBus();
    await new IngestEventsUseCase(
      eventRepo(),
      new FakeCache(),
      bus,
      new StubClock(new Date('2026-07-01T12:00:00Z')),
      new RecordingLogger(),
    ).execute({
      organizationId: ORG_A,
      events: [input(EventType.PAGEVIEW), input(EventType.PURCHASE, 100)],
    });

    expect(bus.ticks).toHaveLength(1);
    expect(bus.ticks[0]?.deltas).toMatchObject({
      [MetricKey.PAGEVIEWS]: 1,
      [MetricKey.ORDERS]: 1,
      [MetricKey.REVENUE]: 100,
    });
    expect(bus.ticks[0]?.activeVisitors).toBe(12);
  });

  it('keeps pageviews out of the activity feed', async () => {
    const bus = new FakeEventBus();
    await new IngestEventsUseCase(
      eventRepo(),
      new FakeCache(),
      bus,
      new StubClock(new Date()),
      new RecordingLogger(),
    ).execute({
      organizationId: ORG_A,
      events: [
        input(EventType.PAGEVIEW),
        input(EventType.PAGEVIEW),
        input(EventType.SIGNUP),
      ],
    });

    // A burst of pageviews would flood the feed and bury the signal.
    expect(bus.activity).toHaveLength(1);
    expect(bus.activity[0]?.type).toBe(EventType.SIGNUP);
  });

  it('raises a notification for a large order only', async () => {
    const bus = new FakeEventBus();
    const useCase = new IngestEventsUseCase(
      eventRepo(),
      new FakeCache(),
      bus,
      new StubClock(new Date()),
      new RecordingLogger(),
    );

    await useCase.execute({
      organizationId: ORG_A,
      events: [input(EventType.PURCHASE, 20)],
    });
    expect(bus.notifications).toHaveLength(0);

    await useCase.execute({
      organizationId: ORG_A,
      events: [input(EventType.PURCHASE, 750)],
    });
    expect(bus.notifications).toHaveLength(1);
    expect(bus.notifications[0]?.message).toContain('750');
  });

  /**
   * A dead socket must not turn a successful write into a 500 — the client would
   * retry and double-count events that are already persisted.
   */
  it('still succeeds when the broadcast fails', async () => {
    const bus = new FakeEventBus();
    bus.failEverything = true;
    const logger = new RecordingLogger();

    const result = await new IngestEventsUseCase(
      eventRepo(),
      new FakeCache(),
      bus,
      new StubClock(new Date()),
      logger,
    ).execute({ organizationId: ORG_A, events: [input(EventType.PURCHASE, 900)] });

    expect(result.accepted).toBe(1);
    expect(logger.has('error', 'Real-time broadcast failed')).toBe(true);
  });

  it('stamps the server clock on an event with no timestamp', async () => {
    const events = eventRepo();
    const now = new Date('2026-07-01T12:00:00Z');
    await new IngestEventsUseCase(
      events,
      new FakeCache(),
      new FakeEventBus(),
      new StubClock(now),
      new RecordingLogger(),
    ).execute({ organizationId: ORG_A, events: [input(EventType.PAGEVIEW)] });

    const written = (events.insertMany as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(written[0].timestamp).toEqual(now);
  });
});

// ---------------------------------------------------------------------------
// Export authorization
// ---------------------------------------------------------------------------

describe('ExportDataUseCase', () => {
  const build = () =>
    new ExportDataUseCase(
      orderRepo(),
      sessionRepo(),
      { execute: vi.fn(async () => ({ data: [], cacheHit: false })) } as never,
      {
        execute: vi.fn(async () => ({ data: { points: [] }, cacheHit: false })),
      } as never,
    );

  it('refuses a viewer', async () => {
    // Re-checked here, not only at the route: export is the one read that produces
    // a durable artifact leaving the system.
    await expect(
      build().execute({
        user: makeUser({ role: UserRole.VIEWER }),
        query: makeQuery(),
        resource: 'orders',
        filters: {},
        limit: 100,
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it('allows a manager and names the file after the range', async () => {
    const table = await build().execute({
      user: makeUser({ role: UserRole.MANAGER }),
      query: makeQuery({ from: '2026-06-01T00:00:00Z', to: '2026-06-30T00:00:00Z' }),
      resource: 'orders',
      filters: {},
      limit: 100,
    });

    expect(table.filename).toBe('orders_2026-06-01_2026-06-30');
    expect(table.headers).toContain('Order Number');
  });
});

// ---------------------------------------------------------------------------
// Organization listing
// ---------------------------------------------------------------------------

describe('ListOrganizationsUseCase', () => {
  const organizations = {
    findById: vi.fn(),
    findBySlug: vi.fn(),
    create: vi.fn(),
    list: vi.fn(async () => [
      {
        id: ORG_A,
        name: 'Acme Retail',
        slug: 'acme-retail',
        currency: 'USD',
        createdAt: new Date(),
      },
      {
        id: ORG_B,
        name: 'Northwind',
        slug: 'northwind',
        currency: 'USD',
        createdAt: new Date(),
      },
    ]),
  };

  /**
   * This endpoint enumerates every tenant on the platform — it is the customer list.
   * The route gates it too, but the rule belongs next to the data as well.
   */
  it('refuses a viewer and a manager', async () => {
    const useCase = new ListOrganizationsUseCase(organizations as never);

    for (const role of [UserRole.VIEWER, UserRole.MANAGER]) {
      await expect(useCase.execute({ user: makeUser({ role }) })).rejects.toThrow(
        ForbiddenError,
      );
    }
    expect(organizations.list).not.toHaveBeenCalled();
  });

  it('returns a minimal summary for an admin', async () => {
    const result = await new ListOrganizationsUseCase(organizations as never).execute({
      user: makeUser({ role: UserRole.ADMIN }),
    });

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      id: ORG_A,
      name: 'Acme Retail',
      slug: 'acme-retail',
      currency: 'USD',
    });
    // Nothing beyond what a switcher needs — no createdAt, no internal fields.
    expect(Object.keys(result[0] ?? {})).toEqual(['id', 'name', 'slug', 'currency']);
  });
});
