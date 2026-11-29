import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { FeedItemType } from '@habitloop/contracts';

export const FEED_ITEM_TYPES: FeedItemType[] = Object.values(FeedItemType);

/** One line of a challenge's activity feed ("Mei joined", "Mei checked in: 10K Steps"). */
@Entity({ name: 'feed_items' })
export class FeedItemEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'challenge_id', type: 'uuid' })
  challengeId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'display_name', type: 'varchar', length: 80 })
  displayName!: string;

  @Column({ type: 'enum', enum: FEED_ITEM_TYPES, enumName: 'feed_item_type' })
  type!: FeedItemType;

  @Column({ type: 'varchar', length: 280 })
  message!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
