import {
  Granularity,
  previousPeriod,
  percentChange,
  bucketRange,
} from '@analytics/shared';
import { describe, expect, it } from 'vitest';
import { AnalyticsEvent } from '../../src/domain/entities/AnalyticsEvent';
import { Order } from '../../src/domain/entities/Order';
import { VisitorSession } from '../../src/domain/entities/VisitorSession';
import { ValidationError } from '../../src/domain/errors/DomainError';
import { AnalyticsQuery } from '../../src/domain/value-objects/AnalyticsQuery';
import { DateRange } from '../../src/domain/value-objects/DateRange';
import { Money } from '../../src/domain/value-objects/Money';
import { BOUNCED_EXPR } from '../../src/infrastructure/database/repositories/pipeline';
import { ORG_A, ORG_B, makeUser } from '../fakes';
import { UserRole } from '@analytics/shared';

describe('Money', () => {
  it('holds integer cents so summation never drifts', () => {
    // The canonical float failure: 0.1 + 0.2 !== 0.3. In cents it is exact.
    const total = Money.fromDecimal(0.1).plus(Money.fromDecimal(0.2));
    expect(total.cents).toBe(30);
    expect(total.amount).toBe(0.3);
  });

  it('stays exact across many additions', () => {
    let sum = Money.zero();
    for (let i = 0; i < 10_000; i++) sum = sum.plus(Money.fromDecimal(0.01));
    // A float accumulation of 0.01 ten thousand times lands at 100.00000000000167.
    expect(sum.amount).toBe(100);
  });

  it('rounds to the nearest cent from a decimal', () => {
    expect(Money.fromDecimal(19.994).cents).toBe(1999);
    expect(Money.fromDecimal(19.995).cents).toBe(2000);
    expect(Money.fromDecimal(0.005).cents).toBe(1);
  });

  /**
   * Pins the one case people expect to round up and which cannot.
   *
   * The literal `1.005` is not 1.005 — IEEE-754 stores it as
   * 1.00499999999999989..., so `1.005 * 100` is 100.49999999999999 and rounds to
   * 100. No rounding mode fixes this, because the information is already gone by
   * the time the function is called.
   *
   * This is precisely why the system stores and sums integer cents and converts to
   * a decimal only at the very edge: `fromDecimal` is a lossy boundary, and the
   * fewer values that cross it, the fewer places this can bite.
   */
  it('cannot recover precision the caller already lost (documented limitation)', () => {
    expect(1.005 * 100).toBeLessThan(100.5);
    expect(Money.fromDecimal(1.005).cents).toBe(100);
    // The lossless path, which is what the repositories and pipelines use.
    expect(Money.fromCents(101).amount).toBe(1.01);
  });

  it('rejects a non-integer cent value', () => {
    expect(() => Money.fromCents(10.5)).toThrow(ValidationError);
  });

  it('refuses to mix currencies', () => {
    expect(() => Money.fromCents(100, 'USD').plus(Money.fromCents(100, 'EUR'))).toThrow(
      ValidationError,
    );
  });

  it('returns zero rather than Infinity when dividing by zero', () => {
    expect(Money.fromCents(500).dividedBy(0).cents).toBe(0);
  });
});

describe('DateRange', () => {
  it('rejects a reversed range', () => {
    expect(() => DateRange.create('2026-06-30', '2026-06-01')).toThrow(ValidationError);
  });

  it('rejects a range longer than the maximum', () => {
    expect(() => DateRange.create('2020-01-01', '2026-01-01')).toThrow(ValidationError);
  });

  it('rejects an unparseable date', () => {
    expect(() => DateRange.create('not-a-date', '2026-01-01')).toThrow(ValidationError);
  });

  it('accepts a single-instant range', () => {
    const range = DateRange.create('2026-06-01T12:00:00Z', '2026-06-01T12:00:00Z');
    expect(range.days).toBe(1);
  });

  it('produces a previous period of equal length ending just before it', () => {
    const range = DateRange.create('2026-06-01T00:00:00Z', '2026-06-30T00:00:00Z');
    const previous = range.previous();

    expect(previous.spanMs).toBe(range.spanMs);
    // Adjacent, not overlapping — one millisecond of separation.
    expect(range.from.getTime() - previous.to.getTime()).toBe(1);
  });

  it('picks a granularity that keeps the point count readable', () => {
    expect(DateRange.create('2026-06-01', '2026-06-02').suggestedGranularity()).toBe(
      Granularity.HOUR,
    );
    expect(DateRange.create('2026-05-01', '2026-06-01').suggestedGranularity()).toBe(
      Granularity.DAY,
    );
    expect(DateRange.create('2026-01-01', '2026-06-01').suggestedGranularity()).toBe(
      Granularity.WEEK,
    );
    expect(DateRange.create('2025-08-01', '2026-06-01').suggestedGranularity()).toBe(
      Granularity.MONTH,
    );
  });
});

