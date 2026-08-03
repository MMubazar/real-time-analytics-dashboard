import { MetricKey } from '@analytics/shared';
import type { MetricsTick, TimeSeries } from '@analytics/shared';
import { describe, expect, it } from 'vitest';
import { makeStore } from '@/store';
import { analyticsApi } from '@/store/api/analyticsApi';
import { applyLiveTick } from '@/store/liveChartPatch';
import { sessionEstablished } from '@/store/slices/authSlice';
import { customRangeSelected, organizationSelected } from '@/store/slices/filtersSlice';

/**
 * Tests for the live chart patch.
 *
 * The guards are the interesting part. Patching cached data is a sharp tool: applied to
 * the wrong tenant it fabricates cross-tenant numbers, and applied to a historical
 * range it invents data that never existed. Both must be provably impossible.
 */

const ORG_A = '6a1111111111111111111111';
const ORG_B = '6a2222222222222222222222';

function makeSeries(from: string, to: string): TimeSeries {
  return {
    granularity: 'day',
    metrics: [MetricKey.REVENUE, MetricKey.ORDERS, MetricKey.AVG_ORDER_VALUE],
    points: [
      { t: from, values: { revenue: 100, orders: 2, avgOrderValue: 50 } },
      { t: to, values: { revenue: 200, orders: 4, avgOrderValue: 50 } },
    ],
    previousPoints: [],
  };
}

function makeTick(overrides: Partial<MetricsTick> = {}): MetricsTick {
  return {
    organizationId: ORG_A,
    at: new Date().toISOString(),
    deltas: { [MetricKey.REVENUE]: 50, [MetricKey.ORDERS]: 1 },
    activeVisitors: 7,
    ...overrides,
  };
}

/** A store with a signed-in admin and a filter range ending "now". */
async function setup(
  options: { rangeEndsAt?: Date; organizationId?: string | null } = {},
) {
  const store = makeStore();

  store.dispatch(
    sessionEstablished({
      user: {
        id: 'u1',
        name: 'Admin',
        email: 'admin@a.test',
        role: 'admin',
        organizationId: ORG_A,
        organizationName: 'Acme',
      },
      tokens: { accessToken: 'a', refreshToken: 'r', expiresIn: 900 },
    }),
  );

  const to = options.rangeEndsAt ?? new Date();
  const from = new Date(to.getTime() - 30 * 86_400_000);
  store.dispatch(
    customRangeSelected({ from: from.toISOString(), to: to.toISOString() }),
  );

  if (options.organizationId !== undefined) {
    store.dispatch(organizationSelected(options.organizationId));
  }

  const filters = store.getState().filters;
  const args = {
    from: filters.from,
    to: filters.to,
    granularity: filters.granularity,
    compare: filters.compare,
    region: filters.region,
    country: filters.country,
    device: filters.device,
    organizationId: filters.organizationId,
  };

  // Seed the cache entry the patch will target. `upsertQueryData` is asynchronous —
  // dispatching without awaiting leaves the cache empty and every assertion below
  // reads `undefined`.
  await store.dispatch(
    analyticsApi.util.upsertQueryData(
      'getRevenueSeries',
      args,
      makeSeries(filters.from, filters.to),
    ),
  );

  const read = () =>
    analyticsApi.endpoints.getRevenueSeries.select(args)(store.getState()).data;

  return { store, read };
}

describe('applyLiveTick', () => {
  it('adds the delta to the trailing bucket only', async () => {
    const { store, read } = await setup();
    const before = read();
    expect(before?.points[1]?.values['revenue']).toBe(200);

    store.dispatch(applyLiveTick(makeTick()));

    const after = read();
    // Trailing bucket grew by the delta…
    expect(after?.points[1]?.values['revenue']).toBe(250);
    expect(after?.points[1]?.values['orders']).toBe(5);
    // …and settled history was left alone.
    expect(after?.points[0]?.values['revenue']).toBe(100);
    expect(after?.points[0]?.values['orders']).toBe(2);
  });

  it('recomputes average order value so the patched point stays consistent', async () => {
    const { store, read } = await setup();
    store.dispatch(applyLiveTick(makeTick()));

    // 250 / 5, not the stale 50 it held before the patch.
    expect(read()?.points[1]?.values['avgOrderValue']).toBe(50);

    store.dispatch(
      applyLiveTick(makeTick({ deltas: { [MetricKey.REVENUE]: 250 } })),
    );
    // 500 / 5 = 100.
    expect(read()?.points[1]?.values['avgOrderValue']).toBe(100);
  });

  /**
   * The guard that matters most. A tick from another tenant reaching this dashboard's
   * cache would fabricate cross-tenant figures — the single worst bug the system could
   * have. Socket rooms already scope delivery; this is defence in depth.
   */
  it('ignores a tick for a different organization', async () => {
    const { store, read } = await setup();
    store.dispatch(applyLiveTick(makeTick({ organizationId: ORG_B })));
    expect(read()?.points[1]?.values['revenue']).toBe(200);
  });

  /**
   * A tick describes now, so it may only touch a window that includes now. Patching a
   * historical range would invent data that never existed.
   */
  it('ignores a tick when the range is historical', async () => {
    const { store, read } = await setup({
      rangeEndsAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    store.dispatch(applyLiveTick(makeTick()));
    expect(read()?.points[1]?.values['revenue']).toBe(200);
  });

  it('does nothing when the tick carries no relevant deltas', async () => {
    const { store, read } = await setup();
    store.dispatch(
      applyLiveTick(makeTick({ deltas: { [MetricKey.SESSIONS]: 3 } })),
    );
    expect(read()?.points[1]?.values['revenue']).toBe(200);
  });

  it('does not introduce a metric the series does not carry', async () => {
    const { store, read } = await setup();
    store.dispatch(
      applyLiveTick(
        makeTick({ deltas: { [MetricKey.REVENUE]: 10, [MetricKey.PAGEVIEWS]: 99 } }),
      ),
    );
    const values = read()?.points[1]?.values ?? {};
    expect(values['revenue']).toBe(210);
    // Pageviews are not part of the revenue series and must not appear in it.
    expect('pageviews' in values).toBe(false);
  });

  it('applies to an admin viewing another tenant when the tick matches that tenant', async () => {
    const { store, read } = await setup({ organizationId: ORG_B });
    // Admin has switched to ORG_B, so an ORG_B tick is the relevant one…
    store.dispatch(applyLiveTick(makeTick({ organizationId: ORG_B })));
    expect(read()?.points[1]?.values['revenue']).toBe(250);
  });

  it('ignores the admin own-tenant tick while they are viewing another tenant', async () => {
    const { store, read } = await setup({ organizationId: ORG_B });
    // …and their own tenant's tick is not.
    store.dispatch(applyLiveTick(makeTick({ organizationId: ORG_A })));
    expect(read()?.points[1]?.values['revenue']).toBe(200);
  });
});
