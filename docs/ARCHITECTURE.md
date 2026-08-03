# Architecture

How the system is put together, and why each decision went the way it did.

---

## 1. The monorepo

```
packages/shared    Types, enums, Zod schemas, date helpers
apps/api           Express 5, Clean Architecture
apps/web           Next.js 16 App Router, Redux Toolkit
```

`packages/shared` exists because the alternative is worse. Without it, a response
shape lives in two places and the two drift: the API starts returning `changePct: null`
and the client keeps rendering `0%`. With it, `MetricValue` is declared once and both
sides fail to compile when it changes.

It also means the login form validates with the *same* `loginSchema` the API uses, so
the client cannot accept a password the server will reject.

**Module format.** `shared` compiles to CommonJS. It is consumed by a CommonJS API
build and by Next's bundler, and CJS is the one format both read without a dual-build
step or `.js` import suffixes throughout.

---

## 2. The four layers

```
┌─────────────────────────────────────────┐
│ presentation   Express, routes, Swagger │──┐
├─────────────────────────────────────────┤  │
│ infrastructure Mongo, Redis, Socket.io  │──┤
├─────────────────────────────────────────┤  │  imports
│ application    Use cases, ports         │◀─┘  point
├─────────────────────────────────────────┤     inward
│ domain         Entities, interfaces     │◀────────────
└─────────────────────────────────────────┘
```

`domain` imports nothing — not Mongoose, not Express, not even a date library beyond
the shared helpers. `application` may import `domain`. `infrastructure` and
`presentation` may import both.

### The rule is enforced

`eslint.config.mjs` declares `no-restricted-imports` per layer:

```js
{
  files: ['apps/api/src/domain/**/*.ts'],
  rules: { 'no-restricted-imports': ['error', { patterns: [
    { group: ['**/application/**', '**/infrastructure/**', '**/presentation/**'] },
    { group: ['mongoose', 'ioredis', 'express', 'socket.io', 'jsonwebtoken', 'bcryptjs'] },
  ]}]}
}
```

An architecture diagram in a README decays. A lint rule does not.

### What the inversion actually buys

The payoff is concrete: **76 unit tests run in ~1.6 seconds with no database and no
Redis.** `GetDashboardOverviewUseCase` takes four repository interfaces, a cache port,
and a clock port. In production those are Mongo and Redis; in tests they are a `Map`
and a fixed `Date`. Both exercise the same code, including the caching branch.

Compare the alternative — a use case that imports `OrderModel` directly. Testing the
"skip the extra traffic query when comparison is off" behaviour would then require a
live database, a fixture, and a spy on Mongoose internals.

### Composition

One file: `infrastructure/container.ts`. It is the only module that mentions both
`ICacheService` and `RedisCacheService`. Everything else depends on the interface.

`Container` is grouped rather than flat — `container.useCases.getOverview`,
`container.repositories.orders` — so a controller receives use cases and structurally
cannot reach a repository.

---

## 3. Data model

Six collections, all tenant-scoped.

| Collection | Time field | Holds |
|---|---|---|
| `organizations` | — | Tenant root |
| `users` | `createdAt` | Auth + role + tenant |
| `products` | `createdAt` | Catalog |
| `events` | `ts` | The wide fact table: pageviews, clicks, funnel stages |
| `orders` | `createdAt` | Purchases, with line items |
| `sessions` | `startedAt` | Visitor sessions |

### Index design

Every compound index follows one shape:

```
{ organizationId: 1, <timeField>: -1, ...dimensions }
```

Equality on the tenant, then a range on time, then the filter dimensions — the ESR
rule. This lets MongoDB seek straight to one tenant's slice of one window.

Leading with the time field instead would make every dashboard query scan across all
tenants and discard most of what it read. On the `events` collection — the largest by
an order of magnitude — that is the difference between a bounded seek and a collection
scan.

The `events` time field is named `ts`, not `timestamp`. Index key names are stored per
entry, and this is the collection with the most entries.

