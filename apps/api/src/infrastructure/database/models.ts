import {
  DEVICE_TYPES,
  EVENT_TYPES,
  ORDER_STATUSES,
  REGIONS,
  USER_ROLES,
} from '@analytics/shared';
import type {
  DeviceType,
  EventType,
  OrderStatus,
  Region,
  UserRole,
} from '@analytics/shared';
import { Schema, model, type Types } from 'mongoose';

/**
 * Mongoose schemas and indexes.
 *
 * Index design is the single biggest lever on this system's performance, and every
 * compound index here follows the same shape:
 *
 *     { organizationId: 1, <timeField>: -1, ...dimensions }
 *
 * Equality on the tenant first, then a range on time, then the optional filter
 * dimensions. That ordering (the ESR rule — Equality, Sort/range, then the rest)
 * lets MongoDB seek straight to one tenant's slice of one time window instead of
 * scanning the collection and discarding other tenants' documents. Putting the
 * time field first instead would make every query read across all tenants.
 */

// ---------------------------------------------------------------------------
// Organization
// ---------------------------------------------------------------------------

export interface OrganizationDoc {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  currency: string;
  createdAt: Date;
  updatedAt: Date;
}

const organizationSchema = new Schema<OrganizationDoc>(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    currency: { type: String, required: true, default: 'USD', uppercase: true },
  },
  { timestamps: true, collection: 'organizations' },
);

export const OrganizationModel = model<OrganizationDoc>(
  'Organization',
  organizationSchema,
);

// ---------------------------------------------------------------------------
// User
// ---------------------------------------------------------------------------

export interface UserDoc {
  _id: Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  organizationId: Types.ObjectId;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<UserDoc>(
  {
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    // `select: false` keeps the hash out of every incidental read. A query that
    // genuinely needs it has to ask, which makes accidental exposure a visible
    // choice rather than the default.
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, required: true, enum: USER_ROLES, default: 'viewer' },
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
    },
    lastLoginAt: { type: Date },
  },
  { timestamps: true, collection: 'users' },
);

// Sign-up counts per bucket for the growth chart.
userSchema.index({ organizationId: 1, createdAt: -1 });

export const UserModel = model<UserDoc>('User', userSchema);

// ---------------------------------------------------------------------------
// Product
// ---------------------------------------------------------------------------

export interface ProductDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  name: string;
  sku: string;
  category: string;
  priceCents: number;
  currency: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const productSchema = new Schema<ProductDoc>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
    },
    name: { type: String, required: true, trim: true },
    sku: { type: String, required: true, uppercase: true, trim: true },
    category: { type: String, required: true, trim: true },
    priceCents: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, default: 'USD', uppercase: true },
    active: { type: Boolean, required: true, default: true },
  },
  { timestamps: true, collection: 'products' },
);

// SKUs are unique per tenant, not globally: two organizations may both sell "A-1".
productSchema.index({ organizationId: 1, sku: 1 }, { unique: true });
productSchema.index({ organizationId: 1, category: 1 });

export const ProductModel = model<ProductDoc>('Product', productSchema);

// ---------------------------------------------------------------------------
// Analytics event
// ---------------------------------------------------------------------------

export interface EventDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  type: EventType;
  sessionId: string;
  userId?: Types.ObjectId;
  ts: Date;
  country: string;
  region: Region;
  device: DeviceType;
  browser: string;
  path?: string;
  referrer?: string;
  productId?: Types.ObjectId;
  revenue?: number;
  quantity?: number;
}

const eventSchema = new Schema<EventDoc>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
    },
    type: { type: String, required: true, enum: EVENT_TYPES },
    sessionId: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    // Named `ts` rather than `timestamp` to keep the hottest index key short:
    // index key names are stored per entry, and this is the largest collection.
    ts: { type: Date, required: true },
    country: {
      type: String,
      required: true,
      uppercase: true,
      minlength: 2,
      maxlength: 2,
    },
    region: { type: String, required: true, enum: REGIONS },
    device: { type: String, required: true, enum: DEVICE_TYPES },
    browser: { type: String, required: true, default: 'unknown' },
    path: { type: String },
    referrer: { type: String },
    productId: { type: Schema.Types.ObjectId, ref: 'Product' },
    revenue: { type: Number, min: 0 },
    quantity: { type: Number, min: 1 },
  },
  // No `timestamps`: `ts` is the event time, and a separate createdAt would add
  // 8 bytes per document to the largest collection for no analytical value.
  { timestamps: false, collection: 'events' },
);

