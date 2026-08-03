'use client';

import { MetricKey } from '@analytics/shared';
import type { DashboardOverview, MetricValue } from '@analytics/shared';
import { useEffect } from 'react';
import {
  useGetActivityFeedQuery,
  useGetBreakdownQuery,
  useGetFunnelQuery,
  useGetHeatmapQuery,
  useGetOverviewQuery,
  useGetRevenueSeriesQuery,
} from '@/store/api/analyticsApi';
import { errorMessageOf } from '@/store/api/baseQuery';
import { useAppDispatch, useFilterArgs, useResolvedTheme } from '@/store/hooks';
import { activityBackfilled, pendingDeltasCleared } from '@/store/slices/realtimeSlice';
import { useAppSelector } from '@/store/hooks';
import { ChartCard } from '../charts/ChartCard';
import {
  LazyBreakdownBarChart,
  LazyConversionFunnelChart,
  LazyDevicePieChart,
  LazySessionHeatmap,
  LazyTimeSeriesChart,
} from '../charts/lazy';
import { FUNNEL_TABLE_COLUMNS, funnelTableRows } from '../charts/ConversionFunnelChart';
import { HEATMAP_TABLE_COLUMNS, heatmapTableRows } from '../charts/SessionHeatmap';
import { breakdownTableRows } from '../charts/BreakdownBarChart';
import { pieTableRows } from '../charts/DevicePieChart';
import { timeSeriesTableRows } from '../charts/TimeSeriesChart';
import { Reveal, Stagger, StaggerItem } from '../motion/Reveal';
import { ActivityFeed } from './ActivityFeed';
import { ExportMenu } from './ExportMenu';
import { KpiCard } from './KpiCard';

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
const ORDERS_METRICS = [MetricKey.ORDERS];

/**
 * The four figures that get a full tile.
 *
 * Eight metrics laid out as eight equal tiles is not a hierarchy — it is a list, and
 * it forces the reader to do the ranking the dashboard should have done for them.
 * These four are the ones an operator opens the page to check; the other four are
 * ratios and averages that explain the four, so they belong in a strip beneath.
 *
 * Chosen by key rather than by position, so the split survives the API reordering its
 * response. The fallback below handles a payload that contains none of them.
 */
const PRIMARY_KEYS: readonly string[] = [
  MetricKey.REVENUE,
  MetricKey.ORDERS,
  MetricKey.SESSIONS,
  MetricKey.USERS,
];

function splitMetrics(metrics: readonly MetricValue[]): {
  primary: MetricValue[];
  secondary: MetricValue[];
} {
  const primary = metrics.filter((metric) => PRIMARY_KEYS.includes(metric.key));
  // No recognised keys — an older or extended payload. Falling back to the first four
  // keeps the layout intact rather than rendering an empty headline row.
  if (primary.length === 0) {
    return { primary: [...metrics].slice(0, 4), secondary: [...metrics].slice(4) };
  }
  return {
    primary,
    secondary: metrics.filter((metric) => !PRIMARY_KEYS.includes(metric.key)),
  };
}

export interface OverviewSectionProps {
  /**
   * Overview payload fetched during server rendering, or null when the prefetch was
   * skipped or failed.
   *
   * Used only until the client's own query resolves — `overview.data ?? initialOverview`
   * below. Because the server and the client both derive their range from
   * `rangeForPreset('30d')`, which truncates to the minute, the client's first query
   * usually targets the identical cache key and resolves from warm Redis, so the
   * numbers do not visibly change on hydration.
   */
  initialOverview?: DashboardOverview | null;
}

/**
 * The overview page body.
 *
 * Every query shares the one filter object, so a filter change re-keys them all at
 * once and the whole view stays internally consistent — no card can be showing a
 * different period than the one beside it.
 */
