import { EventType, OrderStatus, UserRole } from '@analytics/shared';
import type { Express } from 'express';
import type Redis from 'ioredis';
import { env, mongoUri } from '../../src/infrastructure/config/env';
import {
  createRedis,
  waitForRedisReady,
} from '../../src/infrastructure/cache/RedisCacheService';
import type { mongoose } from '../../src/infrastructure/database/connection';
import {
  connectMongo,
  disconnectMongo,
  dropTestDatabase,
} from '../../src/infrastructure/database/connection';
import {
  EventModel,
  OrderModel,
  OrganizationModel,
  ProductModel,
  SessionModel,
  UserModel,
} from '../../src/infrastructure/database/models';
import { buildContainer, type Container } from '../../src/infrastructure/container';
import { SilentLogger } from '../../src/infrastructure/logging/PinoLogger';
import { BcryptPasswordHasher } from '../../src/infrastructure/security/JwtTokenService';
import { createApp } from '../../src/presentation/http/app';

/**
 * Integration harness.
 *
 * Runs against a real MongoDB and a real Redis, because the things worth testing at
 * this level are exactly the things a mock cannot tell you: whether the aggregation
 * pipelines are valid, whether `$dateTrunc` buckets the way the zero-fill expects,
 * whether the compound indexes are actually used, and whether tag invalidation
 * really deletes what it claims.
 *
 * No HTTP server is started. Supertest drives the Express app object directly, and
 * Socket.io is never attached — so these tests cannot collide on a port and do not
 * need one.
 */

export interface Harness {
  app: Express;
  container: Container;
  redis: Redis;
  pubClient: Redis;
  subClient: Redis;
  organizationA: string;
  organizationB: string;
  close(): Promise<void>;
}

export const DEMO_PASSWORD = 'Password123!';

export async function startHarness(): Promise<Harness> {
  const config = env();

  await connectMongo({
    uri: mongoUri(),
    logger: new SilentLogger(),
    syncIndexes: true,
  });

  // Guarded by `dropTestDatabase`, which refuses any database whose name does not
  // contain "test" — so a misconfigured URI cannot wipe development data.
  await dropTestDatabase();

  const redis = createRedis({ url: config.REDIS_URL, logger: new SilentLogger() });
  const pubClient = redis.duplicate({ enableOfflineQueue: true });
  const subClient = redis.duplicate({ enableOfflineQueue: true });

  // The cache client has no offline queue, so a command issued before the socket is
  // writeable throws rather than waiting. The API never hits this — its first request
  // arrives long after boot — but this harness talks to Redis immediately.
  const redisReady = await waitForRedisReady(redis);
  if (!redisReady) {
    throw new Error(
      `Redis at ${config.REDIS_URL} is not reachable. The integration suite needs it; start Redis or run only \`npm run test:unit\`.`,
    );
  }

  // Only this run's namespace, so a parallel development server keeps its cache.
  await clearRedisNamespace(redis, config.REDIS_PREFIX);

  const container = buildContainer({
    env: config,
    logger: new SilentLogger(),
    redis,
    pubClient,
    subClient,
  });

  const app = createApp(container);
  const { organizationA, organizationB } = await seedFixtures(config.BCRYPT_ROUNDS);

  return {
    app,
    container,
    redis,
    pubClient,
    subClient,
    organizationA,
    organizationB,
    async close() {
      await clearRedisNamespace(redis, config.REDIS_PREFIX);
      await container.socketGateway.close();
      await Promise.allSettled([redis.quit(), pubClient.quit(), subClient.quit()]);
      await disconnectMongo();
    },
  };
}

/**
 * Deletes only this namespace's keys.
 *
 * `SCAN` rather than `KEYS`: the same reason the cache service avoids it, and a test
 * helper that blocks Redis would slow every other test in the file.
 */
