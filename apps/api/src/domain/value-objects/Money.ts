import { ValidationError } from '../errors/DomainError';

/**
 * Money held as an integer number of minor units (cents).
 *
 * Floating-point currency is the classic analytics bug: summing 0.1 + 0.2 across
 * a million orders drifts visibly, and a dashboard that disagrees with the
 * finance report is worthless. All arithmetic happens in integers here, and the
 * conversion to a decimal happens once, at the edge.
 */
export class Money {
  private constructor(
    readonly cents: number,
    readonly currency: string,
  ) {}

  static fromCents(cents: number, currency = 'USD'): Money {
    if (!Number.isInteger(cents)) {
      throw new ValidationError('Money.fromCents requires an integer', [
        { path: 'cents', message: 'must be an integer number of minor units' },
      ]);
    }
    return new Money(cents, currency.toUpperCase());
  }

  /**
   * Rounds to the nearest cent.
   *
   * This is a lossy boundary and the only one in the class. A decimal literal like
   * `1.005` is already stored as 1.00499999999999989 before it arrives, so it
   * rounds to 100 cents and no rounding mode can change that — the precision was
   * lost by the caller. Prefer `fromCents` wherever an integer is available; the
   * repositories and aggregation pipelines use it exclusively for this reason.
   */
  static fromDecimal(amount: number, currency = 'USD'): Money {
    if (!Number.isFinite(amount)) {
      throw new ValidationError('Money.fromDecimal requires a finite number', [
        { path: 'amount', message: 'must be a finite number' },
      ]);
    }
    return new Money(Math.round(amount * 100), currency.toUpperCase());
  }

  static zero(currency = 'USD'): Money {
    return new Money(0, currency.toUpperCase());
  }

  get amount(): number {
    return this.cents / 100;
  }

  private assertSameCurrency(other: Money): void {
    if (other.currency !== this.currency) {
      throw new ValidationError(`Cannot combine ${this.currency} with ${other.currency}`);
    }
  }

  plus(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.cents + other.cents, this.currency);
  }

  minus(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.cents - other.cents, this.currency);
  }

  times(factor: number): Money {
    return new Money(Math.round(this.cents * factor), this.currency);
  }

  /** Integer division, so an average never reintroduces float drift. */
  dividedBy(divisor: number): Money {
    if (divisor === 0) return Money.zero(this.currency);
    return new Money(Math.round(this.cents / divisor), this.currency);
  }

  isZero(): boolean {
    return this.cents === 0;
  }

  equals(other: Money): boolean {
    return this.cents === other.cents && this.currency === other.currency;
  }

  toString(): string {
    return `${this.amount.toFixed(2)} ${this.currency}`;
  }

  toJSON(): number {
    return this.amount;
  }
}
