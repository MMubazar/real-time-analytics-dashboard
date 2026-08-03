import { MetricKey } from '@analytics/shared';
import type { UserGrowthPoint } from '@analytics/shared';
import type { IUserAnalyticsRepository } from '../../../domain/repositories/IProductRepository';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import type { ICacheService } from '../../ports/ICacheService';
import { CacheNamespace, orgTag } from '../../ports/ICacheService';
import { analyticsCacheKey } from '../../services/CacheKey';
import { densify } from '../../services/MetricBuilder';
import type { CacheAware, UseCase } from '../UseCase';

/**
 * New and active users per bucket, plus a running total for the area chart.
 *
 * The cumulative line is computed here rather than in MongoDB. A `$setWindowFields`
 * running sum would only accumulate over buckets that contain sign-ups, so the
 * cumulative total would flatline across a quiet week instead of holding its
 * value. Zero-filling first and then accumulating gives a line that only ever
 * climbs, which is what "total users acquired" means.
 */
export class GetUserGrowthUseCase implements UseCase<
  AnalyticsQuery,
  CacheAware<UserGrowthPoint[]>
> {
  constructor(
    private readonly userAnalytics: IUserAnalyticsRepository,
    private readonly cache: ICacheService,
    private readonly ttlSec: number,
  ) {}

  async execute(query: AnalyticsQuery): Promise<CacheAware<UserGrowthPoint[]>> {
    const key = analyticsCacheKey(CacheNamespace.USERS, query);
    const { value, hit } = await this.cache.wrap(
      key,
      this.ttlSec,
      () => this.compute(query),
      [orgTag(query.organizationId)],
    );
    return { data: value, cacheHit: hit };
  }

  private async compute(query: AnalyticsQuery): Promise<UserGrowthPoint[]> {
    const rows = await this.userAnalytics.growth(query);

    const dense = densify(
      rows.map((r) => ({
        t: r.t,
        values: { newUsers: r.newUsers, activeUsers: r.activeUsers },
      })),
      query.range,
      query.granularity,
      ['newUsers', 'activeUsers'],
    );

    let running = 0;
    return dense.map((point) => {
      running += point.values['newUsers'] ?? 0;
      return {
        t: point.t,
        newUsers: point.values['newUsers'] ?? 0,
        activeUsers: point.values['activeUsers'] ?? 0,
        cumulative: running,
      };
    });
  }
}

/** Exported so the overview and growth endpoints agree on the metric key used. */
export const USER_GROWTH_METRIC = MetricKey.USERS;
