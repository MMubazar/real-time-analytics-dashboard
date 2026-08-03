# API Reference

Base URL `http://localhost:4000`, versioned prefix `/api/v1`.

Interactive reference with request/response examples: **<http://localhost:4000/api/docs>**
(raw document at `/api/docs.json`).

---

## Response envelope

Every success:

```json
{
  "success": true,
  "data": { },
  "meta": {
    "requestId": "3f1c…",
    "tookMs": 12.4,
    "cache": "HIT",
    "pagination": { "page": 1, "pageSize": 25, "total": 57, "totalPages": 3, "hasNext": true, "hasPrev": false }
  }
}
```

Every failure:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request validation failed",
    "details": [{ "path": "from", "message": "`from` must be on or before `to`" }]
  },
  "meta": { "requestId": "3f1c…" }
}
```

`meta.cache` is mirrored into an `X-Cache` header so the cache is visible in devtools
without expanding the body. `meta.pagination` appears only on paginated payloads.

### Error codes

| Code | Status | Means |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Bad input. `details` names the fields. |
| `UNAUTHENTICATED` | 401 | Missing or invalid token. Re-login. |
| `INVALID_CREDENTIALS` | 401 | Wrong email or password — deliberately not distinguished. |
| `TOKEN_EXPIRED` | 401 | Access token expired. **Refresh, do not re-login.** |
| `TOKEN_REUSED` | 401 | Refresh token replayed; the family was revoked. Re-login. |
| `FORBIDDEN` | 403 | Authenticated, insufficient role. |
| `NOT_FOUND` | 404 | Unknown route or resource. |
| `CONFLICT` | 409 | Already exists. |
| `RATE_LIMITED` | 429 | Slow down. |
| `INTERNAL` | 500 | Unexpected. Quote `meta.requestId`. |

The distinction between `UNAUTHENTICATED` and `TOKEN_EXPIRED` is what lets a client
refresh silently instead of bouncing the user to a login screen.

---

## Authentication

```
POST /api/v1/auth/login      { email, password }        → { user, tokens }
POST /api/v1/auth/register    { name, email, password, organizationName? }
POST /api/v1/auth/refresh     { refreshToken }          → { user, tokens }
POST /api/v1/auth/logout      { refreshToken }          → 204
GET  /api/v1/auth/me                                    → AuthenticatedUser
GET  /api/v1/organizations                              → OrganizationSummary[]  (admin)
```

Send `Authorization: Bearer <accessToken>` on everything else.

### The flow

```
login  →  accessToken (15 min)  +  refreshToken (7 days)
                │
        401 TOKEN_EXPIRED
                │
                ▼
       POST /auth/refresh  →  a NEW pair; the old refresh token is now dead
```

**Refresh tokens rotate on every use.** Presenting one twice means two parties hold it,
so the entire token family is revoked and the user must sign in again. A client that
fires several concurrent refreshes will trip this — serialize them behind one in-flight
request.

`register` does not accept a role. Creating an organization makes you its admin;
joining the default one makes you a viewer. A client-nominated role would be a trivial
privilege-escalation vector.

### Roles

| | Read | Ingest | Export | Cross-tenant | List tenants |
|---|---|---|---|---|---|
| `viewer` | ✓ | | | | |
| `manager` | ✓ | ✓ | ✓ | | |
| `admin` | ✓ | ✓ | ✓ | ✓ | ✓ |

`GET /organizations` returns every tenant on the platform — effectively the customer
list — so it is admin-only, checked both on the route and inside the use case. Other
roles get **403** rather than a single-item list: they are pinned to their own tenant
and have nothing to switch between.

---

## Shared filter parameters

Every analytics endpoint accepts these.

| Parameter | Required | Notes |
|---|---|---|
| `from` | ✓ | ISO datetime or `YYYY-MM-DD` |
| `to` | ✓ | Inclusive. On or after `from`, at most 366 days later. |
| `granularity` | | `hour \| day \| week \| month`, default `day`. Downgraded automatically if the request would exceed 750 points. |
| `organizationId` | | **Admin only.** Other roles are silently pinned to their own tenant. Get the list from `GET /organizations`. |
| `region` | | `north_america \| south_america \| europe \| middle_east \| asia_pacific \| africa` |
| `country` | | ISO 3166-1 alpha-2, e.g. `DE` |
| `device` | | `desktop \| mobile \| tablet` |
| `compare` | | Default `true`. Include the preceding equal-length period. |

`compare=false` is parsed as text, not coerced — `Boolean("false")` is `true`, which
would silently force comparisons on.

---

## Analytics

```
GET /api/v1/analytics/overview      8 KPIs with deltas + sparklines
GET /api/v1/analytics/timeseries    ?metrics=revenue,orders,sessions
GET /api/v1/analytics/revenue       revenue, orders, avg order value over time
GET /api/v1/analytics/traffic       pageviews, sessions, bounce rate over time
GET /api/v1/analytics/users         new + active users, with a running total
GET /api/v1/analytics/conversions   funnel: distinct sessions per stage
GET /api/v1/analytics/heatmap       168 cells, day-of-week × hour
GET /api/v1/analytics/breakdown     ?dimension=region&metric=sessions&limit=8
GET /api/v1/analytics/products      ?limit=10&metric=revenue|units
GET /api/v1/analytics/orders        paginated, sortable, searchable
GET /api/v1/analytics/sessions      paginated, sortable
GET /api/v1/analytics/activity      live-feed backfill (uncached)
```

### Metric keys

`revenue` · `orders` · `users` · `sessions` · `pageviews` · `conversionRate` ·
`avgOrderValue` · `bounceRate`

Unknown keys in `?metrics=` are dropped rather than rejected, so a newer client asking
for a metric this deployment lacks degrades instead of 400ing.

### Reading a KPI

```json
{
  "key": "bounceRate",
  "label": "Bounce Rate",
  "value": 39.01,
  "previous": 46.04,
  "changePct": -15.3,
  "format": "percent",
  "higherIsBetter": false
}
```

Two things clients get wrong:

- **`changePct` is `null`, never `0`, when there is no comparable previous period.**
  Rendering `0%` asserts "flat", which is a different and false claim. Render an em dash.
- **`higherIsBetter` is `false` for `bounceRate`.** Colour the delta from this flag, not
  from the sign of the number — a falling bounce rate is good news.

### Pagination and sorting

`?page=1&pageSize=25&sortBy=total&sortDir=desc`

`sortBy` is validated against a per-resource allowlist; anything else is a 400.

- **orders** — `createdAt`, `total`, `status`, `orderNumber`, `country`
- **sessions** — `startedAt`, `durationSec`, `pageViews`, `country`

`?search=` on orders matches order number or customer email. Regex metacharacters are
escaped, so `.*` matches nothing rather than everything.

### Breakdown dimensions

Not every dimension exists in every collection. An impossible pairing returns **400**
rather than an empty chart, so it surfaces in development instead of production.

| Metric family | Valid dimensions |
|---|---|
| revenue, orders, avgOrderValue | `region`, `country`, `device`, `category` (revenue only) |
| sessions, bounceRate, conversionRate | `region`, `country`, `device`, `browser`, `referrer` |
| pageviews, users | `region`, `country`, `device`, `browser`, `referrer` |

### Series are dense

`points` contains one entry per bucket in the range, zero-filled. `previousPoints` is
aligned **by index**, not by timestamp — the previous period's dates differ, and plotting
them on their own x-values would push the comparison off-chart.

Ratio metrics are computed per bucket from that bucket's own numerator and denominator.

---

## Ingest

```
POST /api/v1/events        requires manager or above
```

A single event, or a batch of up to 500:

```json
{ "type": "purchase", "sessionId": "sess-8f2a19", "country": "DE",
  "region": "europe", "device": "mobile", "revenue": 249.99, "quantity": 1 }
