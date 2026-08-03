# Roadmap

What to build next, in the order that gets the most value out of what already exists.

The ordering principle: **finish the hooks that are already half-built before adding new
subsystems.** Four things in the codebase today are deliberately incomplete, and each is
a cheap, high-value feature waiting to happen. Those come first.

Effort sizes are relative (S / M / L), not calendar promises.

---

## The four unfinished hooks

Verified against the codebase, not from memory. These are the starting points.

| Hook | State today | Where |
|---|---|---|
| `User.canManageUsers()` | Defined in the domain, **zero callers** | `apps/api/src/domain/entities/User.ts` |
| `LARGE_ORDER_THRESHOLD = 500` | Hardcoded constant standing in for alert rules | `apps/api/src/application/use-cases/events/IngestEventsUseCase.ts` |
| `FUNNEL_STAGES` | Fixed 4 stages (`pageview → add_to_cart → checkout_start → purchase`), not user-defined | `packages/shared/src/enums.ts` |
| Filters | Live only in Redux — **not in the URL**, so a filtered view cannot be shared | `apps/web/src/store/slices/filtersSlice.ts` |

Notifications are also **memory-only** — nothing in `infrastructure/database` persists
them, so they vanish on reload.

---

## Phase 1 — Shareable state · **S**

The cheapest phase, and the one users notice immediately.

**URL-synced filters.** `filtersSlice` is already a single serializable object, which is
exactly what makes this easy: sync it to `searchParams` and back. Today "Europe + mobile
+ last 7 days" cannot be sent to a colleague.

This also improves the SSR path already in place: `dashboard/page.tsx` currently assumes
the 30-day default, and could instead read `searchParams` and server-render the range the
link actually asked for.

**Saved views.** The same object, stored per user under a name. "Monday standup view",
"EMEA mobile". A `savedViews` collection with `{ userId, name, filters }`.

**Touches:** `filtersSlice`, `dashboard/layout.tsx`, `lib/server-fetch.ts`, one new
collection.
**Needs:** no new pipeline, no new port.
**Done when:** pasting a dashboard URL into a fresh browser reproduces the exact view,
server-rendered.

---

## Phase 2 — Alerting · **M**

The delivery path is already built. Only the trigger is hardcoded.

`IEventBus.publishNotification`, `NotificationSeverity`, the bell UI, and the socket
channel all exist and work. What does not exist is any way for a user to say *when* they
want to be told something.

**Configurable alert rules.** Replace `LARGE_ORDER_THRESHOLD` with an `alertRules`
collection: `{ orgId, metric, operator, threshold, window, severity, channels }`. A
`EvaluateAlertRulesUseCase` runs on ingest and on a schedule.

**Persisted notification history.** Currently lost on reload. A `notifications`
collection plus read/unread state, so the bell survives a refresh and an alert that fired
overnight is still there in the morning.

**Email / Slack delivery.** A new `IMailer` (or `INotifier`) port beside the existing five
in `application/ports/`. The ports pattern means the use case never learns which
transport it got — same inversion that lets the current tests run without Redis.

**Anomaly detection.** Rolling 14-day mean and standard deviation per metric; fire when
today deviates beyond ~3σ. Deliberately **not** machine learning: a rolling stddev is
explainable, cheap, and captures most of the value. An unexplainable alert gets muted,
which makes it worse than no alert.

**Touches:** 2 collections, 1 new port, 2 use cases, 1 scheduler.
**Done when:** a user-defined rule fires an email and a socket notification, and the
notification is still visible after a reload.

---

## Phase 3 — The real analytics gap · **M–L**

This phase adds the things a data-literate user will actually ask for.

**Cohort / retention grid.** The single most conspicuous omission. `users.createdAt` and
`sessions.startedAt` already carry everything needed: group users by signup week, then
measure the share returning in week N. Renders as a triangular heatmap — and the existing
`SessionHeatmap` already establishes the sequential-ramp pattern to reuse.

Needs a new pipeline: `$dateTrunc` the signup week, `$lookup` or a second aggregation for
session weeks, then a cohort × offset grid. Zero-fill it the same way every other series
is zero-filled, or the triangle will have holes that read as zeros.

**Custom funnel builder.** Let users choose an arbitrary ordered event sequence instead of
the fixed four stages. The existing distinct-session counting and the monotonic clamp both
carry over unchanged; only stage selection becomes dynamic.

**Segment comparison.** Two filter sets side by side — mobile vs desktop, EMEA vs NA. Note
this must be **two cards, not two series on one axis**, for the same reason the dashboard
has no dual-axis charts anywhere (see `docs/DATA-VISUALIZATION.md`).

**Touches:** 2–3 new pipelines, 2 new chart components, filter-set plurality in the UI.
**Done when:** a week-0 cohort's retention curve reconciles by hand against the sessions
collection.

---

## Phase 4 — Scale · **M**

Do this when the dataset is genuinely large. At the current ~148k events the existing
indexes are comfortably fast, so building rollups now would be premature.

**Pre-aggregated rollups.** Already named as the scaling path in `docs/DEPLOYMENT.md`. A
nightly job writes `daily_metrics` documents; repositories prefer the rollup for ranges
beyond ~90 days and fall back to raw aggregation for recent windows. This is the honest
answer to "what happens at 50M events".

**Ingest API keys.** Ingest currently requires a manager-role JWT. Real analytics products
issue write-only, per-tenant API keys — a browser beacon should never carry a token that
can also read the dashboard. Needs an `apiKeys` collection and a second authentication
strategy alongside `authenticate`.

**Per-tenant rate limits and quotas.** Limits are currently per-user and per-IP. A noisy
tenant can still crowd out others.

**Touches:** 1 collection, 1 scheduled job, repository read-path branching, 1 auth
strategy.
**Done when:** a 12-month query is served from rollups and `explain()` confirms it.

---

## Phase 5 — Admin & governance · **S–M**

**User management UI.** Directly finishes the dead `canManageUsers()`: invite, change role,
deactivate. The domain rule exists; nothing calls it.

**Audit log.** Who exported which dataset, who switched tenant, who changed a role. Export
and cross-tenant access are the two actions worth recording, because both move data.

**Multi-currency.** `Money` already stores a currency and refuses to combine mismatched
ones, so the domain is prepared. What is missing is FX rates and a per-user display
currency. The refusal to mix is the hard part, and it is already done.

**Done when:** an admin can invite a user, and the invite plus every export appears in the
audit log.

---

## Recommended order

**Phase 1 → 2 → 3.**

- Phase 1 is felt immediately and is smaller than everything else here.
- Phase 2 unlocks a delivery path that is already built and currently blocked by a single
  hardcoded number.
- Phase 3 adds what the platform genuinely lacks as an analytics product.

Phase 4 waits for real data volume. Phase 5 is worth pulling forward only if the audience
is enterprise, where audit trails get asked about early.

---

## Deliberately not planned

Stated so the omissions read as decisions rather than oversights.

- **ML forecasting.** Hard to make honest, hard to explain, and a rolling standard
  deviation delivers most of the value (Phase 2).
- **SQL-style custom query builder.** Enormous surface area and a standing injection risk,
  for a capability the fixed filter set already covers.
- **A native mobile app.** The dashboard is already responsive and verified with no
  horizontal overflow at 390px.
- **Storing `bounced` or pre-computed ratios.** Both are derived on purpose so the write
  model and read model cannot disagree. See `docs/ARCHITECTURE.md`.
