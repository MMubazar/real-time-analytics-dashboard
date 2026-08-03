import type { Granularity } from '@analytics/shared';
import type { AnalyticsFilter, DeviceType, Region } from '@analytics/shared';
import type { DateRange } from './DateRange';

export interface AnalyticsQueryProps {
  organizationId: string;
  range: DateRange;
  granularity: Granularity;
  region?: Region;
  country?: string;
  device?: DeviceType;
  compare: boolean;
}

/**
 * A fully resolved analytics query: tenant decided, range validated, dimensions
 * normalized.
 *
 * This is the single object every analytics use case and repository method takes.
 * Two consequences matter:
 *
 *  1. Tenant scoping cannot be forgotten. There is no way to build a query
 *     without an `organizationId`, so no repository method can accidentally read
 *     across tenants.
 *  2. `cacheKeyPart()` lives here, next to the fields it hashes, so adding a new
 *     filter dimension without extending the cache key is a visible omission
 *     rather than a silent cache-collision bug that serves one tenant's numbers
 *     to another.
 */
export class AnalyticsQuery {
  readonly organizationId: string;
  readonly range: DateRange;
  readonly granularity: Granularity;
  readonly region?: Region;
  readonly country?: string;
  readonly device?: DeviceType;
  readonly compare: boolean;

  constructor(props: AnalyticsQueryProps) {
    this.organizationId = props.organizationId;
    this.range = props.range;
    this.granularity = props.granularity;
    if (props.region) this.region = props.region;
    if (props.country) this.country = props.country;
    if (props.device) this.device = props.device;
    this.compare = props.compare;
  }

  /** The same query aimed at the preceding period, with comparison switched off. */
  forPreviousPeriod(): AnalyticsQuery {
    return new AnalyticsQuery({
      ...this.props(),
      range: this.range.previous(),
      compare: false,
    });
  }

  /** The same query at a different bucket size. Used for KPI sparklines. */
  withGranularity(granularity: Granularity): AnalyticsQuery {
    return new AnalyticsQuery({ ...this.props(), granularity });
  }

  private props(): AnalyticsQueryProps {
    const out: AnalyticsQueryProps = {
      organizationId: this.organizationId,
      range: this.range,
      granularity: this.granularity,
      compare: this.compare,
    };
    if (this.region) out.region = this.region;
    if (this.country) out.country = this.country;
    if (this.device) out.device = this.device;
    return out;
  }

  /**
   * Deterministic, order-independent fragment for the Redis key. Absent
   * dimensions are omitted rather than rendered as "undefined", so
   * `?device=` and no device at all share one cache slot.
   */
  cacheKeyPart(): string {
    const parts = [
      `org=${this.organizationId}`,
      `range=${this.range.toKey()}`,
      `g=${this.granularity}`,
    ];
    if (this.region) parts.push(`region=${this.region}`);
    if (this.country) parts.push(`country=${this.country}`);
    if (this.device) parts.push(`device=${this.device}`);
    if (this.compare) parts.push('cmp=1');
    return parts.join('|');
  }

  /** Wire representation echoed back to the client so it can confirm what ran. */
  toFilter(): AnalyticsFilter {
    const filter: AnalyticsFilter = {
      from: this.range.from.toISOString(),
      to: this.range.to.toISOString(),
      granularity: this.granularity,
      organizationId: this.organizationId,
      compare: this.compare,
    };
    if (this.region) filter.region = this.region;
    if (this.country) filter.country = this.country;
    if (this.device) filter.device = this.device;
    return filter;
  }
}
