# Deployment

---

## Requirements

| | Minimum | Why that floor |
|---|---|---|
| Node | 20.11 | Native `fetch`, stable test runner APIs |
| MongoDB | **5.0** | `$dateTrunc` — every time series depends on it |
| Redis | 6.0 | The token service avoids `GETDEL` (6.2+) via Lua for exactly this reason |

MongoDB 5.0 is a hard floor, not a recommendation. On 4.x every bucketed query fails.

---

## Environment

One `.env` at the repo root; both apps read it. `cp .env.example .env` and work through it.

### Must change for production

```bash
# 48 bytes of entropy each. Different values — reusing one secret for both means a
# leaked access token can be replayed as a refresh token.
JWT_ACCESS_SECRET=$(openssl rand -hex 48)
JWT_REFRESH_SECRET=$(openssl rand -hex 48)
```

The config schema refuses to boot on a secret under 32 characters. Failing at startup is
better than warning into a log nobody reads.

### Worth reviewing

| Variable | Default | Notes |
|---|---|---|
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated allowlist. A rejected origin gets a clear error, not a silently missing header. |
| `BCRYPT_ROUNDS` | `10` | ~80ms per hash. Raise as hardware improves; each +1 doubles cost. |
| `RATE_LIMIT_MAX` | `300`/min | Keyed by user id when authenticated. |
| `AUTH_RATE_LIMIT_MAX` | `10`/min | Keyed by IP **and** email. |
| `CACHE_TTL_*` | 30 / 60 / 300s | Overview / series / heavy. Lower means fresher and more load. |
| `SIMULATOR_ENABLED` | `false` in prod | **Leave off.** It writes synthetic events into real tenants. |
| `LOG_LEVEL` | `info` | `silent` in tests; `debug` locally. |

### Client-side values are baked in at build time

`NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SOCKET_URL` are inlined into the client bundle by
Next, not read at runtime. An image built for staging **cannot** be promoted to
production — that is why they are Docker build args, not runtime env.

---

## Docker

```bash
cp .env.example .env
# set the two JWT secrets first

docker compose up -d --build
docker compose run --rm api node apps/api/dist/scripts/seed.js   # optional demo data
docker compose logs -f api
```

Web on `:3000`, API on `:4000`, Swagger at `/api/docs`.

### What compose does

- **Health-gated startup.** `api` waits on `service_healthy` for both stores, using real
  commands (`mongosh --eval`, `redis-cli ping`) rather than port probes. The port opens
  well before MongoDB accepts queries; without this the API boots, fails to connect, and
  exits.
- **Redis eviction.** `maxmemory 256mb` with `allkeys-lru`. The cache is disposable and
  every entry has a TTL, so evicting the least-recently-used entry under pressure is
  correct. The default `noeviction` would start failing writes instead.
- **Service names, not localhost.** Inside the network each container has its own
  loopback. `CORS_ORIGINS` is the exception — it is the *browser's* origin, so it must be
  the host's published port.

### What the images do

Both are multi-stage, run as the non-root `node` user, and use `dumb-init` as PID 1.
That last one matters: without an init, PID 1 is Node, which does not forward `SIGTERM`
to children — so the graceful shutdown handler never runs and the orchestrator resorts
to `SIGKILL`.

- **API** — `deps` → `build` → `prod-deps` (`--omit=dev`) → runtime. The runtime stage
  carries compiled JS and production dependencies only; no TypeScript, no Vitest, no
  compiler.
- **Web** — Next `output: 'standalone'` traces the exact module graph the server needs.
  Copying that instead of `node_modules` is the difference between ~150MB and ~1GB.
  `.next/static` is not part of the trace and is copied separately, or every asset 404s.

Manifests are copied before source, so a code-only change reuses the cached install layer.

---

## Manual deployment

```bash
npm ci
npm run build                       # shared → api → web

# API — needs only dist/ plus production deps
NODE_ENV=production node apps/api/dist/main.js

# Web
NODE_ENV=production npm run start --workspace @analytics/web
```

