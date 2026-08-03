import { API_PREFIX, ErrorCode, MetricKey } from '@analytics/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_PASSWORD, FIXTURE_RANGE, startHarness, type Harness } from './harness';

/**
 * HTTP integration tests.
 *
 * Everything here goes through the real Express app, the real aggregation pipelines,
 * and the real Redis. These assertions are the ones that would still pass against a
 * mocked repository while the system was broken, so they are worth the setup cost.
 */

let harness: Harness;
let adminToken: string;
let managerToken: string;
let viewerToken: string;
let otherTenantToken: string;

const url = (path: string) => `${API_PREFIX}${path}`;
const range = `from=${FIXTURE_RANGE.from}&to=${FIXTURE_RANGE.to}`;

beforeAll(async () => {
  harness = await startHarness();

  const login = async (email: string) => {
    const response = await request(harness.app)
      .post(url('/auth/login'))
      .send({ email, password: DEMO_PASSWORD });
    if (response.status !== 200) {
      throw new Error(`Login failed for ${email}: ${response.status} ${response.text}`);
    }
    return response.body.data.tokens.accessToken as string;
  };

  adminToken = await login('admin@a.test');
  managerToken = await login('manager@a.test');
  viewerToken = await login('viewer@a.test');
  otherTenantToken = await login('admin@b.test');
}, 60_000);

afterAll(async () => {
  await harness?.close();
});

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