export function OverviewSection({ initialOverview = null }: OverviewSectionProps = {}) {
  const dispatch = useAppDispatch();
  const filters = useFilterArgs();
  const mode = useResolvedTheme();
  const pendingDeltas = useAppSelector((state) => state.realtime.pendingDeltas);

  const overview = useGetOverviewQuery(filters);
  const revenue = useGetRevenueSeriesQuery(filters);
  const funnel = useGetFunnelQuery(filters);
  const heatmap = useGetHeatmapQuery(filters);
  const activity = useGetActivityFeedQuery(filters);

  const regionBreakdown = useGetBreakdownQuery({
    ...filters,
    dimension: 'region',
    metric: MetricKey.SESSIONS,
    limit: 6,
  });

  const deviceBreakdown = useGetBreakdownQuery({
    ...filters,
    dimension: 'device',
    metric: MetricKey.SESSIONS,
    limit: 3,
  });

  // The REST backfill seeds the feed, since a socket only delivers what happens
  // after it connects.
  useEffect(() => {
    if (activity.data) dispatch(activityBackfilled(activity.data));
  }, [activity.data, dispatch]);

  // Fresh totals already include everything the live deltas described, so holding
  // onto them would double-count in the "+N live" hint.
  useEffect(() => {
    if (overview.data) dispatch(pendingDeltasCleared());
  }, [overview.data, dispatch]);

  // Prefer the client's own data once it arrives; fall back to the server-rendered
  // payload before then. This is what makes the first paint show real figures rather
  // than eight empty placeholders.
  const overviewData = overview.data ?? initialOverview;
  const metrics = overviewData?.metrics ?? [];
  const sparklines = overviewData?.sparklines ?? {};
  const { primary, secondary } = splitMetrics(metrics);

  return (
    <div className="flex flex-col gap-4">
      {/* KPI row: four headline figures, then a strip for the ratios that explain them. */}
      <section aria-label="Key metrics" className="flex flex-col gap-3">
        {overview.error ? (
          <div
            className="card px-4 py-3 text-[12px]"
            style={{ color: 'var(--delta-bad)' }}
            role="alert"
          >
            {errorMessageOf(overview.error)}
          </div>
        ) : metrics.length === 0 && overview.isLoading ? (
          // Placeholders matching the real geometry, so nothing resizes when the data
          // lands. A shimmer is right here and wrong on refetch: there is genuinely
          // nothing to show yet, whereas a refetch still has last period's numbers.
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, index) => (
                <div
                  key={index}
                  className="card shimmer"
                  style={{ height: 116 }}
                  aria-hidden="true"
                />
              ))}
            </div>
            <div className="card shimmer" style={{ height: 44 }} aria-hidden="true" />
          </>
        ) : (
          <div
            className={`flex flex-col gap-3 ${overview.isFetching ? 'is-refetching' : ''}`}
          >
            <Stagger className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {primary.map((metric) => (
                <StaggerItem key={metric.key} className="h-full">
                  <KpiCard
                    metric={metric}
                    mode={mode}
                    sparkline={sparklines[metric.key]}
                    pendingDelta={pendingDeltas[metric.key]}
                  />
                </StaggerItem>
              ))}
            </Stagger>

            {secondary.length > 0 ? (
              <Stagger className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                {secondary.map((metric) => (
                  <StaggerItem key={metric.key} className="h-full">
                    <KpiCard
                      metric={metric}
                      mode={mode}
                      pendingDelta={pendingDeltas[metric.key]}
                      variant="compact"
                    />
                  </StaggerItem>
                ))}
              </Stagger>
            ) : null}
          </div>
        )}
      </section>

      {/* Revenue + live feed. Above the fold, so it animates on mount rather than
          waiting for a scroll trigger that has already been satisfied. */}
      <Reveal className="grid grid-cols-1 gap-4 xl:grid-cols-[2fr_1fr]" delay={0.12}>
        <ChartCard
          id="revenue-trend"
          title="Revenue over time"
          subtitle="Refunded and cancelled orders excluded"
          height={280}
          isFetching={revenue.isFetching}
          error={revenue.error ? errorMessageOf(revenue.error) : null}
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
                  filename: 'revenue-over-time',
                  headers: ['Bucket', 'Revenue'],
                  rows: timeSeriesTableRows(revenue.data, [MetricKey.REVENUE]),
                  subtitle: `${filters.from.slice(0, 10)} to ${filters.to.slice(0, 10)}`,
                }}
              />
            ) : null
          }
        >
          {revenue.data ? (
            <LazyTimeSeriesChart
              series={revenue.data}
              // Revenue alone: orders is a count, and putting a count on the same
              // axis as a currency amount would require a second scale.
              metrics={REVENUE_METRICS}
              mode={mode}
              variant="area"
              showComparison
            />
          ) : null}
        </ChartCard>

        {/*
          A definite height at every breakpoint, deliberately not `min-h` and not
          `h-auto`.

          The feed scrolls internally, so its container has to be bounded from the
          outside. Leaving it `auto` inside an auto-sized grid row is circular — the
          row asks the card how tall it is, the card answers "as tall as my content",
          and the content is the virtualizer's 5,200px spacer. The result is a
          six-thousand-pixel page with one enormous column.

          370px is chosen to sit level with the revenue chart card beside it
          (280px plot + header).
        */}
        <div className="h-[370px]">
          <ActivityFeed />
        </div>
      </Reveal>

      {/* Orders + region + device. Below the fold on most viewports, so these reveal
          on scroll — animating them at load means the movement happens where nobody
          is looking, and they are already in place by the time anyone arrives. */}
      <Reveal
        className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3"
        whenVisible
      >
        <ChartCard
          id="orders-trend"
          title="Orders over time"
          subtitle="Count of revenue-eligible orders"
          isFetching={revenue.isFetching}
          error={revenue.error ? errorMessageOf(revenue.error) : null}
          isEmpty={revenue.data?.points.length === 0}
          tableColumns={[{ header: 'Bucket' }, { header: 'Orders', align: 'right' }]}
          tableRows={
            revenue.data ? timeSeriesTableRows(revenue.data, [MetricKey.ORDERS]) : []
          }
        >
          {revenue.data ? (
            <LazyTimeSeriesChart
              series={revenue.data}
              metrics={ORDERS_METRICS}
              mode={mode}
              variant="bar"
            />
          ) : null}
        </ChartCard>

        <ChartCard
          id="region-breakdown"
          title="Sessions by region"
          subtitle="A bar, not a pie — six categories compare better by length"
          isFetching={regionBreakdown.isFetching}
          error={regionBreakdown.error ? errorMessageOf(regionBreakdown.error) : null}
          isEmpty={regionBreakdown.data?.slices.length === 0}
          tableColumns={[
            { header: 'Region' },
            { header: 'Sessions', align: 'right' },
            { header: 'Share', align: 'right' },
          ]}
          tableRows={regionBreakdown.data ? breakdownTableRows(regionBreakdown.data) : []}
        >
          {regionBreakdown.data ? (
            <LazyBreakdownBarChart breakdown={regionBreakdown.data} mode={mode} />
          ) : null}
        </ChartCard>

        <ChartCard
          id="device-breakdown"
          title="Sessions by device"
          subtitle="Percentages labelled directly, not only on hover"
          isFetching={deviceBreakdown.isFetching}
          error={deviceBreakdown.error ? errorMessageOf(deviceBreakdown.error) : null}
          isEmpty={deviceBreakdown.data?.slices.length === 0}
          tableColumns={[
            { header: 'Device' },
            { header: 'Sessions', align: 'right' },
            { header: 'Share', align: 'right' },
          ]}
          tableRows={deviceBreakdown.data ? pieTableRows(deviceBreakdown.data) : []}
        >
          {deviceBreakdown.data ? (
            <LazyDevicePieChart breakdown={deviceBreakdown.data} mode={mode} />
          ) : null}
        </ChartCard>
      </Reveal>

      {/* Funnel + heatmap */}
      <Reveal className="grid grid-cols-1 gap-4 lg:grid-cols-2" whenVisible>
        <ChartCard
          id="conversion-funnel"
          title="Conversion funnel"
          subtitle="Distinct sessions per stage, so a stage can never exceed the one above"
          height={280}
          isFetching={funnel.isFetching}
          error={funnel.error ? errorMessageOf(funnel.error) : null}
          isEmpty={funnel.data?.stages.every((s) => s.sessions === 0)}
          tableColumns={FUNNEL_TABLE_COLUMNS}
          tableRows={funnel.data ? funnelTableRows(funnel.data) : []}
        >
          {funnel.data ? (
            <LazyConversionFunnelChart funnel={funnel.data} mode={mode} />
          ) : null}
        </ChartCard>

        <ChartCard
          id="session-heatmap"
          title="Sessions by day and hour"
          subtitle="All times UTC. Darker means busier."
          height={280}
          isFetching={heatmap.isFetching}
          error={heatmap.error ? errorMessageOf(heatmap.error) : null}
          isEmpty={heatmap.data?.max === 0}
          tableColumns={HEATMAP_TABLE_COLUMNS}
          tableRows={heatmap.data ? heatmapTableRows(heatmap.data) : []}
        >
          {heatmap.data ? (
            <LazySessionHeatmap heatmap={heatmap.data} mode={mode} />
          ) : null}
        </ChartCard>
      </Reveal>
    </div>
  );
}
