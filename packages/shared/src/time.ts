import { Granularity } from './enums';

/**
 * Date helpers shared by the aggregation layer and the client axis formatter.
 *
 * All of these operate in UTC on purpose. Bucketing must match `$dateTrunc`,
 * which MongoDB evaluates in UTC unless a timezone is supplied, so doing the
 * arithmetic in local time here would silently shift chart labels by the
 * server's offset.
 */

export const MS_PER_SEC = 1_000;
export const MS_PER_MIN = 60 * MS_PER_SEC;
export const MS_PER_HOUR = 60 * MS_PER_MIN;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

/** Inclusive length of a range in whole days, minimum 1. */
export function rangeDays(from: Date, to: Date): number {
  return Math.max(1, Math.ceil((to.getTime() - from.getTime()) / MS_PER_DAY));
}

/**
 * The period immediately preceding `[from, to]`, of identical length, ending one
 * millisecond before `from`. Used for every period-over-period comparison.
 */
export function previousPeriod(from: Date, to: Date): { from: Date; to: Date } {
  const span = to.getTime() - from.getTime();
  const prevTo = new Date(from.getTime() - 1);
  return { from: new Date(prevTo.getTime() - span), to: prevTo };
}

/**
 * Pick a bucket size that yields a readable number of points for the range.
 * A 1-day range at daily granularity is a single bar; a 1-year range at hourly
 * granularity is 8,760 points. This keeps both ends sane.
 */
export function suggestGranularity(from: Date, to: Date): Granularity {
  const days = rangeDays(from, to);
  if (days <= 2) return Granularity.HOUR;
  if (days <= 62) return Granularity.DAY;
  if (days <= 180) return Granularity.WEEK;
  return Granularity.MONTH;
}

/** Truncate to the start of a bucket, in UTC. Mirrors `$dateTrunc`. */
export function truncateUtc(date: Date, granularity: Granularity): Date {
  const d = new Date(date.getTime());
  switch (granularity) {
    case Granularity.HOUR:
      d.setUTCMinutes(0, 0, 0);
      return d;
    case Granularity.DAY:
      d.setUTCHours(0, 0, 0, 0);
      return d;
    case Granularity.WEEK: {
      // MongoDB's `$dateTrunc` with unit "week" starts weeks on Sunday by default.
      d.setUTCHours(0, 0, 0, 0);
      d.setUTCDate(d.getUTCDate() - d.getUTCDay());
      return d;
    }
    case Granularity.MONTH:
      d.setUTCHours(0, 0, 0, 0);
      d.setUTCDate(1);
      return d;
  }
}

/** Advance one bucket. Month arithmetic handles varying month lengths correctly. */
export function addBucket(date: Date, granularity: Granularity, count = 1): Date {
  const d = new Date(date.getTime());
  switch (granularity) {
    case Granularity.HOUR:
      d.setUTCHours(d.getUTCHours() + count);
      return d;
    case Granularity.DAY:
      d.setUTCDate(d.getUTCDate() + count);
      return d;
    case Granularity.WEEK:
      d.setUTCDate(d.getUTCDate() + 7 * count);
      return d;
    case Granularity.MONTH:
      d.setUTCMonth(d.getUTCMonth() + count);
      return d;
  }
}

/**
 * Every bucket start in `[from, to]`, inclusive.
 *
 * Aggregations only return buckets that contain documents, which would make a
 * quiet Sunday vanish from the chart and shift every later point left. Charts
 * must be dense, so the use cases zero-fill against this list.
 */
export function bucketRange(from: Date, to: Date, granularity: Granularity): Date[] {
  const out: Date[] = [];
  let cursor = truncateUtc(from, granularity);
  const end = to.getTime();
  // Hard ceiling: a malformed range should not allocate without bound.
  while (cursor.getTime() <= end && out.length < 10_000) {
    out.push(new Date(cursor.getTime()));
    cursor = addBucket(cursor, granularity);
  }
  return out;
}

/** Percentage change from `previous` to `current`, or null when undefined. */
export function percentChange(current: number, previous: number | null): number | null {
  if (previous === null || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

/** Guarded division: returns 0 instead of NaN/Infinity when the divisor is 0. */
export function safeDivide(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

/** Round to `dp` decimal places without float drift artifacts. */
export function round(value: number, dp = 2): number {
  const f = 10 ** dp;
  return Math.round((value + Number.EPSILON) * f) / f;
}