describe('AnalyticsQuery cache key', () => {
  it('separates tenants', () => {
    const a = new AnalyticsQuery({
      organizationId: ORG_A,
      range: DateRange.create('2026-06-01', '2026-06-30'),
      granularity: Granularity.DAY,
      compare: true,
    });
    const b = new AnalyticsQuery({
      organizationId: ORG_B,
      range: DateRange.create('2026-06-01', '2026-06-30'),
      granularity: Granularity.DAY,
      compare: true,
    });

    // The single most important property in the whole system: two tenants must
    // never collide on a cache key.
    expect(a.cacheKeyPart()).not.toBe(b.cacheKeyPart());
    expect(a.cacheKeyPart()).toContain(ORG_A);
  });

  it('treats an absent dimension and an explicit undefined as the same query', () => {
    const withUndefined = new AnalyticsQuery({
      organizationId: ORG_A,
      range: DateRange.create('2026-06-01', '2026-06-30'),
      granularity: Granularity.DAY,
      compare: true,
      region: undefined,
      device: undefined,
    });
    const without = new AnalyticsQuery({
      organizationId: ORG_A,
      range: DateRange.create('2026-06-01', '2026-06-30'),
      granularity: Granularity.DAY,
      compare: true,
    });

    // Otherwise `?device=` and no device would occupy two cache slots for one result.
    expect(withUndefined.cacheKeyPart()).toBe(without.cacheKeyPart());
  });

  it('distinguishes every filter dimension', () => {
    const base = makeQueryWith({});
    expect(makeQueryWith({ region: 'europe' }).cacheKeyPart()).not.toBe(
      base.cacheKeyPart(),
    );
    expect(makeQueryWith({ device: 'mobile' }).cacheKeyPart()).not.toBe(
      base.cacheKeyPart(),
    );
    expect(makeQueryWith({ country: 'DE' }).cacheKeyPart()).not.toBe(base.cacheKeyPart());
    expect(makeQueryWith({ granularity: Granularity.WEEK }).cacheKeyPart()).not.toBe(
      base.cacheKeyPart(),
    );
    expect(makeQueryWith({ compare: false }).cacheKeyPart()).not.toBe(
      base.cacheKeyPart(),
    );
  });

  it('drops comparison when aimed at the previous period', () => {
    const query = makeQueryWith({});
    const previous = query.forPreviousPeriod();
    // Without this a comparison query would recurse into its own comparison.
    expect(previous.compare).toBe(false);
    expect(previous.range.from.getTime()).toBeLessThan(query.range.from.getTime());
  });
});

function makeQueryWith(overrides: Record<string, unknown>) {
  return new AnalyticsQuery({
    organizationId: ORG_A,
    range: DateRange.create('2026-06-01', '2026-06-30'),
    granularity: Granularity.DAY,
    compare: true,
    ...overrides,
  } as never);
}

