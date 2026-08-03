import type { Granularity } from '@analytics/shared';
import { previousPeriod, rangeDays, suggestGranularity } from '@analytics/shared';
import { ValidationError } from '../errors/DomainError';

/**
 * A validated, immutable half-open-feeling window used by every analytics query.
 *
 * Constructing one is the only way to get a range into a use case, so the
 * "from <= to" and maximum-span invariants are checked exactly once and cannot be
 * bypassed by a caller that forgot to validate.
 */
export class DateRange {
  /** Guards against a range that would produce an unbounded index scan. */
  static readonly MAX_DAYS = 366;

  private constructor(
    readonly from: Date,
    readonly to: Date,
  ) {}

  static create(from: Date | string, to: Date | string): DateRange {
    const start = from instanceof Date ? new Date(from.getTime()) : new Date(from);
    const end = to instanceof Date ? new Date(to.getTime()) : new Date(to);

    if (Number.isNaN(start.getTime())) {
      throw new ValidationError('`from` is not a valid date', [
        { path: 'from', message: 'invalid date' },
      ]);
    }
    if (Number.isNaN(end.getTime())) {
      throw new ValidationError('`to` is not a valid date', [
        { path: 'to', message: 'invalid date' },
      ]);
    }
    if (start.getTime() > end.getTime()) {
      throw new ValidationError('`from` must be on or before `to`', [
        { path: 'from', message: 'must be on or before `to`' },
      ]);
    }
    if (rangeDays(start, end) > DateRange.MAX_DAYS) {
      throw new ValidationError(`range may not exceed ${DateRange.MAX_DAYS} days`, [
        { path: 'to', message: `range may not exceed ${DateRange.MAX_DAYS} days` },
      ]);
    }
    return new DateRange(start, end);
  }

  /** The last `days` days, ending now. */
  static lastDays(days: number): DateRange {
    const to = new Date();
    const from = new Date(to.getTime() - days * 86_400_000);
    return DateRange.create(from, to);
  }

  get days(): number {
    return rangeDays(this.from, this.to);
  }

  /** Length in milliseconds. */
  get spanMs(): number {
    return this.to.getTime() - this.from.getTime();
  }

  /**
   * The equal-length window immediately before this one. Used for every
   * period-over-period comparison, so "previous period" means one thing only.
   */
  previous(): DateRange {
    const { from, to } = previousPeriod(this.from, this.to);
    return new DateRange(from, to);
  }

  /** A bucket size that yields a readable number of chart points. */
  suggestedGranularity(): Granularity {
    return suggestGranularity(this.from, this.to);
  }

  contains(date: Date): boolean {
    const t = date.getTime();
    return t >= this.from.getTime() && t <= this.to.getTime();
  }

  /** Stable representation used inside cache keys. */
  toKey(): string {
    return `${this.from.toISOString()}_${this.to.toISOString()}`;
  }

  toJSON(): { from: string; to: string } {
    return { from: this.from.toISOString(), to: this.to.toISOString() };
  }
}