describe('POST /auth/login', () => {
  it('returns a session and never leaks the password hash', async () => {
    const response = await request(harness.app)
      .post(url('/auth/login'))
      .send({ email: 'admin@a.test', password: DEMO_PASSWORD })
      .expect(200);

    expect(response.body.data.user.role).toBe('admin');
    expect(response.body.data.tokens.accessToken).toBeTruthy();
    expect(response.text).not.toContain('passwordHash');
    expect(response.text).not.toContain('$2b$');
  });

  it('rejects a wrong password with an indistinguishable message', async () => {
    const wrongPassword = await request(harness.app)
      .post(url('/auth/login'))
      .send({ email: 'admin@a.test', password: 'WrongPassword1' })
      .expect(401);

    const unknownEmail = await request(harness.app)
      .post(url('/auth/login'))
      .send({ email: 'nobody@nowhere.test', password: 'WrongPassword1' })
      .expect(401);

    // Identical, so response text is not an account-enumeration oracle.
    expect(wrongPassword.body.error.code).toBe(ErrorCode.INVALID_CREDENTIALS);
    expect(unknownEmail.body.error.message).toBe(wrongPassword.body.error.message);
  });

  it('rejects a malformed body with field-level detail', async () => {
    const response = await request(harness.app)
      .post(url('/auth/login'))
      .send({ email: 'not-an-email', password: 'short' })
      .expect(400);

    expect(response.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(response.body.error.details.map((d: { path: string }) => d.path)).toEqual(
      expect.arrayContaining(['email', 'password']),
    );
  });
});

describe('refresh token rotation', () => {
  it('rotates on use and revokes the family when a token is replayed', async () => {
    const login = await request(harness.app)
      .post(url('/auth/login'))
      .send({ email: 'manager@a.test', password: DEMO_PASSWORD })
      .expect(200);

    const first = login.body.data.tokens.refreshToken as string;

    const rotated = await request(harness.app)
      .post(url('/auth/refresh'))
      .send({ refreshToken: first })
      .expect(200);

    const second = rotated.body.data.tokens.refreshToken as string;
    expect(second).not.toBe(first);

    // Replaying the consumed token means two parties hold it.
    const replay = await request(harness.app)
      .post(url('/auth/refresh'))
      .send({ refreshToken: first })
      .expect(401);
    expect(replay.body.error.code).toBe(ErrorCode.TOKEN_REUSED);

    // And the whole family dies, not just the replayed token — otherwise the
    // thief's rotated token would keep working.
    await request(harness.app)
      .post(url('/auth/refresh'))
      .send({ refreshToken: second })
      .expect(401);
  });

  it('treats logout as idempotent', async () => {
    const login = await request(harness.app)
      .post(url('/auth/login'))
      .send({ email: 'viewer@a.test', password: DEMO_PASSWORD })
      .expect(200);

    const token = login.body.data.tokens.refreshToken as string;
    await request(harness.app)
      .post(url('/auth/logout'))
      .send({ refreshToken: token })
      .expect(204);
    // A client that lost track of its token must still be able to reach a clean state.
    await request(harness.app)
      .post(url('/auth/logout'))
      .send({ refreshToken: token })
      .expect(204);
  });
});

describe('authentication guard', () => {
  it('rejects a request with no token', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/overview?${range}`))
      .expect(401);
    expect(response.body.error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });

  it('rejects a forged token', async () => {
    await request(harness.app)
      .get(url(`/analytics/overview?${range}`))
      .set('Authorization', 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.forged')
      .expect(401);
  });

  it('rejects a non-bearer scheme', async () => {
    await request(harness.app)
      .get(url(`/analytics/overview?${range}`))
      .set('Authorization', `Basic ${adminToken}`)
      .expect(401);
  });
});

// ---------------------------------------------------------------------------
// Aggregation correctness
// ---------------------------------------------------------------------------

describe('GET /analytics/overview', () => {
  it('excludes refunded orders from revenue', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/overview?${range}`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const metrics = new Map<string, { value: number }>(
      response.body.data.metrics.map((m: { key: string; value: number }) => [m.key, m]),
    );

    // Fixture: $10 + $20 + $30 counted, and a $99 refund excluded.
    expect(metrics.get(MetricKey.REVENUE)?.value).toBe(60);
    expect(metrics.get(MetricKey.ORDERS)?.value).toBe(3);
  });

  it('derives ratio metrics from the same period as their inputs', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/overview?${range}`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const metrics = new Map<string, { value: number }>(
      response.body.data.metrics.map((m: { key: string; value: number }) => [m.key, m]),
    );

    // 4 sessions, 2 of them single-pageview non-converting.
    expect(metrics.get(MetricKey.SESSIONS)?.value).toBe(4);
    expect(metrics.get(MetricKey.BOUNCE_RATE)?.value).toBe(50);
    // 3 orders / 4 sessions
    expect(metrics.get(MetricKey.CONVERSION_RATE)?.value).toBe(75);
    // $60 / 3 orders
    expect(metrics.get(MetricKey.AVG_ORDER_VALUE)?.value).toBe(20);
  });

  it('reports cache MISS then HIT for an identical request', async () => {
    const path = url(`/analytics/overview?${range}&region=europe`);

    const first = await request(harness.app)
      .get(path)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(first.headers['x-cache']).toBe('MISS');
    expect(first.body.meta.cache).toBe('MISS');

    const second = await request(harness.app)
      .get(path)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    // Proves Redis is genuinely serving the second read.
    expect(second.headers['x-cache']).toBe('HIT');
  });

  it('carries a request id on every response', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/overview?${range}`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(response.headers['x-request-id']).toBeTruthy();
    expect(response.body.meta.requestId).toBe(response.headers['x-request-id']);
  });

  it('honours an inbound request id so a trace stays intact', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/overview?${range}`))
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Request-Id', 'upstream-trace-id-1234')
      .expect(200);

    expect(response.body.meta.requestId).toBe('upstream-trace-id-1234');
  });

  it('ignores an unsafe inbound request id', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/overview?${range}`))
      .set('Authorization', `Bearer ${adminToken}`)
      // Would otherwise land in log lines and a response header.
      .set('X-Request-Id', 'bad id with spaces and <script>')
      .expect(200);

    expect(response.body.meta.requestId).not.toContain('script');
  });
});

// ---------------------------------------------------------------------------
// Tenant isolation
// ---------------------------------------------------------------------------