Behind a reverse proxy, forward `/api/*`, `/health`, and **`/socket.io/*`** to the API.
That last one is easy to miss and produces a dashboard that loads but never updates.

nginx needs an explicit upgrade for WebSocket:

```nginx
location /socket.io/ {
    proxy_pass http://api:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 300s;          # longer than the 25s ping interval
}
```

`app.set('trust proxy', 1)` is already set, so `req.ip` and the rate limiter see the real
client. It trusts exactly one hop rather than `true` — trusting the whole
`X-Forwarded-For` chain lets a client prepend a fake address and evade limits.

---

## Indexes

Index creation runs on boot **outside** production only:

```ts
syncIndexes: !isProduction()
```

Foreground index builds hold a write lock. Doing that during a rolling deploy is how a
deploy becomes an outage. In production, run it once as a deliberate step:

```bash
NODE_ENV=production node -e "
  require('./apps/api/dist/infrastructure/database/models')
    .ALL_MODELS.reduce((p,m)=>p.then(()=>m.syncIndexes()), Promise.resolve())
"
```

Verify a query is using its index before trusting the deployment:

```js
db.orders.find({ organizationId: ObjectId('…'), createdAt: { $gte: ISODate('2026-06-01') } })
         .explain('executionStats').executionStats
// want: IXSCAN, and totalDocsExamined close to nReturned
```

A `COLLSCAN` here means an index is missing or the predicate order is wrong.

---

## Scaling

The API holds no per-process state, so it scales horizontally as-is.

`@socket.io/redis-adapter` is already wired, so an ingest handled by one instance reaches
a dashboard connected to another. Sticky sessions are **not** required for correctness —
polling and WebSocket both work through the adapter — but they reduce reconnect churn.

MongoDB is the first thing to feel load. In order: confirm index usage, raise cache TTLs,
add a read replica and route analytics reads to it, then consider pre-aggregated rollups
for ranges beyond a quarter.

---

## Production checklist

- [ ] `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are fresh, distinct, 48+ bytes
- [ ] `NODE_ENV=production`
- [ ] `SIMULATOR_ENABLED=false`
- [ ] `CORS_ORIGINS` lists only real front-end origins
- [ ] MongoDB has authentication enabled and is not publicly reachable
- [ ] Redis has a password or is network-isolated
- [ ] TLS terminates at the proxy; `/socket.io/*` is forwarded with the upgrade headers
- [ ] Indexes built as a deliberate step, verified with `explain`
- [ ] `/health` wired to the orchestrator's probe
- [ ] Log aggregation collecting the JSON output; confirm `password` and token fields are redacted
- [ ] MongoDB backups scheduled and a restore actually tested
- [ ] `BCRYPT_ROUNDS` reviewed against current hardware
- [ ] Consider dropping the `27017`/`6379` host port mappings from compose

---

## Troubleshooting

**Dashboard loads, numbers never move.** `/socket.io/*` is not being proxied, or the
upgrade headers are missing. The connection badge in the header shows `Offline`. Check
`curl "http://localhost:4000/socket.io/?EIO=4&transport=polling"` returns 200.

**Every chart empty, no error.** The database was never seeded, or the range predates the
data. `npm run seed`, then pick "30 days".

**KPI deltas all show `—`.** Correct behavior, not a bug: the preceding period has no
data, so `changePct` is `null` rather than a false `0%`. Seed a longer window
(`SEED_DAYS=90`) or narrow the range.

**Refresh returns 401 `TOKEN_REUSED` immediately after login.** The client fired
concurrent refreshes. Rotation is atomic, so the second one presents a consumed token and
the family is revoked by design. Serialize refreshes behind one in-flight promise.

**`X-Cache` always `MISS`.** Redis is unreachable. The API degrades to uncached reads
rather than failing, so check `/health` — `dependencies.redis` will read `down`.

**Startup dies with "Invalid environment configuration".** Intentional. The message names
every offending variable; `cp .env.example .env` and fill them in.

**Integration tests refuse to run.** `MONGODB_URI_TEST` must be set and must differ from
`MONGODB_URI`. The suite drops its database and refuses any whose name lacks `test`.
