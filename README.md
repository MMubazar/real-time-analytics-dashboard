# Real-Time Business Analytics Platform

A multi-tenant analytics platform: seven metric families, live-updating charts, and
MongoDB aggregation pipelines behind a tiered Redis cache. Built on Clean
Architecture with the dependency rule enforced by lint rather than by convention.

**Stack** — Next.js 16 · React 19 · TypeScript 5.9 · Redux Toolkit 2 · Node 20+ ·
Express 5 · MongoDB 8 · Redis · Socket.io 4 · Chart.js 4

---

## Quick start

Requires **Node ≥ 20.11**, **MongoDB ≥ 5.0** (for `$dateTrunc`), and **Redis ≥ 6.0**.

```bash
npm install
cp .env.example .env

npm run build:shared     # the API and web both compile against this
npm run seed             # ~90 days of correlated traffic across 2 tenants
npm run dev              # API :4000 + web :3000
```

Open <http://localhost:3000>.

| Account | Password | Role | Can |
|---|---|---|---|
| `admin@acme.test` | `Password123!` | admin | everything, and query across tenants |
| `manager@acme.test` | `Password123!` | manager | read, export, ingest |
| `viewer@acme.test` | `Password123!` | viewer | read only — no export |
| `admin@northwind.test` | `Password123!` | admin | second tenant, for isolation checks |

API reference (Swagger UI): <http://localhost:4000/api/docs>

### Docker

```bash
cp .env.example .env
docker compose up -d --build
docker compose run --rm api node apps/api/dist/scripts/seed.js
```

---

## What it does

**Dashboard** — eight KPIs with period-over-period deltas and sparklines; revenue,
orders, users, traffic, products, sessions, and conversion sections.

**Charts** — line, bar, area, doughnut, a CSS-grid heatmap (day × hour), and a
conversion funnel. Every chart has an accessible table twin.

**Filters** — one filter row scopes the whole page: date range, granularity,
organization (admins only), region, country, device, and period comparison.

**Real time** — Socket.io pushes metric deltas, a live activity feed, and threshold
notifications. Ticks are merged into the RTK Query cache with `updateQueryData`, so the
chart lines themselves grow rather than only a badge updating. A built-in simulator
generates traffic so the dashboard visibly moves in development.

**Export** — CSV and PDF of the current view, client-side; plus a server-side CSV
route for the full filtered range.

---

## Architecture

npm workspaces monorepo:

```
packages/shared    DTOs, enums, Zod schemas — used by BOTH sides
apps/api           Express 5 on Clean Architecture
apps/web           Next.js App Router + Redux Toolkit
```

`packages/shared` is the contract. A response shape changes in one file or it does
not change — this is the main defense against client/server drift, and why the login
form validates with the same schema the API does.

### The four layers

| Layer | Contains | May import |
|---|---|---|
| `domain` | Entities, value objects, domain errors, repository **interfaces** | nothing |
| `application` | Use cases, ports (`ICacheService`, `IEventBus`, `ILogger`, `ITokenService`, `IClock`) | `domain` |
| `infrastructure` | Mongoose models + repository impls, Redis, Socket.io, JWT, Pino | `domain`, `application` |
| `presentation` | Express app, routes, controllers, middleware, Swagger | `application`, `domain` |

Composition happens in exactly one file — `infrastructure/container.ts`. It is the
only place that names both an interface and its concrete implementation.

**The dependency rule is enforced, not documented.** `eslint.config.mjs` declares
`no-restricted-imports` per layer, so an inward-pointing violation fails `npm run
lint`. Try adding `import mongoose from 'mongoose'` to anything under `domain/` and
watch it fail.

That inversion is what makes **124 API tests run in ~5 seconds**, most of them with
no database and no Redis at all.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the decisions and their
trade-offs.

---

## Notable engineering decisions

**Money is integer cents.** Floating-point currency drifts visibly when summed across
hundreds of thousands of orders, and a dashboard that disagrees with the finance
report is worthless. Aggregation sums `totalCents` and divides once, at the end.

**`$facet` for comparisons.** Current and previous period come from one pipeline over
a single index scan rather than two round trips. Comparison is on by default, so this
is the common path.

**Redis tag invalidation, never `KEYS`.** Each cached key is registered in a Redis SET
named after its tag; invalidation is `SUNION` → `DEL`. `KEYS` is O(whole keyspace) and
blocks Redis's single thread — on a warm cache it stalls every other client.

**Charts are zero-filled.** Aggregations omit empty buckets. Charted directly, a quiet
Sunday vanishes and every later point shifts one position left, misaligning the
current and previous series.