```

```json
{ "events": [ { "type": "pageview", "sessionId": "sess-1" }, … ] }
```

→ `202 { "accepted": 2, "rejected": 0 }`

Types: `pageview` · `click` · `signup` · `add_to_cart` · `checkout_start` · `purchase`

The tenant comes from your token. `organizationId` in the payload is honoured only for
admins. `timestamp` defaults to server receipt time.

On success the tenant's analytics cache is invalidated and the event is broadcast over
Socket.io.

---

## Export

```
GET /api/v1/export?resource=orders&format=csv&limit=10000     manager or above
```

`resource` — `orders` · `sessions` · `products` · `timeseries`

Returns `text/csv` with a UTF-8 BOM (Excel misreads UTF-8 without it) and RFC 4180
quoting. Exports the **whole filtered range**, not one page.

`format=pdf` returns 400: PDF is generated in the browser, where the fonts and layout
context already exist. Use the dashboard's export menu.

---

## Real time

```js
import { io } from 'socket.io-client';

const socket = io('http://localhost:4000', {
  auth: { token: accessToken },          // in auth, not the query string
  transports: ['polling', 'websocket'],  // poll first, then upgrade
});

socket.on('realtime:connected',  (p) => {});  // handshake accepted, room joined
socket.on('metrics:tick',        (t) => {});  // deltas since the last tick
socket.on('activity:new',        (a) => {});  // one live-feed row
socket.on('notification:new',    (n) => {});  // threshold alert
socket.on('connect_error',       (e) => {});  // 'UNAUTHENTICATED' → refresh, retry
```

The JWT is verified during the handshake, so an unauthenticated socket never joins a
room. Each socket joins `org:{organizationId}`, which is the tenant boundary — emits are
addressed, never broadcast.

`metrics:tick` carries **deltas since the previous tick**, not absolute totals, plus
`activeVisitors`. Add them to your displayed figures as a hint and clear them when fresh
totals arrive, or you will double-count.

The reference client applies each tick two ways: as a "+N live" badge on the KPI cards,
and as an additive patch to the trailing bucket of the cached chart series, so the lines
actually grow. That patch is guarded — it is skipped when the tick belongs to a
different tenant, and when the chart's range does not include the present moment, since
applying "what is happening now" to last March would fabricate data.

Polling is listed first deliberately: a network that blocks WebSocket upgrades still
receives data instead of showing a silently dead feed.

---

## System

```
GET /health           unversioned, unauthenticated
GET /api/docs         Swagger UI
GET /api/docs.json    raw OpenAPI 3.1
```

`/health` answers **200 when MongoDB is reachable, even if Redis is down** — the API
genuinely still serves traffic without a cache, just more slowly, and returning 503
there would make an orchestrator restart healthy instances during a cache outage. A
missing database is a real 503.

---

## Rate limits

| Scope | Default | Keyed by |
|---|---|---|
| General API | 300 / minute | user id when authenticated, else IP |
| Auth endpoints | 10 / minute | IP **and** submitted email |

Auth limits skip successful logins — signing in repeatedly is not an attack. The
composite IP + email key means an attacker cannot spray one password across thousands of
accounts from a rotating pool, and cannot lock a specific victim out from one address.

`/health` and `/api/docs` are never limited: an operator must keep visibility exactly
when the API is being hammered.
