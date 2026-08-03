import { z } from 'zod';
import {
  DeviceType,
  EventType,
  Granularity,
  MetricKey,
  OrderStatus,
  Region,
  UserRole,
  METRIC_KEYS,
} from './enums';

/**
 * Zod is the single source of truth for every request boundary. The API validates
 * with these schemas and the web client reuses them for its forms, so a rule
 * cannot be tightened on one side and forgotten on the other.
 *
 * `z.enum(ConstObject)` is used throughout rather than `z.enum([...values])`
 * because it preserves the literal union type, so a parsed `region` is typed
 * `Region` and not `string`.
 */

const trimmed = (max: number) => z.string().trim().min(1).max(max);

/** Mongo ObjectId as it appears on the wire. */
export const objectIdSchema = z
  .string()
  .regex(/^[a-f\d]{24}$/i, 'must be a 24-character hex id');

/** Accepts an ISO 8601 datetime or a `YYYY-MM-DD` date and yields a Date. */
export const isoDateSchema = z.coerce.date();

/**
 * Query-string booleans.
 *
 * `z.coerce.boolean()` is NOT usable here: it applies JS `Boolean()`, so the
 * string `"false"` becomes `true` and `?compare=false` would silently keep
 * comparisons switched on. This parses the text instead.
 */
const queryBoolean = (defaultValue: boolean) =>
  z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0', ''])])
    .default(defaultValue)
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true' || v === '1'));

/** ISO 3166-1 alpha-2 country code, normalized to uppercase. */
const countryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'must be a 2-letter ISO country code');

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const emailSchema = z.email().max(254).trim().toLowerCase();

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(8, 'password must be at least 8 characters').max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const registerSchema = z.object({
  name: trimmed(120),
  email: emailSchema,
  password: z
    .string()
    .min(8, 'password must be at least 8 characters')
    .max(128)
    .regex(/[a-z]/, 'password needs a lowercase letter')
    .regex(/[A-Z]/, 'password needs an uppercase letter')
    .regex(/\d/, 'password needs a digit'),
  /** Creating a new organization. Omit to join the default one. */
  organizationName: trimmed(120).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(20, 'malformed refresh token'),
});
export type RefreshInput = z.infer<typeof refreshSchema>;

/** Admin-only user provisioning. */
export const createUserSchema = registerSchema
  .omit({ organizationName: true })
  .extend({ role: z.enum(UserRole) });
export type CreateUserInput = z.infer<typeof createUserSchema>;

// ---------------------------------------------------------------------------
// Analytics filters
// ---------------------------------------------------------------------------

/**
 * Every analytics endpoint accepts this same filter object, so the cache-key
 * builder, the Swagger docs, and the client filter bar all agree on what a
 * "query" is.
 *
 * `organizationId` is accepted but only honoured for admins; `resolveFilter`
 * on the server pins every other role to their own tenant.
 */
export const analyticsFilterSchema = z
  .object({
    from: isoDateSchema,
    to: isoDateSchema,
    granularity: z.enum(Granularity).default(Granularity.DAY),
    organizationId: objectIdSchema.optional(),
    region: z.enum(Region).optional(),
    country: countryCodeSchema.optional(),
    device: z.enum(DeviceType).optional(),
    /** Compare against the immediately preceding period of equal length. */
    compare: queryBoolean(true),
  })
  .refine((v) => v.from <= v.to, {
    message: '`from` must be on or before `to`',
    path: ['from'],
  })
  .refine((v) => v.to.getTime() - v.from.getTime() <= 366 * 86_400_000, {
    message: 'range may not exceed 366 days',
    path: ['to'],
  });
export type AnalyticsFilterInput = z.infer<typeof analyticsFilterSchema>;

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  sortBy: z.string().trim().max(40).optional(),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
});
export type PaginationInput = z.infer<typeof paginationSchema>;

export const ordersQuerySchema = z.object({
  status: z.enum(OrderStatus).optional(),
  /** Free-text match against order number or customer email. */
  search: z.string().trim().max(120).optional(),
});
export type OrdersQueryInput = z.infer<typeof ordersQuerySchema>;

export const topProductsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  metric: z.enum(['revenue', 'units']).default('revenue'),
});
export type TopProductsQueryInput = z.infer<typeof topProductsQuerySchema>;

/**
 * `?metrics=revenue,orders`. Unknown keys are dropped rather than rejected so a
 * newer client asking for a metric this deployment lacks degrades instead of 400ing.
 */
export const timeSeriesQuerySchema = z.object({
  metrics: z
    .string()
    .trim()
    .optional()
    .transform((raw): MetricKey[] => {
      if (!raw) return [MetricKey.REVENUE, MetricKey.ORDERS];
      const picked = raw
        .split(',')
        .map((m) => m.trim())
        .filter((m): m is MetricKey => (METRIC_KEYS as string[]).includes(m));
      return picked.length > 0 ? picked : [MetricKey.REVENUE, MetricKey.ORDERS];
    }),
});
export type TimeSeriesQueryInput = z.infer<typeof timeSeriesQuerySchema>;

export const breakdownQuerySchema = z.object({
  dimension: z
    .enum(['region', 'country', 'device', 'browser', 'referrer', 'category'])
    .default('region'),
  metric: z.enum(MetricKey).default(MetricKey.SESSIONS),
  limit: z.coerce.number().int().min(1).max(25).default(8),
});
export type BreakdownQueryInput = z.infer<typeof breakdownQuerySchema>;

// ---------------------------------------------------------------------------
// Event ingest
// ---------------------------------------------------------------------------

export const ingestEventSchema = z.object({
  type: z.enum(EventType),
  sessionId: trimmed(64),
  userId: objectIdSchema.optional(),
  /** Admin-only override; otherwise taken from the caller's token. */
  organizationId: objectIdSchema.optional(),
  /** Defaults to server receipt time when the client omits it. */
  timestamp: isoDateSchema.optional(),
  country: countryCodeSchema.default('US'),
  region: z.enum(Region).default(Region.NORTH_AMERICA),
  device: z.enum(DeviceType).default(DeviceType.DESKTOP),
  browser: z.string().trim().max(40).default('unknown'),
  path: z.string().trim().max(500).optional(),
  referrer: z.string().trim().max(500).optional(),
  productId: objectIdSchema.optional(),
  revenue: z.number().nonnegative().max(1_000_000).optional(),
  quantity: z.number().int().min(1).max(1000).optional(),
});
export type IngestEventInput = z.infer<typeof ingestEventSchema>;

/** Batch ingest, capped so one request cannot monopolise the write path. */
export const ingestBatchSchema = z.object({
  events: z.array(ingestEventSchema).min(1).max(500),
});
export type IngestBatchInput = z.infer<typeof ingestBatchSchema>;

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export const exportQuerySchema = z.object({
  format: z.enum(['csv', 'pdf']).default('csv'),
  resource: z.enum(['orders', 'products', 'sessions', 'timeseries']).default('orders'),
  /** Row ceiling for a server-side export. */
  limit: z.coerce.number().int().min(1).max(50_000).default(10_000),
});
export type ExportQueryInput = z.infer<typeof exportQuerySchema>;
