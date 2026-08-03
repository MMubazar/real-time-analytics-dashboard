import type {
  DeviceType,
  ErrorCode,
  EventType,
  Granularity,
  MetricKey,
  NotificationSeverity,
  OrderStatus,
  Region,
  UserRole,
} from './enums';

// ---------------------------------------------------------------------------
// Envelope
// ---------------------------------------------------------------------------

/**
 * Every successful response is wrapped. `meta.cache` and `meta.tookMs` make the
 * Redis layer and query cost visible from the browser devtools, which is how the
 * dashboard's cache badge is driven.
 */
export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta: ResponseMeta;
}

export interface ResponseMeta {
  requestId: string;
  tookMs: number;
  cache: 'HIT' | 'MISS' | 'BYPASS';
  /** Present only on paginated payloads. */
  pagination?: PaginationMeta;
}

export interface ApiError {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    /** Field-level detail, present for VALIDATION_FAILED. */
    details?: FieldError[];
  };
  meta: Pick<ResponseMeta, 'requestId'>;
}

export interface FieldError {
  path: string;
  message: string;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface Paginated<T> {
  items: T[];
  pagination: PaginationMeta;
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  organizationId: string;
  organizationName: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  /** Seconds until `accessToken` expires. */
  expiresIn: number;
}

export interface AuthSession {
  user: AuthenticatedUser;
  tokens: AuthTokens;
}

/**
 * A tenant the caller may query. Admin-only; drives the organization switcher.
 *
 * Deliberately minimal — the switcher needs a label and an id, and this endpoint
 * enumerates every customer on the platform, so it should expose nothing more.
 */
export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  currency: string;
}

/** Decoded access-token claims. */
export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
  org: string;
  iat: number;
  exp: number;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/** Normalized, resolved filter set. Dates are ISO strings on the wire. */
export interface AnalyticsFilter {
  from: string;
  to: string;
  granularity: Granularity;
  organizationId: string;
  region?: Region;
  country?: string;
  device?: DeviceType;
  compare: boolean;
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

/**
 * A single KPI. `previous` and `changePct` are null when comparison is disabled
 * or when the preceding period has no data to compare against.
 */
export interface MetricValue {
  key: MetricKey;
  label: string;
  value: number;
  previous: number | null;
  changePct: number | null;
  /** Formatting hint for the client, so number formatting lives in one place. */
  format: 'currency' | 'number' | 'percent' | 'duration';
  /** Whether an increase should read as good. Bounce rate inverts this. */
  higherIsBetter: boolean;
}

export interface DashboardOverview {
  filter: AnalyticsFilter;
  metrics: MetricValue[];
  /** Compact series for KPI-card sparklines, one per metric key. */
  sparklines: Record<string, number[]>;
  generatedAt: string;
}

export interface TimeSeriesPoint {
  /** Bucket start, ISO 8601. */
  t: string;
  /** One entry per requested metric key. */
  values: Record<string, number>;
}

export interface TimeSeries {
  granularity: Granularity;
  metrics: MetricKey[];
  points: TimeSeriesPoint[];
  /** Same buckets over the preceding period, aligned by index. Empty if compare=false. */
  previousPoints: TimeSeriesPoint[];
}

export interface BreakdownSlice {
  key: string;
  label: string;
  value: number;
  /** Share of the total, 0-100. */
  sharePct: number;
}

export interface Breakdown {
  dimension: 'region' | 'country' | 'device' | 'browser' | 'referrer' | 'category';
  metric: MetricKey;
  total: number;
  slices: BreakdownSlice[];
}

export interface FunnelStage {
  stage: EventType;
  label: string;
  sessions: number;
  /** Share of the stage above this one, 0-100. */
  conversionFromPrevPct: number;
  /** Share of the funnel entry point, 0-100. */
  conversionFromStartPct: number;
  dropOff: number;
}

export interface ConversionFunnel {
  stages: FunnelStage[];
  overallConversionPct: number;
}

/** Day-of-week × hour-of-day density grid. */
export interface HeatmapCell {
  /** 0 = Sunday. */
  dow: number;
  hour: number;
  value: number;
}

export interface Heatmap {
  metric: MetricKey;
  cells: HeatmapCell[];
  max: number;
}

export interface ProductPerformance {
  productId: string;
  name: string;
  sku: string;
  category: string;
  revenue: number;
  units: number;
  orders: number;
  avgPrice: number;
}

export interface OrderRow {
  id: string;
  orderNumber: string;
  customerEmail: string;
  status: OrderStatus;
  total: number;
  itemCount: number;
  country: string;
  region: Region;
  device: DeviceType;
  createdAt: string;
}

export interface SessionRow {
  id: string;
  sessionId: string;
  country: string;
  region: Region;
  device: DeviceType;
  browser: string;
  pageViews: number;
  durationSec: number;
  bounced: boolean;
  converted: boolean;
  startedAt: string;
}

export interface UserGrowthPoint {
  t: string;
  newUsers: number;
  activeUsers: number;
  /** Running total of users acquired up to and including this bucket. */
  cumulative: number;
}

// ---------------------------------------------------------------------------
// Real time
// ---------------------------------------------------------------------------

/** Pushed on `metrics:tick`. Deltas since the last tick, not absolute totals. */
export interface MetricsTick {
  organizationId: string;
  at: string;
  deltas: Partial<Record<MetricKey, number>>;
  /** Sessions currently considered active. */
  activeVisitors: number;
}

export interface ActivityItem {
  id: string;
  organizationId: string;
  type: EventType;
  at: string;
  country: string;
  region: Region;
  device: DeviceType;
  /** Human-readable one-liner, pre-rendered server-side. */
  summary: string;
  revenue?: number;
}

export interface RealtimeNotification {
  id: string;
  organizationId: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  at: string;
  read: boolean;
}

export interface IngestResult {
  accepted: number;
  rejected: number;
}

export interface HealthReport {
  status: 'ok' | 'degraded';
  uptimeSec: number;
  version: string;
  dependencies: {
    mongodb: 'up' | 'down';
    redis: 'up' | 'down';
  };
}
