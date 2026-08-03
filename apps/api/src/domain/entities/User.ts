import { ROLE_RANK, UserRole } from '@analytics/shared';
import type { AuthenticatedUser } from '@analytics/shared';

export interface UserProps {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  organizationId: string;
  organizationName?: string;
  createdAt: Date;
  lastLoginAt?: Date;
}

/**
 * A platform user. Owns the authorization rules, so "can this role do X" is
 * answered in one place rather than re-derived in each middleware and controller.
 */
export class User {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly role: UserRole;
  readonly organizationId: string;
  readonly organizationName: string;
  readonly createdAt: Date;
  readonly lastLoginAt?: Date;

  constructor(props: UserProps) {
    this.id = props.id;
    this.name = props.name;
    this.email = props.email.toLowerCase();
    this.passwordHash = props.passwordHash;
    this.role = props.role;
    this.organizationId = props.organizationId;
    this.organizationName = props.organizationName ?? '';
    this.createdAt = props.createdAt;
    if (props.lastLoginAt) this.lastLoginAt = props.lastLoginAt;
  }

  get isAdmin(): boolean {
    return this.role === UserRole.ADMIN;
  }

  /** True when this user's role is at least as privileged as `minimum`. */
  hasAtLeastRole(minimum: UserRole): boolean {
    return ROLE_RANK[this.role] >= ROLE_RANK[minimum];
  }

  /**
   * Only admins may query outside their own organization. Every analytics use
   * case funnels its tenant decision through here.
   */
  canAccessOrganization(organizationId: string): boolean {
    return this.isAdmin || this.organizationId === organizationId;
  }

  /**
   * Which tenant a request should actually read. A non-admin asking for another
   * organization is silently pinned to their own rather than erroring, because
   * the id is a filter hint and not a resource being addressed.
   */
  resolveOrganizationId(requested?: string): string {
    if (!requested) return this.organizationId;
    return this.canAccessOrganization(requested) ? requested : this.organizationId;
  }

  /** Viewers get read-only access; exporting data is a manager capability. */
  canExport(): boolean {
    return this.hasAtLeastRole(UserRole.MANAGER);
  }

  /** Writing events into a tenant requires at least manager. */
  canIngest(): boolean {
    return this.hasAtLeastRole(UserRole.MANAGER);
  }

  canManageUsers(): boolean {
    return this.isAdmin;
  }

  /** Safe projection for responses and JWT payload building. Never includes the hash. */
  toAuthenticatedUser(): AuthenticatedUser {
    return {
      id: this.id,
      name: this.name,
      email: this.email,
      role: this.role,
      organizationId: this.organizationId,
      organizationName: this.organizationName,
    };
  }
}
