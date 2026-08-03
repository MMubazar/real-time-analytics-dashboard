import { EventType } from '@analytics/shared';
import type { IngestEventInput } from '@analytics/shared';
import type { ILogger } from '../../application/ports/ILogger';
import type { IngestEventsUseCase } from '../../application/use-cases/events/IngestEventsUseCase';
import {
  Rng,
  conversionProbability,
  funnelEventsFor,
  makeVisitor,
  pickPath,
} from './generator';

export interface EventSimulatorOptions {
  ingest: IngestEventsUseCase;
  logger: ILogger;
  /** Tenants to generate traffic for. */
  organizationIds: string[];
  intervalMs: number;
  eventsPerTick: number;
  /** Product ids per tenant, so purchase events reference real catalog rows. */
  productIdsByOrg: Record<string, string[]>;
}

/**
 * Generates live traffic in development so the dashboard visibly moves.
 *
 * It writes through `IngestEventsUseCase` rather than straight to the collection,
 * which matters for two reasons: the simulated path exercises exactly the same
 * cache invalidation and WebSocket broadcast as real `POST /events` traffic, and
 * there is no second code path that could work while the real one is broken.
 *
 * Sessions are kept alive across ticks so the funnel makes sense — a session that
 * emitted a pageview on one tick can add to cart on the next, which is what
 * produces a genuine multi-stage funnel rather than a set of one-event sessions.
 */
export class EventSimulator {
  private timer: NodeJS.Timeout | null = null;
  private readonly rng = new Rng(Date.now() & 0xffffffff);

  /** In-flight sessions, keyed by session id. */
  private readonly openSessions = new Map<
    string,
    {
      organizationId: string;
      visitor: ReturnType<typeof makeVisitor>;
      willConvert: boolean;
      remaining: EventType[];
      pageviewsLeft: number;
    }
  >();

  constructor(private readonly options: EventSimulatorOptions) {}

  start(): void {
    if (this.timer) return;
    if (this.options.organizationIds.length === 0) {
      this.options.logger.warn(
        'Simulator not started: no organizations found. Run `npm run seed` first.',
      );
      return;
    }

    // `unref` so an idle simulator never keeps the process alive during shutdown.
    this.timer = setInterval(() => void this.tick(), this.options.intervalMs);
    this.timer.unref();

    this.options.logger.info('Event simulator started', {
      intervalMs: this.options.intervalMs,
      eventsPerTick: this.options.eventsPerTick,
      organizations: this.options.organizationIds.length,
    });
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    this.options.logger.info('Event simulator stopped');
  }

  private async tick(): Promise<void> {
    try {
      const byOrg = new Map<string, IngestEventInput[]>();

      for (let i = 0; i < this.options.eventsPerTick; i++) {
        const event = this.nextEvent();
        if (!event) continue;
        const list = byOrg.get(event.organizationId) ?? [];
        list.push(event.input);
        byOrg.set(event.organizationId, list);
      }

      // One ingest call per tenant so each gets exactly one cache invalidation and
      // one metrics tick, rather than one per event.
      await Promise.all(
        [...byOrg.entries()].map(([organizationId, events]) =>
          this.options.ingest.execute({ organizationId, events }),
        ),
      );

      this.pruneSessions();
    } catch (err) {
      // A simulator failure must never take down the API it is decorating.
      this.options.logger.warn('Simulator tick failed', {
        reason: (err as Error).message,
      });
    }
  }

  private nextEvent(): { organizationId: string; input: IngestEventInput } | null {
    // Continue an existing session most of the time; occasionally start a new one.
    const continuing =
      this.openSessions.size > 0 && this.rng.bool(0.65) ? this.pickOpenSession() : null;

    if (continuing) {
      const [sessionId, session] = continuing;

      // Pageviews first, then the funnel events, mirroring a real visit.
      if (session.pageviewsLeft > 0) {
        session.pageviewsLeft -= 1;
        return {
          organizationId: session.organizationId,
          input: this.buildInput(sessionId, session, EventType.PAGEVIEW),
        };
      }

      const next = session.remaining.shift();
      if (next) {
        return {
          organizationId: session.organizationId,
          input: this.buildInput(sessionId, session, next),
        };
      }

      this.openSessions.delete(sessionId);
      return null;
    }

    // New session.
    const organizationId = this.rng.pick(this.options.organizationIds);
    const visitor = makeVisitor(this.rng);
    const willConvert = conversionProbability(visitor.device, this.rng);
    const sessionId = `sim-${Date.now().toString(36)}-${this.rng.int(100_000, 999_999)}`;

    this.openSessions.set(sessionId, {
      organizationId,
      visitor,
      willConvert,
      remaining: funnelEventsFor(willConvert, this.rng),
      pageviewsLeft: willConvert ? this.rng.int(2, 5) : this.rng.int(0, 2),
    });

    return {
      organizationId,
      input: this.buildInput(
        sessionId,
        this.openSessions.get(sessionId)!,
        EventType.PAGEVIEW,
      ),
    };
  }

  private buildInput(
    sessionId: string,
    session: {
      organizationId: string;
      visitor: ReturnType<typeof makeVisitor>;
      willConvert: boolean;
    },
    type: EventType,
  ): IngestEventInput {
    const { visitor } = session;
    const products = this.options.productIdsByOrg[session.organizationId] ?? [];

    const input: IngestEventInput = {
      type,
      sessionId,
      country: visitor.country,
      region: visitor.region,
      device: visitor.device,
      browser: visitor.browser,
      path: pickPath(this.rng),
      referrer: visitor.referrer,
    };

    if (type === EventType.PURCHASE) {
      input.revenue = Math.round(this.rng.clustered(1_900, 89_900, 1.6)) / 100;
      input.quantity = this.rng.int(1, 3);
    }

    if (
      products.length > 0 &&
      (type === EventType.ADD_TO_CART || type === EventType.PURCHASE)
    ) {
      input.productId = this.rng.pick(products);
    }

    return input;
  }

  private pickOpenSession() {
    const entries = [...this.openSessions.entries()];
    return entries[this.rng.int(0, entries.length - 1)] ?? null;
  }

  /**
   * Abandoned sessions accumulate — a visitor that never reaches its last funnel
   * stage would sit in the map forever. Capped so a long-running dev server does
   * not leak memory.
   */
  private pruneSessions(): void {
    const MAX_OPEN = 400;
    if (this.openSessions.size <= MAX_OPEN) return;
    const excess = this.openSessions.size - MAX_OPEN;
    let removed = 0;
    for (const key of this.openSessions.keys()) {
      this.openSessions.delete(key);
      if (++removed >= excess) break;
    }
  }
}
