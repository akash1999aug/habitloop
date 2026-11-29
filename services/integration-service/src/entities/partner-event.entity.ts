import { Column, Entity, PrimaryColumn } from 'typeorm';
import { PartnerEventStatus } from '@habitloop/contracts';

/** Raw partner/wearable event accepted by the webhook, plus its processing outcome (tenant-scoped, RLS). */
@Entity({ name: 'partner_events' })
export class PartnerEventEntity {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'connection_id', type: 'uuid' })
  connectionId!: string;

  @Column({ type: 'varchar', length: 30 })
  provider!: string;

  @Column({ name: 'external_event_id', type: 'varchar', length: 120 })
  externalEventId!: string;

  @Column({ type: 'jsonb' })
  payload!: Record<string, unknown>;

  @Column({ type: 'enum', enum: Object.values(PartnerEventStatus), enumName: 'partner_event_status', default: PartnerEventStatus.RECEIVED })
  status!: PartnerEventStatus;

  @Column({ type: 'jsonb', nullable: true })
  reasons!: string[] | null;

  @Column({ type: 'varchar', length: 280, nullable: true })
  summary!: string | null;

  @Column({ name: 'received_at', type: 'timestamptz', default: () => 'now()' })
  receivedAt!: Date;

  @Column({ name: 'processed_at', type: 'timestamptz', nullable: true })
  processedAt!: Date | null;
}
