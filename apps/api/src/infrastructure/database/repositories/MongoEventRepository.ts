import { EventType, FUNNEL_STAGES, MetricKey } from '@analytics/shared';
import { AnalyticsEvent } from '../../../domain/entities/AnalyticsEvent';
import type {
  IEventRepository,
  NewEvent,
} from '../../../domain/repositories/IEventRepository';
import type {
  BucketRow,
  DimensionRow,
  FunnelRow,
  TrafficTotals,
} from '../../../domain/repositories/types';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import { EventModel, type EventDoc } from '../models';
import { AGGREGATE_OPTIONS, dateTruncExpr, matchFilter, toObjectId } from './pipeline';

const TIME_FIELD = 'ts';

/** Metric key each event type contributes to in a bucketed count. */
const METRIC_FOR_EVENT: Partial<Record<EventType, string>> = {
  [EventType.PAGEVIEW]: MetricKey.PAGEVIEWS,
  [EventType.SIGNUP]: MetricKey.USERS,
};

export class MongoEventRepository implements IEventRepository {
  async insertMany(events: NewEvent[]): Promise<number> {
    if (events.length === 0) return 0;

    const docs = events.map((event) => ({
      organizationId: toObjectId(event.organizationId, 'organizationId'),
      type: event.type,
      sessionId: event.sessionId,
      ...(event.userId ? { userId: toObjectId(event.userId, 'userId') } : {}),
      ts: event.timestamp,
      country: event.country,
      region: event.region,
      device: event.device,
      browser: event.browser,
      ...(event.path ? { path: event.path } : {}),
      ...(event.referrer ? { referrer: event.referrer } : {}),
      ...(event.productId ? { productId: toObjectId(event.productId, 'productId') } : {}),
      ...(event.revenue !== undefined ? { revenue: event.revenue } : {}),
      ...(event.quantity !== undefined ? { quantity: event.quantity } : {}),
    }));

    const result = await EventModel.insertMany(docs, { ordered: false });
    return result.length;
  }

  /**
   * Traffic headline figures.
   *
   * One pass over the range producing four numbers via conditional sums, rather
   * than four separate `countDocuments` calls. The events collection is by far the
   * largest, so the number of times it is scanned is what determines dashboard
   * latency.
   */
  async trafficTotals(query: AnalyticsQuery): Promise<TrafficTotals> {
    const rows = await EventModel.aggregate<{
      pageviews: number;
      clicks: number;
      signups: number;
      sessions: string[];
    }>(
      [
        { $match: matchFilter(query, { timeField: TIME_FIELD }) },
        {
          $group: {
            _id: null,
            pageviews: {
              $sum: { $cond: [{ $eq: ['$type', EventType.PAGEVIEW] }, 1, 0] },
            },
            clicks: { $sum: { $cond: [{ $eq: ['$type', EventType.CLICK] }, 1, 0] } },
            signups: { $sum: { $cond: [{ $eq: ['$type', EventType.SIGNUP] }, 1, 0] } },
            sessions: { $addToSet: '$sessionId' },
          },
        },
      ],
      AGGREGATE_OPTIONS,
    );

    const row = rows[0];
    if (!row) return { pageviews: 0, clicks: 0, signups: 0, eventSessions: 0 };

    return {
      pageviews: row.pageviews,
      clicks: row.clicks,
      signups: row.signups,
      eventSessions: row.sessions.length,
    };
  }