### Two fields that are deliberately *not* stored

**`bounced`** is derived, in both the entity (`pageViews <= 1 && !converted`) and the
pipeline (`BOUNCED_EXPR`). A stored copy could be written once and never corrected,
and then the bounce rate could not be reconciled with the sessions it came from. A
unit test evaluates the pipeline expression by hand against the entity to pin the two
together.

**`createdAt` on `events`.** `ts` is the event time; a separate insertion timestamp
would add 8 bytes per document to the largest collection for no analytical value.

---

## 4. Aggregation

### `$dateTrunc` for bucketing

```js
{ $dateTrunc: { date: '$ts', unit: 'day', startOfWeek: 'sunday' } }
```

Chosen over `$dateToString` formatting or a `{ $year, $month, $day }` composite: it
returns a real `Date` so the client needs no parsing, it handles month lengths and week
boundaries correctly, and it groups on a single value.

No `timezone` is passed, so truncation is UTC — matching `truncateUtc()` in the shared
package, which the zero-fill step uses to generate expected bucket timestamps. Passing
a timezone here without changing that helper would silently misalign every series by
the server's offset.

**MongoDB 5.0+ is therefore a hard requirement.**

### `$facet` for comparisons

Comparison is on by default, so it is the hot path. One `$match` spanning both windows,
then two `$facet` branches:

```js
{ $match: { organizationId, createdAt: { $gte: previous.from, $lte: current.to } } },
{ $facet: {
    current:  [{ $match: { createdAt: { $gte: current.from,  $lte: current.to  } } }, ...group],
    previous: [{ $match: { createdAt: { $gte: previous.from, $lte: previous.to } } }, ...group],
}}
```

One index walk instead of two, and one round trip instead of two.

### Revenue in integer cents

Every revenue pipeline sums `totalCents` and divides by 100 in a final `$project`.
Summing decimals drifts: 0.01 added ten thousand times lands at 100.00000000000167 in
IEEE-754. A unit test pins this.

`Money.fromDecimal` is the one lossy boundary in the system, and it is documented as
such — `1.005` is stored as 1.00499999999999989 before it even arrives, so it rounds
to 100 cents and no rounding mode can change that.

### The funnel counts distinct sessions

```js
{ $group: { _id: { sessionId: '$sessionId', type: '$type' } } },  // collapse pairs
{ $group: { _id: '$_id.type', sessions: { $sum: 1 } } }           // count them
```

Two stages, because counting raw events would let a visitor who reloaded a page five
times push a stage above 100%. The two-step group is also why `$addToSet` is avoided —
that would build one enormous in-memory array per stage and risk the 100MB group limit.

Real streams are non-monotonic: someone can reach checkout from a saved cart with no
pageview in the window. `GetConversionFunnelUseCase` clamps each stage against the one
above it, or drop-off goes negative and the funnel renders wider at the bottom.

### Zero-filling

Aggregations only return buckets containing documents. Charted directly, a quiet Sunday
vanishes and every later point shifts one position left — which also misaligns the
current series against the previous one, making the comparison wrong rather than merely
sparse.

`densify()` walks the full bucket list from `bucketRange()` and fills gaps with zero.
The heatmap does the same thing for its 168 cells.

**Ratio metrics are derived per bucket**, from that bucket's own numerator and
denominator. Averaging per-bucket rates would weight a 3-session Tuesday the same as a
3,000-session Friday. This is why a session bucket carries `bounced` alongside
`sessions` — and why the helper numerators are stripped from the response afterwards.

### `allowDiskUse` is off

Every pipeline is bounded by an indexed tenant + time range and groups into at most a
few hundred buckets, so it should never approach the 100MB limit. Enabling disk use
would mask a missing index by turning a fast query into a slow one that still returns.

---

## 5. Caching

Cache-aside at the use-case seam, through `ICacheService`. No use case knows Redis
exists.

### Keys

