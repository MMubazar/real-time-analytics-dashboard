import { ACTIVITY_FEED_LIMIT, MetricKey } from '@analytics/shared';
import type {
  BreakdownQueryInput,
  OrdersQueryInput,
  TimeSeriesQueryInput,
  TopProductsQueryInput,
} from '@analytics/shared';
import type { Request, Response } from 'express';
import type { OrderListFilters } from '../../../domain/repositories/IOrderRepository';
import type { Container } from '../../../infrastructure/container';
import { markCache, ok, okPaginated } from '../respond';
import { resolvePage, resolveQuery } from './resolveQuery';

/**
 * Analytics read endpoints.
 *
 * Every handler follows the same three steps: resolve the tenant-scoped query,
 * invoke the use case, mark the cache outcome so `X-Cache` is accurate. The
 * repetition is deliberate — it means no endpoint can quietly skip the tenant
 * resolution or misreport its cache status.
 */
export function analyticsController(container: Container) {
  const { useCases } = container;

  return {
    async overview(req: Request, res: Response): Promise<void> {
      const { data, cacheHit } = await useCases.getOverview.execute(resolveQuery(req));
      markCache(req, cacheHit);
      ok(req, res, data);
    },

    async timeSeries(req: Request, res: Response): Promise<void> {
      const { metrics } = req.query as unknown as TimeSeriesQueryInput;
      const { data, cacheHit } = await useCases.getTimeSeries.execute({
        query: resolveQuery(req),
        metrics,
      });
      markCache(req, cacheHit);
      ok(req, res, data);
    },

    async breakdown(req: Request, res: Response): Promise<void> {
      const { dimension, metric, limit } = req.query as unknown as BreakdownQueryInput;
      const { data, cacheHit } = await useCases.getBreakdown.execute({
        query: resolveQuery(req),
        dimension,
        metric,
        limit,
      });
      markCache(req, cacheHit);
      ok(req, res, data);
    },

    async funnel(req: Request, res: Response): Promise<void> {
      const { data, cacheHit } = await useCases.getFunnel.execute(resolveQuery(req));
      markCache(req, cacheHit);
      ok(req, res, data);
    },

    async heatmap(req: Request, res: Response): Promise<void> {
      const { data, cacheHit } = await useCases.getHeatmap.execute(resolveQuery(req));
      markCache(req, cacheHit);
      ok(req, res, data);
    },

    async topProducts(req: Request, res: Response): Promise<void> {
      const { limit, metric } = req.query as unknown as TopProductsQueryInput;
      const { data, cacheHit } = await useCases.getTopProducts.execute({
        query: resolveQuery(req),
        limit,
        metric,
      });
      markCache(req, cacheHit);
      ok(req, res, data);
    },

    async userGrowth(req: Request, res: Response): Promise<void> {
      const { data, cacheHit } = await useCases.getUserGrowth.execute(resolveQuery(req));
      markCache(req, cacheHit);
      ok(req, res, data);
    },

    async revenueSeries(req: Request, res: Response): Promise<void> {
      // A named convenience route for the main revenue chart, so the client does
      // not have to spell out the metric list for the most common request.
      const { data, cacheHit } = await useCases.getTimeSeries.execute({
        query: resolveQuery(req),
        metrics: [MetricKey.REVENUE, MetricKey.ORDERS, MetricKey.AVG_ORDER_VALUE],
      });
      markCache(req, cacheHit);
      ok(req, res, data);
    },

    async trafficSeries(req: Request, res: Response): Promise<void> {
      const { data, cacheHit } = await useCases.getTimeSeries.execute({
        query: resolveQuery(req),
        metrics: [MetricKey.PAGEVIEWS, MetricKey.SESSIONS, MetricKey.BOUNCE_RATE],
      });
      markCache(req, cacheHit);
      ok(req, res, data);
    },

    async orders(req: Request, res: Response): Promise<void> {
      const { status, search } = req.query as unknown as OrdersQueryInput;
      const filters: OrderListFilters = {};
      if (status) filters.status = status;
      if (search) filters.search = search;

      const { data, cacheHit } = await useCases.listOrders.execute({
        query: resolveQuery(req),
        page: resolvePage(req),
        filters,
      });
      markCache(req, cacheHit);
      okPaginated(req, res, data);
    },

    async sessions(req: Request, res: Response): Promise<void> {
      const { data, cacheHit } = await useCases.listSessions.execute({
        query: resolveQuery(req),
        page: resolvePage(req),
      });
      markCache(req, cacheHit);
      okPaginated(req, res, data);
    },

    /**
     * Live-feed backfill. Not cached — see `GetActivityFeedUseCase` — so this
     * explicitly reports BYPASS rather than leaving the header to a default.
     */
    async activity(req: Request, res: Response): Promise<void> {
      const query = resolveQuery(req);
      const data = await useCases.getActivityFeed.execute({
        organizationId: query.organizationId,
        limit: ACTIVITY_FEED_LIMIT,
      });
      req.cacheStatus = 'BYPASS';
      ok(req, res, data);
    },
  };
}
