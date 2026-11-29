import type { OutboxService, TenantDb } from '@habitloop/common/typeorm';
import type { DomainEvent } from '@habitloop/contracts';

export interface RecordedQuery {
  sql: string;
  params: unknown[];
  /** Tenant the statement ran under (undefined for `system` transactions). */
  tenantId?: string;
}

export type QueryHandler = (sql: string, params: unknown[]) => unknown;

/**
 * Minimal in-memory stand-ins for TenantDb / OutboxService so services can be exercised without Postgres.
 * Every statement is recorded; `handler` decides what each statement returns.
 */
export class FakeTenantDb {
  readonly queries: RecordedQuery[] = [];
  readonly tenantsSeen: string[] = [];

  constructor(private readonly handler: QueryHandler) {}

  private manager(tenantId?: string): { query: (sql: string, params?: unknown[]) => Promise<unknown> } {
    return {
      query: async (sql: string, params: unknown[] = []) => {
        this.queries.push({ sql: sql.replace(/\s+/g, ' ').trim(), params, tenantId });
        return this.handler(sql, params);
      },
    };
  }

  run<T>(tenantId: string, work: (m: never) => Promise<T>): Promise<T> {
    this.tenantsSeen.push(tenantId);
    return work(this.manager(tenantId) as never);
  }

  system<T>(work: (m: never) => Promise<T>): Promise<T> {
    return work(this.manager() as never);
  }

  /** Statements whose SQL starts with the given prefix (case-insensitive). */
  statements(prefix: string): RecordedQuery[] {
    return this.queries.filter((q) => q.sql.toUpperCase().startsWith(prefix.toUpperCase()));
  }

  asTenantDb(): TenantDb {
    return this as unknown as TenantDb;
  }
}

export class FakeOutbox {
  readonly events: DomainEvent[] = [];
  async add(_manager: unknown, events: DomainEvent[]): Promise<void> {
    this.events.push(...events);
  }
  asOutbox(): OutboxService {
    return this as unknown as OutboxService;
  }
}
