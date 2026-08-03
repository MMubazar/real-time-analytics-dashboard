import { MetricKey } from '@analytics/shared';
import type { Heatmap, HeatmapCell } from '@analytics/shared';
import type { ISessionRepository } from '../../../domain/repositories/ISessionRepository';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import type { ICacheService } from '../../ports/ICacheService';
import { CacheNamespace, orgTag } from '../../ports/ICacheService';
import { analyticsCacheKey } from '../../services/CacheKey';
import type { CacheAware, UseCase } from '../UseCase';

const HOURS_PER_DAY = 24;
const DAYS_PER_WEEK = 7;

/**
 * Session density across day-of-week × hour-of-day.
 *
 * Always returns the full 168-cell grid. The aggregation only emits cells that
 * contain sessions, and a sparse grid would leave holes that the CSS grid fills
 * by shifting later cells into the wrong slot — 3am Tuesday would render where
 * 4am Tuesday belongs. Zero-filling here is what keeps the visual honest, and it
 * also makes a genuinely dead hour visible as an empty cell rather than absent.
 */
export class GetSessionHeatmapUseCase implements UseCase<
  AnalyticsQuery,
  CacheAware<Heatmap>
> {
  constructor(
    private readonly sessions: ISessionRepository,
    private readonly cache: ICacheService,
    private readonly ttlSec: number,
  ) {}

  async execute(query: AnalyticsQuery): Promise<CacheAware<Heatmap>> {
    const key = analyticsCacheKey(CacheNamespace.HEATMAP, query);
    const { value, hit } = await this.cache.wrap(
      key,
      this.ttlSec,
      () => this.compute(query),
      [orgTag(query.organizationId)],
    );
    return { data: value, cacheHit: hit };
  }

  private async compute(query: AnalyticsQuery): Promise<Heatmap> {
    const rows = await this.sessions.heatmap(query);
    const byCell = new Map(rows.map((r) => [r.dow * HOURS_PER_DAY + r.hour, r.value]));

    const cells: HeatmapCell[] = [];
    let max = 0;

    for (let dow = 0; dow < DAYS_PER_WEEK; dow++) {
      for (let hour = 0; hour < HOURS_PER_DAY; hour++) {
        const value = byCell.get(dow * HOURS_PER_DAY + hour) ?? 0;
        if (value > max) max = value;
        cells.push({ dow, hour, value });
      }
    }

    return { metric: MetricKey.SESSIONS, cells, max };
  }
}
