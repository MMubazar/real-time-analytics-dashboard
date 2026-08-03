import { Granularity } from '@analytics/shared';
import { Types, type PipelineStage } from 'mongoose';
import { ValidationError } from '../../../domain/errors/DomainError';
import type { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';

/**
 * Shared aggregation building blocks.
 *
 * Every analytics pipeline in this codebase starts from `matchStage` and buckets
 * with `dateTruncExpr`. Centralising both means the tenant predicate cannot be
 * omitted from a new query, and every collection buckets time identically — a
 * chart comparing revenue against sessions would otherwise be comparing
 * differently-aligned buckets.
 */

export function toObjectId(id: string, field = 'id'): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new ValidationError(`'${id}' is not a valid id`, [
      { path: field, message: 'must be a 24-character hex id' },
    ]);
  }
  return new Types.ObjectId(id);
}

/** MongoDB `$dateTrunc` units, keyed by our granularity enum. */
const TRUNC_UNIT: Record<Granularity, 'hour' | 'day' | 'week' | 'month'> = {
  [Granularity.HOUR]: 'hour',
  [Granularity.DAY]: 'day',
  [Granularity.WEEK]: 'week',
  [Granularity.MONTH]: 'month',
};

/**
 * Bucketing expression.
 *
 * `$dateTrunc` is used rather than `$dateToString` formatting or
 * `{ $year, $month, $day }` composite keys for three reasons: it returns a real
 * Date so the client needs no parsing, it handles month lengths and week
 * boundaries correctly, and it groups on a single value so the `$group` stage
 * stays index-friendly.
 *
 * No `timezone` is passed, so truncation happens in UTC. That matches
 * `truncateUtc` in the shared package, which is what the zero-fill step uses to
 * generate expected bucket timestamps. Passing a timezone here without changing
 * that helper would silently misalign every series.
 */
export function dateTruncExpr(timeField: string, granularity: Granularity) {
  return {
    $dateTrunc: {
      date: `$${timeField}`,
      unit: TRUNC_UNIT[granularity],
      startOfWeek: 'sunday',
    },
  };
}

export interface MatchOptions {
  /** Name of the date field on this collection (`ts`, `createdAt`, `startedAt`). */
  timeField: string;
  /** Restrict to a different window than the query's own (used by `$facet`). */
  range?: { from: Date; to: Date };
  /** Extra predicates merged in, e.g. an order-status filter. */
  extra?: Record<string, unknown>;
}

/**
 * The `$match` every pipeline opens with.
 *
 * Field order matters for readability, not for the planner — but the *presence*
 * of `organizationId` is a correctness requirement, and building it here is what
 * guarantees no pipeline forgets it. A missing tenant predicate would not error;
 * it would quietly return the sum of every customer's data.
 */
export function matchFilter(
  query: AnalyticsQuery,
  options: MatchOptions,
): Record<string, unknown> {
  const range = options.range ?? query.range;

  const filter: Record<string, unknown> = {
    organizationId: toObjectId(query.organizationId, 'organizationId'),
    [options.timeField]: { $gte: range.from, $lte: range.to },
  };

  if (query.region) filter['region'] = query.region;
  if (query.country) filter['country'] = query.country;
  if (query.device) filter['device'] = query.device;

  return { ...filter, ...options.extra };
}

export function matchStage(
  query: AnalyticsQuery,
  options: MatchOptions,
): PipelineStage.Match {
  return { $match: matchFilter(query, options) };
}

/**
 * `bounced` as a pipeline expression.
 *
 * Must stay identical to `VisitorSession.bounced`. A unit test asserts the two
 * agree on the same inputs, because a definition that drifts between the write
 * model and the read model produces a bounce rate nobody can reconcile.
 */
export const BOUNCED_EXPR = {
  $cond: [{ $and: [{ $lte: ['$pageViews', 1] }, { $eq: ['$converted', false] }] }, 1, 0],
};

/**
 * Normalizes MongoDB's `$dayOfWeek` (1 = Sunday … 7 = Saturday) to JavaScript's
 * `Date#getUTCDay` convention (0 = Sunday), so the heatmap's row labels on the
 * client line up with the data without an off-by-one correction at render time.
 */
export const DOW_EXPR = { $subtract: [{ $dayOfWeek: '$startedAt' }, 1] };

/** Sort direction as MongoDB expects it. */
export function sortDirection(dir: 'asc' | 'desc'): 1 | -1 {
  return dir === 'asc' ? 1 : -1;
}

/**
 * Escapes a user-supplied string for safe use inside `$regex`.
 *
 * Without this, a search for `a.*b` becomes a wildcard scan and input like
 * `(a+)+$` is a catastrophic-backtracking denial of service against the server's
 * regex engine.
 */
export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * `allowDiskUse` is deliberately NOT enabled on these pipelines.
 *
 * Every aggregation here is bounded by an indexed tenant + time range and groups
 * into at most a few hundred buckets, so it should never approach the 100MB
 * in-memory limit. Enabling disk use would mask a missing index by turning a fast
 * query into a slow one that still returns, instead of failing loudly in
 * development where it can be fixed.
 */
export const AGGREGATE_OPTIONS = { allowDiskUse: false } as const;
