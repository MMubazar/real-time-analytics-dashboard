import type Redis from 'ioredis';
import { SystemClock, type IClock } from '../application/ports/IClock';
import type { ICacheService } from '../application/ports/ICacheService';
import type { IEventBus } from '../application/ports/IEventBus';
import type { ILogger } from '../application/ports/ILogger';
import type { IPasswordHasher, ITokenService } from '../application/ports/ITokenService';
import { GetActivityFeedUseCase } from '../application/use-cases/analytics/GetActivityFeedUseCase';
import { GetBreakdownUseCase } from '../application/use-cases/analytics/GetBreakdownUseCase';
import { GetConversionFunnelUseCase } from '../application/use-cases/analytics/GetConversionFunnelUseCase';
import { GetDashboardOverviewUseCase } from '../application/use-cases/analytics/GetDashboardOverviewUseCase';
import { GetSessionHeatmapUseCase } from '../application/use-cases/analytics/GetSessionHeatmapUseCase';
import { GetTimeSeriesUseCase } from '../application/use-cases/analytics/GetTimeSeriesUseCase';
import { GetTopProductsUseCase } from '../application/use-cases/analytics/GetTopProductsUseCase';
import { GetUserGrowthUseCase } from '../application/use-cases/analytics/GetUserGrowthUseCase';
import {
  ListOrdersUseCase,
  ListSessionsUseCase,
} from '../application/use-cases/analytics/ListOrdersUseCase';
import { LoginUseCase } from '../application/use-cases/auth/LoginUseCase';
import {
  LogoutUseCase,
  RefreshSessionUseCase,
} from '../application/use-cases/auth/RefreshSessionUseCase';
import { RegisterUseCase } from '../application/use-cases/auth/RegisterUseCase';
import { IngestEventsUseCase } from '../application/use-cases/events/IngestEventsUseCase';
import { ListOrganizationsUseCase } from '../application/use-cases/organizations/ListOrganizationsUseCase';
import { ExportDataUseCase } from '../application/use-cases/export/ExportDataUseCase';
import type {
  IOrganizationRepository,
  IUserRepository,
} from '../domain/repositories/IUserRepository';
import type { IEventRepository } from '../domain/repositories/IEventRepository';
import type { IOrderRepository } from '../domain/repositories/IOrderRepository';
import type {
  IProductRepository,
  IUserAnalyticsRepository,
} from '../domain/repositories/IProductRepository';
import type { ISessionRepository } from '../domain/repositories/ISessionRepository';
import { RedisCacheService } from './cache/RedisCacheService';
import type { Env } from './config/env';
import { mongoHealthy } from './database/connection';
import { MongoEventRepository } from './database/repositories/MongoEventRepository';
import { MongoOrderRepository } from './database/repositories/MongoOrderRepository';
import {
  MongoProductRepository,
  MongoUserAnalyticsRepository,
} from './database/repositories/MongoProductRepository';
import { MongoSessionRepository } from './database/repositories/MongoSessionRepository';
import {
  MongoOrganizationRepository,
  MongoUserRepository,
} from './database/repositories/MongoUserRepository';
import { SocketGateway } from './realtime/SocketGateway';
import { BcryptPasswordHasher, JwtTokenService } from './security/JwtTokenService';

/**
 * Everything the presentation layer is allowed to reach.
 *
 * Grouped by kind rather than flattened, so a controller receives
 * `container.useCases.getOverview` and cannot accidentally reach a repository or a
 * Redis client. That grouping is what keeps the ESLint boundary rule enforceable
 * instead of aspirational.
 */
export interface Container {
  env: Env;
  logger: ILogger;
  clock: IClock;
  cache: ICacheService;
  /**
   * Dependency liveness probes for the health endpoint.
   *
   * Exposed here rather than letting the health controller import
   * `infrastructure/database/connection` directly — the layer-boundary lint rule
   * forbids presentation from reaching into persistence, and it was right to: a
   * controller that can import a connection module can also import a model.
   */
  health: {
    mongo(): boolean;
    redis(): Promise<boolean>;
  };
  tokens: ITokenService;
  hasher: IPasswordHasher;
  eventBus: IEventBus;
  repositories: {
    users: IUserRepository;
    organizations: IOrganizationRepository;
    events: IEventRepository;
    orders: IOrderRepository;
    sessions: ISessionRepository;
    products: IProductRepository;
    userAnalytics: IUserAnalyticsRepository;
  };
  useCases: {
    login: LoginUseCase;
    register: RegisterUseCase;
    refresh: RefreshSessionUseCase;
    logout: LogoutUseCase;
    getOverview: GetDashboardOverviewUseCase;
    getTimeSeries: GetTimeSeriesUseCase;
    getBreakdown: GetBreakdownUseCase;
    getFunnel: GetConversionFunnelUseCase;
    getHeatmap: GetSessionHeatmapUseCase;
    getTopProducts: GetTopProductsUseCase;
    getUserGrowth: GetUserGrowthUseCase;
    listOrders: ListOrdersUseCase;
    listSessions: ListSessionsUseCase;
    getActivityFeed: GetActivityFeedUseCase;
    ingestEvents: IngestEventsUseCase;
    exportData: ExportDataUseCase;
    listOrganizations: ListOrganizationsUseCase;
  };
  socketGateway: SocketGateway;
}

