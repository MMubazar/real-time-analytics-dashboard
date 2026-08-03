import type { ActivityItem, MetricsTick, RealtimeNotification } from '@analytics/shared';

/**
 * Outbound real-time port.
 *
 * The ingest use case announces what happened; it does not know that Socket.io
 * exists, that rooms are the tenant boundary, or that a Redis adapter fans the
 * message out across API instances. Swapping the transport touches one adapter.
 */
export interface IEventBus {
  /** Push to every socket in the tenant's room. */
  publishActivity(item: ActivityItem): Promise<void>;

  /** Push aggregate deltas since the previous tick. */
  publishMetricsTick(tick: MetricsTick): Promise<void>;

  publishNotification(notification: RealtimeNotification): Promise<void>;

  /** Live connection count for the tenant, used by the presence indicator. */
  connectionCount(organizationId: string): Promise<number>;
}
