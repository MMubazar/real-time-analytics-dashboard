import { MetricKey } from '@analytics/shared';
import type { MetricsTick, TimeSeries } from '@analytics/shared';
import { analyticsApi, toFilterParams, type FilterArgs } from './api/analyticsApi';
import type { AppDispatch, RootState } from './index';

/**
 * How recent a range's end must be for the window to count as "live".
 *
 * A tick describes what is happening now, so it may only be applied to a chart whose
 * range actually includes now. Patching a historical window — someone reviewing last
 * March — would silently fabricate data, which is far worse than a chart that simply
 * does not move.
 */
const LIVE_WINDOW_MS = 10 * 60 * 1000;

/** Which series metric each tick delta contributes to. */
const REVENUE_SERIES_METRICS = [MetricKey.REVENUE, MetricKey.ORDERS] as const;
const TRAFFIC_SERIES_METRICS = [MetricKey.PAGEVIEWS, MetricKey.SESSIONS] as const;

/**
 * Applies a `metrics:tick` to the cached chart series so the charts genuinely move.
 *
 * This is the difference between "real-time" meaning a badge somewhere and meaning the
 * line on the chart actually grows. The alternative — invalidating tags on every tick —
 * would refetch four endpoints every two seconds per connected client, which is a
 * self-inflicted load test rather than a feature.
 *
 * Three rules make the patch safe:
 *
 *  1. **Only the trailing bucket is touched.** A tick is new activity, and new activity
 *     belongs in the current time bucket. Earlier buckets are settled history.
 *  2. **Only live ranges are patched** (see `LIVE_WINDOW_MS`).
 *  3. **The patch is additive and provisional.** The next real refetch replaces it
 *     wholesale with authoritative server numbers, so any drift is bounded by the
 *     cache TTL rather than accumulating.
 */
export function applyLiveTick(tick: MetricsTick) {
  return (dispatch: AppDispatch, getState: () => RootState): void => {
    const state = getState();
    const filters = state.filters;

    // A tick for another tenant must never touch this dashboard's cache. The socket
    // room already scopes delivery, but a stale socket during an org switch could
    // still deliver one, and the cost of checking is nothing.
    const activeOrganizationId =
      filters.organizationId ?? state.auth.user?.organizationId ?? null;
    if (activeOrganizationId && tick.organizationId !== activeOrganizationId) return;

    if (Date.now() - new Date(filters.to).getTime() > LIVE_WINDOW_MS) return;

    // Must match the args the components pass, or `updateQueryData` addresses a cache
    // entry that does not exist and the patch is silently dropped.
    const args: FilterArgs = {
      from: filters.from,
      to: filters.to,
      granularity: filters.granularity,
      compare: filters.compare,
      region: filters.region,
      country: filters.country,
      device: filters.device,
      organizationId: filters.organizationId,
    };

    const revenueDelta = tick.deltas[MetricKey.REVENUE] ?? 0;
    const ordersDelta = tick.deltas[MetricKey.ORDERS] ?? 0;
    const pageviewsDelta = tick.deltas[MetricKey.PAGEVIEWS] ?? 0;

    if (revenueDelta > 0 || ordersDelta > 0) {
      dispatch(
        analyticsApi.util.updateQueryData('getRevenueSeries', args, (draft) => {
          bumpTrailingBucket(draft, {
            [MetricKey.REVENUE]: revenueDelta,
            [MetricKey.ORDERS]: ordersDelta,
          });
          // Average order value is derived, so recompute it rather than leaving the
          // trailing point internally inconsistent with its own revenue and orders.
          recomputeAverageOrderValue(draft);
        }),
      );
    }

    if (pageviewsDelta > 0) {
      dispatch(
        analyticsApi.util.updateQueryData('getTrafficSeries', args, (draft) => {
          bumpTrailingBucket(draft, { [MetricKey.PAGEVIEWS]: pageviewsDelta });
        }),
      );
    }
  };
}

/**
 * Adds deltas to the last point of a series.
 *
 * Mutates the Immer draft in place — `updateQueryData` hands over a draft precisely so
 * a patch does not have to rebuild the whole payload.
 */
function bumpTrailingBucket(
  draft: TimeSeries,
  deltas: Partial<Record<string, number>>,
): void {
  const last = draft.points[draft.points.length - 1];
  // Densified series always have at least one point, but a filter combination with no
  // data at all can legitimately produce none.
  if (!last) return;

  for (const [metric, delta] of Object.entries(deltas)) {
    if (!delta) continue;
    // Only patch metrics the series actually carries. Introducing a key the chart did
    // not request would put an undeclared dataset into the response shape.
    if (!(metric in last.values)) continue;
    last.values[metric] = round2((last.values[metric] ?? 0) + delta);
  }
}

function recomputeAverageOrderValue(draft: TimeSeries): void {
  if (!draft.metrics.includes(MetricKey.AVG_ORDER_VALUE)) return;
  const last = draft.points[draft.points.length - 1];
  if (!last) return;

  const revenue = last.values[MetricKey.REVENUE] ?? 0;
  const orders = last.values[MetricKey.ORDERS] ?? 0;
  last.values[MetricKey.AVG_ORDER_VALUE] = orders === 0 ? 0 : round2(revenue / orders);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Exported for the unit test, so the metric mapping cannot drift unnoticed. */
export const LIVE_PATCH_METRICS = {
  revenue: REVENUE_SERIES_METRICS,
  traffic: TRAFFIC_SERIES_METRICS,
  liveWindowMs: LIVE_WINDOW_MS,
};

/** Kept so `toFilterParams` stays the single definition of the filter→query mapping. */
export { toFilterParams };
