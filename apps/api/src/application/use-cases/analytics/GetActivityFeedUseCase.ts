import { ACTIVE_VISITOR_WINDOW_SEC } from '@analytics/shared';
import type { ActivityItem } from '@analytics/shared';
import type { IEventRepository } from '../../../domain/repositories/IEventRepository';
import type { IEventBus } from '../../ports/IEventBus';
import type { UseCase } from '../UseCase';

export interface ActivityFeedRequest {
  organizationId: string;
  limit: number;
}

export interface ActivityFeedResult {
  items: ActivityItem[];
  activeVisitors: number;
  connectedClients: number;
}

/**
 * Backfill for the live feed.
 *
 * A socket only delivers events that happen after it connects, so a freshly
 * loaded dashboard would show an empty feed until something happened. This
 * provides the initial window, and the socket takes over from there.
 *
 * Deliberately uncached: a feed labelled "live" showing 30-second-old rows is
 * worse than one extra bounded query against an indexed, limited read.
 */
export class GetActivityFeedUseCase implements UseCase<
  ActivityFeedRequest,
  ActivityFeedResult
> {
  constructor(
    private readonly events: IEventRepository,
    private readonly bus: IEventBus,
  ) {}

  async execute(request: ActivityFeedRequest): Promise<ActivityFeedResult> {
    const [items, activeVisitors, connectedClients] = await Promise.all([
      this.events.recentActivity(request.organizationId, request.limit),
      this.events.countActiveVisitors(request.organizationId, ACTIVE_VISITOR_WINDOW_SEC),
      this.bus.connectionCount(request.organizationId),
    ]);

    return {
      items: items.map((event) => event.toActivityItem()),
      activeVisitors,
      connectedClients,
    };
  }
}
