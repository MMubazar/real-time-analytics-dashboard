import {
  ACTIVE_VISITOR_WINDOW_SEC,
  EventType,
  MetricKey,
  NotificationSeverity,
} from '@analytics/shared';
import type {
  ActivityItem,
  IngestEventInput,
  IngestResult,
  MetricsTick,
} from '@analytics/shared';
import { AnalyticsEvent } from '../../../domain/entities/AnalyticsEvent';
import type {
  IEventRepository,
  NewEvent,
} from '../../../domain/repositories/IEventRepository';
import type { IClock } from '../../ports/IClock';
import type { ICacheService } from '../../ports/ICacheService';
import { orgTag } from '../../ports/ICacheService';
import type { IEventBus } from '../../ports/IEventBus';
import type { ILogger } from '../../ports/ILogger';
import type { UseCase } from '../UseCase';

export interface IngestRequest {
  organizationId: string;
  events: IngestEventInput[];
}

/** Revenue on a single order above this triggers a "large order" notification. */
const LARGE_ORDER_THRESHOLD = 500;

/**
 * The write path. Everything that makes the dashboard move flows through here,
 * whether it came from the simulator or from a real `POST /events` call.
 *
 * Ordering is deliberate:
 *
 *  1. Persist first. A dropped write is data loss; a dropped push is a stale card
 *     that the next poll repairs.
 *  2. Invalidate the tenant's cache. Skipping this would show the pushed delta on
 *     the KPI cards while a cached aggregate served the old total, so the numbers
 *     would visibly disagree with each other.
 *  3. Publish. Broadcast failures are logged, never thrown: a WebSocket problem
 *     must not turn a successful ingest into a 500 and prompt a client retry that
 *     double-counts the events.
 */
export class IngestEventsUseCase implements UseCase<IngestRequest, IngestResult> {
  constructor(
    private readonly events: IEventRepository,
    private readonly cache: ICacheService,
    private readonly bus: IEventBus,
    private readonly clock: IClock,
    private readonly logger: ILogger,
  ) {}

  async execute(request: IngestRequest): Promise<IngestResult> {
    const now = this.clock.now();
    const { organizationId } = request;

    const toInsert: NewEvent[] = request.events.map((input) => {
      const event: NewEvent = {
        organizationId,
        type: input.type,
        sessionId: input.sessionId,
        timestamp: input.timestamp ?? now,
        country: input.country,
        region: input.region,
        device: input.device,
        browser: input.browser,
      };
      if (input.userId) event.userId = input.userId;
      if (input.path) event.path = input.path;
      if (input.referrer) event.referrer = input.referrer;
      if (input.productId) event.productId = input.productId;
      if (input.revenue !== undefined) event.revenue = input.revenue;
      if (input.quantity !== undefined) event.quantity = input.quantity;
      return event;
    });

    const accepted = await this.events.insertMany(toInsert);

    // Step 2 — the cache now disagrees with the collection.
    await this.cache.invalidateTags([orgTag(organizationId)]);

    // Step 3 — best effort from here on.
    await this.broadcast(organizationId, toInsert, now);

    return { accepted, rejected: request.events.length - accepted };
  }

  private async broadcast(
    organizationId: string,
    events: NewEvent[],
    now: Date,
  ): Promise<void> {
    try {
      const deltas: Partial<Record<MetricKey, number>> = {};
      const bump = (key: MetricKey, by = 1) => {
        deltas[key] = (deltas[key] ?? 0) + by;
      };

      const activity: ActivityItem[] = [];

      for (const event of events) {
        switch (event.type) {
          case EventType.PAGEVIEW:
            bump(MetricKey.PAGEVIEWS);
            break;
          case EventType.SIGNUP:
            bump(MetricKey.USERS);
            break;
          case EventType.PURCHASE:
            bump(MetricKey.ORDERS);
            if (event.revenue) bump(MetricKey.REVENUE, event.revenue);
            break;
          default:
            break;
        }

        // Only the events worth a line in the feed are pushed. A burst of
        // pageviews would otherwise flood the feed and hide the signal.
        if (event.type !== EventType.PAGEVIEW && event.type !== EventType.CLICK) {
          activity.push(
            new AnalyticsEvent({
              id: syntheticId(event, now),
              ...event,
            }).toActivityItem(),
          );
        }
      }

      const activeVisitors = await this.events.countActiveVisitors(
        organizationId,
        ACTIVE_VISITOR_WINDOW_SEC,
      );

      const tick: MetricsTick = {
        organizationId,
        at: now.toISOString(),
        deltas,
        activeVisitors,
      };

      await Promise.all([
        this.bus.publishMetricsTick(tick),
        ...activity.map((item) => this.bus.publishActivity(item)),
        ...this.notificationsFor(organizationId, events, now).map((n) =>
          this.bus.publishNotification(n),
        ),
      ]);
    } catch (err) {
      this.logger.error('Real-time broadcast failed; ingest still succeeded', err, {
        organizationId,
        eventCount: events.length,
      });
    }
  }

  /** Threshold alerts. Kept simple and explicit rather than rule-engine driven. */
  private notificationsFor(organizationId: string, events: NewEvent[], now: Date) {
    return events
      .filter(
        (e) => e.type === EventType.PURCHASE && (e.revenue ?? 0) >= LARGE_ORDER_THRESHOLD,
      )
      .map((e) => ({
        id: syntheticId(e, now),
        organizationId,
        severity: NotificationSeverity.SUCCESS,
        title: 'Large order received',
        message: `$${(e.revenue ?? 0).toFixed(2)} order from ${e.country}`,
        at: now.toISOString(),
        read: false,
      }));
  }
}

/**
 * Id for a real-time payload.
 *
 * `insertMany` does not hand back the generated `_id`s in a form worth threading
 * through here, and these ids only need to be unique enough for React keys and
 * client-side de-duplication of the live feed. Persisted documents keep their
 * real Mongo `_id`.
 */
let counter = 0;
function syntheticId(event: NewEvent, now: Date): string {
  counter = (counter + 1) % 1_000_000;
  return `${now.getTime().toString(36)}-${event.sessionId.slice(-6)}-${counter}`;
}
