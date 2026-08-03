import { round, safeDivide } from '@analytics/shared';
import type { ProductPerformance } from '@analytics/shared';
import type { IOrderRepository } from '../../../domain/repositories/IOrderRepository';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import type { ICacheService } from '../../ports/ICacheService';
import { CacheNamespace, orgTag } from '../../ports/ICacheService';
import { analyticsCacheKey } from '../../services/CacheKey';
import type { CacheAware, UseCase } from '../UseCase';

export interface TopProductsRequest {
  query: AnalyticsQuery;
  limit: number;
  metric: 'revenue' | 'units';
}

/**
 * Product leaderboard.
 *
 * `avgPrice` is derived as revenue over units rather than read from the catalog,
 * so it reflects what customers actually paid — including discounts and mixed
 * price points over the window — instead of the current list price.
 */
export class GetTopProductsUseCase implements UseCase<
  TopProductsRequest,
  CacheAware<ProductPerformance[]>
> {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly cache: ICacheService,
    private readonly ttlSec: number,
  ) {}

  async execute(request: TopProductsRequest): Promise<CacheAware<ProductPerformance[]>> {
    const { query, limit, metric } = request;
    const key = analyticsCacheKey(CacheNamespace.PRODUCTS, query, { limit, metric });

    const { value, hit } = await this.cache.wrap(
      key,
      this.ttlSec,
      async () => {
        const rows = await this.orders.topProducts(query, limit, metric);
        return rows.map<ProductPerformance>((row) => ({
          productId: row.productId,
          name: row.name,
          sku: row.sku,
          category: row.category,
          revenue: round(row.revenue, 2),
          units: row.units,
          orders: row.orders,
          avgPrice: round(safeDivide(row.revenue, row.units), 2),
        }));
      },
      [orgTag(query.organizationId)],
    );

    return { data: value, cacheHit: hit };
  }
}
