import { REVENUE_STATUSES } from '@analytics/shared';
import { Product } from '../../../domain/entities/Product';
import type {
  IProductRepository,
  IUserAnalyticsRepository,
  NewProduct,
} from '../../../domain/repositories/IProductRepository';
import type {
  DimensionRow,
  PageRequest,
  PageResult,
  UserGrowthRow,
} from '../../../domain/repositories/types';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import {
  OrderModel,
  ProductModel,
  SessionModel,
  UserModel,
  type ProductDoc,
} from '../models';
import {
  AGGREGATE_OPTIONS,
  dateTruncExpr,
  matchFilter,
  sortDirection,
  toObjectId,
} from './pipeline';

export class MongoProductRepository implements IProductRepository {
  async insertMany(products: NewProduct[]): Promise<number> {
    if (products.length === 0) return 0;
    const docs = products.map((p) => ({
      organizationId: toObjectId(p.organizationId, 'organizationId'),
      name: p.name,
      sku: p.sku,
      category: p.category,
      priceCents: p.priceCents,
      currency: p.currency,
      active: p.active,
      createdAt: p.createdAt,
    }));

    const result = await ProductModel.insertMany(docs, { ordered: false });
    return result.length;
  }

  async findByOrganization(organizationId: string): Promise<Product[]> {
    const docs = await ProductModel.find({
      organizationId: toObjectId(organizationId, 'organizationId'),
    })
      .sort({ name: 1 })
      .lean<ProductDoc[]>()
      .exec();

    return docs.map(toProductEntity);
  }

  async page(query: AnalyticsQuery, request: PageRequest): Promise<PageResult<Product>> {
    // The catalog is not time-scoped: a product created last year is still on sale
    // today, so filtering it by the dashboard's date range would hide most of it.
    const filter = {
      organizationId: toObjectId(query.organizationId, 'organizationId'),
    };
    const sortBy = request.sortBy ?? 'name';

    const [docs, total] = await Promise.all([
      ProductModel.find(filter)
        .sort({ [sortBy]: sortDirection(request.sortDir) })
        .skip((request.page - 1) * request.pageSize)
        .limit(request.pageSize)
        .lean<ProductDoc[]>()
        .exec(),
      ProductModel.countDocuments(filter).exec(),
    ]);

    return { items: docs.map(toProductEntity), total };
  }

  /**
   * Revenue grouped by product category.
   *
   * Starts from orders rather than products so it reflects what sold in the window.
   * Category lives on the product, so the join is unavoidable here — but it runs
   * after `$unwind` and is projected down to one field, and the catalog is small
   * relative to the order stream.
   */
  async revenueByCategory(query: AnalyticsQuery, limit: number): Promise<DimensionRow[]> {
    const rows = await OrderModel.aggregate<{ _id: string | null; value: number }>(
      [
        {
          $match: matchFilter(query, {
            timeField: 'createdAt',
            extra: { status: { $in: [...REVENUE_STATUSES] } },
          }),
        },
        { $unwind: '$items' },
        {
          $lookup: {
            from: 'products',
            localField: 'items.productId',
            foreignField: '_id',
            as: 'product',
            pipeline: [{ $project: { category: 1 } }],
          },
        },
        { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: { $ifNull: ['$product.category', 'Uncategorized'] },
            cents: {
              $sum: { $multiply: ['$items.unitPriceCents', '$items.quantity'] },
            },
          },
        },
        { $project: { value: { $divide: ['$cents', 100] } } },
        { $sort: { value: -1 } },
        { $limit: limit },
      ],
      AGGREGATE_OPTIONS,
    );

    return rows.map((row) => ({ key: row._id ?? 'Uncategorized', value: row.value }));
  }
}

/**
 * User growth.
 *
 * "New users" comes from the users collection; "active users" comes from the
 * session stream, because a `lastSeenAt` column on the user would only advance on
 * login and would call a daily visitor inactive. The two are separate queries
 * against separate collections and are merged by bucket here.
 */
