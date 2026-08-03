import { COUNTRY_NAMES, MetricKey, REGION_LABELS } from '@analytics/shared';
import type { Region } from '@analytics/shared';
import { ForbiddenError } from '../../../domain/errors/DomainError';
import type {
  IOrderRepository,
  OrderListFilters,
} from '../../../domain/repositories/IOrderRepository';
import type { ISessionRepository } from '../../../domain/repositories/ISessionRepository';
import type { User } from '../../../domain/entities/User';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import type { UseCase } from '../UseCase';
import type { GetTopProductsUseCase } from '../analytics/GetTopProductsUseCase';
import type { GetTimeSeriesUseCase } from '../analytics/GetTimeSeriesUseCase';

export type ExportResource = 'orders' | 'sessions' | 'products' | 'timeseries';

export interface ExportRequest {
  user: User;
  query: AnalyticsQuery;
  resource: ExportResource;
  filters: OrderListFilters;
  limit: number;
}

/**
 * A resource-agnostic table. The HTTP layer turns this into CSV bytes, so adding
 * a new exportable resource means adding a builder here and nothing else.
 */
export interface ExportTable {
  filename: string;
  headers: string[];
  rows: (string | number)[][];
}

/**
 * Server-side export for full datasets.
 *
 * The client can already export what is on screen, but "on screen" is one page of
 * 25 rows. This streams the whole filtered range up to `limit`, which is the
 * export people actually want.
 *
 * Authorization is re-checked here rather than trusted from the route. Export is
 * the one read that produces a durable artifact leaving the system, so the rule
 * lives next to the code that produces the bytes.
 */
export class ExportDataUseCase implements UseCase<ExportRequest, ExportTable> {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly sessions: ISessionRepository,
    private readonly topProducts: GetTopProductsUseCase,
    private readonly timeSeries: GetTimeSeriesUseCase,
  ) {}

  async execute(request: ExportRequest): Promise<ExportTable> {
    if (!request.user.canExport()) {
      throw new ForbiddenError('Your role does not permit exporting data');
    }

    switch (request.resource) {
      case 'orders':
        return this.exportOrders(request);
      case 'sessions':
        return this.exportSessions(request);
      case 'products':
        return this.exportProducts(request);
      case 'timeseries':
        return this.exportTimeSeries(request);
    }
  }

  private async exportOrders(request: ExportRequest): Promise<ExportTable> {
    const orders = await this.orders.listForExport(
      request.query,
      request.filters,
      request.limit,
    );

    return {
      filename: this.filename('orders', request.query),
      headers: [
        'Order Number',
        'Date',
        'Customer',
        'Status',
        'Items',
        'Total',
        'Country',
        'Region',
        'Device',
      ],
      rows: orders.map((order) => [
        order.orderNumber,
        order.createdAt.toISOString(),
        order.customerEmail,
        order.status,
        order.itemCount,
        order.total.amount,
        COUNTRY_NAMES[order.country] ?? order.country,
        REGION_LABELS[order.region as Region] ?? order.region,
        order.device,
      ]),
    };
  }

  private async exportSessions(request: ExportRequest): Promise<ExportTable> {
    const sessions = await this.sessions.listForExport(request.query, request.limit);

    return {
      filename: this.filename('sessions', request.query),
      headers: [
        'Session ID',
        'Started',
        'Duration (s)',
        'Page Views',
        'Bounced',
        'Converted',
        'Country',
        'Region',
        'Device',
        'Browser',
      ],
      rows: sessions.map((session) => [
        session.sessionId,
        session.startedAt.toISOString(),
        session.durationSec,
        session.pageViews,
        session.bounced ? 'yes' : 'no',
        session.converted ? 'yes' : 'no',
        COUNTRY_NAMES[session.country] ?? session.country,
        REGION_LABELS[session.region as Region] ?? session.region,
        session.device,
        session.browser,
      ]),
    };
  }

  private async exportProducts(request: ExportRequest): Promise<ExportTable> {
    // Reuses the leaderboard use case so the exported figures are byte-for-byte
    // the ones the dashboard displayed, including its cache entry.
    const { data } = await this.topProducts.execute({
      query: request.query,
      limit: Math.min(request.limit, 50),
      metric: 'revenue',
    });

    return {
      filename: this.filename('products', request.query),
      headers: ['SKU', 'Product', 'Category', 'Revenue', 'Units', 'Orders', 'Avg Price'],
      rows: data.map((p) => [
        p.sku,
        p.name,
        p.category,
        p.revenue,
        p.units,
        p.orders,
        p.avgPrice,
      ]),
    };
  }

  private async exportTimeSeries(request: ExportRequest): Promise<ExportTable> {
    const metrics = [
      MetricKey.REVENUE,
      MetricKey.ORDERS,
      MetricKey.SESSIONS,
      MetricKey.PAGEVIEWS,
    ];
    const { data } = await this.timeSeries.execute({ query: request.query, metrics });

    return {
      filename: this.filename('timeseries', request.query),
      headers: ['Bucket', 'Revenue', 'Orders', 'Sessions', 'Pageviews'],
      rows: data.points.map((point) => [
        point.t,
        point.values[MetricKey.REVENUE] ?? 0,
        point.values[MetricKey.ORDERS] ?? 0,
        point.values[MetricKey.SESSIONS] ?? 0,
        point.values[MetricKey.PAGEVIEWS] ?? 0,
      ]),
    };
  }

  /** `orders_2026-04-01_2026-06-30.csv` — self-describing in a downloads folder. */
  private filename(resource: string, query: AnalyticsQuery): string {
    const from = query.range.from.toISOString().slice(0, 10);
    const to = query.range.to.toISOString().slice(0, 10);
    return `${resource}_${from}_${to}`;
  }
}
