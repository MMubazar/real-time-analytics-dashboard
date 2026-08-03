/**
 * Seeds a realistic analytics dataset.
 *
 *   npm run seed                 # 90 days, default tenants
 *   SEED_DAYS=30 npm run seed    # shorter window
 *
 * Design notes:
 *
 * **Correlated, not random.** A session, its pageviews, its funnel events, and its
 * order are generated together from one decision about whether that visitor
 * converts. Generating each collection independently would produce a database where
 * the funnel, the conversion rate, and the revenue chart all disagree — and the
 * whole point of the dataset is that the dashboard's numbers reconcile.
 *
 * **Deterministic.** A fixed PRNG seed means the same command produces the same
 * database, so a screenshot or a failing assertion can be reproduced exactly.
 *
 * **Batched writes.** Documents are flushed in chunks rather than accumulated and
 * inserted once: 90 days of traffic is hundreds of thousands of events, and holding
 * them all in memory before a single `insertMany` is how a seeder gets OOM-killed.
 */
import { EventType, OrderStatus, REVENUE_STATUSES } from '@analytics/shared';
import { UserRole } from '@analytics/shared';
import type { DeviceType, Region } from '@analytics/shared';
import { env, mongoUri } from '../infrastructure/config/env';
import {
  connectMongo,
  disconnectMongo,
  mongoose,
} from '../infrastructure/database/connection';
import {
  EventModel,
  OrderModel,
  OrganizationModel,
  ProductModel,
  SessionModel,
  UserModel,
} from '../infrastructure/database/models';
import { PinoLogger } from '../infrastructure/logging/PinoLogger';
import { BcryptPasswordHasher } from '../infrastructure/security/JwtTokenService';
import {
  PRODUCT_CATALOG,
  Rng,
  conversionProbability,
  funnelEventsFor,
  intensityAt,
  makeVisitor,
  pickOrderStatus,
  pickPageViews,
  pickPath,
  pickSessionDuration,
} from '../infrastructure/simulator/generator';

/** Documents buffered before a flush. Balances memory against round trips. */
const BATCH_SIZE = 5_000;

/** Tenants created by the seed. The first is the default for self-service sign-ups. */
const TENANTS = [
  { name: 'Acme Retail', slug: 'acme-retail', currency: 'USD', trafficWeight: 1 },
  {
    name: 'Northwind Supply',
    slug: 'northwind-supply',
    currency: 'USD',
    trafficWeight: 0.45,
  },
] as const;

interface SeededTenant {
  id: string;
  name: string;
  slug: string;
  currency: string;
  trafficWeight: number;
  productIds: string[];
  productPrices: number[];
  productNames: string[];
  userIds: string[];
  userEmails: string[];
}