  async countSeries(query: AnalyticsQuery, types: EventType[]): Promise<BucketRow[]> {
    const rows = await EventModel.aggregate<{
      _id: { bucket: Date; type: EventType };
      count: number;
    }>(
      [
        {
          $match: matchFilter(query, {
            timeField: TIME_FIELD,
            extra: { type: { $in: types } },
          }),
        },
        {
          $group: {
            _id: {
              bucket: dateTruncExpr(TIME_FIELD, query.granularity),
              type: '$type',
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.bucket': 1 } },
      ],
      AGGREGATE_OPTIONS,
    );

    // Collapse the (bucket, type) grid into one row per bucket carrying a value
    // per metric, which is the shape the merge/densify step expects.
    const byBucket = new Map<number, BucketRow>();
    for (const row of rows) {
      const stamp = row._id.bucket.getTime();
      const existing = byBucket.get(stamp) ?? { t: row._id.bucket, values: {} };
      const metric = METRIC_FOR_EVENT[row._id.type] ?? row._id.type;
      existing.values[metric] = (existing.values[metric] ?? 0) + row.count;
      byBucket.set(stamp, existing);
    }

    return [...byBucket.values()].sort((a, b) => a.t.getTime() - b.t.getTime());
  }

  async breakdown(
    query: AnalyticsQuery,
    dimension: 'region' | 'country' | 'device' | 'browser' | 'referrer',
    limit: number,
  ): Promise<DimensionRow[]> {
    const rows = await EventModel.aggregate<{ _id: string | null; value: number }>(
      [
        {
          $match: matchFilter(query, {
            timeField: TIME_FIELD,
            extra: { type: EventType.PAGEVIEW },
          }),
        },
        {
          $group: {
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

  /**
   * Distinct sessions reaching each funnel stage.
   *
   * Counting sessions, not events: a visitor who reloads a product page five times
   * is one session with one opportunity to add to cart. Counting raw events would
   * produce stage-over-stage rates above 100%.
   *
   * The two-step group (session+type, then type) is what makes it distinct —
   * `$addToSet` over every session id in a large window would build one enormous
   * in-memory array per stage and risk the 100MB group limit.
   */
  async funnel(query: AnalyticsQuery): Promise<FunnelRow[]> {
    const rows = await EventModel.aggregate<{ _id: EventType; sessions: number }>(
      [
        {
          $match: matchFilter(query, {
            timeField: TIME_FIELD,
            extra: { type: { $in: [...FUNNEL_STAGES] } },
          }),
        },
        // Collapse each (session, stage) pair to a single document...
        { $group: { _id: { sessionId: '$sessionId', type: '$type' } } },
        // ...so counting them per stage is inherently a distinct-session count.
        { $group: { _id: '$_id.type', sessions: { $sum: 1 } } },
      ],
      AGGREGATE_OPTIONS,
    );

    const counts = new Map(rows.map((row) => [row._id, row.sessions]));
    // Returned in funnel order regardless of what the aggregation emitted.
    return FUNNEL_STAGES.map((stage) => ({
      stage,
      sessions: counts.get(stage) ?? 0,
    }));
  }

  async recentActivity(organizationId: string, limit: number): Promise<AnalyticsEvent[]> {
    const docs = await EventModel.find({
      organizationId: toObjectId(organizationId, 'organizationId'),
    })
      .sort({ ts: -1 })
      .limit(limit)
      .lean<EventDoc[]>()
      .exec();

    return docs.map(toEventEntity);
  }

  async countActiveVisitors(organizationId: string, windowSec: number): Promise<number> {
    const since = new Date(Date.now() - windowSec * 1000);

    const rows = await EventModel.aggregate<{ count: number }>(
      [
        {
          $match: {
            organizationId: toObjectId(organizationId, 'organizationId'),
            ts: { $gte: since },
          },
        },
        { $group: { _id: '$sessionId' } },
        { $count: 'count' },
      ],
      AGGREGATE_OPTIONS,
    );

    return rows[0]?.count ?? 0;
  }
}

function toEventEntity(doc: EventDoc): AnalyticsEvent {
  return new AnalyticsEvent({
    id: String(doc._id),
    organizationId: String(doc.organizationId),
    type: doc.type,
    sessionId: doc.sessionId,
    ...(doc.userId ? { userId: String(doc.userId) } : {}),
    timestamp: doc.ts,
    country: doc.country,
    region: doc.region,
    device: doc.device,
    browser: doc.browser,
    ...(doc.path ? { path: doc.path } : {}),
    ...(doc.referrer ? { referrer: doc.referrer } : {}),
    ...(doc.productId ? { productId: String(doc.productId) } : {}),
    ...(doc.revenue !== undefined ? { revenue: doc.revenue } : {}),
    ...(doc.quantity !== undefined ? { quantity: doc.quantity } : {}),
  });
}
