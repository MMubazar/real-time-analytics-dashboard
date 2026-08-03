import { MetricKey } from '@analytics/shared';
import type { PipelineStage } from 'mongoose';
import { VisitorSession } from '../../../domain/entities/VisitorSession';
import type {
  ISessionRepository,
  NewVisitorSession,
} from '../../../domain/repositories/ISessionRepository';
import type {
  BucketRow,
  DimensionRow,
  HeatmapRow,
  PageRequest,
  PageResult,
  SessionTotals,
} from '../../../domain/repositories/types';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import { SessionModel, type SessionDoc } from '../models';
import {
  AGGREGATE_OPTIONS,
  BOUNCED_EXPR,
  DOW_EXPR,
  dateTruncExpr,
  matchFilter,
  sortDirection,
  toObjectId,
} from './pipeline';

const TIME_FIELD = 'startedAt';

const EMPTY_TOTALS: SessionTotals = {
  sessions: 0,
  bounced: 0,
  converted: 0,
  totalDurationSec: 0,
  totalPageViews: 0,
};

export class MongoSessionRepository implements ISessionRepository {
  async insertMany(sessions: NewVisitorSession[]): Promise<number> {
    if (sessions.length === 0) return 0;
    const docs = sessions.map((s) => ({
      organizationId: toObjectId(s.organizationId, 'organizationId'),
      sessionId: s.sessionId,
      ...(s.userId ? { userId: toObjectId(s.userId, 'userId') } : {}),
      startedAt: s.startedAt,
      ...(s.endedAt ? { endedAt: s.endedAt } : {}),
      durationSec: s.durationSec,
      pageViews: s.pageViews,
      country: s.country,
      region: s.region,
      device: s.device,
      browser: s.browser,
      converted: s.converted,
      ...(s.referrer ? { referrer: s.referrer } : {}),
    }));

    const result = await SessionModel.insertMany(docs, { ordered: false });
    return result.length;
  }

  async totals(query: AnalyticsQuery): Promise<SessionTotals> {
    const rows = await SessionModel.aggregate<SessionTotals>(
      [{ $match: matchFilter(query, { timeField: TIME_FIELD }) }, ...totalsGroupStages()],
      AGGREGATE_OPTIONS,
    );
    return rows[0] ?? EMPTY_TOTALS;
  }

  async totalsWithComparison(
    query: AnalyticsQuery,
  ): Promise<{ current: SessionTotals; previous: SessionTotals }> {
    const previous = query.range.previous();

    const rows = await SessionModel.aggregate<{
      current: SessionTotals[];
      previous: SessionTotals[];
    }>(
      [
        {
          $match: matchFilter(query, {
            timeField: TIME_FIELD,
            range: { from: previous.from, to: query.range.to },
          }),
        },
        {
          $facet: {
            current: [
              {
                $match: {
                  [TIME_FIELD]: { $gte: query.range.from, $lte: query.range.to },
                },
              },
              ...totalsGroupStages(),
            ],
            previous: [
              { $match: { [TIME_FIELD]: { $gte: previous.from, $lte: previous.to } } },
              ...totalsGroupStages(),
            ],
          },
        },
      ],
      AGGREGATE_OPTIONS,
    );

    return {
      current: rows[0]?.current?.[0] ?? EMPTY_TOTALS,
      previous: rows[0]?.previous?.[0] ?? EMPTY_TOTALS,
    };
  }