async function seed(): Promise<void> {
  const config = env();
  const logger = PinoLogger.create({
    level: 'info',
    pretty: true,
    version: '1.0.0',
  });

  await connectMongo({
    uri: mongoUri(),
    logger: logger.child({ component: 'mongo' }),
    syncIndexes: true,
  });

  const database = mongoose.connection.name;
  logger.warn(`This will DELETE all existing data in '${database}'.`);

  // Fixed seed: reruns are reproducible.
  const rng = new Rng(0x5eed1234);
  const hasher = new BcryptPasswordHasher(config.BCRYPT_ROUNDS);
  const days = config.SEED_DAYS;

  logger.info('Clearing collections');
  await Promise.all([
    OrganizationModel.deleteMany({}),
    UserModel.deleteMany({}),
    ProductModel.deleteMany({}),
    EventModel.deleteMany({}),
    OrderModel.deleteMany({}),
    SessionModel.deleteMany({}),
  ]);

  // The window ends now and starts `days` ago, aligned to midnight UTC so the
  // first and last buckets are whole days.
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  from.setUTCHours(0, 0, 0, 0);

  logger.info('Seeding organizations, catalog, and users', {
    days,
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  });

  const tenants: SeededTenant[] = [];

  // Hashed once and reused: bcrypt at 10 rounds costs ~80ms, so hashing it
  // separately for each of ~450 seeded users would add most of a minute.
  const demoPasswordHash = await hasher.hash(config.SEED_DEMO_PASSWORD);

  for (const spec of TENANTS) {
    const organization = await OrganizationModel.create({
      name: spec.name,
      slug: spec.slug,
      currency: spec.currency,
    });
    const organizationId = String(organization._id);

    // ---- Catalog -------------------------------------------------------------
    const productDocs = PRODUCT_CATALOG.map((product, index) => ({
      organizationId: organization._id,
      name: product.name,
      // SKU is unique per tenant, so the slug prefix keeps the two tenants apart.
      sku: `${spec.slug.slice(0, 3).toUpperCase()}-${String(index + 1).padStart(3, '0')}`,
      category: product.category,
      // Slight per-tenant price variation so the two tenants' revenue differs
      // for reasons other than volume.
      priceCents: Math.round(product.priceCents * rng.float(0.92, 1.08)),
      currency: spec.currency,
      active: true,
      createdAt: from,
    }));
    const products = await ProductModel.insertMany(productDocs);

    // ---- Staff accounts ------------------------------------------------------
    // One per role, with predictable credentials, so every RBAC path can be tried
    // from the login screen without provisioning anything.
    const domain = spec.slug.split('-')[0];
    const staff = [
      { name: `${spec.name} Admin`, email: `admin@${domain}.test`, role: UserRole.ADMIN },
      {
        name: `${spec.name} Manager`,
        email: `manager@${domain}.test`,
        role: UserRole.MANAGER,
      },
      {
        name: `${spec.name} Viewer`,
        email: `viewer@${domain}.test`,
        role: UserRole.VIEWER,
      },
    ];

    const staffDocs = await UserModel.insertMany(
      staff.map((member) => ({
        name: member.name,
        email: member.email,
        passwordHash: demoPasswordHash,
        role: member.role,
        organizationId: organization._id,
        createdAt: from,
      })),
    );

    // ---- Customer accounts ---------------------------------------------------
    // Sign-ups spread across the window with an upward trend, which is what makes
    // the user-growth chart slope instead of sitting flat.
    const customerCount = Math.round(120 * spec.trafficWeight + rng.int(0, 40));
    const customerDocs = Array.from({ length: customerCount }, (_, index) => {
      // Squared distribution biases sign-ups toward the recent end of the window.
      const progress = Math.pow(rng.next(), 0.7);
      const createdAt = new Date(
        from.getTime() + progress * (to.getTime() - from.getTime()),
      );
      return {
        name: `Customer ${index + 1}`,
        email: `customer${index + 1}@${domain}.test`,
        passwordHash: demoPasswordHash,
        role: UserRole.VIEWER,
        organizationId: organization._id,
        createdAt,
      };
    });
    const customers = await UserModel.insertMany(customerDocs);

    tenants.push({
      id: organizationId,
      name: spec.name,
      slug: spec.slug,
      currency: spec.currency,
      trafficWeight: spec.trafficWeight,
      productIds: products.map((p) => String(p._id)),
      productPrices: productDocs.map((p) => p.priceCents),
      productNames: productDocs.map((p) => p.name),
      userIds: customers.map((c) => String(c._id)),
      userEmails: customerDocs.map((c) => c.email),
    });

    logger.info(`Seeded tenant '${spec.name}'`, {
      products: products.length,
      staff: staffDocs.length,
      customers: customers.length,
    });
  }

  // -------------------------------------------------------------------------
  // Traffic
  // -------------------------------------------------------------------------

  const counters = { sessions: 0, events: 0, orders: 0 };

  // Buffers, flushed whenever they exceed BATCH_SIZE.
  let eventBuffer: Record<string, unknown>[] = [];
  let sessionBuffer: Record<string, unknown>[] = [];
  let orderBuffer: Record<string, unknown>[] = [];

  const flush = async (force = false): Promise<void> => {
    if (force || eventBuffer.length >= BATCH_SIZE) {
      if (eventBuffer.length > 0) {
        await EventModel.insertMany(eventBuffer, { ordered: false });
        counters.events += eventBuffer.length;
        eventBuffer = [];
      }
    }
    if (force || sessionBuffer.length >= BATCH_SIZE) {
      if (sessionBuffer.length > 0) {
        await SessionModel.insertMany(sessionBuffer, { ordered: false });
        counters.sessions += sessionBuffer.length;
        sessionBuffer = [];
      }
    }
    if (force || orderBuffer.length >= BATCH_SIZE) {
      if (orderBuffer.length > 0) {
        await OrderModel.insertMany(orderBuffer, { ordered: false });
        counters.orders += orderBuffer.length;
        orderBuffer = [];
      }
    }
  };

  let orderSequence = 1;

  for (let dayIndex = 0; dayIndex < days; dayIndex++) {
    const dayStart = new Date(from.getTime() + dayIndex * 86_400_000);

    for (const tenant of tenants) {
      // Base daily volume, scaled by tenant size with day-to-day noise so no two
      // days are identical. At this rate a 90-day seed yields roughly 45k
      // sessions and 165k events — enough for the aggregation pipelines to be
      // exercised against a realistic working set rather than a toy one.
      const baseSessions = Math.round(520 * tenant.trafficWeight * rng.float(0.82, 1.18));

      for (let hour = 0; hour < 24; hour++) {
        const hourStart = new Date(dayStart.getTime() + hour * 3_600_000);
        // Stop at "now" so the most recent day is partial, as real data would be.
        if (hourStart > to) break;

        // `intensity` averages well below 1 across the day (the overnight trough
        // pulls it down), so the daily total lands under `baseSessions`. That is
        // intended: `baseSessions` is a peak-hours reference, not a target sum.
        const intensity = intensityAt(hourStart, dayIndex, days);
        const hourSessions = Math.round(
          (baseSessions / 24) * intensity * rng.float(0.7, 1.3),
        );

        for (let s = 0; s < hourSessions; s++) {
          const startedAt = new Date(hourStart.getTime() + rng.int(0, 3_599) * 1_000);
          if (startedAt > to) continue;

          const visitor = makeVisitor(rng);
          const converted = conversionProbability(visitor.device, rng);
          const pageViews = pickPageViews(rng, converted);
          const durationSec = pickSessionDuration(rng, converted);
          const sessionId = `s-${tenant.slug.slice(0, 3)}-${dayIndex}-${hour}-${s}-${rng.int(1000, 9999)}`;

          // ~40% of sessions are signed-in customers; the rest are anonymous.
          const userIndex = rng.bool(0.4) ? rng.int(0, tenant.userIds.length - 1) : -1;
          const userId = userIndex >= 0 ? tenant.userIds[userIndex] : undefined;

          sessionBuffer.push({
            organizationId: new mongoose.Types.ObjectId(tenant.id),
            sessionId,
            ...(userId ? { userId: new mongoose.Types.ObjectId(userId) } : {}),
            startedAt,
            endedAt: new Date(startedAt.getTime() + durationSec * 1_000),
            durationSec,
            pageViews,
            country: visitor.country,
            region: visitor.region,
            device: visitor.device,
            browser: visitor.browser,
            converted,
            referrer: visitor.referrer,
          });

          // Pageview events, spread across the session's lifetime.
          for (let p = 0; p < pageViews; p++) {
            const at = new Date(
              startedAt.getTime() +
                Math.round((durationSec * 1_000 * p) / Math.max(1, pageViews)),
            );
            if (at > to) break;
            eventBuffer.push(
              baseEvent(tenant.id, EventType.PAGEVIEW, sessionId, at, visitor, userId, {
                path: pickPath(rng),
                referrer: visitor.referrer,
              }),
            );
          }

          // Funnel events, in order, after the pageviews.
          const funnelEvents = funnelEventsFor(converted, rng);
          const productIndex = rng.int(0, tenant.productIds.length - 1);
          const productId = tenant.productIds[productIndex]!;
          const unitPriceCents = tenant.productPrices[productIndex]!;
          const quantity = rng.int(1, 3);

          for (const [stageIndex, stage] of funnelEvents.entries()) {
            const at = new Date(
              startedAt.getTime() +
                durationSec *
                  1_000 *
                  (0.5 + (0.5 * (stageIndex + 1)) / (funnelEvents.length + 1)),
            );
            if (at > to) break;

            const extra: Record<string, unknown> = {
              productId: new mongoose.Types.ObjectId(productId),
            };
            if (stage === EventType.PURCHASE) {
              extra['revenue'] = (unitPriceCents * quantity) / 100;
              extra['quantity'] = quantity;
            }

            eventBuffer.push(
              baseEvent(tenant.id, stage, sessionId, at, visitor, userId, extra),
            );
          }

          // The order itself, only for converting sessions, so revenue and the
          // funnel's final stage always agree.
          if (converted) {
            const status = pickOrderStatus(rng);
            const secondItem = rng.bool(0.35);
            const secondIndex = rng.int(0, tenant.productIds.length - 1);

            const items = [
              {
                productId: new mongoose.Types.ObjectId(productId),
                name: tenant.productNames[productIndex]!,
                quantity,
                unitPriceCents,
              },
              ...(secondItem
                ? [
                    {
                      productId: new mongoose.Types.ObjectId(
                        tenant.productIds[secondIndex]!,
                      ),
                      name: tenant.productNames[secondIndex]!,
                      quantity: 1,
                      unitPriceCents: tenant.productPrices[secondIndex]!,
                    },
                  ]
                : []),
            ];

            // Derived from the items rather than generated independently, so the
            // stored total always reconciles with its line items.
            const totalCents = items.reduce(
              (sum, item) => sum + item.unitPriceCents * item.quantity,
              0,
            );

            const email =
              userIndex >= 0
                ? tenant.userEmails[userIndex]!
                : `guest${rng.int(1000, 99_999)}@example.test`;

            orderBuffer.push({
              organizationId: new mongoose.Types.ObjectId(tenant.id),
              orderNumber: `${tenant.slug.slice(0, 3).toUpperCase()}-${String(orderSequence++).padStart(6, '0')}`,
              ...(userId ? { userId: new mongoose.Types.ObjectId(userId) } : {}),
              customerEmail: email,
              status,
              items,
              totalCents,
              currency: tenant.currency,
              country: visitor.country,
              region: visitor.region,
              device: visitor.device,
              createdAt: new Date(startedAt.getTime() + durationSec * 1_000),
            });
          }
        }
      }

      await flush();
    }

    // Progress every week, so a 90-day seed reports 13 times rather than 90.
    if (dayIndex % 7 === 0 || dayIndex === days - 1) {
      logger.info(`Generated day ${dayIndex + 1}/${days}`, {
        events: counters.events + eventBuffer.length,
        sessions: counters.sessions + sessionBuffer.length,
        orders: counters.orders + orderBuffer.length,
      });
    }
  }

  await flush(true);

  // -------------------------------------------------------------------------
  // Report
  // -------------------------------------------------------------------------

  const revenueAgg = await OrderModel.aggregate<{ _id: null; cents: number }>([
    { $match: { status: { $in: [...REVENUE_STATUSES] } } },
    { $group: { _id: null, cents: { $sum: '$totalCents' } } },
  ]);
  const totalRevenue = (revenueAgg[0]?.cents ?? 0) / 100;

  const refunded = await OrderModel.countDocuments({ status: OrderStatus.REFUNDED });

  logger.info('Seed complete', {
    tenants: tenants.length,
    events: counters.events,
    sessions: counters.sessions,
    orders: counters.orders,
    revenueCounted: `$${totalRevenue.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
    refundedOrdersExcluded: refunded,
  });

  const lines = [
    '',
    '  Demo accounts (password: ' + config.SEED_DEMO_PASSWORD + ')',
    '  ─────────────────────────────────────────────────────',
    '  admin@acme.test       admin    full access, all tenants',
    '  manager@acme.test     manager  read + export + ingest',
    '  viewer@acme.test      viewer   read only, no export',
    '  admin@northwind.test  admin    second tenant, for isolation checks',
    '',
  ];
  for (const line of lines) console.log(line);

  await disconnectMongo();
}

/** The fields every event shares. */
function baseEvent(
  organizationId: string,
  type: EventType,
  sessionId: string,
  ts: Date,
  visitor: { region: Region; country: string; device: DeviceType; browser: string },
  userId: string | undefined,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    organizationId: new mongoose.Types.ObjectId(organizationId),
    type,
    sessionId,
    ...(userId ? { userId: new mongoose.Types.ObjectId(userId) } : {}),
    ts,
    country: visitor.country,
    region: visitor.region,
    device: visitor.device,
    browser: visitor.browser,
    ...extra,
  };
}

seed().catch((err: unknown) => {
  console.error('Seed failed:', err instanceof Error ? err.message : err);
  if (err instanceof Error && err.stack) console.error(err.stack);
  process.exit(1);
});
