/**
 * Closed vocabularies used on both sides of the wire.
 *
 * These are `as const` objects rather than TS `enum`s so the emitted JS is a
 * plain object literal. That keeps them usable from the Next.js client bundle
 * without `isolatedModules` friction and lets us derive both the union type and
 * a runtime array of values from a single declaration.
 */

export const UserRole = {
  ADMIN: 'admin',
  MANAGER: 'manager',
  VIEWER: 'viewer',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];
export const USER_ROLES = Object.values(UserRole);

/**
 * Ordered from least to most privileged. `authorize` middleware compares rank,
 * so adding a role between two existing ones only requires editing this map.
 */
export const ROLE_RANK: Record<UserRole, number> = {
  [UserRole.VIEWER]: 0,
  [UserRole.MANAGER]: 1,
  [UserRole.ADMIN]: 2,
};

export const EventType = {
  PAGEVIEW: 'pageview',
  CLICK: 'click',
  SIGNUP: 'signup',
  ADD_TO_CART: 'add_to_cart',
  CHECKOUT_START: 'checkout_start',
  PURCHASE: 'purchase',
} as const;
export type EventType = (typeof EventType)[keyof typeof EventType];
export const EVENT_TYPES = Object.values(EventType);

/** The conversion funnel, in order. Index is the stage number. */
export const FUNNEL_STAGES: readonly EventType[] = [
  EventType.PAGEVIEW,
  EventType.ADD_TO_CART,
  EventType.CHECKOUT_START,
  EventType.PURCHASE,
];

export const OrderStatus = {
  PENDING: 'pending',
  PAID: 'paid',
  SHIPPED: 'shipped',
  DELIVERED: 'delivered',
  REFUNDED: 'refunded',
  CANCELLED: 'cancelled',
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];
export const ORDER_STATUSES = Object.values(OrderStatus);

/** Statuses that count toward revenue. Refunds and cancellations do not. */
export const REVENUE_STATUSES: readonly OrderStatus[] = [
  OrderStatus.PAID,
  OrderStatus.SHIPPED,
  OrderStatus.DELIVERED,
];

export const DeviceType = {
  DESKTOP: 'desktop',
  MOBILE: 'mobile',
  TABLET: 'tablet',
} as const;
export type DeviceType = (typeof DeviceType)[keyof typeof DeviceType];
export const DEVICE_TYPES = Object.values(DeviceType);

export const Region = {
  NORTH_AMERICA: 'north_america',
  SOUTH_AMERICA: 'south_america',
  EUROPE: 'europe',
  MIDDLE_EAST: 'middle_east',
  ASIA_PACIFIC: 'asia_pacific',
  AFRICA: 'africa',
} as const;
export type Region = (typeof Region)[keyof typeof Region];
export const REGIONS = Object.values(Region);

/** Bucket size for time-series aggregation. Maps directly onto `$dateTrunc`. */
export const Granularity = {
  HOUR: 'hour',
  DAY: 'day',
  WEEK: 'week',
  MONTH: 'month',
} as const;
export type Granularity = (typeof Granularity)[keyof typeof Granularity];
export const GRANULARITIES = Object.values(Granularity);

export const MetricKey = {
  REVENUE: 'revenue',
  ORDERS: 'orders',
  USERS: 'users',
  SESSIONS: 'sessions',
  PAGEVIEWS: 'pageviews',
  CONVERSION_RATE: 'conversionRate',
  AVG_ORDER_VALUE: 'avgOrderValue',
  BOUNCE_RATE: 'bounceRate',
} as const;
export type MetricKey = (typeof MetricKey)[keyof typeof MetricKey];
export const METRIC_KEYS = Object.values(MetricKey);

/** Server-to-client Socket.io channels. */
export const RealtimeEvent = {
  METRICS_TICK: 'metrics:tick',
  ACTIVITY_NEW: 'activity:new',
  NOTIFICATION_NEW: 'notification:new',
  CONNECTED: 'realtime:connected',
} as const;
export type RealtimeEvent = (typeof RealtimeEvent)[keyof typeof RealtimeEvent];

export const NotificationSeverity = {
  INFO: 'info',
  SUCCESS: 'success',
  WARNING: 'warning',
  CRITICAL: 'critical',
} as const;
export type NotificationSeverity =
  (typeof NotificationSeverity)[keyof typeof NotificationSeverity];

export const ExportFormat = {
  CSV: 'csv',
  PDF: 'pdf',
} as const;
export type ExportFormat = (typeof ExportFormat)[keyof typeof ExportFormat];

/** Stable machine-readable error codes. The web client switches on these. */
export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  TOKEN_REUSED: 'TOKEN_REUSED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL: 'INTERNAL',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
