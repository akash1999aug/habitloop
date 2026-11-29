import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { stripUndefined, type DomainEvent, type DetailType, type EventSource } from '@habitloop/contracts';
import { EventPublisher } from '../events/event-publisher.js';
import { getLogger } from '../logging/logger.js';
import { errorMessage } from '../util/index.js';
import { OutboxEventEntity } from './entities.js';

const BATCH = 10;

/** Polls the outbox and publishes unpublished events (FOR UPDATE SKIP LOCKED => safe with N tasks). */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = getLogger('OutboxRelay');
  private timer?: NodeJS.Timeout;
  private busy = false;
  private again = false;
  private stopped = false;
  private lastCleanup = 0;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(EventPublisher) private readonly publisher: EventPublisher,
  ) {}

  onApplicationBootstrap(): void {
    const interval = Number(process.env.OUTBOX_POLL_MS ?? 1000);
    this.timer = setInterval(() => void this.tick(), interval);
    this.timer.unref();
    this.kick();
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  /** Request an immediate relay pass (called after a transaction commits). */
  kick(): void {
    if (this.stopped) return;
    setImmediate(() => void this.tick());
  }

  private async tick(): Promise<void> {
    if (this.stopped || !this.dataSource.isInitialized) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.again = false;
        const n = await this.publishBatch();
        if (n === BATCH) this.again = true;
      } while (this.again && !this.stopped);
      await this.cleanup();
    } catch (err) {
      this.logger.failure('Outbox relay pass failed', err);
    } finally {
      this.busy = false;
    }
  }

  private async publishBatch(): Promise<number> {
    return this.dataSource.transaction(async (m) => {
      const rows: Array<{ event_id: string; source: string; detail_type: string; detail: DomainEvent['detail'] }> = await m.query(
        `SELECT event_id, source, detail_type, detail FROM outbox_events
          WHERE published_at IS NULL AND attempts < 25
          ORDER BY created_at
          LIMIT ${BATCH}
          FOR UPDATE SKIP LOCKED`,
      );
      if (rows.length === 0) return 0;
      const ids = rows.map((r) => r.event_id);
      try {
        await this.publisher.publish(
          rows.map((r) => ({ source: r.source as EventSource, detailType: r.detail_type as DetailType, detail: r.detail })),
        );
        await m.query(`UPDATE outbox_events SET published_at = now(), attempts = attempts + 1, last_error = NULL WHERE event_id = ANY($1::uuid[])`, [ids]);
      } catch (err) {
        this.logger.event('event.publish_failed', { count: rows.length, error: errorMessage(err) }, 'error');
        await m.query(`UPDATE outbox_events SET attempts = attempts + 1, last_error = $2 WHERE event_id = ANY($1::uuid[])`, [ids, errorMessage(err).slice(0, 1000)]);
        return 0;
      }
      return rows.length;
    });
  }

  /** Housekeeping: drop published events older than 7 days (at most once per 10 minutes). */
  private async cleanup(): Promise<void> {
    if (Date.now() - this.lastCleanup < 10 * 60_000) return;
    this.lastCleanup = Date.now();
    await this.dataSource.query(`DELETE FROM outbox_events WHERE published_at IS NOT NULL AND published_at < now() - interval '7 days'`);
    await this.dataSource.query(`DELETE FROM processed_events WHERE processed_at < now() - interval '30 days'`);
  }
}

@Injectable()
export class OutboxService {
  constructor(@Inject(OutboxRelay) private readonly relay: OutboxRelay) {}

  /** Stage events inside the caller's transaction. */
  async add(manager: EntityManager, events: DomainEvent[]): Promise<void> {
    if (events.length === 0) return;
    const params: unknown[] = [];
    const tuples = events.map((e, i) => {
      params.push(e.detail.eventId, e.source, e.detailType, JSON.stringify(stripUndefined(e.detail)), e.detail.tenantId);
      const b = i * 5;
      return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}::jsonb, $${b + 5})`;
    });
    await manager.query(
      `INSERT INTO ${manager.connection.getMetadata(OutboxEventEntity).tableName} (event_id, source, detail_type, detail, tenant_id) VALUES ${tuples.join(', ')}`,
      params,
    );
  }

  kick(): void {
    this.relay.kick();
  }
}
