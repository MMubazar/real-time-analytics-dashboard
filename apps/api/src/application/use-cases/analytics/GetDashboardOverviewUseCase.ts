import { EventType, MetricKey } from '@analytics/shared';
import type { DashboardOverview } from '@analytics/shared';
import type { IEventRepository } from '../../../domain/repositories/IEventRepository';
import type { IOrderRepository } from '../../../domain/repositories/IOrderRepository';
import type { ISessionRepository } from '../../../domain/repositories/ISessionRepository';
import type { IUserAnalyticsRepository } from '../../../domain/repositories/IProductRepository';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import type { IClock } from '../../ports/IClock';
import type { ICacheService } from '../../ports/ICacheService';
import { CacheNamespace, orgTag } from '../../ports/ICacheService';
import { analyticsCacheKey } from '../../services/CacheKey';
import {
  averageOrderValue,
  bounceRate,
  buildMetric,
  conversionRate,
  densify,
  sparkline,
} from '../../services/MetricBuilder';
import type { CacheAware, UseCase } from '../UseCase';

/** Metrics that get a sparkline on their KPI card. */
const SPARKLINE_METRICS = [
  MetricKey.REVENUE,
  MetricKey.ORDERS,
  MetricKey.SESSIONS,
  MetricKey.PAGEVIEWS,
] as const;

/**
 * The dashboard's headline numbers: eight KPIs with period-over-period deltas,
 * plus a compact sparkline for four of them.
 *
 * This is the single most expensive read in the system — it touches four
 * collections — so three things happen here deliberately:
 *
 *  1. **One cache entry for the whole payload.** Caching each KPI separately would
 *     mean eight round trips and the possibility of a card from one period sitting
 *     next to a card from another. The dashboard must be internally consistent.
 *  2. **Everything fetched concurrently.** The four collections are independent,
 *     so the wall-clock cost is the slowest pipeline rather than their sum.
 *  3. **Comparisons resolved inside `$facet`.** Each repository returns current
 *     and previous totals from one scan instead of two.
 */
export class GetDashboardOverviewUseCase implements UseCase<
  AnalyticsQuery,
  CacheAware<DashboardOverview>
> {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly sessions: ISessionRepository,
    private readonly events: IEventRepository,
    private readonly userAnalytics: IUserAnalyticsRepository,
    private readonly cache: ICacheService,
    private readonly clock: IClock,
    private readonly ttlSec: number,
  ) {}

  async execute(query: AnalyticsQuery): Promise<CacheAware<DashboardOverview>> {
    const key = analyticsCacheKey(CacheNamespace.OVERVIEW, query);

    const { value, hit } = await this.cache.wrap(
      key,
      this.ttlSec,
      () => this.compute(query),
      [orgTag(query.organizationId)],
    );

    return { data: value, cacheHit: hit };
  }

  private async compute(query: AnalyticsQuery): Promise<DashboardOverview> {
    const wantsComparison = query.compare;
    const previousQuery = query.forPreviousPeriod();

    const [
      revenue,
      sessionTotals,
      userTotals,
      traffic,
      previousTraffic,
      revenueSeries,
      sessionSeries,
      pageviewSeries,
    ] = await Promise.all([
      this.orders.revenueTotalsWithComparison(query),
      this.sessions.totalsWithComparison(query),
      this.userAnalytics.totalsWithComparison(query),
      this.events.trafficTotals(query),
      // Traffic has no `$facet` variant: pageview counts come from a different
      // collection and a second bounded count is cheaper than complicating the
      // pipeline. Skipped entirely when the client did not ask to compare.
      wantsComparison ? this.events.trafficTotals(previousQuery) : null,
      this.orders.revenueSeries(query),
      this.sessions.series(query),
      this.events.countSeries(query, [EventType.PAGEVIEW]),
    ]);

    const current = {
      revenue: revenue.current.revenue,
      orders: revenue.current.orders,
      sessions: sessionTotals.current.sessions,
      bounced: sessionTotals.current.bounced,
      pageviews: traffic.pageviews,
      newUsers: userTotals.current.newUsers,
    };

    const previous = wantsComparison
      ? {
          revenue: revenue.previous.revenue,
          orders: revenue.previous.orders,
          sessions: sessionTotals.previous.sessions,
          bounced: sessionTotals.previous.bounced,
          pageviews: previousTraffic?.pageviews ?? 0,
          newUsers: userTotals.previous.newUsers,
        }
      : null;

    const metrics = [
      buildMetric(MetricKey.REVENUE, current.revenue, previous?.revenue ?? null),
      buildMetric(MetricKey.ORDERS, current.orders, previous?.orders ?? null),
      buildMetric(MetricKey.USERS, current.newUsers, previous?.newUsers ?? null),
      buildMetric(MetricKey.SESSIONS, current.sessions, previous?.sessions ?? null),
      buildMetric(MetricKey.PAGEVIEWS, current.pageviews, previous?.pageviews ?? null),
      buildMetric(
        MetricKey.CONVERSION_RATE,
        conversionRate(current.orders, current.sessions),
        previous ? conversionRate(previous.orders, previous.sessions) : null,
      ),
      buildMetric(
        MetricKey.AVG_ORDER_VALUE,
        averageOrderValue(current.revenue, current.orders),
        previous ? averageOrderValue(previous.revenue, previous.orders) : null,
      ),
      buildMetric(
        MetricKey.BOUNCE_RATE,
        bounceRate(current.bounced, current.sessions),
        previous ? bounceRate(previous.bounced, previous.sessions) : null,
      ),
    ];

    // Densify at the query's own granularity — the buckets returned above are
    // keyed to it, so any other granularity here would fail to match a single
    // row and silently produce all-zero sparklines. `sparkline()` then
    // downsamples to a width a 40px card can actually render.
    const g = query.granularity;
    const revenuePoints = densify(revenueSeries, query.range, g, [
      MetricKey.REVENUE,
      MetricKey.ORDERS,
    ]);
    const sessionPoints = densify(sessionSeries, query.range, g, [MetricKey.SESSIONS]);
    const pageviewPoints = densify(pageviewSeries, query.range, g, [MetricKey.PAGEVIEWS]);

    const sparklines: Record<string, number[]> = {};
    for (const metric of SPARKLINE_METRICS) {
      const source =
        metric === MetricKey.SESSIONS
          ? sessionPoints
          : metric === MetricKey.PAGEVIEWS
            ? pageviewPoints
            : revenuePoints;
      sparklines[metric] = sparkline(source, metric);
    }

    return {
      filter: query.toFilter(),
      metrics,
      sparklines,
      generatedAt: this.clock.now().toISOString(),
    };
  }
}
