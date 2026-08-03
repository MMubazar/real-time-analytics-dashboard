import {
  COUNTRIES_BY_REGION,
  DEVICE_TYPES,
  EventType,
  OrderStatus,
  REGIONS,
} from '@analytics/shared';
import type { DeviceType, Region } from '@analytics/shared';

/**
 * Synthetic-traffic generator shared by the seeder and the live simulator.
 *
 * The point of shaping the data rather than sampling uniformly is that a dashboard
 * over uniform noise is unreadable: every chart is a flat line, the heatmap is a
 * solid block, and no filter combination looks different from any other. Real
 * analytics data has structure, so this reproduces the parts that matter —
 * weekday/weekend split, an hour-of-day curve, regional weighting, and a device mix
 * that converts at different rates.
 */

/**
 * Small deterministic PRNG (mulberry32).
 *
 * Seeded rather than `Math.random` so a given seed always produces the same
 * database. That makes bug reports reproducible and lets tests assert on exact
 * aggregate values instead of ranges.
 */
export class Rng {
  private state: number;

  constructor(seed = 0x2f6e2b1) {
    this.state = seed >>> 0;
  }

  /** Uniform in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  }

  /** Integer in [min, max], inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  float(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  bool(probability = 0.5): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    // Non-empty is a caller invariant; every call site passes a literal array.
    return items[Math.floor(this.next() * items.length)] as T;
  }

  /** Weighted pick. Weights need not sum to 1. */
  weighted<T>(entries: readonly (readonly [T, number])[]): T {
    const total = entries.reduce((sum, [, w]) => sum + w, 0);
    let roll = this.next() * total;
    for (const [value, weight] of entries) {
      roll -= weight;
      if (roll <= 0) return value;
    }
    return entries[entries.length - 1]![0];
  }

  /**
   * Gaussian-ish value via the mean of three uniforms, clamped to [min, max].
   *
   * Used for order values and session durations, which cluster around a typical
   * value with a long tail. A uniform distribution would make a $12 order exactly
   * as common as a $480 one and flatten the revenue histogram.
   */
  clustered(min: number, max: number, skew = 1): number {
    const raw = (this.next() + this.next() + this.next()) / 3;
    return min + Math.pow(raw, skew) * (max - min);
  }
}

/**
 * Relative traffic weight by hour of day (UTC), 0–23.
 *
 * A double-humped curve: a working-hours peak and a smaller evening one, with a
 * deep overnight trough. This is what makes the heatmap legible — a uniform hour
 * distribution would render as a solid rectangle.
 */
const HOUR_WEIGHTS = [
  0.25, 0.18, 0.14, 0.12, 0.14, 0.22, 0.42, 0.68, 0.92, 1.0, 0.98, 0.94, 0.9, 0.92, 0.95,
  0.93, 0.88, 0.82, 0.78, 0.8, 0.74, 0.62, 0.46, 0.33,
] as const;

/** Weekends are quieter but convert slightly better. */
const DOW_WEIGHTS = [0.72, 1.0, 1.04, 1.02, 1.0, 0.95, 0.68] as const;

/** Regional traffic share. Deliberately uneven so region filters look different. */
const REGION_WEIGHTS: readonly (readonly [Region, number])[] = [
  ['north_america', 38],
  ['europe', 27],
  ['asia_pacific', 21],
  ['south_america', 7],
  ['middle_east', 4],
  ['africa', 3],
];

const DEVICE_WEIGHTS: readonly (readonly [DeviceType, number])[] = [
  ['mobile', 54],
  ['desktop', 38],
  ['tablet', 8],
];

/** Mobile browses more but converts less — a genuine, visible pattern. */
const DEVICE_CONVERSION: Record<DeviceType, number> = {
  desktop: 0.038,
  mobile: 0.019,
  tablet: 0.026,
};

const BROWSERS: readonly (readonly [string, number])[] = [
  ['Chrome', 58],
  ['Safari', 20],
  ['Edge', 9],
  ['Firefox', 7],
  ['Samsung Internet', 4],
  ['Opera', 2],
];

const REFERRERS: readonly (readonly [string, number])[] = [
  ['direct', 34],
  ['google.com', 26],
  ['bing.com', 6],
  ['facebook.com', 9],
  ['instagram.com', 8],
  ['linkedin.com', 7],
  ['x.com', 6],
  ['reddit.com', 4],
];

const PATHS: readonly string[] = [
  '/',
  '/pricing',
  '/products',
  '/products/featured',
  '/blog',
  '/blog/analytics-guide',
  '/docs',
  '/about',
  '/contact',
  '/checkout',
];

