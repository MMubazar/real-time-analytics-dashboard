'use client';

import { COUNTRY_NAMES, MetricKey } from '@analytics/shared';
import type { ProductPerformance, SessionRow } from '@analytics/shared';
import { motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { slideIndicator } from '@/lib/motion';
import { STATUS } from '@/lib/viz-tokens';
import {
  useGetBreakdownQuery,
  useGetSessionsQuery,
  useGetTopProductsQuery,
  useGetTrafficSeriesQuery,
  useGetUserGrowthQuery,
  useGetRevenueSeriesQuery,
} from '@/store/api/analyticsApi';
import { errorMessageOf } from '@/store/api/baseQuery';
import { useFilterArgs, useResolvedTheme } from '@/store/hooks';
import { ChartCard } from '../charts/ChartCard';
import { breakdownTableRows } from '../charts/BreakdownBarChart';
import { fmt } from '../charts/chartSetup';
import { LazyBreakdownBarChart, LazyTimeSeriesChart } from '../charts/lazy';
import { timeSeriesTableRows } from '../charts/TimeSeriesChart';
import { DataTable, type Column } from './DataTable';
import { ExportMenu } from './ExportMenu';

/**
 * Metric selections, hoisted to module scope.
 *
 * These MUST be stable references. Passing `metrics={[MetricKey.REVENUE]}` inline
 * creates a new array on every render, which invalidates `TimeSeriesChart`'s
 * `useMemo` and makes Chart.js rebuild its dataset and replay the entry animation.
 * Since a live `metrics:tick` re-renders this component roughly every two seconds,
 * that meant every chart on the page was permanently mid-animation.
 */
const REVENUE_METRICS = [MetricKey.REVENUE];
const AOV_METRICS = [MetricKey.AVG_ORDER_VALUE];
const TRAFFIC_METRICS = [MetricKey.PAGEVIEWS, MetricKey.SESSIONS];
const BOUNCE_METRICS = [MetricKey.BOUNCE_RATE];
const USERS_METRICS = [MetricKey.USERS];

/**
 * Revenue detail.
 *
 * Three charts rather than one with three axes. Revenue is currency, orders is a
 * count, average order value is currency at a completely different magnitude —
 * stacking them on one scale would either flatten two of them into the baseline or
 * require the dual axis that makes a chart invent correlations.
 */
export function RevenueSection() {
  const filters = useFilterArgs();
  const mode = useResolvedTheme();
  const revenue = useGetRevenueSeriesQuery(filters);
  const regionRevenue = useGetBreakdownQuery({
    ...filters,
    dimension: 'region',
    metric: MetricKey.REVENUE,
    limit: 6,
  });
  const categoryRevenue = useGetBreakdownQuery({
    ...filters,
    dimension: 'category',
    metric: MetricKey.REVENUE,
    limit: 8,
  });

  const error = revenue.error ? errorMessageOf(revenue.error) : null;

  return (
    <div className="flex flex-col gap-4">
      <ChartCard
        id="revenue-detail"
        title="Revenue"
        subtitle="Paid, shipped, and delivered orders only"
        height={300}
        isFetching={revenue.isFetching}
        error={error}
        isEmpty={revenue.data?.points.length === 0}
        tableColumns={[{ header: 'Bucket' }, { header: 'Revenue', align: 'right' }]}
        tableRows={
          revenue.data ? timeSeriesTableRows(revenue.data, [MetricKey.REVENUE]) : []
        }
        actions={
          revenue.data ? (
            <ExportMenu
              serverResource="timeseries"
              table={{
                filename: 'revenue',
                headers: ['Bucket', 'Revenue'],
                rows: timeSeriesTableRows(revenue.data, [MetricKey.REVENUE]),
              }}
            />
          ) : null
        }
      >
        {revenue.data ? (
          <LazyTimeSeriesChart
            series={revenue.data}
            metrics={REVENUE_METRICS}
            mode={mode}
            variant="area"
            showComparison
          />
        ) : null}
      </ChartCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          id="aov-trend"
          title="Average order value"
          subtitle="Revenue divided by orders, per bucket"
          isFetching={revenue.isFetching}
          error={error}
          isEmpty={revenue.data?.points.length === 0}
          tableColumns={[{ header: 'Bucket' }, { header: 'AOV', align: 'right' }]}
          tableRows={
            revenue.data
              ? timeSeriesTableRows(revenue.data, [MetricKey.AVG_ORDER_VALUE])
              : []
          }
        >
          {revenue.data ? (
            <LazyTimeSeriesChart
              series={revenue.data}
              metrics={AOV_METRICS}
              mode={mode}
              variant="line"
            />
          ) : null}
        </ChartCard>

        <ChartCard
          id="revenue-by-region"
          title="Revenue by region"
          isFetching={regionRevenue.isFetching}
          error={regionRevenue.error ? errorMessageOf(regionRevenue.error) : null}
          isEmpty={regionRevenue.data?.slices.length === 0}
          tableColumns={[
            { header: 'Region' },
            { header: 'Revenue', align: 'right' },
            { header: 'Share', align: 'right' },
          ]}
          tableRows={regionRevenue.data ? breakdownTableRows(regionRevenue.data) : []}
        >
          {regionRevenue.data ? (
            <LazyBreakdownBarChart breakdown={regionRevenue.data} mode={mode} />
          ) : null}
        </ChartCard>
      </div>

      <ChartCard
        id="revenue-by-category"
        title="Revenue by product category"
        isFetching={categoryRevenue.isFetching}
        error={categoryRevenue.error ? errorMessageOf(categoryRevenue.error) : null}
        isEmpty={categoryRevenue.data?.slices.length === 0}
        tableColumns={[
          { header: 'Category' },
          { header: 'Revenue', align: 'right' },
          { header: 'Share', align: 'right' },
        ]}
        tableRows={categoryRevenue.data ? breakdownTableRows(categoryRevenue.data) : []}
      >
        {categoryRevenue.data ? (
          <LazyBreakdownBarChart breakdown={categoryRevenue.data} mode={mode} />
        ) : null}
      </ChartCard>
    </div>
  );
}

/**
 * Traffic detail.
 *
 * Pageviews and sessions share the chart because both are counts of the same kind of
 * thing on a comparable scale. Bounce rate is a percentage and gets its own card.
 */
export function TrafficSection() {
  const filters = useFilterArgs();
  const mode = useResolvedTheme();
  const traffic = useGetTrafficSeriesQuery(filters);
  const growth = useGetUserGrowthQuery(filters);
  const browsers = useGetBreakdownQuery({
    ...filters,
    dimension: 'browser',
    metric: MetricKey.PAGEVIEWS,
    limit: 6,
  });
  const referrers = useGetBreakdownQuery({
    ...filters,
    dimension: 'referrer',
    metric: MetricKey.SESSIONS,
    limit: 8,
  });

  const growthSeries = useMemo(() => {
    if (!growth.data) return null;
    return {
      granularity: filters.granularity as never,
      metrics: [MetricKey.USERS],
      points: growth.data.map((point) => ({
        t: point.t,
        values: { [MetricKey.USERS]: point.newUsers, cumulative: point.cumulative },
      })),
      previousPoints: [],
    };
  }, [growth.data, filters.granularity]);

  return (
    <div className="flex flex-col gap-4">
      <ChartCard
        id="traffic-detail"
        title="Pageviews and sessions"
        subtitle="Both are counts, so they share one axis"
        height={300}
        isFetching={traffic.isFetching}
        error={traffic.error ? errorMessageOf(traffic.error) : null}
        isEmpty={traffic.data?.points.length === 0}
        tableColumns={[
          { header: 'Bucket' },
          { header: 'Pageviews', align: 'right' },
          { header: 'Sessions', align: 'right' },
        ]}
        tableRows={
          traffic.data
            ? timeSeriesTableRows(traffic.data, [MetricKey.PAGEVIEWS, MetricKey.SESSIONS])
            : []
        }
      >
        {traffic.data ? (
          <LazyTimeSeriesChart
            series={traffic.data}
            metrics={TRAFFIC_METRICS}
            mode={mode}
            variant="line"
          />
        ) : null}
      </ChartCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          id="bounce-rate"
          title="Bounce rate"
          subtitle="Single-pageview sessions that did not convert"
          isFetching={traffic.isFetching}
          error={traffic.error ? errorMessageOf(traffic.error) : null}
          isEmpty={traffic.data?.points.length === 0}
          tableColumns={[{ header: 'Bucket' }, { header: 'Bounce rate', align: 'right' }]}
          tableRows={
            traffic.data ? timeSeriesTableRows(traffic.data, [MetricKey.BOUNCE_RATE]) : []
          }
        >
          {traffic.data ? (
            <LazyTimeSeriesChart
              series={traffic.data}
              metrics={BOUNCE_METRICS}
              mode={mode}
              variant="line"
            />
          ) : null}
        </ChartCard>

        <ChartCard
          id="user-growth"
          title="New users"
          subtitle="Sign-ups per bucket"
          isFetching={growth.isFetching}
          error={growth.error ? errorMessageOf(growth.error) : null}
          isEmpty={growth.data?.length === 0}
          tableColumns={[
            { header: 'Bucket' },
            { header: 'New', align: 'right' },
            { header: 'Active', align: 'right' },
            { header: 'Cumulative', align: 'right' },
          ]}
          tableRows={
            growth.data
              ? growth.data.map((point) => [
                  new Date(point.t).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  }),
                  point.newUsers,
                  point.activeUsers,
                  point.cumulative,
                ])
              : []
          }
        >
          {growthSeries ? (
            <LazyTimeSeriesChart
              series={growthSeries}
              metrics={USERS_METRICS}
              mode={mode}
              variant="bar"
            />
          ) : null}
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          id="browser-breakdown"
          title="Pageviews by browser"
          isFetching={browsers.isFetching}
          error={browsers.error ? errorMessageOf(browsers.error) : null}
          isEmpty={browsers.data?.slices.length === 0}
          tableColumns={[
            { header: 'Browser' },
            { header: 'Pageviews', align: 'right' },
            { header: 'Share', align: 'right' },
          ]}
          tableRows={browsers.data ? breakdownTableRows(browsers.data) : []}
        >
          {browsers.data ? (
            <LazyBreakdownBarChart breakdown={browsers.data} mode={mode} />
          ) : null}
        </ChartCard>

        <ChartCard
          id="referrer-breakdown"
          title="Sessions by referrer"
          subtitle="Sessions with no referrer are counted as direct"
          isFetching={referrers.isFetching}
          error={referrers.error ? errorMessageOf(referrers.error) : null}
          isEmpty={referrers.data?.slices.length === 0}
          tableColumns={[
            { header: 'Referrer' },
            { header: 'Sessions', align: 'right' },
            { header: 'Share', align: 'right' },
          ]}
          tableRows={referrers.data ? breakdownTableRows(referrers.data) : []}
        >
          {referrers.data ? (
            <LazyBreakdownBarChart breakdown={referrers.data} mode={mode} />
          ) : null}
        </ChartCard>
      </div>
    </div>
  );
}

