import type { OrderStatus } from '@analytics/shared';
import type { Order, OrderProps } from '../entities/Order';
import type { AnalyticsQuery } from '../value-objects/AnalyticsQuery';
import type {
  BucketRow,
  DimensionRow,
  PageRequest,
  PageResult,
  ProductPerformanceRow,
  RevenueTotals,
} from './types';

export type NewOrder = Omit<OrderProps, 'id'>;

export interface OrderListFilters {
  status?: OrderStatus;
  /** Matches order number or customer email. */
  search?: string;
}

export interface IOrderRepository {
  insertMany(orders: NewOrder[]): Promise<number>;

  /**
   * Revenue, order count, and distinct customers for the window.
   *
   * Implementations must count only statuses in `REVENUE_STATUSES` so refunded
   * and cancelled orders never inflate the topline.
   */
  revenueTotals(query: AnalyticsQuery): Promise<RevenueTotals>;

  /**
   * Current-period and previous-period totals in a single round trip.
   *
   * Implemented with `$facet` rather than two sequential queries: both branches
   * share one `$match` scan, which roughly halves the cost of a comparison.
   */
  revenueTotalsWithComparison(
    query: AnalyticsQuery,
  ): Promise<{ current: RevenueTotals; previous: RevenueTotals }>;

  /** Bucketed revenue and order counts. Sparse; the caller zero-fills. */
  revenueSeries(query: AnalyticsQuery): Promise<BucketRow[]>;

  breakdown(
    query: AnalyticsQuery,
    dimension: 'region' | 'country' | 'device',
    limit: number,
  ): Promise<DimensionRow[]>;

  /** Product leaderboard, joined against the catalog for names and SKUs. */
  topProducts(
    query: AnalyticsQuery,
    limit: number,
    metric: 'revenue' | 'units',
  ): Promise<ProductPerformanceRow[]>;

  /** Server-side paginated order table. */
  page(
    query: AnalyticsQuery,
    request: PageRequest,
    filters: OrderListFilters,
  ): Promise<PageResult<Order>>;

  /** Unpaginated read capped at `limit`, used by server-side export. */
  listForExport(
    query: AnalyticsQuery,
    filters: OrderListFilters,
    limit: number,
  ): Promise<Order[]>;
}
