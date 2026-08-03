import { MetricKey, Region, EventType } from './enums';
import type { MetricValue } from './types';

/** API version prefix. Bumping this is the only place a v2 needs to be declared. */
export const API_PREFIX = '/api/v1';

/**
 * Presentation metadata for each KPI, kept next to the enum so a new metric
 * cannot be added without deciding how it formats and which direction is good.
 */
export const METRIC_META: Record<
  MetricKey,
  Pick<MetricValue, 'label' | 'format' | 'higherIsBetter'>
> = {
  [MetricKey.REVENUE]: { label: 'Revenue', format: 'currency', higherIsBetter: true },
  [MetricKey.ORDERS]: { label: 'Orders', format: 'number', higherIsBetter: true },
  [MetricKey.USERS]: { label: 'New Users', format: 'number', higherIsBetter: true },
  [MetricKey.SESSIONS]: { label: 'Sessions', format: 'number', higherIsBetter: true },
  [MetricKey.PAGEVIEWS]: { label: 'Pageviews', format: 'number', higherIsBetter: true },
  [MetricKey.CONVERSION_RATE]: {
    label: 'Conversion Rate',
    format: 'percent',
    higherIsBetter: true,
  },
  [MetricKey.AVG_ORDER_VALUE]: {
    label: 'Avg Order Value',
    format: 'currency',
    higherIsBetter: true,
  },
  // The only inverted metric: a rising bounce rate is bad news.
  [MetricKey.BOUNCE_RATE]: {
    label: 'Bounce Rate',
    format: 'percent',
    higherIsBetter: false,
  },
};

export const REGION_LABELS: Record<Region, string> = {
  [Region.NORTH_AMERICA]: 'North America',
  [Region.SOUTH_AMERICA]: 'South America',
  [Region.EUROPE]: 'Europe',
  [Region.MIDDLE_EAST]: 'Middle East',
  [Region.ASIA_PACIFIC]: 'Asia Pacific',
  [Region.AFRICA]: 'Africa',
};

export const EVENT_LABELS: Record<EventType, string> = {
  [EventType.PAGEVIEW]: 'Page View',
  [EventType.CLICK]: 'Click',
  [EventType.SIGNUP]: 'Sign Up',
  [EventType.ADD_TO_CART]: 'Add to Cart',
  [EventType.CHECKOUT_START]: 'Checkout Started',
  [EventType.PURCHASE]: 'Purchase',
};

/** Countries the seeder draws from, grouped by region. */
export const COUNTRIES_BY_REGION: Record<Region, readonly string[]> = {
  [Region.NORTH_AMERICA]: ['US', 'CA', 'MX'],
  [Region.SOUTH_AMERICA]: ['BR', 'AR', 'CL', 'CO'],
  [Region.EUROPE]: ['GB', 'DE', 'FR', 'ES', 'NL', 'SE', 'PL'],
  [Region.MIDDLE_EAST]: ['AE', 'SA', 'TR', 'IL'],
  [Region.ASIA_PACIFIC]: ['JP', 'IN', 'AU', 'SG', 'KR', 'ID'],
  [Region.AFRICA]: ['ZA', 'NG', 'EG', 'KE'],
};

export const COUNTRY_NAMES: Record<string, string> = {
  US: 'United States',
  CA: 'Canada',
  MX: 'Mexico',
  BR: 'Brazil',
  AR: 'Argentina',
  CL: 'Chile',
  CO: 'Colombia',
  GB: 'United Kingdom',
  DE: 'Germany',
  FR: 'France',
  ES: 'Spain',
  NL: 'Netherlands',
  SE: 'Sweden',
  PL: 'Poland',
  AE: 'United Arab Emirates',
  SA: 'Saudi Arabia',
  TR: 'Türkiye',
  IL: 'Israel',
  JP: 'Japan',
  IN: 'India',
  AU: 'Australia',
  SG: 'Singapore',
  KR: 'South Korea',
  ID: 'Indonesia',
  ZA: 'South Africa',
  NG: 'Nigeria',
  EG: 'Egypt',
  KE: 'Kenya',
};

/** Which region a country code belongs to. Derived, so the two never disagree. */
export const REGION_BY_COUNTRY: Record<string, Region> = Object.entries(
  COUNTRIES_BY_REGION,
).reduce<Record<string, Region>>((acc, [region, countries]) => {
  for (const code of countries) acc[code] = region as Region;
  return acc;
}, {});

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 200;

/** A session with no activity for this long is no longer an "active visitor". */
export const ACTIVE_VISITOR_WINDOW_SEC = 300;

/** Ring-buffer size for the live activity feed held in client state. */
export const ACTIVITY_FEED_LIMIT = 100;
export const NOTIFICATION_LIMIT = 50;
