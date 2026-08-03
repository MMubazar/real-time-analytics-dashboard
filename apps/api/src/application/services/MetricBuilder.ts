import { METRIC_META, percentChange, round, safeDivide } from '@analytics/shared';
import type { Granularity, MetricValue, MetricKey } from '@analytics/shared';
import { bucketRange } from '@analytics/shared';
import type { BucketRow } from '../../domain/repositories/types';
import type { DateRange } from '../../domain/value-objects/DateRange';

/**
 * Assembles KPI cards and dense chart series from raw aggregation rows.
 *
 * Two rules are centralised here so no single endpoint can get them wrong:
 *
 *  - Presentation metadata (label, format, direction) comes from `METRIC_META`,
 *    never from the call site.
 *  - Percentage change is `null`, not `0`, when there is no comparable previous
 *    value. Rendering "0%" for "no prior data" is a lie the UI would repeat.
 */

/** Build one KPI. `previous` is null when comparison is disabled. */
export function buildMetric(
  key: MetricKey,
  value: number,
  previous: number | null,
): MetricValue {
  const meta = METRIC_META[key];
  return {
    key,
    label: meta.label,
    value: round(value, 2),
    previous: previous === null ? null : round(previous, 2),
    changePct: previous === null ? null : roundOrNull(percentChange(value, previous)),
    format: meta.format,
    higherIsBetter: meta.higherIsBetter,
  };
}

function roundOrNull(n: number | null): number | null {
  return n === null ? null : round(n, 1);
}

/** Conversion rate as a percentage of sessions that produced an order. */
export function conversionRate(orders: number, sessions: number): number {
  return round(safeDivide(orders, sessions) * 100, 2);
}

/** Average order value. Zero orders yields 0 rather than NaN. */
export function averageOrderValue(revenue: number, orders: number): number {
  return round(safeDivide(revenue, orders), 2);
}

export function bounceRate(bounced: number, sessions: number): number {
  return round(safeDivide(bounced, sessions) * 100, 2);
}

/**
 * Turn sparse aggregation rows into a dense series with one entry per bucket.
 *
 * Aggregations omit buckets containing no documents. Charted directly, a quiet
 * Sunday would vanish and every later point would shift one position left,
 * misaligning the current and previous series. Zero-filling against the full
 * bucket list is what keeps the two comparable.
 */
export function densify(
  rows: BucketRow[],
  range: DateRange,
  granularity: Granularity,
  keys: readonly string[],
): { t: string; values: Record<string, number> }[] {
  const byBucket = new Map<number, Record<string, number>>();
  for (const row of rows) {
    byBucket.set(row.t.getTime(), row.values);
  }

  return bucketRange(range.from, range.to, granularity).map((bucket) => {
    const found = byBucket.get(bucket.getTime());
    const values: Record<string, number> = {};
    for (const key of keys) {
      values[key] = round(found?.[key] ?? 0, 2);
    }
    return { t: bucket.toISOString(), values };
  });
}

/**
 * Compact series for a KPI-card sparkline.
 *
 * Downsampled to at most `maxPoints` by averaging within evenly sized windows.
 * A 90-day daily series is 90 numbers; a 40px-wide sparkline can only show a
 * couple of dozen, and shipping the rest is wasted payload on every card.
 */
export function sparkline(
  points: { values: Record<string, number> }[],
  metric: string,
  maxPoints = 24,
): number[] {
  const values = points.map((p) => p.values[metric] ?? 0);
  if (values.length <= maxPoints) return values.map((v) => round(v, 2));

  const windowSize = values.length / maxPoints;
  const out: number[] = [];
  for (let i = 0; i < maxPoints; i++) {
    const start = Math.floor(i * windowSize);
    const end = Math.min(values.length, Math.floor((i + 1) * windowSize));
    let sum = 0;
    for (let j = start; j < end; j++) sum += values[j] ?? 0;
    out.push(round(safeDivide(sum, end - start), 2));
  }
  return out;
}

/** Share-of-total percentages for pie and bar breakdowns. */
export function withShares(
  rows: { key: string; value: number }[],
  labeller: (key: string) => string,
): { key: string; label: string; value: number; sharePct: number }[] {
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  return rows.map((r) => ({
    key: r.key,
    label: labeller(r.key),
    value: round(r.value, 2),
    sharePct: round(safeDivide(r.value, total) * 100, 1),
  }));
}
