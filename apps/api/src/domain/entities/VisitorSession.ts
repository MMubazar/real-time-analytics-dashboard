import { ACTIVE_VISITOR_WINDOW_SEC } from '@analytics/shared';
import type { DeviceType, Region, SessionRow } from '@analytics/shared';

export interface VisitorSessionProps {
  id: string;
  organizationId: string;
  sessionId: string;
  userId?: string;
  startedAt: Date;
  endedAt?: Date;
  durationSec: number;
  pageViews: number;
  country: string;
  region: Region;
  device: DeviceType;
  browser: string;
  converted: boolean;
  referrer?: string;
}

/**
 * One visitor session. Named `VisitorSession` rather than `Session` to avoid
 * colliding with the auth-session concept used by the token service.
 */
export class VisitorSession {
  readonly id: string;
  readonly organizationId: string;
  readonly sessionId: string;
  readonly userId?: string;
  readonly startedAt: Date;
  readonly endedAt?: Date;
  readonly durationSec: number;
  readonly pageViews: number;
  readonly country: string;
  readonly region: Region;
  readonly device: DeviceType;
  readonly browser: string;
  readonly converted: boolean;
  readonly referrer?: string;

  constructor(props: VisitorSessionProps) {
    this.id = props.id;
    this.organizationId = props.organizationId;
    this.sessionId = props.sessionId;
    if (props.userId) this.userId = props.userId;
    this.startedAt = props.startedAt;
    if (props.endedAt) this.endedAt = props.endedAt;
    this.durationSec = props.durationSec;
    this.pageViews = props.pageViews;
    this.country = props.country.toUpperCase();
    this.region = props.region;
    this.device = props.device;
    this.browser = props.browser;
    this.converted = props.converted;
    if (props.referrer) this.referrer = props.referrer;
  }

  /**
   * A bounce is a single-pageview session that did not convert.
   *
   * Derived rather than stored so the definition cannot diverge between the
   * write path and the read path. The Mongo pipeline computes the same
   * expression, and a unit test pins them together.
   */
  get bounced(): boolean {
    return this.pageViews <= 1 && !this.converted;
  }

  /** Whether this session counts toward the live "active visitors" figure. */
  isActiveAt(now: Date): boolean {
    const reference = this.endedAt ?? this.startedAt;
    return (now.getTime() - reference.getTime()) / 1000 <= ACTIVE_VISITOR_WINDOW_SEC;
  }

  toRow(): SessionRow {
    return {
      id: this.id,
      sessionId: this.sessionId,
      country: this.country,
      region: this.region,
      device: this.device,
      browser: this.browser,
      pageViews: this.pageViews,
      durationSec: this.durationSec,
      bounced: this.bounced,
      converted: this.converted,
      startedAt: this.startedAt.toISOString(),
    };
  }
}
