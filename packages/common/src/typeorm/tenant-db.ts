import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { isUuid } from '../util/index.js';
import { OutboxRelay } from './outbox.js';

/**
 * Tenant-scoped data access. Every unit of work runs in a transaction whose `app.tenant_id`
 * setting drives the Postgres Row-Level Security policies (see tenantRlsSql).
 */
@Injectable()
export class TenantDb {
  constructor(
    @InjectDataSource() readonly dataSource: DataSource,
    @Inject(OutboxRelay) private readonly relay: OutboxRelay,
  ) {}

  async run<T>(tenantId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    if (!isUuid(tenantId)) throw new BadRequestException('Invalid tenant id');
    const result = await this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      return work(manager);
    });
    // anything staged in the outbox is now committed - publish promptly
    this.relay.kick();
    return result;
  }

  /** Transaction without tenant context - only for tables that are not tenant-scoped. */
  async system<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    const result = await this.dataSource.transaction(work);
    this.relay.kick();
    return result;
  }
}

/**
 * Records that `consumer` processed `eventId` inside the current transaction.
 * Returns false when it was already processed (duplicate delivery) - the caller should skip.
 */
export async function markProcessed(manager: EntityManager, consumer: string, eventId: string): Promise<boolean> {
  const rows: unknown[] = await manager.query(
    `INSERT INTO processed_events (event_id, consumer) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id`,
    [eventId, consumer],
  );
  return Array.isArray(rows) && rows.length > 0;
}