  /**
   * Bucketed session counts.
   *
   * `bounced` is emitted alongside `sessions` because bounce rate has to be
   * derived per bucket from its own numerator and denominator. Averaging the
   * per-bucket rates afterwards would weight a 3-session Tuesday the same as a
   * 3000-session Friday.
   */
  async series(query: AnalyticsQuery): Promise<BucketRow[]> {
    const rows = await SessionModel.aggregate<{
      _id: Date;
      sessions: number;
      bounced: number;
      converted: number;
    }>(
      [
        { $match: matchFilter(query, { timeField: TIME_FIELD }) },
        {
          $group: {
            _id: dateTruncExpr(TIME_FIELD, query.granularity),
            sessions: { $sum: 1 },
            bounced: { $sum: BOUNCED_EXPR },
            converted: { $sum: { $cond: ['$converted', 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ],
      AGGREGATE_OPTIONS,
    );

    return rows.map((row) => ({
      t: row._id,
      values: {
        [MetricKey.SESSIONS]: row.sessions,
        bounced: row.bounced,
        converted: row.converted,
      },
    }));
  }

  async breakdown(
    query: AnalyticsQuery,
    dimension: 'region' | 'country' | 'device' | 'browser' | 'referrer',
    limit: number,
  ): Promise<DimensionRow[]> {
    const rows = await SessionModel.aggregate<{ _id: string | null; value: number }>(
      [
        { $match: matchFilter(query, { timeField: TIME_FIELD }) },
        {
          $group: {
            // Sessions with no referrer are organic, not a missing value, so they
            // are labelled `direct` rather than dropped from the chart.
            _id:
              dimension === 'referrer'
                ? { $ifNull: ['$referrer', 'direct'] }
                : `$${dimension}`,
            value: { $sum: 1 },
          },
        },
        { $sort: { value: -1 } },
        { $limit: limit },
      ],
      AGGREGATE_OPTIONS,
    );

    return rows.map((row) => ({ key: row._id ?? 'unknown', value: row.value }));
  }

  async heatmap(query: AnalyticsQuery): Promise<HeatmapRow[]> {
    const rows = await SessionModel.aggregate<{
      _id: { dow: number; hour: number };
      value: number;
    }>(
      [
        { $match: matchFilter(query, { timeField: TIME_FIELD }) },
        {
          $group: {
            _id: { dow: DOW_EXPR, hour: { $hour: `$${TIME_FIELD}` } },
            value: { $sum: 1 },
          },
        },
      ],
      AGGREGATE_OPTIONS,
    );

    return rows.map((row) => ({
      dow: row._id.dow,
      hour: row._id.hour,
      value: row.value,
    }));
  }

  async page(
    query: AnalyticsQuery,
    request: PageRequest,
  ): Promise<PageResult<VisitorSession>> {
    const filter = matchFilter(query, { timeField: TIME_FIELD });
    // No field mapping needed here: every key in the use case's session sort
    // allowlist (`startedAt`, `durationSec`, `pageViews`, `country`) is stored under
    // that exact name. If a wire name ever diverges from its stored field, it needs
    // translating the way `total` → `totalCents` is in the order repository —
    // MongoDB does not error on sorting an unknown field, it silently does nothing.
    const sortBy = request.sortBy ?? TIME_FIELD;
    const skip = (request.page - 1) * request.pageSize;

    const rows = await SessionModel.aggregate<{
      items: SessionDoc[];
      total: { count: number }[];
    }>(
      [
        { $match: filter },
        {
          $facet: {
            items: [
              { $sort: { [sortBy]: sortDirection(request.sortDir), _id: 1 } },
              { $skip: skip },
              { $limit: request.pageSize },
            ],
            total: [{ $count: 'count' }],
          },
        },
      ],
      AGGREGATE_OPTIONS,
    );

    return {
      items: (rows[0]?.items ?? []).map(toSessionEntity),
      total: rows[0]?.total?.[0]?.count ?? 0,
    };
  }

  async listForExport(query: AnalyticsQuery, limit: number): Promise<VisitorSession[]> {
    const docs = await SessionModel.find(matchFilter(query, { timeField: TIME_FIELD }))
      .sort({ [TIME_FIELD]: -1 })
      .limit(limit)
      .lean<SessionDoc[]>()
      .exec();

    return docs.map(toSessionEntity);
  }
}

function totalsGroupStages(): PipelineStage.FacetPipelineStage[] {
  return [
    {
      $group: {
        _id: null,
        sessions: { $sum: 1 },
        bounced: { $sum: BOUNCED_EXPR },
        converted: { $sum: { $cond: ['$converted', 1, 0] } },
        totalDurationSec: { $sum: '$durationSec' },
        totalPageViews: { $sum: '$pageViews' },
      },
    },
    { $project: { _id: 0 } },
  ];
}

function toSessionEntity(doc: SessionDoc): VisitorSession {
  return new VisitorSession({
    id: String(doc._id),
    organizationId: String(doc.organizationId),
    sessionId: doc.sessionId,
    ...(doc.userId ? { userId: String(doc.userId) } : {}),
    startedAt: doc.startedAt,
    ...(doc.endedAt ? { endedAt: doc.endedAt } : {}),
    durationSec: doc.durationSec,
    pageViews: doc.pageViews,
    country: doc.country,
    region: doc.region,
    device: doc.device,
    browser: doc.browser,
    converted: doc.converted,
    ...(doc.referrer ? { referrer: doc.referrer } : {}),
  });
}
