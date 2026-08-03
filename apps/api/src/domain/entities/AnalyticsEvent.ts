import { EVENT_LABELS, EventType, FUNNEL_STAGES } from '@analytics/shared';
import type { ActivityItem, DeviceType, Region } from '@analytics/shared';

export interface AnalyticsEventProps {
  id: string;
  organizationId: string;
  type: EventType;
  sessionId: string;
  userId?: string;
  timestamp: Date;
  country: string;
  region: Region;
  device: DeviceType;
  browser: string;
  path?: string;
  referrer?: string;
  productId?: string;
  /** Present on `purchase` events only. Decimal currency amount. */
  revenue?: number;
  quantity?: number;
}

/**
 * One tracked interaction. The wide fact record that every traffic, funnel, and
 * session aggregation reads from.
 */
export class AnalyticsEvent {
  readonly id: string;
  readonly organizationId: string;
  readonly type: EventType;
  readonly sessionId: string;
  readonly userId?: string;
  readonly timestamp: Date;
  readonly country: string;
  readonly region: Region;
  readonly device: DeviceType;
  readonly browser: string;
  readonly path?: string;
  readonly referrer?: string;
  readonly productId?: string;
  readonly revenue?: number;
  readonly quantity?: number;

  constructor(props: AnalyticsEventProps) {
    this.id = props.id;
    this.organizationId = props.organizationId;
    this.type = props.type;
    this.sessionId = props.sessionId;
    if (props.userId) this.userId = props.userId;
    this.timestamp = props.timestamp;
    this.country = props.country.toUpperCase();
    this.region = props.region;
    this.device = props.device;
    this.browser = props.browser;
    if (props.path) this.path = props.path;
    if (props.referrer) this.referrer = props.referrer;
    if (props.productId) this.productId = props.productId;
    if (props.revenue !== undefined) this.revenue = props.revenue;
    if (props.quantity !== undefined) this.quantity = props.quantity;
  }

  get isPurchase(): boolean {
    return this.type === EventType.PURCHASE;
  }

  /** Position in the conversion funnel, or -1 for events outside it. */
  get funnelStageIndex(): number {
    return FUNNEL_STAGES.indexOf(this.type);
  }

  get isFunnelStage(): boolean {
    return this.funnelStageIndex >= 0;
  }

  /**
   * Renders the live-feed line server-side. Doing it here keeps the wording
   * consistent between the WebSocket push and the REST activity endpoint,
   * which would otherwise drift apart.
   */
  toActivityItem(): ActivityItem {
    const label = EVENT_LABELS[this.type];
    const summary =
      this.isPurchase && this.revenue !== undefined
        ? `${label} — $${this.revenue.toFixed(2)} from ${this.country}`
        : `${label} on ${this.device} from ${this.country}`;

    const item: ActivityItem = {
      id: this.id,
      organizationId: this.organizationId,
      type: this.type,
      at: this.timestamp.toISOString(),
      country: this.country,
      region: this.region,
      device: this.device,
      summary,
    };
    if (this.revenue !== undefined) item.revenue = this.revenue;
    return item;
  }
}
