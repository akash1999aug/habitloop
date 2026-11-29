import { randomUUID } from 'node:crypto';
import { FindOperator, type EntityManager } from 'typeorm';
import type { AuthUser } from '@habitloop/common';
import type { OutboxService, TenantDb } from '@habitloop/common/typeorm';
import type { ActivityDto, ActivityTemplate, DomainEvent } from '@habitloop/contracts';
import { ParticipantEntity } from '../entities/participant.entity.js';
import { ChallengeEntity } from '../entities/challenge.entity.js';
import type { ActivityClient } from '../clients/activity.client.js';

/** Test doubles: a tiny in-memory stand-in for the TypeORM EntityManager used by the services, plus fakes for their collaborators. */

type Row = object;
type Where = Record<string, unknown>;

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = (row as Record<string, unknown>)[key];
    if (expected instanceof FindOperator) return (expected.value as unknown[]).includes(actual);
    return actual === expected;
  });
}

class InMemoryRepository<T extends Row> {
  constructor(
    private readonly rows: T[],
    private readonly entity: new () => T,
  ) {}

  create(partial: Partial<T>): T {
    return Object.assign(new this.entity(), partial);
  }
  async findOneBy(where: Where): Promise<T | null> {
    return this.rows.find((r) => matches(r, where)) ?? null;
  }
  async findOneByOrFail(where: Where): Promise<T> {
    const found = await this.findOneBy(where);
    if (!found) throw new Error('not found');
    return found;
  }
  async findBy(where: Where): Promise<T[]> {
    return this.rows.filter((r) => matches(r, where));
  }
  async find(options: { where?: Where } = {}): Promise<T[]> {
    return this.rows.filter((r) => matches(r, options.where));
  }
  async findOne(options: { where?: Where }): Promise<T | null> {
    return this.rows.find((r) => matches(r, options.where)) ?? null;
  }
  async save<E extends T | T[]>(input: E): Promise<E> {
    for (const item of Array.isArray(input) ? input : [input]) {
      const row = item as Record<string, unknown>;
      if (row.id === undefined && 'id' in new this.entity()) row.id = randomUUID();
      if (row.createdAt === undefined) row.createdAt = new Date();
      if (!this.rows.includes(item)) this.rows.push(item);
    }
    return input;
  }
}

export class InMemoryManager {
  private readonly tables = new Map<unknown, Row[]>();

  table<T extends Row>(entity: new () => T): T[] {
    let rows = this.tables.get(entity);
    if (!rows) this.tables.set(entity, (rows = []));
    return rows as T[];
  }

  getRepository<T extends Row>(entity: new () => T): InMemoryRepository<T> {
    return new InMemoryRepository(this.table(entity), entity);
  }

  /** Only the raw statements the services issue are understood. */
  async query(sql: string, params: unknown[] = []): Promise<unknown> {
    if (sql.includes('FROM challenge_participants') && sql.includes('count(*)')) {
      const ids = params[0] as string[];
      const counts = new Map<string, number>();
      for (const p of this.table(ParticipantEntity)) {
        if (p.status === 'ACTIVE' && ids.includes(p.challengeId)) counts.set(p.challengeId, (counts.get(p.challengeId) ?? 0) + 1);
      }
      return [...counts].map(([challenge_id, n]) => ({ challenge_id, n }));
    }
    throw new Error(`InMemoryManager: unexpected query: ${sql}`);
  }

  snapshot(): Map<unknown, Row[]> {
    return new Map([...this.tables].map(([k, rows]) => [k, rows.map((r) => Object.assign(Object.create(Object.getPrototypeOf(r) as object) as Row, r))]));
  }

  restore(snapshot: Map<unknown, Row[]>): void {
    for (const [entity, rows] of this.tables) {
      rows.splice(0, rows.length, ...(snapshot.get(entity) ?? []));
    }
  }
}

/** TenantDb whose `run` behaves like a transaction: a throwing unit of work leaves the in-memory data untouched. */
export class FakeTenantDb {
  readonly tenants: string[] = [];
  constructor(readonly manager: InMemoryManager) {}

  async run<T>(tenantId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    this.tenants.push(tenantId);
    const before = this.manager.snapshot();
    try {
      return await work(this.manager as unknown as EntityManager);
    } catch (err) {
      this.manager.restore(before);
      throw err;
    }
  }

  asTenantDb(): TenantDb {
    return this as unknown as TenantDb;
  }
}

export class FakeOutbox {
  readonly events: DomainEvent[] = [];
  /** Set to make the next `add` fail (simulates the local transaction failing). */
  failWith?: Error;

  async add(_manager: EntityManager, events: DomainEvent[]): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.events.push(...events);
  }

  asOutbox(): OutboxService {
    return this as unknown as OutboxService;
  }

  types(): string[] {
    return this.events.map((e) => e.detailType);
  }
}

export class FakeActivityClient {
  readonly created: Array<{ challengeId: string; timezone: string }> = [];
  readonly archived: string[] = [];
  failCreate?: Error;
  failArchive?: Error;
  private seq = 0;

  async createForChallenge(owner: { timezone: string }, challenge: { id: string; activityTemplate: ActivityTemplate }): Promise<ActivityDto> {
    if (this.failCreate) throw this.failCreate;
    this.created.push({ challengeId: challenge.id, timezone: owner.timezone });
    return { id: `00000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}` } as ActivityDto;
  }

  async archive(_token: string, activityId: string): Promise<void> {
    if (this.failArchive) throw this.failArchive;
    this.archived.push(activityId);
  }

  asClient(): ActivityClient {
    return this as unknown as ActivityClient;
  }
}

export function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    userId: randomUUID(),
    tenantId: '11111111-1111-4111-8111-111111111111',
    tenantSlug: 'acme',
    role: 'MEMBER',
    email: 'user@example.com',
    name: 'Ana',
    timezone: 'Asia/Kolkata',
    token: 'jwt-token',
    ...overrides,
  };
}

export function makeChallenge(overrides: Partial<ChallengeEntity> = {}): ChallengeEntity {
  return Object.assign(new ChallengeEntity(), {
    id: randomUUID(),
    tenantId: '11111111-1111-4111-8111-111111111111',
    ownerId: randomUUID(),
    ownerName: 'Owner',
    title: '30 Day Steps',
    description: null,
    visibility: 'PUBLIC',
    category: 'FITNESS',
    startDate: '2000-01-01',
    endDate: '2999-12-31',
    goalCount: 20,
    activityTemplate: {
      name: '10K Steps',
      category: 'FITNESS',
      frequency: 'DAILY',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      preferredTime: '07:00',
      targetValue: 10000,
      targetUnit: 'steps',
    },
    coverColor: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  } satisfies Partial<ChallengeEntity>);
}
