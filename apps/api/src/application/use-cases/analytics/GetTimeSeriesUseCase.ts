import { EventType, MetricKey } from '@analytics/shared';
import type { TimeSeries } from '@analytics/shared';
import type { BucketRow } from '../../../domain/repositories/types';
import type { IEventRepository } from '../../../domain/repositories/IEventRepository';
import type { IOrderRepository } from '../../../domain/repositories/IOrderRepository';
import type { ISessionRepository } from '../../../domain/repositories/ISessionRepository';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import type { ICacheService } from '../../ports/ICacheService';
import { CacheNamespace, orgTag } from '../../ports/ICacheService';
import { analyticsCacheKey } from '../../services/CacheKey';
import { densify } from '../../services/MetricBuilder';
import type { CacheAware, UseCase } from '../UseCase';

export interface TimeSeriesRequest {
  query: AnalyticsQuery;
  metrics: MetricKey[];
}

type Source = 'orders' | 'sessions' | 'events';

/**
 * Which collections each metric needs. Ratio metrics list every collection their
 * numerator and denominator come from — conversion rate is orders over sessions,
 * so asking for it must pull both, not just one.
 */
const SOURCES: Record<MetricKey, readonly Source[]> = {
  [MetricKey.REVENUE]: ['orders'],
  [MetricKey.ORDERS]: ['orders'],
  [MetricKey.AVG_ORDER_VALUE]: ['orders'],
  [MetricKey.SESSIONS]: ['sessions'],
  [MetricKey.BOUNCE_RATE]: ['sessions'],
  [MetricKey.CONVERSION_RATE]: ['orders', 'sessions'],
  [MetricKey.PAGEVIEWS]: ['events'],
  [MetricKey.USERS]: ['events'],
};

/**
 * Multi-metric time series for the line and area charts.
 *
 * Only the collections the requested metrics actually need are queried: asking
 * for revenue alone must not scan the session collection. The three source
 * series are then merged by bucket so the client receives one dense array of
 * points rather than three it would have to align itself.
 */
export class GetTimeSeriesUseCase implements UseCase<
  TimeSeriesRequest,
  CacheAware<TimeSeries>
> {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly sessions: ISessionRepository,
    private readonly events: IEventRepository,
    private readonly cache: ICacheService,
    private readonly ttlSec: number,
  ) {}

  async execute(request: TimeSeriesRequest): Promise<CacheAware<TimeSeries>> {
    const { query, metrics } = request;
    const key = analyticsCacheKey(CacheNamespace.TIMESERIES, query, {
      metrics: metrics as readonly string[],
    });

    const { value, hit } = await this.cache.wrap(
      key,
      this.ttlSec,
      () => this.compute(query, metrics),
      [orgTag(query.organizationId)],
    );
    return { data: value, cacheHit: hit };
  }

  private async compute(
    query: AnalyticsQuery,
    metrics: MetricKey[],
  ): Promise<TimeSeries> {
    const points = await this.buildSeries(query, metrics);
    const previousPoints = query.compare
      ? await this.buildSeries(query.forPreviousPeriod(), metrics)
      : [];

    return {
      granularity: query.granularity,
      metrics,
      points,
      previousPoints,
    };
  }

  private async buildSeries(
    query: AnalyticsQuery,
    metrics: MetricKey[],
  ): Promise<TimeSeries['points']> {
    const needed = new Set<Source>(metrics.flatMap((m) => [...SOURCES[m]]));

    const [orderRows, sessionRows, eventRows] = await Promise.all([
      needed.has('orders') ? this.orders.revenueSeries(query) : Promise.resolve([]),
      needed.has('sessions') ? this.sessions.series(query) : Promise.resolve([]),
      needed.has('events')
        ? this.events.countSeries(query, [EventType.PAGEVIEW, EventType.SIGNUP])
        : Promise.resolve([]),
    ]);

    const merged = mergeBuckets([orderRows, sessionRows, eventRows]);

    // A ratio metric is derived below from its own numerator and denominator, and
    // `densify` only carries through the keys it is given. Every input a ratio needs
    // must therefore be requested here — including the ones the caller did not ask
    // for — and stripped again afterwards. Omitting a denominator does not error: it
    // densifies to 0 and the ratio silently comes out as 0 for every bucket.
    const keys: string[] = [...metrics];
    const need = (key: string) => {
      if (!keys.includes(key)) keys.push(key);
    };

    if (metrics.includes(MetricKey.BOUNCE_RATE)) {
      need('bounced'); // numerator, not a public metric
      need(MetricKey.SESSIONS); // denominator
    }
    if (metrics.includes(MetricKey.CONVERSION_RATE)) {
      need(MetricKey.ORDERS);
      need(MetricKey.SESSIONS);
    }
    if (metrics.includes(MetricKey.AVG_ORDER_VALUE)) {
      need(MetricKey.REVENUE);
      need(MetricKey.ORDERS);
    }

    const dense = densify(merged, query.range, query.granularity, keys);

    // Ratio metrics are derived per bucket rather than aggregated, because the
    // average of per-bucket rates is not the overall rate. Computing them from
    // the bucket's own numerator and denominator keeps each point honest.
    for (const point of dense) {
      if (metrics.includes(MetricKey.AVG_ORDER_VALUE)) {
        const revenue = point.values[MetricKey.REVENUE] ?? 0;
        const orders = point.values[MetricKey.ORDERS] ?? 0;
        point.values[MetricKey.AVG_ORDER_VALUE] =
          orders === 0 ? 0 : Math.round((revenue / orders) * 100) / 100;
      }
      if (metrics.includes(MetricKey.CONVERSION_RATE)) {
        const orders = point.values[MetricKey.ORDERS] ?? 0;
        const sessions = point.values[MetricKey.SESSIONS] ?? 0;
        point.values[MetricKey.CONVERSION_RATE] =
          sessions === 0 ? 0 : Math.round((orders / sessions) * 10_000) / 100;
      }
      if (metrics.includes(MetricKey.BOUNCE_RATE)) {
        const bounced = point.values['bounced'] ?? 0;
        const sessions = point.values[MetricKey.SESSIONS] ?? 0;
        point.values[MetricKey.BOUNCE_RATE] =
          sessions === 0 ? 0 : Math.round((bounced / sessions) * 10_000) / 100;
      }
      // Drop the helper numerators that were only pulled through to derive the
      // ratios above, so the response contains exactly the metrics requested.
      for (const key of Object.keys(point.values)) {
        if (!(metrics as string[]).includes(key)) delete point.values[key];
      }
    }

    return dense;
  }
}

/**
 * Fold several sparse bucket lists into one, summing per metric.
 *
 * Sources are keyed by bucket timestamp, so a revenue row and a session row for
 * the same day collapse into a single entry carrying both metrics.
 */
function mergeBuckets(sources: BucketRow[][]): BucketRow[] {
  const byTime = new Map<number, BucketRow>();

  for (const rows of sources) {
    for (const row of rows) {
      const stamp = row.t.getTime();
      const existing = byTime.get(stamp);
      if (!existing) {
        byTime.set(stamp, { t: row.t, values: { ...row.values } });
        continue;
      }
      for (const [metric, value] of Object.entries(row.values)) {
        const k = metric as MetricKey;
        existing.values[k] = (existing.values[k] ?? 0) + (value ?? 0);
      }
    }
  }

  return [...byTime.values()].sort((a, b) => a.t.getTime() - b.t.getTime());
}
