import { createServer } from 'node:http';
import { env, isProduction, mongoUri } from './infrastructure/config/env';
import { buildContainer } from './infrastructure/container';
import { createRedis } from './infrastructure/cache/RedisCacheService';
import { connectMongo, disconnectMongo } from './infrastructure/database/connection';
import { OrganizationModel, ProductModel } from './infrastructure/database/models';
import { PinoLogger } from './infrastructure/logging/PinoLogger';
import { EventSimulator } from './infrastructure/simulator/EventSimulator';
import { createApp } from './presentation/http/app';

/**
 * Process entrypoint.
 *
 * Boot order matters: configuration is validated before anything connects, and
 * both data stores are up before the HTTP listener opens. Accepting requests first
 * and connecting afterwards produces a window where the service answers with 500s
 * while looking healthy to a load balancer.
 */
async function main(): Promise<void> {
  const config = env();

  const logger = PinoLogger.create({
    level: config.LOG_LEVEL,
    // Pretty output is a development affordance; production logs must stay
    // machine-parseable for aggregation.
    pretty: !isProduction(),
    version: process.env['npm_package_version'] ?? '1.0.0',
  });

  logger.info('Starting analytics API', {
    env: config.NODE_ENV,
    port: config.API_PORT,
  });

  await connectMongo({
    uri: mongoUri(),
    logger: logger.child({ component: 'mongo' }),
    // Index creation on boot is a convenience in development. In production it
    // belongs in a deliberate migration step, not in a rolling restart.
    syncIndexes: !isProduction(),
  });

  const redis = createRedis({
    url: config.REDIS_URL,
    logger: logger.child({ component: 'redis' }),
  });

  // The Socket.io Redis adapter needs a dedicated pair: a client in subscriber mode
  // cannot run ordinary commands, so sharing the cache client would break caching
  // the instant the adapter subscribed.
  //
  // These two re-enable the offline queue that the cache client deliberately turns
  // off. The cache wants to fail fast and fall through to a miss, but the adapter
  // issues SUBSCRIBE/UNSUBSCRIBE as part of its lifecycle — with no queue, those
  // throw outright the moment the socket is not writeable, which is exactly what
  // happens while shutting down.
  const pubClient = redis.duplicate({ enableOfflineQueue: true });
  const subClient = redis.duplicate({ enableOfflineQueue: true });

  const container = buildContainer({
    env: config,
    logger,
    redis,
    pubClient,
    subClient,
  });

  const app = createApp(container);

  // Ordering here is not cosmetic. Express must be the server's request listener
  // BEFORE Socket.io attaches, because engine.io snapshots the existing listeners
  // and forwards non-socket.io traffic to them. Reversed, both handlers run on every
  // handshake and Express 404s a response engine.io already wrote — an
  // ERR_HTTP_HEADERS_SENT crash on the first poll.
  const httpServer = createServer(app);
  container.socketGateway.attach(httpServer);

  const simulator = config.SIMULATOR_ENABLED
    ? await startSimulator(container, logger)
    : null;

  await new Promise<void>((resolve) => {
    httpServer.listen(config.API_PORT, config.API_HOST, resolve);
  });

  logger.info('API listening', {
    url: `http://${config.API_HOST}:${config.API_PORT}`,
    docs: `http://localhost:${config.API_PORT}/api/docs`,
    simulator: simulator !== null,
  });

  installShutdownHandlers({
    logger,
    httpServer,
    container,
    simulator,
    redisClients: [redis, pubClient, subClient],
  });
}

/**
 * Starts the live event simulator.
 *
 * Reads the tenants and catalogs that already exist rather than inventing ids, so
 * generated purchase events reference real products and the leaderboard resolves
 * names instead of showing "Unknown product".
 */
async function startSimulator(
  container: ReturnType<typeof buildContainer>,
  logger: PinoLogger,
): Promise<EventSimulator | null> {
  const organizations = await OrganizationModel.find().select('_id').lean().exec();

  if (organizations.length === 0) {
    logger.warn('Simulator disabled: database is empty. Run `npm run seed`.');
    return null;
  }

  const organizationIds = organizations.map((o) => String(o._id));

  const productIdsByOrg: Record<string, string[]> = {};
  for (const organizationId of organizationIds) {
    const products = await ProductModel.find({ organizationId })
      .select('_id')
      .limit(50)
      .lean()
      .exec();
    productIdsByOrg[organizationId] = products.map((p) => String(p._id));
  }

  const simulator = new EventSimulator({
    ingest: container.useCases.ingestEvents,
    logger: logger.child({ component: 'simulator' }),
    organizationIds,
    intervalMs: container.env.SIMULATOR_INTERVAL_MS,
    eventsPerTick: container.env.SIMULATOR_EVENTS_PER_TICK,
    productIdsByOrg,
  });

  simulator.start();
  return simulator;
}

interface ShutdownOptions {
  logger: PinoLogger;
  httpServer: ReturnType<typeof createServer>;
  container: ReturnType<typeof buildContainer>;
  simulator: EventSimulator | null;
  redisClients: { quit(): Promise<unknown> }[];
}

/**
 * Graceful shutdown.
 *
 * Ordering is deliberate: stop generating new work, stop accepting connections,
 * close the WebSocket server so clients get a clean disconnect and reconnect
 * elsewhere, then release the data stores. Killing the database first would fail
 * every request still in flight.
 *
 * A hard timeout backs it all up, because a hung connection must not prevent the
 * process from exiting — the orchestrator would eventually SIGKILL it, which is a
 * worse outcome than a slightly abrupt close.
 */
function installShutdownHandlers(options: ShutdownOptions): void {
  const { logger, httpServer, container, simulator, redisClients } = options;
  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    // A second Ctrl-C should not start a concurrent shutdown.
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info('Shutting down', { signal });

    const forceExit = setTimeout(() => {
      logger.error('Graceful shutdown timed out; exiting immediately');
      process.exit(1);
    }, 10_000);
    forceExit.unref();

    // Each step is isolated: a failure in one must not skip the rest. Aborting
    // early here would leave MongoDB connected and the process hanging until the
    // force-exit timer fires.
    const step = async (name: string, fn: () => Promise<unknown>): Promise<void> => {
      try {
        await fn();
      } catch (err) {
        logger.warn(`Shutdown step '${name}' failed`, {
          reason: (err as Error).message,
        });
      }
    };

    simulator?.stop();
    await step(
      'http',
      () => new Promise<void>((resolve) => httpServer.close(() => resolve())),
    );
    await step('sockets', () => container.socketGateway.close());
    await step('redis', () => Promise.allSettled(redisClients.map((c) => c.quit())));
    await step('mongo', () => disconnectMongo());

    logger.info('Shutdown complete');
    clearTimeout(forceExit);
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // An unhandled rejection leaves the process in an unknown state. Logging and
  // exiting is safer than continuing to serve traffic from it.
  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled promise rejection', reason);
    void shutdown('unhandledRejection');
  });
  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception', err);
    void shutdown('uncaughtException');
  });
}

main().catch((err: unknown) => {
  // The logger may not exist yet if configuration validation failed, so this is
  // the one place console output is correct.
  console.error('Fatal startup error:', err instanceof Error ? err.message : err);
  if (err instanceof Error && err.stack) console.error(err.stack);
  process.exit(1);
});