export class MongoUserAnalyticsRepository implements IUserAnalyticsRepository {
  async growth(query: AnalyticsQuery): Promise<UserGrowthRow[]> {
    const [newRows, activeRows] = await Promise.all([
      UserModel.aggregate<{ _id: Date; count: number }>(
        [
          {
            $match: {
              organizationId: toObjectId(query.organizationId, 'organizationId'),
              createdAt: { $gte: query.range.from, $lte: query.range.to },
            },
          },
          {
            $group: {
              _id: dateTruncExpr('createdAt', query.granularity),
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ],
        AGGREGATE_OPTIONS,
      ),
      SessionModel.aggregate<{ _id: Date; count: number }>(
        [
          {
            $match: matchFilter(query, {
              timeField: 'startedAt',
              // Anonymous sessions have no user, so they cannot count toward a
              // distinct-active-user figure.
              extra: { userId: { $ne: null } },
            }),
          },
          // Distinct (bucket, user) pairs first, so a user with six sessions in a
          // day counts once for that day.
          {
            $group: {
              _id: {
                bucket: dateTruncExpr('startedAt', query.granularity),
                userId: '$userId',
              },
            },
          },
          { $group: { _id: '$_id.bucket', count: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ],
        AGGREGATE_OPTIONS,
      ),
    ]);

    const byBucket = new Map<number, UserGrowthRow>();
    for (const row of newRows) {
      byBucket.set(row._id.getTime(), {
        t: row._id,
        newUsers: row.count,
        activeUsers: 0,
      });
    }
    for (const row of activeRows) {
      const stamp = row._id.getTime();
      const existing = byBucket.get(stamp);
      if (existing) {
        existing.activeUsers = row.count;
      } else {
        byBucket.set(stamp, { t: row._id, newUsers: 0, activeUsers: row.count });
      }
    }

    return [...byBucket.values()].sort((a, b) => a.t.getTime() - b.t.getTime());
  }

  async totalsWithComparison(query: AnalyticsQuery): Promise<{
    current: { newUsers: number; activeUsers: number };
    previous: { newUsers: number; activeUsers: number };
  }> {
    const previous = query.range.previous();
    const organizationId = toObjectId(query.organizationId, 'organizationId');

    const [userRows, activeRows] = await Promise.all([
      UserModel.aggregate<{ current: { c: number }[]; previous: { c: number }[] }>(
        [
          {
            $match: {
              organizationId,
              createdAt: { $gte: previous.from, $lte: query.range.to },
            },
          },
          {
            $facet: {
              current: [
                {
                  $match: {
                    createdAt: { $gte: query.range.from, $lte: query.range.to },
                  },
                },
                { $count: 'c' },
              ],
              previous: [
                { $match: { createdAt: { $gte: previous.from, $lte: previous.to } } },
                { $count: 'c' },
              ],
            },
          },
        ],
        AGGREGATE_OPTIONS,
      ),
      SessionModel.aggregate<{ current: { c: number }[]; previous: { c: number }[] }>(
        [
          {
            $match: matchFilter(query, {
              timeField: 'startedAt',
              range: { from: previous.from, to: query.range.to },
              extra: { userId: { $ne: null } },
            }),
          },
          {
            $facet: {
              current: [
                {
                  $match: {
                    startedAt: { $gte: query.range.from, $lte: query.range.to },
                  },
                },
                { $group: { _id: '$userId' } },
                { $count: 'c' },
              ],
              previous: [
                { $match: { startedAt: { $gte: previous.from, $lte: previous.to } } },
                { $group: { _id: '$userId' } },
                { $count: 'c' },
              ],
            },
          },
        ],
        AGGREGATE_OPTIONS,
      ),
    ]);

    return {
      current: {
        newUsers: userRows[0]?.current?.[0]?.c ?? 0,
        activeUsers: activeRows[0]?.current?.[0]?.c ?? 0,
      },
      previous: {
        newUsers: userRows[0]?.previous?.[0]?.c ?? 0,
        activeUsers: activeRows[0]?.previous?.[0]?.c ?? 0,
      },
    };
  }
}

function toProductEntity(doc: ProductDoc): Product {
  return new Product({
    id: String(doc._id),
    organizationId: String(doc.organizationId),
    name: doc.name,
    sku: doc.sku,
    category: doc.category,
    priceCents: doc.priceCents,
    currency: doc.currency,
    active: doc.active,
    createdAt: doc.createdAt,
  });
}
