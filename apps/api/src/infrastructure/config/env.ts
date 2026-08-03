import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

/**
 * Configuration is read once, validated once, and frozen.
 *
 * Reading `process.env` at the point of use is how a service ends up booting
 * successfully and then failing thirty minutes later on the first request that
 * touches an unset variable. Parsing everything up front turns that into a
 * startup crash with a precise message.
 */

// The monorepo keeps one .env at the root so both apps share it. A local
// apps/api/.env still wins when present, which is what CI and Docker use.
for (const candidate of [
  resolve(process.cwd(), '.env'),
  resolve(__dirname, '../../../.env'),
  resolve(__dirname, '../../../../../.env'),
]) {
  if (existsSync(candidate)) {
    loadDotenv({ path: candidate, override: false });
  }
}

const durationSchema = z.string().regex(/^\d+[smhd]$/, 'must look like 15m, 24h, or 7d');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // `silent` is a real Pino level and the correct one for the test suite: a run
  // that emits every warn and error line buries the actual assertion output.
  LOG_LEVEL: z
    .enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info'),

  API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  API_HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((raw) =>
      raw
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),

  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  MONGODB_URI_TEST: z.string().optional(),

  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  REDIS_PREFIX: z.string().default('analytics'),

  // 32 characters is the floor for a signing key that should resist offline
  // brute force. Refusing to boot with a short secret is safer than warning.
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 chars'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 chars'),
  JWT_ACCESS_TTL: durationSchema.default('15m'),
  JWT_REFRESH_TTL: durationSchema.default('7d'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),

  CACHE_TTL_OVERVIEW: z.coerce.number().int().min(0).default(30),
  CACHE_TTL_TIMESERIES: z.coerce.number().int().min(0).default(60),
  CACHE_TTL_HEAVY: z.coerce.number().int().min(0).default(300),

  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(250).default(2000),
  SIMULATOR_EVENTS_PER_TICK: z.coerce.number().int().min(1).max(200).default(6),

  SEED_DAYS: z.coerce.number().int().min(1).max(400).default(90),
  SEED_DEMO_PASSWORD: z.string().min(8).default('Password123!'),

  /** Tenant that self-service sign-ups join when they create no organization. */
  DEFAULT_ORG_SLUG: z.string().default('acme-retail'),
});

export type Env = z.infer<typeof envSchema>;

function parseEnv(): Env {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const lines = result.error.issues.map(
      (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    // Thrown, not `process.exit`, so tests can assert on it.
    throw new Error(
      `Invalid environment configuration:\n${lines.join('\n')}\n\n` +
        'Copy .env.example to .env and fill in the missing values.',
    );
  }

  return result.data;
}

let cached: Env | null = null;

export function env(): Env {
  cached ??= parseEnv();
  return cached;
}

/**
 * Integration tests point at a throwaway database. Falling back to `MONGODB_URI`
 * would let a test run drop development data, so the test URI must differ.
 */
export function mongoUri(): string {
  const config = env();
  if (config.NODE_ENV === 'test') {
    if (!config.MONGODB_URI_TEST) {
      throw new Error(
        'NODE_ENV=test requires MONGODB_URI_TEST so tests cannot touch the development database.',
      );
    }
    if (config.MONGODB_URI_TEST === config.MONGODB_URI) {
      throw new Error(
        'MONGODB_URI_TEST must not equal MONGODB_URI; the test suite drops its database.',
      );
    }
    return config.MONGODB_URI_TEST;
  }
  return config.MONGODB_URI;
}

export function isProduction(): boolean {
  return env().NODE_ENV === 'production';
}

/** Reset the memoized config. Test-only. */
export function resetEnvCache(): void {
  cached = null;
}
