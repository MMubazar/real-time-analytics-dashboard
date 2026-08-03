import { COUNTRY_NAMES, MetricKey, REGION_LABELS, round } from '@analytics/shared';
import type { Breakdown, Region } from '@analytics/shared';
import { ValidationError } from '../../../domain/errors/DomainError';
import type { IEventRepository } from '../../../domain/repositories/IEventRepository';
import type { IOrderRepository } from '../../../domain/repositories/IOrderRepository';
import type { IProductRepository } from '../../../domain/repositories/IProductRepository';
import type { ISessionRepository } from '../../../domain/repositories/ISessionRepository';
import type { DimensionRow } from '../../../domain/repositories/types';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import type { ICacheService } from '../../ports/ICacheService';
import { CacheNamespace, orgTag } from '../../ports/ICacheService';
import { analyticsCacheKey } from '../../services/CacheKey';
import { withShares } from '../../services/MetricBuilder';
import type { CacheAware, UseCase } from '../UseCase';

export type BreakdownDimension = Breakdown['dimension'];

export interface BreakdownRequest {
  query: AnalyticsQuery;
  dimension: BreakdownDimension;
  metric: MetricKey;
  limit: number;
}

/**
 * Powers the pie and horizontal-bar charts: one metric grouped by one dimension.
 *
 * Which collection answers the query depends on the metric, and not every
 * dimension exists in every collection — orders have no `browser` and products
 * only have `category`. Rather than returning zeros for a nonsensical pairing,
 * this rejects it, so an impossible chart surfaces as a 400 during development
 * instead of an empty chart in production.
 */
export class GetBreakdownUseCase implements UseCase<
  BreakdownRequest,
  CacheAware<Breakdown>
> {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly sessions: ISessionRepository,
    private readonly events: IEventRepository,
    private readonly products: IProductRepository,
    private readonly cache: ICacheService,
    private readonly ttlSec: number,
  ) {}

  async execute(request: BreakdownRequest): Promise<CacheAware<Breakdown>> {
    const { query, dimension, metric, limit } = request;
    const key = analyticsCacheKey(CacheNamespace.BREAKDOWN, query, {
      dimension,
      metric,
      limit,
    });

    const { value, hit } = await this.cache.wrap(
      key,
      this.ttlSec,
      () => this.compute(query, dimension, metric, limit),
      [orgTag(query.organizationId)],
    );
    return { data: value, cacheHit: hit };
  }

  private async compute(
    query: AnalyticsQuery,
    dimension: BreakdownDimension,
    metric: MetricKey,
    limit: number,
  ): Promise<Breakdown> {
    const rows = await this.fetch(query, dimension, metric, limit);
    const slices = withShares(rows, (key) => labelFor(dimension, key));

    return {
      dimension,
      metric,
      total: round(
        rows.reduce((sum, r) => sum + r.value, 0),
        2,
      ),
      slices,
    };
  }

  private fetch(
    query: AnalyticsQuery,
    dimension: BreakdownDimension,
    metric: MetricKey,
    limit: number,
  ): Promise<DimensionRow[]> {
    if (dimension === 'category') {
      if (metric !== MetricKey.REVENUE) {
        throw new ValidationError(
          'The `category` dimension is only available for the revenue metric',
        );
      }
      return this.products.revenueByCategory(query, limit);
    }

    switch (metric) {
      case MetricKey.REVENUE:
      case MetricKey.ORDERS:
      case MetricKey.AVG_ORDER_VALUE:
        if (dimension === 'browser' || dimension === 'referrer') {
          throw new ValidationError(
            `Orders do not record \`${dimension}\`; break revenue down by region, country, or device`,
          );
        }
        return this.orders.breakdown(query, dimension, limit);

      case MetricKey.SESSIONS:
      case MetricKey.BOUNCE_RATE:
      case MetricKey.CONVERSION_RATE:
        return this.sessions.breakdown(query, dimension, limit);

      case MetricKey.PAGEVIEWS:
      case MetricKey.USERS:
        return this.events.breakdown(query, dimension, limit);
    }
  }
}

/** Human-readable label for a raw grouping key. */
function labelFor(dimension: BreakdownDimension, key: string): string {
  if (!key) return 'Unknown';
  switch (dimension) {
    case 'region':
      return REGION_LABELS[key as Region] ?? key;
    case 'country':
      return COUNTRY_NAMES[key] ?? key;
    case 'device':
      return key.charAt(0).toUpperCase() + key.slice(1);
    case 'referrer':
      return key === 'direct' ? 'Direct' : key;
    default:
      return key;
  }
}
