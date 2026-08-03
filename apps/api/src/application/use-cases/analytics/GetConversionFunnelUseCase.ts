import { EVENT_LABELS, FUNNEL_STAGES, round, safeDivide } from '@analytics/shared';
import type { ConversionFunnel, FunnelStage } from '@analytics/shared';
import type { IEventRepository } from '../../../domain/repositories/IEventRepository';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import type { ICacheService } from '../../ports/ICacheService';
import { CacheNamespace, orgTag } from '../../ports/ICacheService';
import { analyticsCacheKey } from '../../services/CacheKey';
import type { CacheAware, UseCase } from '../UseCase';

/**
 * Session-based conversion funnel.
 *
 * Counting distinct sessions rather than raw events matters: a visitor who
 * refreshes a product page five times is one session with one add-to-cart
 * opportunity, and counting events would show a stage converting at over 100%.
 *
 * Stages are also non-monotonic in real data — someone can reach checkout from a
 * saved cart without a pageview in this window — so each stage's counts are
 * clamped against the stage above it. Without that, drop-off goes negative and
 * the funnel renders upside down.
 */
export class GetConversionFunnelUseCase implements UseCase<
  AnalyticsQuery,
  CacheAware<ConversionFunnel>
> {
  constructor(
    private readonly events: IEventRepository,
    private readonly cache: ICacheService,
    private readonly ttlSec: number,
  ) {}

  async execute(query: AnalyticsQuery): Promise<CacheAware<ConversionFunnel>> {
    const key = analyticsCacheKey(CacheNamespace.FUNNEL, query);
    const { value, hit } = await this.cache.wrap(
      key,
      this.ttlSec,
      () => this.compute(query),
      [orgTag(query.organizationId)],
    );
    return { data: value, cacheHit: hit };
  }

  private async compute(query: AnalyticsQuery): Promise<ConversionFunnel> {
    const rows = await this.events.funnel(query);
    const counts = new Map(rows.map((r) => [r.stage, r.sessions]));

    const stages: FunnelStage[] = [];
    let entryCount = 0;
    let previousCount = 0;

    for (const [index, stage] of FUNNEL_STAGES.entries()) {
      const raw = counts.get(stage) ?? 0;
      // Clamp: a stage can never legitimately exceed the one before it.
      const sessions = index === 0 ? raw : Math.min(raw, previousCount);

      if (index === 0) entryCount = sessions;

      const fromPrev = index === 0 ? 100 : safeDivide(sessions, previousCount) * 100;
      const fromStart = safeDivide(sessions, entryCount) * 100;

      stages.push({
        stage,
        label: EVENT_LABELS[stage],
        sessions,
        conversionFromPrevPct: round(fromPrev, 2),
        conversionFromStartPct: round(fromStart, 2),
        dropOff: index === 0 ? 0 : previousCount - sessions,
      });

      previousCount = sessions;
    }

    const final = stages[stages.length - 1]?.sessions ?? 0;
    return {
      stages,
      overallConversionPct: round(safeDivide(final, entryCount) * 100, 2),
    };
  }
}
