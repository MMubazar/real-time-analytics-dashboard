/**
 * Time port.
 *
 * Analytics logic is saturated with "now": default ranges, active-visitor windows,
 * comparison periods. Injecting the clock means those paths can be tested at a
 * fixed instant instead of with sleeps and tolerance windows.
 */
export interface IClock {
  now(): Date;
}

export class SystemClock implements IClock {
  now(): Date {
    return new Date();
  }
}

/** Test double. `advance` moves the fixed instant forward. */
export class FixedClock implements IClock {
  constructor(private current: Date) {}

  now(): Date {
    return new Date(this.current.getTime());
  }

  set(date: Date): void {
    this.current = date;
  }

  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}
