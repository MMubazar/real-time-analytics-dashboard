import type { EventType } from '@analytics/shared';

/**
 * Row shapes returned by the aggregation layer.
 *
 * These are deliberately narrow numeric records rather than entities. A KPI query
 * that scans 200k documents must not hydrate 200k objects, so the pipeline reduces
 * inside MongoDB and the repository returns only the reduced rows.
 */

/**
 * One time-series bucket. `t` is the bucket start as produced by `$dateTrunc`.
 *
 * `values` is keyed by string rather than by `MetricKey` because a pipeline also
 * emits the intermediate numerators a ratio metric needs — a session bucket
 * carries `bounced` alongside `sessions` so bounce rate can be derived per
 * bucket. Averaging per-bucket rates would give the wrong answer.
 */
export interface BucketRow {
  t: Date;
  values: Record<string, number>;
}

/** One row of a `$group`-by-dimension breakdown. */
export interface DimensionRow {
  key: string;
  value: number;
}

export interface RevenueTotals {
  revenue: number;
  orders: number;
  /** Distinct customers who placed at least one order in the window. */
  customers: number;
}

export interface TrafficTotals {
  pageviews: number;
  clicks: number;
  signups: number;
  /** Distinct session ids seen in the event stream. */
  eventSessions: number;
}

export interface SessionTotals {
  sessions: number;
  bounced: number;
  converted: number;
  totalDurationSec: number;
  totalPageViews: number;
}

export interface FunnelRow {
  stage: EventType;
  sessions: number;
}

export interface HeatmapRow {
  dow: number;
  hour: number;
  value: number;
}

export interface ProductPerformanceRow {
  productId: string;
  name: string;
  sku: string;
  category: string;
  revenue: number;
  units: number;
  orders: number;
}

export interface UserGrowthRow {
  t: Date;
  newUsers: number;
  activeUsers: number;
}

/** Repository-level paging request. Sorting is validated against an allowlist. */
export interface PageRequest {
  page: number;
  pageSize: number;
  sortBy?: string;
  sortDir: 'asc' | 'desc';
}

export interface PageResult<T> {
  items: T[];
  total: number;
}
