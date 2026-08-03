import type { EventType } from '@analytics/shared';
import type { AnalyticsEvent, AnalyticsEventProps } from '../entities/AnalyticsEvent';
import type { AnalyticsQuery } from '../value-objects/AnalyticsQuery';
import type { BucketRow, DimensionRow, FunnelRow, TrafficTotals } from './types';

/** An event to persist. Ids and defaults are assigned by the repository. */
export type NewEvent = Omit<AnalyticsEventProps, 'id'>;

export interface IEventRepository {
  /** Bulk insert. Returns how many documents were actually written. */
  insertMany(events: NewEvent[]): Promise<number>;

  /** Pageview / click / signup counts plus distinct sessions for the window. */
  trafficTotals(query: AnalyticsQuery): Promise<TrafficTotals>;

  /**
   * Bucketed event counts. Buckets with no documents are absent from the result;
   * the caller zero-fills so charts stay dense.
   */
  countSeries(query: AnalyticsQuery, types: EventType[]): Promise<BucketRow[]>;

  /** `$group` by one dimension, sorted descending, capped at `limit`. */
  breakdown(
    query: AnalyticsQuery,
    dimension: 'region' | 'country' | 'device' | 'browser' | 'referrer',
    limit: number,
  ): Promise<DimensionRow[]>;

  /** Distinct sessions reaching each funnel stage, in funnel order. */
  funnel(query: AnalyticsQuery): Promise<FunnelRow[]>;

  /** Most recent events for the live feed, newest first. */
  recentActivity(organizationId: string, limit: number): Promise<AnalyticsEvent[]>;

  /** Sessions with any event inside the trailing window, for "active visitors". */
  countActiveVisitors(organizationId: string, windowSec: number): Promise<number>;
}
