import { MetricKey, REVENUE_STATUSES } from '@analytics/shared';
import type { PipelineStage } from 'mongoose';
import { Order } from '../../../domain/entities/Order';
import type {
  IOrderRepository,
  NewOrder,
  OrderListFilters,
} from '../../../domain/repositories/IOrderRepository';
import type {
  BucketRow,
  DimensionRow,
  PageRequest,
  PageResult,
  ProductPerformanceRow,
  RevenueTotals,
} from '../../../domain/repositories/types';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import { OrderModel, type OrderDoc } from '../models';
import {
  AGGREGATE_OPTIONS,
  dateTruncExpr,
  escapeRegex,
  matchFilter,
  sortDirection,
  toObjectId,
} from './pipeline';

const TIME_FIELD = 'createdAt';

/**
 * Only these statuses contribute to revenue. Applied as part of the `$match` so
 * refunded and cancelled orders are excluded by the index scan rather than
 * filtered out afterwards.
 */
const REVENUE_STATUS_FILTER = { status: { $in: [...REVENUE_STATUSES] } };

/** Empty totals, so a window with no orders returns zeros instead of undefined. */
const EMPTY_TOTALS: RevenueTotals = { revenue: 0, orders: 0, customers: 0 };

/**
 * Public sort key → stored document field.
 *
 * Necessary because the wire contract and the storage schema deliberately differ:
 * the API exposes `total` as a decimal, while the document stores `totalCents` as an
 * integer so no sum ever touches a float. Passing `total` straight into `$sort` does
 * NOT error — MongoDB happily sorts on a field that does not exist and returns rows
 * in arbitrary order, so the table looks sorted-ish and is not. Anything absent from
 * this map passes through unchanged, and `ListOrdersUseCase`'s allowlist is what
 * guarantees only known keys reach here.
 */
const SORT_FIELD_MAP: Record<string, string> = {
  total: 'totalCents',
};

function sortField(key: string): string {
  return SORT_FIELD_MAP[key] ?? key;
}

export class MongoOrderRepository implements IOrderRepository {
  async insertMany(orders: NewOrder[]): Promise<number> {
    if (orders.length === 0) return 0;
    const docs = orders.map((order) => ({
      organizationId: toObjectId(order.organizationId, 'organizationId'),
      orderNumber: order.orderNumber,
      ...(order.userId ? { userId: toObjectId(order.userId, 'userId') } : {}),
      customerEmail: order.customerEmail,
      status: order.status,
      items: order.items.map((item) => ({
        productId: toObjectId(item.productId, 'productId'),
        name: item.name,
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
      })),
      totalCents: order.totalCents,
      currency: order.currency,
      country: order.country,
      region: order.region,
      device: order.device,
      createdAt: order.createdAt,
    }));

    // `ordered: false` so one duplicate order number does not abort the rest of
    // the batch — important for the seeder and for retried ingest calls.
    const result = await OrderModel.insertMany(docs, { ordered: false });
    return result.length;
  }

  async revenueTotals(query: AnalyticsQuery): Promise<RevenueTotals> {
    const rows = await OrderModel.aggregate<RevenueTotals>(
      [
        {
          $match: matchFilter(query, {
            timeField: TIME_FIELD,
            extra: REVENUE_STATUS_FILTER,
          }),
        },
        ...totalsGroupStages(),
      ],
      AGGREGATE_OPTIONS,
    );
    return rows[0] ?? EMPTY_TOTALS;
  }

