import type { UserRole } from '@analytics/shared';
import type { User } from '../entities/User';
import type { Organization } from '../entities/Product';

export interface CreateUserData {
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  organizationId: string;
}

/**
 * Persistence contract for users. Declared in the domain and implemented in
 * infrastructure, so use cases depend on this interface and never on Mongoose.
 * That inversion is what lets the use-case tests run against in-memory fakes.
 */
export interface IUserRepository {
  findById(id: string): Promise<User | null>;
  /** Must match case-insensitively; the implementation lowercases on write. */
  findByEmail(email: string): Promise<User | null>;
  create(data: CreateUserData): Promise<User>;
  /** Records a successful sign-in. Failure here must not fail the login. */
  touchLastLogin(id: string): Promise<void>;
  countByOrganization(organizationId: string): Promise<number>;
}

export interface IOrganizationRepository {
  findById(id: string): Promise<Organization | null>;
  findBySlug(slug: string): Promise<Organization | null>;
  create(name: string, currency?: string): Promise<Organization>;
  list(): Promise<Organization[]>;
}
