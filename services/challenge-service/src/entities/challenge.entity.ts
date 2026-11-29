import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { CHALLENGE_VISIBILITIES, type ActivityCategory, type ActivityTemplate, type ChallengeVisibility } from '@habitloop/contracts';

/** A community challenge. Tenant-scoped (RLS). Dates are UTC calendar dates (`YYYY-MM-DD`). */
@Entity({ name: 'challenges' })
export class ChallengeEntity {
  /** Assigned by the service (not the database) so the participant activity can reference it before the insert. */
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'owner_id', type: 'uuid' })
  ownerId!: string;

  @Column({ name: 'owner_name', type: 'varchar', length: 80 })
  ownerName!: string;

  @Column({ type: 'varchar', length: 100 })
  title!: string;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  description!: string | null;

  @Column({ type: 'enum', enum: CHALLENGE_VISIBILITIES, enumName: 'challenge_visibility' })
  visibility!: ChallengeVisibility;

  @Column({ type: 'varchar', length: 20 })
  category!: ActivityCategory;

  @Column({ name: 'start_date', type: 'date' })
  startDate!: string;

  @Column({ name: 'end_date', type: 'date' })
  endDate!: string;

  @Column({ name: 'goal_count', type: 'int' })
  goalCount!: number;

  @Column({ name: 'activity_template', type: 'jsonb' })
  activityTemplate!: ActivityTemplate;

  @Column({ name: 'cover_color', type: 'varchar', length: 9, nullable: true })
  coverColor!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
