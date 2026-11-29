import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { ConnectionStatus, type MetricMapping } from '@habitloop/contracts';

/** A user's link to one partner app / wearable (tenant-scoped, RLS). */
@Entity({ name: 'integration_connections' })
export class ConnectionEntity {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ type: 'varchar', length: 30 })
  provider!: string;

  @Column({ type: 'enum', enum: Object.values(ConnectionStatus), enumName: 'connection_status', default: ConnectionStatus.CONNECTED })
  status!: ConnectionStatus;

  @Column({ name: 'external_account_id', type: 'varchar', length: 80 })
  externalAccountId!: string;

  /** AES-256-GCM encrypted webhook secret. Never selected by default - load it explicitly when verifying/signing. */
  @Column({ name: 'webhook_secret_enc', type: 'text', select: false })
  webhookSecretEnc!: string;

  @Column({ type: 'jsonb', default: () => `'[]'` })
  mappings!: MetricMapping[];

  @Column({ type: 'varchar', length: 64 })
  timezone!: string;

  @Column({ name: 'last_event_at', type: 'timestamptz', nullable: true })
  lastEventAt!: Date | null;

  @Column({ name: 'event_count', type: 'int', default: 0 })
  eventCount!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @Column({ name: 'disconnected_at', type: 'timestamptz', nullable: true })
  disconnectedAt!: Date | null;
}
