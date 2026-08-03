import { Money } from '../value-objects/Money';

export interface ProductProps {
  id: string;
  organizationId: string;
  name: string;
  sku: string;
  category: string;
  priceCents: number;
  currency: string;
  active: boolean;
  createdAt: Date;
}

export class Product {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly sku: string;
  readonly category: string;
  readonly price: Money;
  readonly active: boolean;
  readonly createdAt: Date;

  constructor(props: ProductProps) {
    this.id = props.id;
    this.organizationId = props.organizationId;
    this.name = props.name;
    this.sku = props.sku.toUpperCase();
    this.category = props.category;
    this.price = Money.fromCents(props.priceCents, props.currency);
    this.active = props.active;
    this.createdAt = props.createdAt;
  }
}

export interface OrganizationProps {
  id: string;
  name: string;
  slug: string;
  currency: string;
  createdAt: Date;
}

/** Tenant root. Every other collection carries this entity's id. */
export class Organization {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly currency: string;
  readonly createdAt: Date;

  constructor(props: OrganizationProps) {
    this.id = props.id;
    this.name = props.name;
    this.slug = props.slug;
    this.currency = props.currency.toUpperCase();
    this.createdAt = props.createdAt;
  }
}