```
analytics:v1:{organizationId}:{namespace}:{sha1(canonical-filters):16}
```

The filter fragment is hashed because an ISO range plus four dimensions plus a metric
list runs well past a comfortable key length. **The organization id stays in cleartext**
— a cross-tenant cache hit is the worst bug this system could have, so that part must be
readable when inspecting Redis rather than hidden inside a digest.

`AnalyticsQuery.cacheKeyPart()` canonicalizes: absent dimensions are omitted rather than
rendered as `undefined`, so `?device=` and no device share one slot.

Bumping `v1` invalidates everything at once.

### Tag invalidation, never `KEYS`

The obvious way to invalidate a tenant is `KEYS analytics:*:orgX:*` then `DEL`. `KEYS`
is O(total keyspace) and blocks Redis's single thread for the whole scan — on a warm
cache it stalls every other client, including readers.

Instead every write registers its key in a SET named `tag:org:{id}`. Invalidation is
`SUNION` → chunked `DEL` → drop the sets. O(keys for that tag).

The sets get a TTL longer than any entry they track, so they cannot grow unbounded.

### TTL tiers

| Namespace | TTL | Why |
|---|---|---|
| overview | 30s | Most-requested payload; absorbs many clients polling at once |
| timeseries, tables | 60s | Moderate cost, moderate volatility |
| breakdowns, funnel, heatmap, products | 300s | Expensive, and stable within a window |

### Failures degrade, they do not fail

Every cache method swallows Redis errors and reports a miss. If Redis is down the
dashboard is slower, not offline. The one exception is `invalidateTags`, logged at
`error` — a silent failure there means knowingly serving stale numbers.

`enableOfflineQueue: false` on the cache client is deliberate: with the default,
commands issued during an outage queue in memory and then fire all at once on reconnect,
against requests that have long since timed out.

### The invalidation ordering

`IngestEventsUseCase` does three things in a fixed order:

1. **Persist.** A dropped write is data loss; a dropped push is a stale card the next
   poll repairs.
2. **Invalidate the tenant tag.** Skipping this would show the pushed delta on the KPI
   cards while a cached aggregate served the old total — the dashboard visibly
   disagreeing with itself.
3. **Publish.** Wrapped in try/catch and logged, never thrown: a WebSocket failure must
   not turn a successful ingest into a 500 and prompt a retry that double-counts.

---

## 6. Real time

### Handshake authentication

The JWT is verified in Socket.io middleware, before `connection` fires. A socket that
fails never joins a room, so there is no window in which an anonymous connection is
subscribed to tenant data.

The token is read from `handshake.auth.token`, not a query parameter — query strings are
logged by proxies, which would put a bearer token in access logs.

### Rooms are the tenant boundary

Emits address `org:{organizationId}`, never broadcast. A client has no way to name a
room it was not placed in.

### Attach order is load-bearing

```js
const httpServer = createServer(app);        // Express first
container.socketGateway.attach(httpServer);  // then Socket.io
```

engine.io's `attach` snapshots the server's existing `request` listeners, removes them,
and installs one of its own that handles `/socket.io/*` and forwards everything else to
the snapshot.

Reversed, that snapshot is empty and **both** listeners run for every handshake:
engine.io writes its response, Express fails to match the path, 404s, and throws
`ERR_HTTP_HEADERS_SENT` on an already-sent response — an uncaught exception that takes
the process down on the first WebSocket poll. This was a real bug, found by driving the
dashboard in a browser; a unit test would not have caught it.

### Live charts, not just live badges

A tick is applied twice on the client, deliberately:

- `tickReceived` updates client state — the active-visitor count and the "+N live" badge
  on the KPI cards.
- `applyLiveTick` patches the **cached chart series** through
  `analyticsApi.util.updateQueryData`, adding the deltas to the trailing bucket so the
  lines actually grow.

The alternative — invalidating tags on each tick — would refetch four endpoints every two
seconds for every connected client. That is a self-inflicted load test, not a feature.

