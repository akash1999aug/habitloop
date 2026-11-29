import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn, type ValueTransformer } from 'typeorm';
import { ACTIVITY_CATEGORIES, ACTIVITY_STATUSES, type ActivityCategory, type ActivitySchedule, type ActivityStatus } from '@habitloop/contracts';

/** node-postgres returns NUMERIC as string - convert to number|null. */
export const numeric: ValueTransformer = {
  to: (v: number | null | undefined) => v,
  from: (v: string | null) => (v === null || v === undefined ? null : Number(v)),
};

/** A habit owned by one user (tenant-scoped, RLS). */
@Entity({ name: 'activities' })
export class ActivityEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ type: 'varchar', length: 80 })
  name!: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  description!: string | null;

  @Column({ type: 'enum', enum: ACTIVITY_CATEGORIES, enumName: 'activity_category', default: 'OTHER' })
  category!: ActivityCategory;

  /** Normalized ActivitySchedule (frequency, daysOfWeek, preferredTime, timezone, durationMinutes). */
  @Column({ type: 'jsonb' })
  schedule!: ActivitySchedule;

  @Column({ name: 'target_value', type: 'numeric', precision: 12, scale: 2, nullable: true, transformer: numeric })
  targetValue!: number | null;

  @Column({ name: 'target_unit', type: 'varchar', length: 20, nullable: true })
  targetUnit!: string | null;

  @Column({ type: 'enum', enum: ACTIVITY_STATUSES, enumName: 'activity_status', default: 'ACTIVE' })
  status!: ActivityStatus;

  @Column({ name: 'challenge_id', type: 'uuid', nullable: true })
  challengeId!: string | null;

  @Column({ type: 'varchar', length: 9, nullable: true })
  color!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;
}