  /**
   * Current and previous period from one pipeline.
   *
   * `$facet` runs both branches over a single `$match` that spans the union of the
   * two ranges, so the index is walked once instead of twice. Two sequential
   * queries would double the round trips and the scan cost for every comparison,
   * and comparisons are on by default.
   */
  async revenueTotalsWithComparison(
    query: AnalyticsQuery,
  ): Promise<{ current: RevenueTotals; previous: RevenueTotals }> {
    const previous = query.range.previous();

    const rows = await OrderModel.aggregate<{
      current: RevenueTotals[];
      previous: RevenueTotals[];
    }>(
      [
        {
          // Spans both windows: previous.from is the earliest instant either
          // branch can need, and query.range.to the latest.
          $match: matchFilter(query, {
            timeField: TIME_FIELD,
            range: { from: previous.from, to: query.range.to },
            extra: REVENUE_STATUS_FILTER,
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

  async revenueSeries(query: AnalyticsQuery): Promise<BucketRow[]> {
    const rows = await OrderModel.aggregate<{
      _id: Date;
      revenue: number;
      orders: number;
    }>(
      [
        {
          $match: matchFilter(query, {
            timeField: TIME_FIELD,
            extra: REVENUE_STATUS_FILTER,
          }),
        },
        {
          $group: {
            _id: dateTruncExpr(TIME_FIELD, query.granularity),
            // Summed in cents, converted once below, so no float accumulates.
            revenueCents: { $sum: '$totalCents' },
            orders: { $sum: 1 },
          },
        },
        {
          $project: {
            _id: 1,
            orders: 1,
            revenue: { $divide: ['$revenueCents', 100] },
          },
        },
        { $sort: { _id: 1 } },
      ],
      AGGREGATE_OPTIONS,
    );

    return rows.map((row) => ({
      t: row._id,
      values: {
        [MetricKey.REVENUE]: row.revenue,
        [MetricKey.ORDERS]: row.orders,
      },
    }));
  }

  async breakdown(
    query: AnalyticsQuery,
    dimension: 'region' | 'country' | 'device',
    limit: number,
  ): Promise<DimensionRow[]> {
    const rows = await OrderModel.aggregate<{ _id: string; value: number }>(
      [
        {
          $match: matchFilter(query, {
            timeField: TIME_FIELD,
            extra: REVENUE_STATUS_FILTER,
          }),
        },
        { $group: { _id: `$${dimension}`, cents: { $sum: '$totalCents' } } },
        { $project: { value: { $divide: ['$cents', 100] } } },
        { $sort: { value: -1 } },
        { $limit: limit },
      ],
      AGGREGATE_OPTIONS,
    );

    return rows.map((row) => ({ key: row._id ?? 'unknown', value: row.value }));
  }

  /**
   * Product leaderboard.
   *
   * `$unwind` on items then `$group` by product, and only then `$lookup` the
   * catalog. Doing the lookup before the group would join once per line item
   * instead of once per surviving product — for a 200k-order window that is the
   * difference between a handful of lookups and hundreds of thousands.
   */
  async topProducts(
    query: AnalyticsQuery,
    limit: number,
    metric: 'revenue' | 'units',
  ): Promise<ProductPerformanceRow[]> {
    const sortKey = metric === 'revenue' ? 'revenue' : 'units';

    const rows = await OrderModel.aggregate<{
      _id: unknown;
      revenue: number;
      units: number;
      orders: number;
      product?: { name: string; sku: string; category: string };
    }>(
      [
        {
          $match: matchFilter(query, {
            timeField: TIME_FIELD,
            extra: REVENUE_STATUS_FILTER,
          }),
        },
        { $unwind: '$items' },
        {
          $group: {
            _id: '$items.productId',
            revenueCents: {
              $sum: { $multiply: ['$items.unitPriceCents', '$items.quantity'] },
            },
            units: { $sum: '$items.quantity' },
            // Distinct orders, not line items: the same product twice in one
            // order is one order.
            orderIds: { $addToSet: '$_id' },
          },
        },
        {
          $project: {
            revenue: { $divide: ['$revenueCents', 100] },
            units: 1,
            orders: { $size: '$orderIds' },
          },
        },
        { $sort: { [sortKey]: -1 } },
        { $limit: limit },
        {
          $lookup: {
            from: 'products',
            localField: '_id',
            foreignField: '_id',
            as: 'product',
            pipeline: [{ $project: { name: 1, sku: 1, category: 1 } }],
          },
        },
        { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
      ],
      AGGREGATE_OPTIONS,
    );

    return rows.map((row) => ({
      productId: String(row._id),
      // A deleted product still has historical orders; showing the revenue with a
      // placeholder name is better than dropping the row and under-reporting.
      name: row.product?.name ?? 'Unknown product',
      sku: row.product?.sku ?? '—',
      category: row.product?.category ?? 'Uncategorized',
      revenue: row.revenue,
      units: row.units,
      orders: row.orders,
    }));
  }

  async page(
    query: AnalyticsQuery,
    request: PageRequest,
    filters: OrderListFilters,
  ): Promise<PageResult<Order>> {
    const filter = this.listFilter(query, filters);
    const sortBy = sortField(request.sortBy ?? TIME_FIELD);
    const skip = (request.page - 1) * request.pageSize;

    // `$facet` again: the page and its total count come from one round trip, and
    // both see exactly the same filter — a separate `countDocuments` can disagree
    // with the page if a write lands between the two queries.
    const rows = await OrderModel.aggregate<{
      items: OrderDoc[];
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
      items: (rows[0]?.items ?? []).map(toOrderEntity),
      total: rows[0]?.total?.[0]?.count ?? 0,
    };
  }

  async listForExport(
    query: AnalyticsQuery,
    filters: OrderListFilters,
    limit: number,
  ): Promise<Order[]> {
    const docs = await OrderModel.find(this.listFilter(query, filters))
      .sort({ [TIME_FIELD]: -1 })
      .limit(limit)
      // `lean()` skips Mongoose document hydration. On a 10,000-row export that
      // is the difference between a snappy download and a visible stall.
      .lean<OrderDoc[]>()
      .exec();

    return docs.map(toOrderEntity);
  }

  private listFilter(
    query: AnalyticsQuery,
    filters: OrderListFilters,
  ): Record<string, unknown> {
    const extra: Record<string, unknown> = {};
    if (filters.status) extra['status'] = filters.status;

    if (filters.search) {
      const safe = escapeRegex(filters.search);
      extra['$or'] = [
        { orderNumber: { $regex: safe, $options: 'i' } },
        { customerEmail: { $regex: safe, $options: 'i' } },
      ];
    }

    return matchFilter(query, { timeField: TIME_FIELD, extra });
  }
}

/**
 * The shared tail of every revenue-totals pipeline.
 *
 * A function rather than a constant because `$facet` embeds two independent
 * copies, and sharing one mutable array between them invites accidental aliasing.
 */
function totalsGroupStages(): PipelineStage.FacetPipelineStage[] {
  return [
    {
      $group: {
        _id: null,
        revenueCents: { $sum: '$totalCents' },
        orders: { $sum: 1 },
        customerEmails: { $addToSet: '$customerEmail' },
      },
    },
    {
      $project: {
        _id: 0,
        revenue: { $divide: ['$revenueCents', 100] },
        orders: 1,
        customers: { $size: '$customerEmails' },
      },
    },
  ];
}

function toOrderEntity(doc: OrderDoc): Order {
  return new Order({
    id: String(doc._id),
    organizationId: String(doc.organizationId),
    orderNumber: doc.orderNumber,
    ...(doc.userId ? { userId: String(doc.userId) } : {}),
    customerEmail: doc.customerEmail,
    status: doc.status,
    items: doc.items.map((item) => ({
      productId: String(item.productId),
      name: item.name,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
    })),
    totalCents: doc.totalCents,
    currency: doc.currency,
    country: doc.country,
    region: doc.region,
    device: doc.device,
    createdAt: doc.createdAt,
  });
}