Three guards make patching cached data safe, and all three are unit-tested:

1. **Trailing bucket only.** New activity belongs in the current bucket; earlier buckets
   are settled history.
2. **Live ranges only.** A tick describes *now*, so it may only touch a window that
   includes now. Applying it to last March would fabricate data — worse than a chart
   that does not move.
3. **Matching tenant only.** Socket rooms already scope delivery, but a stale socket
   during an organization switch could still deliver one, and a cross-tenant patch is
   the single worst bug this system could have.

The patch is additive and provisional: the next real refetch replaces it wholesale, so
any drift is bounded by the cache TTL rather than accumulating.

### Cross-instance fan-out

`@socket.io/redis-adapter` turns each emit into a Redis pub/sub message every instance
re-broadcasts locally, so an ingest on instance A reaches a dashboard on instance B.

The adapter needs its **own** connection pair: a client in subscriber mode cannot issue
ordinary commands, so sharing the cache client would break caching the moment the
adapter subscribed. Those two duplicates re-enable the offline queue the cache client
disables, because the adapter's own `SUBSCRIBE`/`UNSUBSCRIBE` lifecycle throws without
it during shutdown.

---

## 7. Authentication

**Access tokens** — stateless JWT, 15 minutes. Verifying costs no I/O.

**Refresh tokens** — stored server-side, **hashed** (SHA-256) in Redis, rotated on every
use, grouped into families.

The problem with pure JWT auth is that a signed token is valid until it expires and
cannot be withdrawn: "log out everywhere" is unimplementable and a stolen 7-day refresh
token is a 7-day breach. Server-side storage makes revocation real.

**Reuse detection.** Rotation is atomic — read-and-delete in one step. Presenting an
already-rotated token means two parties hold it, so the whole family is revoked and the
user must sign in again. That converts a silent indefinite hijack into one forced
re-login.