export const PRODUCT_CATALOG: readonly {
  name: string;
  category: string;
  priceCents: number;
}[] = [
  { name: 'Aurora Wireless Headphones', category: 'Audio', priceCents: 19_900 },
  { name: 'Nimbus Bluetooth Speaker', category: 'Audio', priceCents: 8_900 },
  { name: 'Echo Studio Microphone', category: 'Audio', priceCents: 12_400 },
  { name: 'Vertex 4K Monitor', category: 'Displays', priceCents: 44_900 },
  { name: 'Vertex Ultrawide 34"', category: 'Displays', priceCents: 69_900 },
  { name: 'Lumen Portable Display', category: 'Displays', priceCents: 27_500 },
  { name: 'Meridian Mechanical Keyboard', category: 'Peripherals', priceCents: 15_900 },
  { name: 'Glide Ergonomic Mouse', category: 'Peripherals', priceCents: 7_400 },
  { name: 'Anchor USB-C Hub', category: 'Peripherals', priceCents: 5_900 },
  { name: 'Pulse Fitness Tracker', category: 'Wearables', priceCents: 13_900 },
  { name: 'Orbit Smartwatch', category: 'Wearables', priceCents: 32_900 },
  { name: 'Strata Laptop Stand', category: 'Accessories', priceCents: 4_900 },
  { name: 'Cascade Desk Lamp', category: 'Accessories', priceCents: 6_200 },
  { name: 'Beacon Webcam Pro', category: 'Accessories', priceCents: 11_900 },
  { name: 'Terrace Cable Organizer', category: 'Accessories', priceCents: 1_900 },
];

/** Realistic-looking visitor identity. */
export interface Visitor {
  region: Region;
  country: string;
  device: DeviceType;
  browser: string;
  referrer: string;
}

export function makeVisitor(rng: Rng): Visitor {
  const region = rng.weighted(REGION_WEIGHTS);
  const countries = COUNTRIES_BY_REGION[region];

  return {
    region,
    // Weighted toward the first country listed, which is the region's largest
    // market, so country breakdowns have a clear leader rather than a flat spread.
    country: rng.bool(0.45) ? (countries[0] as string) : rng.pick(countries),
    device: rng.weighted(DEVICE_WEIGHTS),
    browser: rng.weighted(BROWSERS),
    referrer: rng.weighted(REFERRERS),
  };
}

/**
 * Relative traffic intensity at an instant: hour curve × day-of-week × a slow
 * upward growth trend across the seeded window.
 */
export function intensityAt(date: Date, dayIndex: number, totalDays: number): number {
  const hour = HOUR_WEIGHTS[date.getUTCHours()] ?? 0.5;
  const dow = DOW_WEIGHTS[date.getUTCDay()] ?? 1;
  // ~35% growth from the start of the window to the end, so the "vs previous
  // period" comparison is positive and the trend lines slope.
  const growth = 0.82 + 0.35 * (dayIndex / Math.max(1, totalDays - 1));
  return hour * dow * growth;
}

export function conversionProbability(device: DeviceType, rng: Rng): boolean {
  // ±25% jitter so no two days have an identical conversion rate.
  return rng.bool(DEVICE_CONVERSION[device] * rng.float(0.75, 1.25));
}

export function pickPath(rng: Rng): string {
  return rng.pick(PATHS);
}

export function pickSessionDuration(rng: Rng, converted: boolean): number {
  // Converting sessions are longer: browsing, cart, checkout.
  return converted
    ? Math.round(rng.clustered(90, 1_400, 1.4))
    : Math.round(rng.clustered(5, 620, 1.9));
}

export function pickPageViews(rng: Rng, converted: boolean): number {
  if (converted) return rng.int(3, 14);
  // A large share of non-converting sessions are single-page bounces, which is
  // what gives the bounce-rate KPI a realistic value rather than near-zero.
  return rng.bool(0.42) ? 1 : rng.int(2, 7);
}

/** Order status mix. Most complete; a minority refund or cancel. */
export function pickOrderStatus(rng: Rng): OrderStatus {
  return rng.weighted([
    [OrderStatus.DELIVERED, 58],
    [OrderStatus.SHIPPED, 18],
    [OrderStatus.PAID, 13],
    [OrderStatus.PENDING, 4],
    [OrderStatus.REFUNDED, 5],
    [OrderStatus.CANCELLED, 2],
  ]);
}

/** The non-pageview events a session emits, in funnel order. */
export function funnelEventsFor(converted: boolean, rng: Rng): EventType[] {
  const events: EventType[] = [];
  // Not every visitor reaches every stage: this is what gives the funnel chart
  // its taper instead of four equal bars.
  if (converted || rng.bool(0.22)) events.push(EventType.ADD_TO_CART);
  if (converted || rng.bool(0.09)) events.push(EventType.CHECKOUT_START);
  if (converted) events.push(EventType.PURCHASE);
  return events;
}

export const ALL_REGIONS = REGIONS;
export const ALL_DEVICES = DEVICE_TYPES;
