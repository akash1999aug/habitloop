import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { INVITE_STATUSES, InviteStatus } from '@habitloop/contracts';

/** An invitation to a challenge. At most one PENDING invite per (challenge, invitee) (partial unique index). */
@Entity({ name: 'challenge_invites' })
export class InviteEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'challenge_id', type: 'uuid' })
  challengeId!: string;

  @Column({ name: 'inviter_id', type: 'uuid' })
  inviterId!: string;

  @Column({ name: 'inviter_name', type: 'varchar', length: 80 })
  inviterName!: string;

  @Column({ name: 'invitee_id', type: 'uuid' })
  inviteeId!: string;

  @Column({ name: 'invitee_name', type: 'varchar', length: 80 })
  inviteeName!: string;

  @Column({ type: 'enum', enum: INVITE_STATUSES, enumName: 'invite_status', default: InviteStatus.PENDING })
  status!: InviteStatus;

  @Column({ type: 'varchar', length: 280, nullable: true })
  message!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'responded_at', type: 'timestamptz', nullable: true })
  respondedAt!: Date | null;
}