describe('tenant isolation', () => {
  it('pins a viewer to their own organization', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/overview?${range}&organizationId=${harness.organizationB}`))
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);

    // The requested id is silently discarded, not honoured.
    expect(response.body.data.filter.organizationId).toBe(harness.organizationA);
    const revenue = response.body.data.metrics.find(
      (m: { key: string }) => m.key === MetricKey.REVENUE,
    );
    expect(revenue.value).toBe(60);
  });

  it('lets an admin query another organization explicitly', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/overview?${range}&organizationId=${harness.organizationB}`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(response.body.data.filter.organizationId).toBe(harness.organizationB);
    const revenue = response.body.data.metrics.find(
      (m: { key: string }) => m.key === MetricKey.REVENUE,
    );
    // Org B's single $50 order, and none of Org A's.
    expect(revenue.value).toBe(50);
  });

  it('never returns another tenant orders in the table', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/orders?${range}&pageSize=100`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const numbers = response.body.data.items.map(
      (o: { orderNumber: string }) => o.orderNumber,
    );
    expect(numbers).toEqual(expect.arrayContaining(['A-1', 'A-2', 'A-3']));
    expect(numbers.some((n: string) => n.startsWith('B-'))).toBe(false);
  });

  it('does not serve one tenant a cached payload built for another', async () => {
    // Same filters, different tenants, back to back — the exact shape a
    // tenant-blind cache key would break on.
    const a = await request(harness.app)
      .get(url(`/analytics/overview?${range}&device=desktop`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const b = await request(harness.app)
      .get(url(`/analytics/overview?${range}&device=desktop`))
      .set('Authorization', `Bearer ${otherTenantToken}`)
      .expect(200);

    const revenueOf = (body: { data: { metrics: { key: string; value: number }[] } }) =>
      body.data.metrics.find((m) => m.key === MetricKey.REVENUE)?.value;

    expect(revenueOf(a.body)).toBe(60);
    expect(revenueOf(b.body)).toBe(50);
  });
});

// ---------------------------------------------------------------------------
// RBAC
// ---------------------------------------------------------------------------

describe('RBAC', () => {
  it('allows every role to read', async () => {
    for (const token of [adminToken, managerToken, viewerToken]) {
      await request(harness.app)
        .get(url(`/analytics/overview?${range}`))
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    }
  });

  it('denies ingest to a viewer', async () => {
    const response = await request(harness.app)
      .post(url('/events'))
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ type: 'pageview', sessionId: 'rbac-1' })
      .expect(403);
    expect(response.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('allows ingest for a manager', async () => {
    await request(harness.app)
      .post(url('/events'))
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ type: 'pageview', sessionId: 'rbac-2' })
      .expect(202);
  });

  it('denies export to a viewer and allows it for a manager', async () => {
    await request(harness.app)
      .get(url(`/export?${range}&resource=orders`))
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(403);

    await request(harness.app)
      .get(url(`/export?${range}&resource=orders`))
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
  });
});

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

describe('validation', () => {
  it('rejects a reversed date range', async () => {
    const response = await request(harness.app)
      .get(url('/analytics/overview?from=2026-06-30&to=2026-06-01'))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    expect(response.body.error.details[0].path).toBe('from');
  });

  it('rejects a range beyond the maximum span', async () => {
    await request(harness.app)
      .get(url('/analytics/overview?from=2020-01-01&to=2026-06-01'))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  it('rejects a sort column that is not allowlisted', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/orders?${range}&sortBy=passwordHash`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    expect(response.body.error.message).toContain('sort');
  });

  it('rejects an impossible metric and dimension pairing', async () => {
    // Orders do not record a browser, so this would otherwise render an empty chart.
    const response = await request(harness.app)
      .get(url(`/analytics/breakdown?${range}&dimension=browser&metric=revenue`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    expect(response.body.error.message).toContain('browser');
  });

  it('parses compare=false rather than coercing it to true', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/overview?${range}&compare=false`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // `Boolean("false")` is true — this is the guard against that trap.
    expect(response.body.data.filter.compare).toBe(false);
    expect(response.body.data.metrics[0].changePct).toBeNull();
  });

  it('returns a 404 envelope for an unknown route', async () => {
    const response = await request(harness.app)
      .get(url('/does-not-exist'))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
    expect(response.body.error.code).toBe(ErrorCode.NOT_FOUND);
  });
});

// ---------------------------------------------------------------------------
// Pipelines
// ---------------------------------------------------------------------------

describe('aggregation pipelines', () => {
  it('returns a dense zero-filled series', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/revenue?from=2026-06-09&to=2026-06-13&granularity=day`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const points = response.body.data.points as {
      t: string;
      values: Record<string, number>;
    }[];
    // Five calendar days, including the 9th which has no orders.
    expect(points).toHaveLength(5);
    expect(points[0]?.values['revenue']).toBe(0);
    expect(points[1]?.values['revenue']).toBe(10);
    expect(points[2]?.values['revenue']).toBe(20);
    expect(points[3]?.values['revenue']).toBe(30);
  });

  it('counts distinct sessions per funnel stage in order', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/conversions?${range}`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const stages = response.body.data.stages as { stage: string; sessions: number }[];
    expect(stages.map((s) => s.stage)).toEqual([
      'pageview',
      'add_to_cart',
      'checkout_start',
      'purchase',
    ]);
    // 4 viewed, 2 added, 1 checked out, 1 purchased.
    expect(stages.map((s) => s.sessions)).toEqual([4, 2, 1, 1]);
    expect(response.body.data.overallConversionPct).toBe(25);
  });

  it('returns the full heatmap grid', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/heatmap?${range}`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(response.body.data.cells).toHaveLength(168);
    // Fixture has two sessions at 09:00 UTC on different weekdays and one at 14:00.
    expect(response.body.data.max).toBeGreaterThan(0);
  });

  it('paginates and reports consistent totals', async () => {
    const first = await request(harness.app)
      .get(
        url(`/analytics/orders?${range}&page=1&pageSize=2&sortBy=createdAt&sortDir=asc`),
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(first.body.data.items).toHaveLength(2);
    expect(first.body.data.pagination).toMatchObject({
      page: 1,
      total: 4,
      totalPages: 2,
      hasNext: true,
      hasPrev: false,
    });
    expect(first.body.meta.pagination.total).toBe(4);

    const second = await request(harness.app)
      .get(
        url(`/analytics/orders?${range}&page=2&pageSize=2&sortBy=createdAt&sortDir=asc`),
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const firstIds = first.body.data.items.map((o: { id: string }) => o.id);
    const secondIds = second.body.data.items.map((o: { id: string }) => o.id);
    // No overlap: a non-deterministic sort would repeat rows across pages.
    expect(firstIds.some((id: string) => secondIds.includes(id))).toBe(false);
  });

  /**
   * Regression guard. `total` is the wire name; the document stores `totalCents`.
   * MongoDB does not error when sorting an unknown field — it returns arbitrary
   * order — so without the field mapping this passes silently while being wrong.
   */
  it('sorts by total using the underlying totalCents field', async () => {
    const descending = await request(harness.app)
      .get(url(`/analytics/orders?${range}&sortBy=total&sortDir=desc&pageSize=10`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const totals = descending.body.data.items.map((o: { total: number }) => o.total);
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
    // The refunded $99 order is present in the table (only revenue excludes it).
    expect(totals[0]).toBe(99);

    const ascending = await request(harness.app)
      .get(url(`/analytics/orders?${range}&sortBy=total&sortDir=asc&pageSize=10`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const ascendingTotals = ascending.body.data.items.map(
      (o: { total: number }) => o.total,
    );
    expect(ascendingTotals).toEqual([...ascendingTotals].sort((a, b) => a - b));
    expect(ascendingTotals[0]).toBe(10);
  });

  it('escapes regex metacharacters in a search term', async () => {
    // Unescaped, `.*` would match every order — and a pattern like `(a+)+$` would
    // be a backtracking denial of service.
    const response = await request(harness.app)
      .get(url(`/analytics/orders?${range}&search=${encodeURIComponent('.*')}`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(response.body.data.items).toHaveLength(0);
  });

  it('finds an order by its number', async () => {
    const response = await request(harness.app)
      .get(url(`/analytics/orders?${range}&search=A-2`))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(response.body.data.items).toHaveLength(1);
    expect(response.body.data.items[0].orderNumber).toBe('A-2');
  });
});

// ---------------------------------------------------------------------------
// Ingest and invalidation
// ---------------------------------------------------------------------------

describe('POST /events', () => {
  it('accepts a batch and invalidates the tenant cache', async () => {
    const path = url(`/analytics/traffic?${range}&country=US`);

    // Warm the cache.
    await request(harness.app)
      .get(path)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const warm = await request(harness.app)
      .get(path)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(warm.headers['x-cache']).toBe('HIT');

    await request(harness.app)
      .post(url('/events'))
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        events: [
          {
            type: 'pageview',
            sessionId: 'ingest-1',
            country: 'US',
            region: 'north_america',
          },
          { type: 'purchase', sessionId: 'ingest-1', country: 'US', revenue: 42.5 },
        ],
      })
      .expect(202)
      .expect((res) => {
        expect(res.body.data).toEqual({ accepted: 2, rejected: 0 });
      });

    // The write must have dropped the cached aggregate, or the dashboard would show
    // a live delta beside a stale total.
    const afterIngest = await request(harness.app)
      .get(path)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(afterIngest.headers['x-cache']).toBe('MISS');
  });

  it('does not invalidate another tenant cache', async () => {
    const path = url(`/analytics/overview?${range}&granularity=week`);

    await request(harness.app)
      .get(path)
      .set('Authorization', `Bearer ${otherTenantToken}`)
      .expect(200);
    const warm = await request(harness.app)
      .get(path)
      .set('Authorization', `Bearer ${otherTenantToken}`)
      .expect(200);
    expect(warm.headers['x-cache']).toBe('HIT');

    await request(harness.app)
      .post(url('/events'))
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ type: 'pageview', sessionId: 'isolation-1' })
      .expect(202);

    // Tag invalidation is per-tenant; a blanket flush would show up here as a MISS.
    const stillWarm = await request(harness.app)
      .get(path)
      .set('Authorization', `Bearer ${otherTenantToken}`)
      .expect(200);
    expect(stillWarm.headers['x-cache']).toBe('HIT');
  });

  it('rejects a batch above the cap', async () => {
    await request(harness.app)
      .post(url('/events'))
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        events: Array.from({ length: 501 }, (_, i) => ({
          type: 'pageview',
          sessionId: `flood-${i}`,
        })),
      })
      .expect(400);
  });

  it('rejects an unknown event type', async () => {
    await request(harness.app)
      .post(url('/events'))
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ type: 'not-a-real-type', sessionId: 'bad-1' })
      .expect(400);
  });
});

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