// The workhorse: every traffic query filters tenant + type and ranges over time.
eventSchema.index({ organizationId: 1, ts: -1, type: 1 });
// Dimension breakdowns and the region/device/country filters.
eventSchema.index({ organizationId: 1, ts: -1, region: 1, device: 1 });
// Funnel stages count DISTINCT sessions, so the group key must be indexed.
eventSchema.index({ organizationId: 1, sessionId: 1, type: 1 });
// The live "active visitors" probe: newest-first within a tenant.
eventSchema.index({ organizationId: 1, ts: -1 });

export const EventModel = model<EventDoc>('Event', eventSchema);

// ---------------------------------------------------------------------------
// Order
// ---------------------------------------------------------------------------

export interface OrderItemDoc {
  productId: Types.ObjectId;
  name: string;
  quantity: number;
  unitPriceCents: number;
}

export interface OrderDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  orderNumber: string;
  userId?: Types.ObjectId;
  customerEmail: string;
  status: OrderStatus;
  items: OrderItemDoc[];
  totalCents: number;
  currency: string;
  country: string;
  region: Region;
  device: DeviceType;
  createdAt: Date;
}

const orderItemSchema = new Schema<OrderItemDoc>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPriceCents: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const orderSchema = new Schema<OrderDoc>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
    },
    orderNumber: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    customerEmail: { type: String, required: true, lowercase: true, trim: true },
    status: { type: String, required: true, enum: ORDER_STATUSES },
    items: { type: [orderItemSchema], required: true },
    // Stored in minor units so no sum ever touches a float.
    totalCents: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, default: 'USD', uppercase: true },
    country: {
      type: String,
      required: true,
      uppercase: true,
      minlength: 2,
      maxlength: 2,
    },
    region: { type: String, required: true, enum: REGIONS },
    device: { type: String, required: true, enum: DEVICE_TYPES },
    createdAt: { type: Date, required: true },
  },
  { timestamps: false, collection: 'orders' },
);

orderSchema.index({ organizationId: 1, orderNumber: 1 }, { unique: true });
// Revenue aggregation always filters by status, so it belongs in the key.
orderSchema.index({ organizationId: 1, createdAt: -1, status: 1 });
orderSchema.index({ organizationId: 1, createdAt: -1, region: 1, device: 1 });
// Product leaderboard unwinds items and groups by product.
orderSchema.index({ organizationId: 1, 'items.productId': 1, createdAt: -1 });
// Order-table search. A text index beats a `$regex` scan on a large collection.
orderSchema.index({ organizationId: 1, customerEmail: 1 });

export const OrderModel = model<OrderDoc>('Order', orderSchema);

// ---------------------------------------------------------------------------
// Visitor session
// ---------------------------------------------------------------------------

export interface SessionDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  sessionId: string;
  userId?: Types.ObjectId;
  startedAt: Date;
  endedAt?: Date;
  durationSec: number;
  pageViews: number;
  country: string;
  region: Region;
  device: DeviceType;
  browser: string;
  converted: boolean;
  referrer?: string;
}

const sessionSchema = new Schema<SessionDoc>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
    },
    sessionId: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date },
    durationSec: { type: Number, required: true, min: 0 },
    pageViews: { type: Number, required: true, min: 0 },
    country: {
      type: String,
      required: true,
      uppercase: true,
      minlength: 2,
      maxlength: 2,
    },
    region: { type: String, required: true, enum: REGIONS },
    device: { type: String, required: true, enum: DEVICE_TYPES },
    browser: { type: String, required: true, default: 'unknown' },
    converted: { type: Boolean, required: true, default: false },
    referrer: { type: String },
    // `bounced` is intentionally NOT stored. It is derived as
    // `pageViews <= 1 && !converted` in both the entity and the pipeline, so the
    // two cannot drift; a stored copy could be written once and never corrected.
  },
  { timestamps: false, collection: 'sessions' },
);

sessionSchema.index({ organizationId: 1, sessionId: 1 }, { unique: true });
sessionSchema.index({ organizationId: 1, startedAt: -1 });
sessionSchema.index({ organizationId: 1, startedAt: -1, region: 1, device: 1 });

export const SessionModel = model<SessionDoc>('VisitorSession', sessionSchema);

/** Every model, for the seeder and the test-database reset helper. */
export const ALL_MODELS = [
  OrganizationModel,
  UserModel,
  ProductModel,
  EventModel,
  OrderModel,
  SessionModel,
];
