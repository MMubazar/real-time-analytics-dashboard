import type { UserRole } from '@analytics/shared';
import { Organization } from '../../../domain/entities/Product';
import { User } from '../../../domain/entities/User';
import { ConflictError } from '../../../domain/errors/DomainError';
import type {
  CreateUserData,
  IOrganizationRepository,
  IUserRepository,
} from '../../../domain/repositories/IUserRepository';
import {
  OrganizationModel,
  UserModel,
  type OrganizationDoc,
  type UserDoc,
} from '../models';
import { toObjectId } from './pipeline';

/** Mongo duplicate-key error code. */
const DUPLICATE_KEY = 11_000;

/**
 * Users are read with a `$lookup` onto organizations so the tenant name comes back
 * in one round trip — it appears in the JWT payload and the account menu, so every
 * login would otherwise need a second query.
 */
export class MongoUserRepository implements IUserRepository {
  async findById(id: string): Promise<User | null> {
    const rows = await UserModel.aggregate<
      UserDoc & { organization?: OrganizationDoc[] }
    >([
      { $match: { _id: toObjectId(id, 'id') } },
      { $limit: 1 },
      ...lookupOrganization(),
    ]);
    const row = rows[0];
    return row ? toUserEntity(row) : null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const rows = await UserModel.aggregate<
      UserDoc & { organization?: OrganizationDoc[] }
    >([
      // Lowercased on write, so an exact match is correct and uses the unique
      // index. A case-insensitive `$regex` here would not.
      { $match: { email: email.toLowerCase().trim() } },
      { $limit: 1 },
      ...lookupOrganization(),
    ]);
    const row = rows[0];
    return row ? toUserEntity(row) : null;
  }

  async create(data: CreateUserData): Promise<User> {
    try {
      const doc = await UserModel.create({
        name: data.name,
        email: data.email.toLowerCase(),
        passwordHash: data.passwordHash,
        role: data.role,
        organizationId: toObjectId(data.organizationId, 'organizationId'),
      });

      const created = await this.findById(String(doc._id));
      if (!created) {
        // Only reachable if the document vanished between write and read.
        throw new Error('User was created but could not be read back');
      }
      return created;
    } catch (err) {
      // Translated rather than surfaced: the unique index is the authority on
      // uniqueness, and a check-then-write in the use case would still race.
      if (isDuplicateKey(err)) {
        throw new ConflictError('An account with that email already exists');
      }
      throw err;
    }
  }

  async touchLastLogin(id: string): Promise<void> {
    await UserModel.updateOne(
      { _id: toObjectId(id, 'id') },
      { $set: { lastLoginAt: new Date() } },
    ).exec();
  }

  async countByOrganization(organizationId: string): Promise<number> {
    return UserModel.countDocuments({
      organizationId: toObjectId(organizationId, 'organizationId'),
    }).exec();
  }
}

export class MongoOrganizationRepository implements IOrganizationRepository {
  async findById(id: string): Promise<Organization | null> {
    const doc = await OrganizationModel.findById(toObjectId(id, 'id'))
      .lean<OrganizationDoc>()
      .exec();
    return doc ? toOrganizationEntity(doc) : null;
  }

  async findBySlug(slug: string): Promise<Organization | null> {
    const doc = await OrganizationModel.findOne({ slug: slug.toLowerCase() })
      .lean<OrganizationDoc>()
      .exec();
    return doc ? toOrganizationEntity(doc) : null;
  }

  async create(name: string, currency = 'USD'): Promise<Organization> {
    const baseSlug = slugify(name);

    // Slugs are unique, and two organizations may legitimately share a display
    // name, so a numeric suffix is appended until one is free. Bounded so a
    // pathological collision cannot loop forever.
    for (let attempt = 0; attempt < 50; attempt++) {
      const slug = attempt === 0 ? baseSlug : `${baseSlug}-${attempt + 1}`;
      try {
        const doc = await OrganizationModel.create({ name, slug, currency });
        return toOrganizationEntity(doc.toObject() as OrganizationDoc);
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
      }
    }

    throw new ConflictError(`Could not allocate a unique slug for '${name}'`);
  }

  async list(): Promise<Organization[]> {
    const docs = await OrganizationModel.find()
      .sort({ name: 1 })
      .lean<OrganizationDoc[]>()
      .exec();
    return docs.map(toOrganizationEntity);
  }
}

/**
 * Joins the tenant and re-selects `passwordHash`.
 *
 * The schema marks the hash `select: false`, which applies to `find` but NOT to
 * aggregation — a pipeline returns whatever it projects. Since these reads feed
 * the login flow, the field is needed here; every other read path goes through
 * `find` and still cannot see it.
 */
function lookupOrganization() {
  return [
    {
      $lookup: {
        from: 'organizations',
        localField: 'organizationId',
        foreignField: '_id',
        as: 'organization',
        pipeline: [{ $project: { name: 1 } }],
      },
    },
  ];
}

function toUserEntity(doc: UserDoc & { organization?: OrganizationDoc[] }): User {
  return new User({
    id: String(doc._id),
    name: doc.name,
    email: doc.email,
    passwordHash: doc.passwordHash,
    role: doc.role as UserRole,
    organizationId: String(doc.organizationId),
    organizationName: doc.organization?.[0]?.name ?? '',
    createdAt: doc.createdAt,
    ...(doc.lastLoginAt ? { lastLoginAt: doc.lastLoginAt } : {}),
  });
}

function toOrganizationEntity(doc: OrganizationDoc): Organization {
  return new Organization({
    id: String(doc._id),
    name: doc.name,
    slug: doc.slug,
    currency: doc.currency,
    createdAt: doc.createdAt,
  });
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'org'
  );
}

function isDuplicateKey(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: number }).code === DUPLICATE_KEY
  );
}