describe('User authorization', () => {
  it('pins a non-admin to their own organization', () => {
    const viewer = makeUser({ role: UserRole.VIEWER, organizationId: ORG_A });
    // Silently scoped rather than erroring: the id is a filter hint, not a resource.
    expect(viewer.resolveOrganizationId(ORG_B)).toBe(ORG_A);
    expect(viewer.canAccessOrganization(ORG_B)).toBe(false);
  });

  it('lets an admin cross organizations', () => {
    const admin = makeUser({ role: UserRole.ADMIN, organizationId: ORG_A });
    expect(admin.resolveOrganizationId(ORG_B)).toBe(ORG_B);
    expect(admin.canAccessOrganization(ORG_B)).toBe(true);
  });

  it('falls back to the own organization when none is requested', () => {
    expect(makeUser({ organizationId: ORG_A }).resolveOrganizationId()).toBe(ORG_A);
  });

  it('compares role rank rather than exact role', () => {
    const manager = makeUser({ role: UserRole.MANAGER });
    const admin = makeUser({ role: UserRole.ADMIN });
    const viewer = makeUser({ role: UserRole.VIEWER });

    // An admin satisfies a manager requirement without being enumerated.
    expect(admin.hasAtLeastRole(UserRole.MANAGER)).toBe(true);
    expect(manager.hasAtLeastRole(UserRole.MANAGER)).toBe(true);
    expect(viewer.hasAtLeastRole(UserRole.MANAGER)).toBe(false);
  });

  it('grants export and ingest to manager and above only', () => {
    expect(makeUser({ role: UserRole.VIEWER }).canExport()).toBe(false);
    expect(makeUser({ role: UserRole.VIEWER }).canIngest()).toBe(false);
    expect(makeUser({ role: UserRole.MANAGER }).canExport()).toBe(true);
    expect(makeUser({ role: UserRole.ADMIN }).canExport()).toBe(true);
  });

  it('never exposes the password hash in its wire projection', () => {
    const projection = makeUser({
      passwordHash: 'super-secret-hash',
    }).toAuthenticatedUser();
    expect(JSON.stringify(projection)).not.toContain('super-secret-hash');
    expect('passwordHash' in projection).toBe(false);
  });
});

describe('VisitorSession.bounced', () => {
  const make = (pageViews: number, converted: boolean) =>
    new VisitorSession({
      id: 'x',
      organizationId: ORG_A,
      sessionId: 's1',
      startedAt: new Date('2026-06-01T10:00:00Z'),
      durationSec: 30,
      pageViews,
      country: 'US',
      region: 'north_america',
      device: 'desktop',
      browser: 'Chrome',
      converted,
    });

  it('counts a single-pageview non-converting session as a bounce', () => {
    expect(make(1, false).bounced).toBe(true);
    expect(make(0, false).bounced).toBe(true);
  });

  it('does not count a converting session as a bounce', () => {
    // Someone who bought on the landing page is not a bounce.
    expect(make(1, true).bounced).toBe(false);
  });

  it('does not count a multi-page session as a bounce', () => {
    expect(make(4, false).bounced).toBe(false);
  });

  /**
   * The read model and the write model must agree on what a bounce is. This
   * evaluates the MongoDB `$cond` expression by hand against the same inputs, so a
   * change to one definition without the other fails here rather than producing a
   * bounce rate nobody can reconcile.
   */
  it('matches the MongoDB pipeline expression exactly', () => {
    const evaluatePipeline = (pageViews: number, converted: boolean): number => {
      const [condition] = BOUNCED_EXPR.$cond;
      const and = (condition as { $and: unknown[] }).$and;
      const lte = (and[0] as { $lte: [string, number] }).$lte;
      const eq = (and[1] as { $eq: [string, boolean] }).$eq;
      // Assert the shape too, so a rewritten expression cannot silently pass.
      expect(lte[0]).toBe('$pageViews');
      expect(eq[0]).toBe('$converted');
      return pageViews <= lte[1] && converted === eq[1] ? 1 : 0;
    };

    for (const pageViews of [0, 1, 2, 5]) {
      for (const converted of [true, false]) {
        expect(evaluatePipeline(pageViews, converted)).toBe(
          make(pageViews, converted).bounced ? 1 : 0,
        );
      }
    }
  });
});

