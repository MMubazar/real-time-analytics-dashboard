# Real-Time Business Analytics Platform — Design

**Date:** 2026-07-28
**Status:** Approved

## Purpose

A production-shaped, multi-tenant business analytics platform. Operators log in, pick a
date range and a set of filters, and read seven metric families (revenue, users, traffic,
orders, products, sessions, conversions) as KPIs and charts. The numbers move without a
page refresh.

## Non-Goals

- No third-party analytics SDK. Events arrive through our own ingest endpoint.
- No billing, no email, no ML forecasting.
- No horizontal-scale operations work beyond making the design not preclude it
  (Socket.io runs behind a Redis adapter; the API holds no per-process state).

## Architecture

npm workspaces monorepo.

```
apps/api        Express 5 + Clean Architecture (4 layers, dependencies point inward)
apps/web        Next.js 16 App Router + Redux Toolkit
packages/shared TypeScript DTOs, enums, and Zod schemas used by BOTH sides
```

`packages/shared` is the contract. A response shape changes in one file or it does not
change. This is the main defense against client/server drift.

### apps/api layers

| Layer | Contains | May import |
|---|---|---|
| `domain` | Entities, value objects, domain errors, repository **interfaces** | nothing |
| `application` | Use cases, ports (`ICacheService`, `IEventBus`, `ILogger`, `ITokenService`) | `domain` |
| `infrastructure` | Mongoose models + repository impls, Redis cache, Socket.io bus, JWT, Pino | `domain`, `application` |
| `presentation` | Express app, routes, controllers, middleware, Swagger | `application`, `domain` |

Composition happens in exactly one file, `infrastructure/container.ts`. Use cases receive
their dependencies as constructor arguments and never import a concrete adapter. That is
what makes the use-case unit tests run with no database and no Redis.

An ESLint `no-restricted-imports` rule enforces the table above, so the boundary is
checked by CI rather than by good intentions.

## Data model (MongoDB)

Six collections. Analytics reads are served by aggregation pipelines, not by
application-side loops.

- `organizations` — tenant root.
- `users` — `{ email, passwordHash, role, orgId }`. Roles: `admin | manager | viewer`.
- `products` — `{ orgId, name, sku, category, price }`.
- `events` — the wide fact collection: `{ orgId, type, sessionId, userId?, ts, country, region, device, browser, path?, productId?, revenue? }`.
- `orders` — `{ orgId, userId, items[], total, status, country, region, device, createdAt }`.
- `sessions` — `{ orgId, userId?, startedAt, endedAt, durationSec, pageViews, device, country, region, bounced, converted }`.

Compound indexes lead with `orgId` then the time field, then the filter dimensions, so
every dashboard query is a bounded index range scan inside one tenant.

### Aggregation strategy

- **Time series** — `$match` on `orgId` + range + dimensions, then `$dateTrunc` to the
  requested granularity (`hour | day | week | month`), then `$group`. `$dateTrunc` keeps
  bucketing in the engine and stays correct across month lengths and DST.
- **Comparisons** — one pipeline, `$facet` with a `current` and a `previous` branch over
  the shifted range. Deltas are computed once, server-side, so every KPI card ships its
  own percentage change.
- **Breakdowns** — `$group` by dimension, `$sort`, `$limit` for pie/bar.
- **Heatmap** — `$group` on `{ dow: $dayOfWeek, hour: $hour }` over sessions.
- **Funnel** — `$facet` counting distinct sessions per stage
  (`pageview → add_to_cart → checkout_start → purchase`).

## Caching (Redis)

Cache-aside at the use-case seam through the `ICacheService` port, so no use case knows
Redis exists.

- Key: `analytics:v1:{org}:{metric}:{sha1(normalized-filters)}`. Filters are normalized
  (sorted keys, ISO-truncated dates) before hashing so equivalent requests share a slot.
- Tiered TTL: overview 30s, time series 60s, heavy breakdowns/heatmap 300s.
- **Tag invalidation without `KEYS`**: every write registers its key in a Redis set
  `tag:org:{org}`. Ingesting an event does `SMEMBERS` → `DEL` → drop the set. `KEYS` is
  O(n) against the whole keyspace and is never used.
- Responses carry `X-Cache: HIT | MISS` so the cache is observable from the browser.

## Real time (Socket.io)

- JWT verified during the handshake; an unauthenticated socket never joins a room.
- Each socket joins `org:{orgId}`, which is also the tenant isolation boundary.
- Server emits `metrics:tick` (KPI deltas), `activity:new` (live feed row), and
  `notification:new` (threshold alerts).
- `@socket.io/redis-adapter` so multiple API instances fan out correctly.
- The seeded simulator emits synthetic events on an interval; the same code path serves
  real `POST /events` traffic, so live mode is not a special case.

## Frontend

- **Server Components** render the dashboard shell and fetch the first paint server-side
  (SSR), so the page is useful before any JS executes.
- **Redux Toolkit** owns client state: `authSlice`, `filtersSlice`, `realtimeSlice`,
  `uiSlice`. **RTK Query** owns server state, caching, and refetch-on-filter-change.
  Socket pushes are merged into the RTK Query cache via `updateQueryData`, so live
  updates and fetched data land in one place instead of two.
- **Charts** — Chart.js 4 through `react-chartjs-2` (line, bar, pie, area) plus a
  hand-built CSS-grid heatmap. All chart components are `next/dynamic` with SSR off, so
  Chart.js stays out of the server bundle and out of the initial JS payload.
- **Tables** — server-side pagination; `@tanstack/react-virtual` for the activity feed
  and the wide orders table.
- **Export** — CSV via Papaparse, PDF via jsPDF + autotable, both client-side against
  the already-fetched page plus an explicit "export all" server route.

## Security

Helmet, CORS allowlist, `express-rate-limit`, Zod validation on every input boundary,
bcrypt password hashing, 15-minute access tokens, rotating refresh tokens stored **hashed**
in Redis so logout and reuse-detection actually work, and RBAC enforced by middleware
before any controller runs. Every log line and error response carries a request ID.

## Testing

- **Unit** — domain value objects and every use case, driven by in-memory fake
  repositories and a fake cache. No Mongo, no Redis, fast.
- **Integration** — Supertest against the real Express app with a real local MongoDB
  test database, covering auth, RBAC denials, pagination, and cache HIT/MISS.
- **Component** — Testing Library over KPI cards, filter bar, and table.

## Deliverables

Swagger UI at `/api/docs`, Dockerfiles for both apps, `docker-compose.yml` for the full
stack, seed script, and `README` + `docs/ARCHITECTURE.md` + `docs/API.md`.

## Verification

`npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, then boot the stack
against the local MongoDB/Redis and confirm a live-updating dashboard.
