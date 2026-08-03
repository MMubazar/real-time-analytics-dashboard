import type { VisitorSession, VisitorSessionProps } from '../entities/VisitorSession';
import type { AnalyticsQuery } from '../value-objects/AnalyticsQuery';
import type {
  BucketRow,
  DimensionRow,
  HeatmapRow,
  PageRequest,
  PageResult,
  SessionTotals,
} from './types';

export type NewVisitorSession = Omit<VisitorSessionProps, 'id'>;

export interface ISessionRepository {
  insertMany(sessions: NewVisitorSession[]): Promise<number>;

  /** Session count, bounces, conversions, and the sums needed for averages. */
  totals(query: AnalyticsQuery): Promise<SessionTotals>;

  /** Current and previous period in one `$facet`. */
  totalsWithComparison(
    query: AnalyticsQuery,
  ): Promise<{ current: SessionTotals; previous: SessionTotals }>;

  /** Bucketed session counts. Sparse; the caller zero-fills. */
  series(query: AnalyticsQuery): Promise<BucketRow[]>;

  breakdown(
    query: AnalyticsQuery,
    dimension: 'region' | 'country' | 'device' | 'browser' | 'referrer',
    limit: number,
  ): Promise<DimensionRow[]>;

  /**
   * Day-of-week × hour-of-day density.
   *
   * `dow` follows MongoDB's `$dayOfWeek`, normalized to 0 = Sunday so it lines up
   * with JavaScript's `Date#getUTCDay` on the client.
   */
  heatmap(query: AnalyticsQuery): Promise<HeatmapRow[]>;

  page(query: AnalyticsQuery, request: PageRequest): Promise<PageResult<VisitorSession>>;

  listForExport(query: AnalyticsQuery, limit: number): Promise<VisitorSession[]>;
}