describe('Order', () => {
  const make = (
    status: string,
    items = [{ productId: 'p1', name: 'X', quantity: 2, unitPriceCents: 1999 }],
  ) =>
    new Order({
      id: 'o1',
      organizationId: ORG_A,
      orderNumber: 'ACM-1',
      customerEmail: 'A@Example.Test',
      status: status as never,
      items,
      totalCents: items.reduce((s, i) => s + i.unitPriceCents * i.quantity, 0),
      currency: 'USD',
      country: 'us',
      region: 'north_america',
      device: 'desktop',
      createdAt: new Date('2026-06-01T10:00:00Z'),
    });

  it('counts only revenue-eligible statuses', () => {
    expect(make('paid').countsAsRevenue).toBe(true);
    expect(make('shipped').countsAsRevenue).toBe(true);
    expect(make('delivered').countsAsRevenue).toBe(true);
    // The whole point: a refund must not inflate the topline.
    expect(make('refunded').countsAsRevenue).toBe(false);
    expect(make('cancelled').countsAsRevenue).toBe(false);
    expect(make('pending').countsAsRevenue).toBe(false);
  });

  it('reconciles its stored total against its line items', () => {
    const order = make('paid', [
      { productId: 'p1', name: 'A', quantity: 2, unitPriceCents: 1999 },
      { productId: 'p2', name: 'B', quantity: 1, unitPriceCents: 4500 },
    ]);
    expect(order.computedTotal().cents).toBe(order.total.cents);
    expect(order.total.amount).toBe(84.98);
    expect(order.itemCount).toBe(3);
  });

  it('normalizes email and country casing', () => {
    const row = make('paid').toRow();
    expect(row.customerEmail).toBe('a@example.test');
    expect(row.country).toBe('US');
  });
});

describe('AnalyticsEvent', () => {
  const make = (type: string, revenue?: number) =>
    new AnalyticsEvent({
      id: 'e1',
      organizationId: ORG_A,
      type: type as never,
      sessionId: 's1',
      timestamp: new Date('2026-06-01T10:00:00Z'),
      country: 'de',
      region: 'europe',
      device: 'mobile',
      browser: 'Safari',
      ...(revenue !== undefined ? { revenue } : {}),
    });

  it('renders a purchase summary with its amount', () => {
    const item = make('purchase', 249.99).toActivityItem();
    expect(item.summary).toContain('249.99');
    expect(item.summary).toContain('DE');
    expect(item.revenue).toBe(249.99);
  });

  it('renders a non-purchase summary without an amount', () => {
    const item = make('pageview').toActivityItem();
    expect(item.summary).toContain('mobile');
    expect(item.revenue).toBeUndefined();
  });

  it('reports funnel membership', () => {
    expect(make('pageview').isFunnelStage).toBe(true);
    expect(make('purchase').funnelStageIndex).toBe(3);
    // A click is tracked but is not a funnel stage.
    expect(make('click').isFunnelStage).toBe(false);
    expect(make('click').funnelStageIndex).toBe(-1);
  });
});

describe('shared time helpers', () => {
  it('returns null percent change when there is no comparable baseline', () => {
    // Null, never 0 — "no prior data" and "flat" are different claims.
    expect(percentChange(100, 0)).toBeNull();
    expect(percentChange(100, null)).toBeNull();
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(50, 100)).toBe(-50);
  });

  it('produces a dense inclusive bucket list', () => {
    const buckets = bucketRange(
      new Date('2026-06-01T00:00:00Z'),
      new Date('2026-06-05T00:00:00Z'),
      Granularity.DAY,
    );
    expect(buckets).toHaveLength(5);
    expect(buckets[0]?.toISOString()).toBe('2026-06-01T00:00:00.000Z');
    expect(buckets[4]?.toISOString()).toBe('2026-06-05T00:00:00.000Z');
  });

  it('handles month boundaries without drifting', () => {
    const buckets = bucketRange(
      new Date('2026-01-15T00:00:00Z'),
      new Date('2026-04-15T00:00:00Z'),
      Granularity.MONTH,
    );
    // Jan, Feb, Mar, Apr — correct across a 28-day February.
    expect(buckets.map((b) => b.toISOString().slice(0, 7))).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
    ]);
  });

  it('keeps the previous period adjacent and equal in length', () => {
    const from = new Date('2026-06-01T00:00:00Z');
    const to = new Date('2026-06-15T00:00:00Z');
    const previous = previousPeriod(from, to);
    expect(to.getTime() - from.getTime()).toBe(
      previous.to.getTime() - previous.from.getTime(),
    );
    expect(from.getTime() - previous.to.getTime()).toBe(1);
  });
});
