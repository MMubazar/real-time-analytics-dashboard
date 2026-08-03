import type { OrderRow, Paginated, PaginationMeta, SessionRow } from '@analytics/shared';
import { ValidationError } from '../../../domain/errors/DomainError';
import type {
  IOrderRepository,
  OrderListFilters,
} from '../../../domain/repositories/IOrderRepository';
import type { ISessionRepository } from '../../../domain/repositories/ISessionRepository';
import type { PageRequest } from '../../../domain/repositories/types';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import type { ICacheService } from '../../ports/ICacheService';
import { CacheNamespace, orgTag } from '../../ports/ICacheService';
import { analyticsCacheKey } from '../../services/CacheKey';
import type { CacheAware, UseCase } from '../UseCase';

/**
 * Columns a client may sort by.
 *
 * An allowlist rather than passing `sortBy` through: an arbitrary field name
 * reaching a `$sort` stage lets a caller sort on an unindexed field and force a
 * full in-memory sort, which MongoDB aborts past 100MB. It would also expose
 * whether internal fields exist.
 */
const ORDER_SORT_FIELDS = new Set([
  'createdAt',
  'total',
  'status',
  'orderNumber',
  'country',
]);

const SESSION_SORT_FIELDS = new Set(['startedAt', 'durationSec', 'pageViews', 'country']);

export interface ListOrdersRequest {
  query: AnalyticsQuery;
  page: PageRequest;
  filters: OrderListFilters;
}

export class ListOrdersUseCase implements UseCase<
  ListOrdersRequest,
  CacheAware<Paginated<OrderRow>>
> {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly cache: ICacheService,
    private readonly ttlSec: number,
  ) {}

  async execute(request: ListOrdersRequest): Promise<CacheAware<Paginated<OrderRow>>> {
    const { query, page, filters } = request;
    const sortBy = assertSortable(page.sortBy, ORDER_SORT_FIELDS, 'createdAt');

    const key = analyticsCacheKey(CacheNamespace.ORDERS, query, {
      page: page.page,
      pageSize: page.pageSize,
      sortBy,
      sortDir: page.sortDir,
      status: filters.status ?? '',
      search: filters.search ?? '',
    });

    const { value, hit } = await this.cache.wrap(
      key,
      this.ttlSec,
      async () => {
        const result = await this.orders.page(query, { ...page, sortBy }, filters);
        return {
          items: result.items.map((order) => order.toRow()),
          pagination: paginationMeta(page.page, page.pageSize, result.total),
        };
      },
      [orgTag(query.organizationId)],
    );

    return { data: value, cacheHit: hit };
  }
}

export interface ListSessionsRequest {
  query: AnalyticsQuery;
  page: PageRequest;
}

export class ListSessionsUseCase implements UseCase<
  ListSessionsRequest,
  CacheAware<Paginated<SessionRow>>
> {
  constructor(
    private readonly sessions: ISessionRepository,
    private readonly cache: ICacheService,
    private readonly ttlSec: number,
  ) {}

  async execute(
    request: ListSessionsRequest,
  ): Promise<CacheAware<Paginated<SessionRow>>> {
    const { query, page } = request;
    const sortBy = assertSortable(page.sortBy, SESSION_SORT_FIELDS, 'startedAt');

    const key = analyticsCacheKey(CacheNamespace.SESSIONS, query, {
      page: page.page,
      pageSize: page.pageSize,
      sortBy,
      sortDir: page.sortDir,
    });

    const { value, hit } = await this.cache.wrap(
      key,
      this.ttlSec,
      async () => {
        const result = await this.sessions.page(query, { ...page, sortBy });
        return {
          items: result.items.map((session) => session.toRow()),
          pagination: paginationMeta(page.page, page.pageSize, result.total),
        };
      },
      [orgTag(query.organizationId)],
    );

    return { data: value, cacheHit: hit };
  }
}

function assertSortable(
  requested: string | undefined,
  allowed: Set<string>,
  fallback: string,
): string {
  if (!requested) return fallback;
  if (!allowed.has(requested)) {
    throw new ValidationError(
      `Cannot sort by '${requested}'. Allowed: ${[...allowed].join(', ')}`,
      [{ path: 'sortBy', message: 'unsupported sort column' }],
    );
  }
  return requested;
}

export function paginationMeta(
  page: number,
  pageSize: number,
  total: number,
): PaginationMeta {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return {
    page,
    pageSize,
    total,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  };
}
