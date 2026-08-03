import mongoose from 'mongoose';
import type { ILogger } from '../../application/ports/ILogger';
import { ALL_MODELS } from './models';

/**
 * MongoDB connection lifecycle.
 *
 * `strictQuery` is on so a typo in a filter key raises instead of silently
 * matching every document — the difference between "no orders in France" and
 * "every order ever placed".
 */
mongoose.set('strictQuery', true);

export interface MongoConnectionOptions {
  uri: string;
  logger: ILogger;
  /**
   * Index creation is a foreground DDL operation. Fine on boot in development,
   * but in production it should be an explicit migration step rather than
   * something that happens during a rolling deploy.
   */
  syncIndexes: boolean;
}

export async function connectMongo(options: MongoConnectionOptions): Promise<void> {
  const { uri, logger, syncIndexes } = options;

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected');
  });
  mongoose.connection.on('reconnected', () => {
    logger.info('MongoDB reconnected');
  });
  mongoose.connection.on('error', (err) => {
    logger.error('MongoDB connection error', err);
  });

  await mongoose.connect(uri, {
    // Fail fast on boot rather than hanging for the 30s default while the
    // orchestrator's health check times out and reports a mystery failure.
    serverSelectionTimeoutMS: 8_000,
    // Sized for a dashboard: several concurrent aggregations per request.
    maxPoolSize: 20,
    minPoolSize: 2,
    // Analytics reads may legitimately take a few seconds on a cold cache.
    socketTimeoutMS: 45_000,
  });

  logger.info('MongoDB connected', { database: mongoose.connection.name });

  if (syncIndexes) {
    // Sequential, not parallel: concurrent index builds contend for the same
    // write lock and produce confusing partial-failure states.
    for (const m of ALL_MODELS) {
      await m.syncIndexes();
    }
    logger.info('MongoDB indexes synchronized', { collections: ALL_MODELS.length });
  }
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.connection.close();
}

export function mongoHealthy(): boolean {
  // 1 === connected
  return mongoose.connection.readyState === 1;
}

/** Drops every collection. Guarded so it can only ever run against a test DB. */
export async function dropTestDatabase(): Promise<void> {
  const name = mongoose.connection.name;
  if (!name || !/test/i.test(name)) {
    throw new Error(`Refusing to drop database '${name}': its name must contain "test".`);
  }
  await mongoose.connection.dropDatabase();
}

export { mongoose };