/** Product leaderboard. */
export function ProductsSection() {
  const filters = useFilterArgs();
  const [metric, setMetric] = useState<'revenue' | 'units'>('revenue');
  const query = useGetTopProductsQuery({ ...filters, limit: 20, metric });

  const columns = useMemo<Column<ProductPerformance>[]>(
    () => [
      {
        key: 'sku',
        header: 'SKU',
        render: (row) => <span className="tabular">{row.sku}</span>,
        exportValue: (row) => row.sku,
      },
      {
        key: 'name',
        header: 'Product',
        render: (row) => <span style={{ color: 'var(--text-primary)' }}>{row.name}</span>,
        exportValue: (row) => row.name,
      },
      {
        key: 'category',
        header: 'Category',
        render: (row) => row.category,
        exportValue: (row) => row.category,
      },
      {
        key: 'revenue',
        header: 'Revenue',
        align: 'right',
        render: (row) => (
          <span className="tabular font-medium" style={{ color: 'var(--text-primary)' }}>
            {fmt.currency(row.revenue)}
          </span>
        ),
        exportValue: (row) => row.revenue,
      },
      {
        key: 'units',
        header: 'Units',
        align: 'right',
        render: (row) => <span className="tabular">{fmt.number(row.units)}</span>,
        exportValue: (row) => row.units,
      },
      {
        key: 'orders',
        header: 'Orders',
        align: 'right',
        render: (row) => <span className="tabular">{fmt.number(row.orders)}</span>,
        exportValue: (row) => row.orders,
      },
      {
        key: 'avgPrice',
        header: 'Avg price paid',
        align: 'right',
        render: (row) => <span className="tabular">{fmt.currency(row.avgPrice)}</span>,
        exportValue: (row) => row.avgPrice,
      },
    ],
    [],
  );

  const rows = query.data ?? [];

  return (
    <section className="card" style={{ background: 'var(--surface)' }}>
      <header
        className="flex flex-wrap items-center gap-2 border-b px-4 py-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <div>
          <h2
            className="text-[14px] font-semibold"
            style={{
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-display)',
              letterSpacing: '-0.01em',
            }}
          >
            Top products
          </h2>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Average price is what customers actually paid, not the list price
          </p>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <div
            className="flex overflow-hidden rounded"
            style={{ border: '1px solid var(--border)' }}
            role="group"
            aria-label="Rank by"
          >
            {(['revenue', 'units'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setMetric(option)}
                aria-pressed={metric === option}
                className="relative px-2.5 py-1 text-[11px] capitalize transition-colors"
                style={{ color: metric === option ? '#ffffff' : 'var(--text-secondary)' }}
              >
                {/* Same travelling indicator as the nav and the date presets, on its own
                    `layoutId` so it stays inside this control. */}
                {metric === option ? (
                  <motion.span
                    layoutId="products-metric-pill"
                    transition={slideIndicator}
                    className="absolute inset-0"
                    style={{ background: 'var(--series-1)' }}
                  />
                ) : null}
                <span className="relative">{option}</span>
              </button>
            ))}
          </div>

          <ExportMenu
            serverResource="products"
            table={{
              filename: 'top-products',
              headers: columns.map((c) => c.header),
              rows: rows.map((row) => columns.map((c) => c.exportValue?.(row) ?? '')),
            }}
          />
        </div>
      </header>

      {query.error ? (
        <p
          className="px-4 py-6 text-[12px]"
          style={{ color: 'var(--delta-bad)' }}
          role="alert"
        >
          {errorMessageOf(query.error)}
        </p>
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(row) => row.productId}
          isFetching={query.isFetching}
          emptyMessage="No product sales in this range"
        />
      )}
    </section>
  );
}