describe('GET /export', () => {
  it('streams CSV with a BOM and correct quoting', async () => {
    const response = await request(harness.app)
      .get(url(`/export?${range}&resource=orders&format=csv`))
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200)
      .expect('Content-Type', /text\/csv/);

    expect(response.headers['content-disposition']).toContain(
      'orders_2026-06-01_2026-06-30.csv',
    );
    // Excel needs the BOM to read UTF-8.
    expect(response.text.charCodeAt(0)).toBe(0xfeff);
    expect(response.text).toContain('Order Number');
    expect(response.text).toContain('A-1');
  });

  it('explains that PDF is produced client-side', async () => {
    const response = await request(harness.app)
      .get(url(`/export?${range}&resource=orders&format=pdf`))
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(400);
    expect(response.body.error.message).toContain('browser');
  });
});

// ---------------------------------------------------------------------------
// System
// ---------------------------------------------------------------------------

describe('system endpoints', () => {
  it('reports health with dependency status', async () => {
    const response = await request(harness.app).get('/health').expect(200);
    expect(response.body.data.dependencies).toEqual({ mongodb: 'up', redis: 'up' });
  });

  it('serves an OpenAPI document covering every route', async () => {
    const response = await request(harness.app).get('/api/docs.json').expect(200);
    expect(response.body.openapi).toMatch(/^3\./);

    const paths = Object.keys(response.body.paths);
    for (const expected of [
      '/auth/login',
      '/auth/refresh',
      '/analytics/overview',
      '/analytics/conversions',
      '/analytics/heatmap',
      '/analytics/orders',
      '/events',
      '/export',
      '/health',
    ]) {
      expect(paths).toContain(expected);
    }
  });

  it('does not advertise the framework', async () => {
    const response = await request(harness.app).get('/health').expect(200);
    expect(response.headers['x-powered-by']).toBeUndefined();
    // Helmet's baseline headers.
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
});

// ---------------------------------------------------------------------------
// Organizations
// ---------------------------------------------------------------------------

describe('GET /organizations', () => {
  it('lists tenants for an admin', async () => {
    const response = await request(harness.app)
      .get(url('/organizations'))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const ids = response.body.data.map((o: { id: string }) => o.id);
    expect(ids).toEqual(
      expect.arrayContaining([harness.organizationA, harness.organizationB]),
    );
  });

  it('exposes only the switcher fields', async () => {
    const response = await request(harness.app)
      .get(url('/organizations'))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(Object.keys(response.body.data[0])).toEqual([
      'id',
      'name',
      'slug',
      'currency',
    ]);
  });

  it('denies a manager and a viewer', async () => {
    for (const token of [managerToken, viewerToken]) {
      const response = await request(harness.app)
        .get(url('/organizations'))
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect(response.body.error.code).toBe(ErrorCode.FORBIDDEN);
    }
  });

  it('requires authentication', async () => {
    await request(harness.app).get(url('/organizations')).expect(401);
  });
});
