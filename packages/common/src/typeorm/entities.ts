import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Transactional outbox: domain events are inserted in the SAME database transaction as the state
 * change, then relayed to EventBridge by the OutboxRelay. Guarantees no event is lost if the
 * process dies between commit and publish (at-least-once delivery; consumers dedupe on eventId).
 */
@Entity({ name: 'outbox_events' })
export class OutboxEventEntity {
  @PrimaryColumn({ name: 'event_id', type: 'uuid' })
  eventId!: string;

  @Column({ type: 'varchar', length: 100 })
  source!: string;

  @Column({ name: 'detail_type', type: 'varchar', length: 100 })
  detailType!: string;

  @Column({ type: 'jsonb' })
  detail!: Record<string, unknown>;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt!: Date | null;

  @Column({ type: 'int', default: 0 })
  attempts!: number;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError!: string | null;
}

/** Idempotent-consumer bookkeeping: one row per (event, consumer) successfully processed. */
@Entity({ name: 'processed_events' })
export class ProcessedEventEntity {
  @PrimaryColumn({ name: 'event_id', type: 'varchar', length: 100 })
  eventId!: string;

  @PrimaryColumn({ type: 'varchar', length: 100 })
  consumer!: string;

  @Column({ name: 'processed_at', type: 'timestamptz', default: () => 'now()' })
  processedAt!: Date;
}
