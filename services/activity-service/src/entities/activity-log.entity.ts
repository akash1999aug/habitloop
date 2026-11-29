import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { LOG_SOURCES, LOG_STATUSES, type LogSource, type LogStatus } from '@habitloop/contracts';
import { numeric } from './activity.entity.js';

/** Outcome of one scheduled occurrence: at most one per activity per local day (tenant-scoped, RLS). */
@Entity({ name: 'activity_logs' })
export class ActivityLogEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'activity_id', type: 'uuid' })
  activityId!: string;

  @Column({ type: 'enum', enum: LOG_STATUSES, enumName: 'log_status' })
  status!: LogStatus;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt!: Date;

  /** Local calendar day in the activity's time zone (`YYYY-MM-DD`). */
  @Column({ name: 'local_date', type: 'date' })
  localDate!: string;

  @Column({ type: 'numeric', precision: 12, scale: 2, nullable: true, transformer: numeric })
  value!: number | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  unit!: string | null;

  @Column({ type: 'varchar', length: 280, nullable: true })
  note!: string | null;

  @Column({ type: 'enum', enum: LOG_SOURCES, enumName: 'log_source', default: 'MANUAL' })
  source!: LogSource;

  /** `<rawPartnerEventId>:<metric>` for device-driven logs (idempotency). */
  @Column({ name: 'source_event_id', type: 'varchar', length: 120, nullable: true })
  sourceEventId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
