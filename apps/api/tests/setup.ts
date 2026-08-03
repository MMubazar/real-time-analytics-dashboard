/**
 * Test environment.
 *
 * `NODE_ENV=test` is set before anything imports the config module, which is what
 * routes `mongoUri()` to `MONGODB_URI_TEST`. That function refuses to fall back to
 * the development URI, so a misconfigured run fails loudly instead of dropping the
 * development database.
 */
process.env['NODE_ENV'] = 'test';

// Deterministic, weak-but-valid secrets. Real ones would only make the fixture
// noisier; the config schema just requires 32 characters.
process.env['JWT_ACCESS_SECRET'] ??= 'test-access-secret-0123456789abcdefghij';
process.env['JWT_REFRESH_SECRET'] ??= 'test-refresh-secret-0123456789abcdefghij';

// The lowest cost bcrypt allows. At the production 10 rounds each hash costs ~80ms,
// and a suite that logs in a few dozen times would spend most of its wall-clock in
// key derivation.
process.env['BCRYPT_ROUNDS'] ??= '4';

process.env['MONGODB_URI'] ??= 'mongodb://127.0.0.1:27017/analytics';
process.env['MONGODB_URI_TEST'] ??= 'mongodb://127.0.0.1:27017/analytics_test';
process.env['REDIS_URL'] ??= 'redis://127.0.0.1:6379';
// Namespaced so a test run cannot evict or read development cache entries.
process.env['REDIS_PREFIX'] ??= 'analytics-test';

process.env['LOG_LEVEL'] ??= 'silent';
process.env['SIMULATOR_ENABLED'] = 'false';
// Rate limits high enough that a fast suite is not throttled mid-run.
process.env['RATE_LIMIT_MAX'] ??= '10000';
process.env['AUTH_RATE_LIMIT_MAX'] ??= '10000';
