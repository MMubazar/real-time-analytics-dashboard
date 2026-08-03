import { OrderStatus, REVENUE_STATUSES } from '@analytics/shared';
import type { DeviceType, OrderRow, Region } from '@analytics/shared';
import { Money } from '../value-objects/Money';

export interface OrderItem {
  productId: string;
  name: string;
  quantity: number;
  /** Unit price in minor units. */
  unitPriceCents: number;
}

export interface OrderProps {
  id: string;
  organizationId: string;
  orderNumber: string;
  userId?: string;
  customerEmail: string;
  status: OrderStatus;
  items: OrderItem[];
  /** Order total in minor units, as persisted. */
  totalCents: number;
  currency: string;
  country: string;
  region: Region;
  device: DeviceType;
  createdAt: Date;
}

/**
 * A completed or in-flight purchase. Revenue reporting reads only orders whose
 * status is in `REVENUE_STATUSES`, so refunds and cancellations never inflate
 * the topline.
 */
export class Order {
  readonly id: string;
  readonly organizationId: string;
  readonly orderNumber: string;
  readonly userId?: string;
  readonly customerEmail: string;
  readonly status: OrderStatus;
  readonly items: readonly OrderItem[];
  readonly total: Money;
  readonly country: string;
  readonly region: Region;
  readonly device: DeviceType;
  readonly createdAt: Date;

  constructor(props: OrderProps) {
    this.id = props.id;
    this.organizationId = props.organizationId;
    this.orderNumber = props.orderNumber;
    if (props.userId) this.userId = props.userId;
    this.customerEmail = props.customerEmail.toLowerCase();
    this.status = props.status;
    this.items = props.items;
    this.total = Money.fromCents(props.totalCents, props.currency);
    this.country = props.country.toUpperCase();
    this.region = props.region;
    this.device = props.device;
    this.createdAt = props.createdAt;
  }

  /** Whether this order should be counted as revenue. */
  get countsAsRevenue(): boolean {
    return REVENUE_STATUSES.includes(this.status);
  }

  get itemCount(): number {
    return this.items.reduce((sum, item) => sum + item.quantity, 0);
  }

  /**
   * Total recomputed from line items. Used by the seeder and by tests to assert
   * the persisted total has not drifted from its items.
   */
  computedTotal(): Money {
    return this.items.reduce(
      (sum, item) =>
        sum.plus(
          Money.fromCents(item.unitPriceCents * item.quantity, this.total.currency),
        ),
      Money.zero(this.total.currency),
    );
  }

  get isRefunded(): boolean {
    return this.status === OrderStatus.REFUNDED;
  }

  toRow(): OrderRow {
    return {
      id: this.id,
      orderNumber: this.orderNumber,
      customerEmail: this.customerEmail,
      status: this.status,
      total: this.total.amount,
      itemCount: this.itemCount,
      country: this.country,
      region: this.region,
      device: this.device,
      createdAt: this.createdAt.toISOString(),
    };
  }
}