The read-and-delete uses a Lua script rather than `GETDEL`, which requires Redis 6.2+.
`EVAL` has been available since 2.6 and Redis runs the script atomically on its single
thread — identical semantics, far wider compatibility. (Found the hard way: the API
500'd on every refresh against Redis 6.0.)

The hash, rather than the token, is stored for the same reason passwords are hashed —
a dump of the keyspace must not be a set of usable credentials. Unsalted SHA-256 is
correct here: the input is 128 bits of UUID entropy, so there is no dictionary to attack
and lookup must be by exact digest.

**The user is re-read from the database on every request** rather than trusted from the
token claims. That costs one indexed lookup and buys correctness: a role downgrade takes
effect immediately instead of lingering for up to fifteen minutes.

### RBAC

Three roles, compared by **rank** rather than set membership, so `authorize(MANAGER)`
admits admins automatically and a new privileged role does not require auditing every
route.

| | Read | Ingest | Export | Cross-tenant |
|---|---|---|---|---|
| viewer | ✓ | | | |
| manager | ✓ | ✓ | ✓ | |
| admin | ✓ | ✓ | ✓ | ✓ |

Export is re-checked inside `ExportDataUseCase`, not only at the route — it is the one
read that produces a durable artifact leaving the system, so the rule lives next to the
code that produces the bytes.

### Tenant isolation

One choke point: `resolveQuery()` calls `User.resolveOrganizationId()`. A non-admin
passing someone else's `organizationId` is silently pinned back to their own — the id is
a filter hint, not a resource being addressed, so scoping is more useful than a 403.

Because every analytics controller builds its query there, isolation cannot be forgotten
in a new endpoint.

---

## 8. Frontend

### Server and client split

Layouts, pages, metadata, the theme bootstrap script, and the login page chrome are
Server Components with no client JavaScript.

**`/dashboard` fetches its own first payload.** It is an async Server Component that reads
the auth cookie and requests the overview server-side, so the nav, filter bar, and all
eight KPI cards render with real figures before any JavaScript executes. Two details make
that work:

- **The shell needs a server-known user.** `AppShell` gates on session state read from
  `localStorage`, which does not exist on the server — left alone it renders its
  "Restoring session…" branch during SSR and discards every server-rendered child. The
  dashboard layout therefore resolves the user server-side and passes it in. Only the
  *client's* verdict may trigger a redirect; the server's answer is a render hint.
- **The range must hash identically on both sides.** `rangeForPreset` truncates `to` to
  the start of the minute. Without that, the server and the client compute ranges
  milliseconds apart, hash to different cache keys, and the client discards the
  server-rendered payload and refetches immediately — losing the entire benefit.

The charts are excluded on purpose: they are `next/dynamic` with `ssr: false` because
Chart.js measures a canvas that does not exist during server rendering. A no-JS visitor
gets the numbers but not the graphs.

`force-dynamic` is set on both the page and the layout. Prerendering either would bake
one user's figures and identity into the build output.

### State ownership

- **RTK Query** owns all server state: caching, de-duplication, refetch on filter
  change, loading flags.
- **Hand-written slices** own client state only: `auth`, `filters`, `realtime`, `ui`.

Keeping that split strict avoids the usual mess of server data half-copied into local
reducers where it goes stale.

The store is created by a **factory**, not at module scope — a shared instance would
leak one user's state into another user's server render.

### One filter row

`filtersSlice` is the single source of truth, and the filter bar lives in the dashboard
*layout*. Per-chart filters would let two cards show different date ranges side by side,
which is the fastest way to make a dashboard contradict itself.

### Serialized token refresh

Eight dashboard queries 401 together when the access token expires. `baseQuery` holds a
single in-flight refresh promise; without it all eight would post their own refresh, the
first would succeed, and the other seven would present an already-rotated token — which
the API correctly treats as theft and logs the user out.

### Performance

- **Code splitting** — every chart is `next/dynamic` with `ssr: false`. Chart.js (~180kB)
  loads when a chart first mounts, and the four canvas charts share one chunk. It also
  needs a real canvas, which does not exist during server rendering.
- **Selective Chart.js registration** — controllers are registered individually rather
  than via `registerables`, which drops radar, polar-area, bubble, and scatter.
- **Virtualization** — `@tanstack/react-virtual` on the activity feed, which holds 100
  items and receives a new one every couple of seconds.
- **Server-side pagination** — the orders collection holds tens of thousands of rows per
  tenant.
- **Sparklines are hand-rolled SVG** — eight Chart.js canvases with eight animation loops
  for eight 52×20px traces would be absurd.
- **No skeleton on refetch** — the previous render is held at reduced opacity. A skeleton
  on every filter change causes a layout jump and destroys numbers mid-read.

### Sort allowlists

Client sort keys are validated against a per-resource allowlist in the use case. An
arbitrary field reaching `$sort` would let a caller sort on an unindexed field and force
an in-memory sort that MongoDB aborts past 100MB — and would probe for internal field
names.

The repository then maps the wire name to the stored field: `total` → `totalCents`.
MongoDB does **not** error when sorting an unknown field; it returns arbitrary order. So
without that mapping the table looks sorted and is not. (Also a real bug, also found by
driving the UI.)

---

## 9. Observability

Structured JSON via Pino, pretty-printed in development only.

Every request gets an id — honoured from an inbound `X-Request-Id` when it matches a
conservative allowlist, so an edge-initiated trace stays intact, but rejected otherwise
because an attacker-supplied value lands in log lines and response headers.

`req.log` is a child logger bound to that id, so every line emitted while handling a
request is correlatable without any call site remembering to include it.

Sensitive paths are redacted by Pino itself — `password`, `passwordHash`,
`accessToken`, `refreshToken`, `authorization`, `cookie` — so a call site that logs a
whole request object cannot leak credentials.

Errors are classified: a `DomainError` is expected, and its message is safe to return.
Anything else is a bug — logged in full, reported as a bare 500 with only the request
id. An unexpected error's text can contain a connection string or a query fragment.