export interface BuildContainerOptions {
  env: Env;
  logger: ILogger;
  redis: Redis;
  /**
   * The Redis adapter needs its own connection pair: a client in subscribe mode
   * cannot issue normal commands, so reusing the cache client would break caching
   * the moment the adapter subscribed.
   */
  pubClient: Redis;
  subClient: Redis;
}

/**
 * Composition root.
 *
 * This is the only file in the codebase that names both an interface and its
 * concrete implementation. Every other module depends on the interface alone,
 * which is what makes the use-case tests possible without a database and what
 * would make swapping Redis for something else a one-file change.
 */
export function buildContainer(options: BuildContainerOptions): Container {
  const { env, logger, redis, pubClient, subClient } = options;

  const clock = new SystemClock();
  const cache = new RedisCacheService(redis, logger, env.REDIS_PREFIX);

  const tokens = new JwtTokenService({
    accessSecret: env.JWT_ACCESS_SECRET,
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessTtl: env.JWT_ACCESS_TTL,
    refreshTtl: env.JWT_REFRESH_TTL,
    redis,
    logger: logger.child({ component: 'tokens' }),
    keyPrefix: env.REDIS_PREFIX,
  });

  const hasher = new BcryptPasswordHasher(env.BCRYPT_ROUNDS);

  // Detached: the caller binds it to the HTTP server with `attach()` once the
  // Express app is already registered as a request listener.
  const socketGateway = new SocketGateway({
    corsOrigins: env.CORS_ORIGINS,
    tokens,
    logger: logger.child({ component: 'socket' }),
    pubClient,
    subClient,
  });

  const repositories = {
    users: new MongoUserRepository(),
    organizations: new MongoOrganizationRepository(),
    events: new MongoEventRepository(),
    orders: new MongoOrderRepository(),
    sessions: new MongoSessionRepository(),
    products: new MongoProductRepository(),
    userAnalytics: new MongoUserAnalyticsRepository(),
  };

  // TTL tiers: cheap-and-volatile reads expire fast, expensive-and-stable ones
  // live longer. The overview is the most-requested payload, so its 30s window is
  // what absorbs a dashboard full of clients polling at once.
  const ttl = {
    overview: env.CACHE_TTL_OVERVIEW,
    timeseries: env.CACHE_TTL_TIMESERIES,
    heavy: env.CACHE_TTL_HEAVY,
  };

  const getTopProducts = new GetTopProductsUseCase(repositories.orders, cache, ttl.heavy);
  const getTimeSeries = new GetTimeSeriesUseCase(
    repositories.orders,
    repositories.sessions,
    repositories.events,
    cache,
    ttl.timeseries,
  );

  const useCases: Container['useCases'] = {
    login: new LoginUseCase(
      repositories.users,
      hasher,
      tokens,
      logger.child({ useCase: 'login' }),
    ),
    register: new RegisterUseCase(
      repositories.users,
      repositories.organizations,
      hasher,
      tokens,
      logger.child({ useCase: 'register' }),
    ),
    refresh: new RefreshSessionUseCase(
      repositories.users,
      tokens,
      logger.child({ useCase: 'refresh' }),
    ),
    logout: new LogoutUseCase(tokens, logger.child({ useCase: 'logout' })),

    getOverview: new GetDashboardOverviewUseCase(
      repositories.orders,
      repositories.sessions,
      repositories.events,
      repositories.userAnalytics,
      cache,
      clock,
      ttl.overview,
    ),
    getTimeSeries,
    getBreakdown: new GetBreakdownUseCase(
      repositories.orders,
      repositories.sessions,
      repositories.events,
      repositories.products,
      cache,
      ttl.heavy,
    ),
    getFunnel: new GetConversionFunnelUseCase(repositories.events, cache, ttl.heavy),
    getHeatmap: new GetSessionHeatmapUseCase(repositories.sessions, cache, ttl.heavy),
    getTopProducts,
    getUserGrowth: new GetUserGrowthUseCase(
      repositories.userAnalytics,
      cache,
      ttl.timeseries,
    ),
    listOrders: new ListOrdersUseCase(repositories.orders, cache, ttl.timeseries),
    listSessions: new ListSessionsUseCase(repositories.sessions, cache, ttl.timeseries),
    getActivityFeed: new GetActivityFeedUseCase(repositories.events, socketGateway),
    ingestEvents: new IngestEventsUseCase(
      repositories.events,
      cache,
      socketGateway,
      clock,
      logger.child({ useCase: 'ingest' }),
    ),
    exportData: new ExportDataUseCase(
      repositories.orders,
      repositories.sessions,
      getTopProducts,
      getTimeSeries,
    ),
    listOrganizations: new ListOrganizationsUseCase(repositories.organizations),
  };

  return {
    env,
    logger,
    clock,
    cache,
    health: {
      mongo: mongoHealthy,
      redis: () => cache.isHealthy(),
    },
    tokens,
    hasher,
    eventBus: socketGateway,
    repositories,
    useCases,
    socketGateway,
  };
}