/** Session table. */
export function SessionsSection() {
  const filters = useFilterArgs();
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState('startedAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    setPage(1);
  }, [filters.from, filters.to, filters.region, filters.country, filters.device]);

  const query = useGetSessionsQuery({ ...filters, page, pageSize: 25, sortBy, sortDir });

  const columns = useMemo<Column<SessionRow>[]>(
    () => [
      {
        key: 'startedAt',
        header: 'Started',
        sortable: true,
        render: (row) =>
          new Date(row.startedAt).toLocaleString('en-US', {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
        exportValue: (row) => new Date(row.startedAt).toISOString(),
      },
      {
        key: 'durationSec',
        header: 'Duration',
        align: 'right',
        sortable: true,
        render: (row) => <span className="tabular">{fmt.duration(row.durationSec)}</span>,
        exportValue: (row) => row.durationSec,
      },
      {
        key: 'pageViews',
        header: 'Pages',
        align: 'right',
        sortable: true,
        render: (row) => <span className="tabular">{row.pageViews}</span>,
        exportValue: (row) => row.pageViews,
      },
      {
        key: 'outcome',
        header: 'Outcome',
        render: (row) => (
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block size-1.5 rounded-full"
              style={{
                background: row.converted
                  ? STATUS.good
                  : row.bounced
                    ? STATUS.serious
                    : 'var(--text-muted)',
              }}
            />
            {row.converted ? 'Converted' : row.bounced ? 'Bounced' : 'Browsed'}
          </span>
        ),
        exportValue: (row) =>
          row.converted ? 'converted' : row.bounced ? 'bounced' : 'browsed',
      },
      {
        key: 'country',
        header: 'Country',
        sortable: true,
        render: (row) => COUNTRY_NAMES[row.country] ?? row.country,
        exportValue: (row) => COUNTRY_NAMES[row.country] ?? row.country,
      },
      {
        key: 'device',
        header: 'Device',
        render: (row) => <span className="capitalize">{row.device}</span>,
        exportValue: (row) => row.device,
      },
      {
        key: 'browser',
        header: 'Browser',
        render: (row) => row.browser,
        exportValue: (row) => row.browser,
      },
    ],
    [],
  );

  const rows = query.data?.items ?? [];

  return (
    <section className="card" style={{ background: 'var(--surface)' }}>
      <header
        className="flex flex-wrap items-center gap-2 border-b px-4 py-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <div>
          <h2
            className="text-[14px] font-semibold"
            style={{
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-display)',
              letterSpacing: '-0.01em',
            }}
          >
            Sessions
          </h2>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            A bounce is a single-pageview session that did not convert
          </p>
        </div>
        <div className="ml-auto">
          <ExportMenu
            serverResource="sessions"
            table={{
              filename: 'sessions',
              headers: columns.map((c) => c.header),
              rows: rows.map((row) => columns.map((c) => c.exportValue?.(row) ?? '')),
            }}
          />
        </div>
      </header>

      {query.error ? (
        <p
          className="px-4 py-6 text-[12px]"
          style={{ color: 'var(--delta-bad)' }}
          role="alert"
        >
          {errorMessageOf(query.error)}
        </p>
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          pagination={query.data?.pagination}
          onPageChange={setPage}
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={(key, dir) => {
            setSortBy(key);
            setSortDir(dir);
          }}
          isFetching={query.isFetching}
          emptyMessage="No sessions in this date range"
        />
      )}
    </section>
  );
}