async function clearRedisNamespace(redis: Redis, prefix: string): Promise<void> {
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}:*`, 'COUNT', 500);
    cursor = next;
    if (keys.length > 0) await redis.del(...keys);
  } while (cursor !== '0');
}

/**
 * Deterministic fixture.
 *
 * Fixed counts and fixed amounts, so a test can assert an exact revenue figure
 * rather than a range. Two organizations exist specifically so cross-tenant leakage
 * has something to leak.
 */
async function seedFixtures(bcryptRounds: number) {
  const hasher = new BcryptPasswordHasher(bcryptRounds);
  const passwordHash = await hasher.hash(DEMO_PASSWORD);

  const [orgA, orgB] = await OrganizationModel.insertMany([
    { name: 'Test Org A', slug: 'acme-retail', currency: 'USD' },
    { name: 'Test Org B', slug: 'other-org', currency: 'USD' },
  ]);

  const organizationA = String(orgA!._id);
  const organizationB = String(orgB!._id);

  await UserModel.insertMany([
    {
      name: 'Admin A',
      email: 'admin@a.test',
      passwordHash,
      role: UserRole.ADMIN,
      organizationId: orgA!._id,
      createdAt: new Date('2026-06-01T00:00:00Z'),
    },
    {
      name: 'Manager A',
      email: 'manager@a.test',
      passwordHash,
      role: UserRole.MANAGER,
      organizationId: orgA!._id,
      createdAt: new Date('2026-06-01T00:00:00Z'),
    },
    {
      name: 'Viewer A',
      email: 'viewer@a.test',
      passwordHash,
      role: UserRole.VIEWER,
      organizationId: orgA!._id,
      createdAt: new Date('2026-06-02T00:00:00Z'),
    },
    {
      name: 'Admin B',
      email: 'admin@b.test',
      passwordHash,
      role: UserRole.ADMIN,
      organizationId: orgB!._id,
      createdAt: new Date('2026-06-01T00:00:00Z'),
    },
  ]);

  const [productA] = await ProductModel.insertMany([
    {
      organizationId: orgA!._id,
      name: 'Widget',
      sku: 'A-001',
      category: 'Widgets',
      priceCents: 1000,
      currency: 'USD',
      active: true,
      createdAt: new Date('2026-06-01T00:00:00Z'),
    },
    {
      organizationId: orgA!._id,
      name: 'Gadget',
      sku: 'A-002',
      category: 'Gadgets',
      priceCents: 2500,
      currency: 'USD',
      active: true,
      createdAt: new Date('2026-06-01T00:00:00Z'),
    },
  ]);

  // Org A: 3 revenue-counting orders totalling $60, plus one refund of $99 that
  // must be excluded, and one from the other tenant that must never be visible.
  await OrderModel.insertMany([
    order(
      orgA!._id,
      productA!._id,
      'A-1',
      OrderStatus.PAID,
      1000,
      '2026-06-10T10:00:00Z',
    ),
    order(
      orgA!._id,
      productA!._id,
      'A-2',
      OrderStatus.DELIVERED,
      2000,
      '2026-06-11T10:00:00Z',
    ),
    order(
      orgA!._id,
      productA!._id,
      'A-3',
      OrderStatus.SHIPPED,
      3000,
      '2026-06-12T10:00:00Z',
    ),
    order(
      orgA!._id,
      productA!._id,
      'A-4',
      OrderStatus.REFUNDED,
      9900,
      '2026-06-13T10:00:00Z',
    ),
    order(
      orgB!._id,
      productA!._id,
      'B-1',
      OrderStatus.PAID,
      5000,
      '2026-06-10T10:00:00Z',
    ),
  ]);

  // Org A: 4 sessions — 2 bounces (1 pageview, no conversion), 1 conversion.
  await SessionModel.insertMany([
    session(orgA!._id, 's1', 1, false, '2026-06-10T09:00:00Z'),
    session(orgA!._id, 's2', 1, false, '2026-06-10T14:00:00Z'),
    session(orgA!._id, 's3', 5, true, '2026-06-11T09:00:00Z'),
    session(orgA!._id, 's4', 3, false, '2026-06-12T09:00:00Z'),
    session(orgB!._id, 'b1', 2, false, '2026-06-10T09:00:00Z'),
  ]);

  // Funnel: 4 sessions view, 2 add to cart, 1 checkout, 1 purchase.
  await EventModel.insertMany([
    ...['s1', 's2', 's3', 's4'].map((s) =>
      event(orgA!._id, s, EventType.PAGEVIEW, '2026-06-10T09:00:00Z'),
    ),
    event(orgA!._id, 's3', EventType.ADD_TO_CART, '2026-06-11T09:10:00Z'),
    event(orgA!._id, 's4', EventType.ADD_TO_CART, '2026-06-12T09:10:00Z'),
    event(orgA!._id, 's3', EventType.CHECKOUT_START, '2026-06-11T09:20:00Z'),
    event(orgA!._id, 's3', EventType.PURCHASE, '2026-06-11T09:30:00Z', 25),
    event(orgB!._id, 'b1', EventType.PAGEVIEW, '2026-06-10T09:00:00Z'),
  ]);

  return { organizationA, organizationB };
}

function order(
  organizationId: mongoose.Types.ObjectId,
  productId: mongoose.Types.ObjectId,
  orderNumber: string,
  status: OrderStatus,
  totalCents: number,
  createdAt: string,
) {
  return {
    organizationId,
    orderNumber,
    customerEmail: `${orderNumber.toLowerCase()}@customer.test`,
    status,
    items: [{ productId, name: 'Widget', quantity: 1, unitPriceCents: totalCents }],
    totalCents,
    currency: 'USD',
    country: 'US',
    region: 'north_america',
    device: 'desktop',
    createdAt: new Date(createdAt),
  };
}

function session(
  organizationId: mongoose.Types.ObjectId,
  sessionId: string,
  pageViews: number,
  converted: boolean,
  startedAt: string,
) {
  return {
    organizationId,
    sessionId,
    startedAt: new Date(startedAt),
    endedAt: new Date(new Date(startedAt).getTime() + 60_000),
    durationSec: 60,
    pageViews,
    country: 'US',
    region: 'north_america',
    device: 'desktop',
    browser: 'Chrome',
    converted,
  };
}

function event(
  organizationId: mongoose.Types.ObjectId,
  sessionId: string,
  type: EventType,
  ts: string,
  revenue?: number,
) {
  return {
    organizationId,
    sessionId,
    type,
    ts: new Date(ts),
    country: 'US',
    region: 'north_america',
    device: 'desktop',
    browser: 'Chrome',
    ...(revenue !== undefined ? { revenue } : {}),
  };
}

/** The window the fixture data sits inside. */
export const FIXTURE_RANGE = { from: '2026-06-01', to: '2026-06-30' };
