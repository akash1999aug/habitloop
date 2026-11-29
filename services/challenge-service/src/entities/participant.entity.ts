import { Column, Entity, PrimaryColumn } from 'typeorm';
import { ParticipantStatus } from '@habitloop/contracts';

/** A user's membership of a challenge. One row per (challenge, user): leaving flips the status, rejoining reactivates it. */
@Entity({ name: 'challenge_participants' })
export class ParticipantEntity {
  @PrimaryColumn({ name: 'challenge_id', type: 'uuid' })
  challengeId!: string;

  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'display_name', type: 'varchar', length: 80 })
  displayName!: string;

  /** The participant's own activity in the Activity Service (created from the challenge template). */
  @Column({ name: 'activity_id', type: 'uuid' })
  activityId!: string;

  @Column({ type: 'enum', enum: Object.values(ParticipantStatus), enumName: 'participant_status', default: ParticipantStatus.ACTIVE })
  status!: ParticipantStatus;

  @Column({ name: 'joined_at', type: 'timestamptz', default: () => 'now()' })
  joinedAt!: Date;

  @Column({ name: 'left_at', type: 'timestamptz', nullable: true })
  leftAt!: Date | null;
}