**Rotating refresh tokens.** Access tokens are stateless and last 15 minutes; refresh
tokens are stored **hashed** in Redis and rotate on every use. Presenting one twice
means two parties hold it, so the whole token family is revoked. That turns a silent
indefinite session hijack into one forced re-login.

**RTK Query serializes refreshes.** Eight dashboard queries 401 together when a token
expires. Without a shared in-flight promise, all eight would post their own refresh —
the first succeeds and the other seven present an already-rotated token, which the API
correctly treats as theft and logs the user out.

**A colour palette that was measured, not chosen.** Every series colour was checked
with a contrast/CVD validator. The result constrains the UI: the device breakdown is a
3-slice doughnut because only the first three categorical slots clear the separation
floors when *any* pair may be compared, and the region breakdown is a horizontal bar
because six regions cannot be safely coloured as six slices. See
[`docs/DATA-VISUALIZATION.md`](docs/DATA-VISUALIZATION.md).

**No dual-axis charts, anywhere.** Two y-scales let the alignment be arbitrary, which
invents a correlation the data does not contain. Revenue (currency) and orders (count)
are two cards, not one card with two axes.

---

## Scripts

| Command | Does |
|---|---|
| `npm run dev` | API and web together, both watching |
| `npm run seed` | Reset and regenerate the dataset (`SEED_DAYS=30` to shorten) |
| `npm run build` | shared → api → web |
| `npm test` | All 160 tests |
| `npm run test:api` | 124 API tests (unit + integration) |
| `npm run typecheck` | Every workspace |
| `npm run lint` | Includes the layer-boundary rules |
| `npm run docker:up` | Full stack in Docker |

---

## Testing

**160 tests.**

- **Unit (76)** — value objects and every use case, against in-memory fakes. No
  database, no Redis, no network. Covers the account-enumeration timing guard, cache
  hit/miss, cross-tenant key separation, funnel clamping, and per-bucket ratio
  derivation.
- **Integration (48)** — Supertest against the real Express app, real aggregation
  pipelines, and real Redis. Covers RBAC denials, tenant isolation, refresh-token
  reuse detection, cache `HIT`/`MISS` headers, zero-filled series, and pagination
  consistency.
- **Component (28)** — Testing Library over the KPI card, chart card, and data table.
- **Live-patch guards (8)** — that a socket tick can never be applied to another
  tenant's cached data, never to a historical range, and never introduce a metric the
  series does not carry.

The integration suite needs MongoDB and Redis running. `MONGODB_URI_TEST` must differ
from `MONGODB_URI`; the suite drops its database and refuses to run against one whose
name does not contain `test`.

```bash
npm run test:api -w @analytics/api          # everything
npm run test:unit -w @analytics/api         # no infrastructure needed
```

---

## Documentation

| Document | Covers |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Layers, data model, indexes, caching, real time |
| [`docs/API.md`](docs/API.md) | Endpoints, auth flow, error codes |
| [`docs/DATA-VISUALIZATION.md`](docs/DATA-VISUALIZATION.md) | The validated palette and the constraints it imposes |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Docker, environment, production checklist |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Phased plan for what to build next, and what not to |
| `/api/docs` | Swagger UI, live against the running API |

---

## Known limitations

Stated plainly rather than left to be discovered:

- **The access token is in `localStorage` and mirrored to a readable cookie.** An
  `httpOnly` cookie would resist XSS token theft, but the token is needed by client
  code for the `Authorization` header and the Socket.io handshake. Since it is already
  in `localStorage` — readable by any XSS — the cookie adds no new exposure. The real
  mitigations are the 15-minute lifetime and server-side rotation.
- **SSR covers the shell and the KPI row, not the charts.** `/dashboard` is an async
  Server Component: it reads the auth cookie, fetches the overview server-side, and
  renders the nav, filter bar, and all eight KPI cards with real figures before any
  JavaScript runs. The charts are deliberately excluded — they are `next/dynamic` with
  `ssr: false` because Chart.js measures a canvas that does not exist on the server.
  So a no-JS visitor gets the numbers but not the graphs.
- **`syncIndexes()` runs on boot outside production.** Index creation belongs in a
  deliberate migration step, not in a rolling deploy.
- **The activity feed de-duplicates by id in a bounded buffer.** After 100 items, an
  older duplicate could reappear. Harmless for a live feed; not an audit log.
- **No rate limiting on the WebSocket.** A client can open sockets up to the OS limit.
  Production would want a per-tenant connection cap.

---

## License

MIT
