import { Granularity, suggestGranularity } from '@analytics/shared';
import type { AnalyticsFilterInput, PaginationInput } from '@analytics/shared';
import type { Request } from 'express';
import { UnauthenticatedError } from '../../../domain/errors/DomainError';
import type { User } from '../../../domain/entities/User';
import type { PageRequest } from '../../../domain/repositories/types';
import { AnalyticsQuery } from '../../../domain/value-objects/AnalyticsQuery';
import { DateRange } from '../../../domain/value-objects/DateRange';

/**
 * Turns a validated request into an `AnalyticsQuery`.
 *
 * This is the tenant-isolation choke point. Every analytics controller builds its
 * query here, and `User.resolveOrganizationId` decides the tenant — a non-admin
 * passing `?organizationId=` belonging to someone else is silently pinned back to
 * their own. Doing this per-controller instead would mean one forgotten line
 * becomes a cross-tenant data leak.
 */
export function resolveQuery(req: Request): AnalyticsQuery {
  const user = requireUser(req);
  const filter = req.query as unknown as AnalyticsFilterInput;

  const range = DateRange.create(filter.from, filter.to);

  return new AnalyticsQuery({
    organizationId: user.resolveOrganizationId(filter.organizationId),
    range,
    granularity: resolveGranularity(filter, range),
    ...(filter.region ? { region: filter.region } : {}),
    ...(filter.country ? { country: filter.country } : {}),
    ...(filter.device ? { device: filter.device } : {}),
    compare: filter.compare,
  });
}

/**
 * Honours an explicit granularity, but rejects one that would be unreadable.
 *
 * Hourly buckets over a full year is 8,760 points: slow to aggregate, several
 * hundred kilobytes of JSON, and illegible on a chart. Rather than erroring on what
 * is a reasonable-looking request, it is downgraded to a sensible bucket size for
 * the range — the caller gets a usable chart instead of a 400 or a hung tab.
 */
function resolveGranularity(filter: AnalyticsFilterInput, range: DateRange): Granularity {
  const requested = filter.granularity as Granularity;
  const suggested = suggestGranularity(range.from, range.to);

  const MAX_POINTS = 750;
  if (estimatePoints(range, requested) > MAX_POINTS) {
    return suggested;
  }
  return requested;
}

function estimatePoints(range: DateRange, granularity: Granularity): number {
  const hours = range.spanMs / 3_600_000;
  switch (granularity) {
    case Granularity.HOUR:
      return hours;
    case Granularity.DAY:
      return hours / 24;
    case Granularity.WEEK:
      return hours / (24 * 7);
    case Granularity.MONTH:
      return hours / (24 * 30);
  }
}

/** Pagination in the shape repositories expect. */
export function resolvePage(req: Request): PageRequest {
  const query = req.query as unknown as PaginationInput;
  const page: PageRequest = {
    page: query.page,
    pageSize: query.pageSize,
    sortDir: query.sortDir,
  };
  if (query.sortBy) page.sortBy = query.sortBy;
  return page;
}

/**
 * Asserts authentication.
 *
 * Throws rather than returning a nullable user, so a controller cannot silently
 * proceed with an anonymous request. Reaching this without a user means a route was
 * wired without `authenticate`, which is a programming error worth surfacing.
 */
export function requireUser(req: Request): User {
  if (!req.user) {
    throw new UnauthenticatedError('Authentication required');
  }
  return req.user;
}
