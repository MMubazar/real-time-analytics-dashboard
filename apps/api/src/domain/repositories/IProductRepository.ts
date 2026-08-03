import type { Product, ProductProps } from '../entities/Product';
import type { AnalyticsQuery } from '../value-objects/AnalyticsQuery';
import type { DimensionRow, PageRequest, PageResult, UserGrowthRow } from './types';

export type NewProduct = Omit<ProductProps, 'id'>;

export interface IProductRepository {
  insertMany(products: NewProduct[]): Promise<number>;
  findByOrganization(organizationId: string): Promise<Product[]>;
  page(query: AnalyticsQuery, request: PageRequest): Promise<PageResult<Product>>;
  /** Revenue grouped by product category, for the category pie. */
  revenueByCategory(query: AnalyticsQuery, limit: number): Promise<DimensionRow[]>;
}

/**
 * User-growth reads live apart from `IUserRepository` so the auth-facing contract
 * stays small: a login flow has no business seeing an aggregation method.
 */
export interface IUserAnalyticsRepository {
  /**
   * New sign-ups per bucket, plus users active in that bucket.
   *
   * "Active" is derived from the session stream rather than a `lastSeenAt` column,
   * so it reflects observed behaviour instead of a value that only updates on login.
   */
  growth(query: AnalyticsQuery): Promise<UserGrowthRow[]>;

  /** New and active user counts for the window, with the previous period. */
  totalsWithComparison(query: AnalyticsQuery): Promise<{
    current: { newUsers: number; activeUsers: number };
    previous: { newUsers: number; activeUsers: number };
  }>;
}
