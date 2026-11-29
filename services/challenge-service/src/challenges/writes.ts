import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AuthUser } from '@habitloop/common';
import type { OutboxService } from '@habitloop/common/typeorm';
import { FeedItemType, InviteStatus, ParticipantStatus } from '@habitloop/contracts';
import { feedMessages } from '../domain/feed-messages.js';
import { ChallengeEntity } from '../entities/challenge.entity.js';
import { FeedItemEntity } from '../entities/feed-item.entity.js';
import { InviteEntity } from '../entities/invite.entity.js';
import { ParticipantEntity } from '../entities/participant.entity.js';
import { challengeJoinedEvent, challengeLeftEvent, inviteRespondedEvent } from '../events/challenge-events.js';

/**
 * State changes shared by several use cases. They all run inside the caller's TenantDb transaction and stage their events
 * in the outbox, so the state change and its events commit (or roll back) together.
 */

type Member = Pick<AuthUser, 'userId' | 'tenantId' | 'name'>;

export async function addFeedItem(
  m: EntityManager,
  item: { tenantId: string; challengeId: string; userId: string; displayName: string; type: FeedItemType; message: string },
): Promise<void> {
  const repo = m.getRepository(FeedItemEntity);
  await repo.save(repo.create(item));
}

/** Inserts - or, for a user who previously left, reactivates - the participant row; adds the JOINED feed line and ChallengeJoined. */
export async function recordJoin(
  m: EntityManager,
  outbox: OutboxService,
  args: { user: Member; challenge: ChallengeEntity; activityId: string; now?: Date },
): Promise<ParticipantEntity> {
  const { user, challenge, activityId } = args;
  const now = args.now ?? new Date();
  const repo = m.getRepository(ParticipantEntity);
  const existing = await repo.findOneBy({ challengeId: challenge.id, userId: user.userId });
  if (existing?.status === ParticipantStatus.ACTIVE) throw new ConflictException('You have already joined this challenge');

  const participant = existing ?? repo.create({ challengeId: challenge.id, userId: user.userId, tenantId: user.tenantId });
  participant.displayName = user.name;
  participant.activityId = activityId;
  participant.status = ParticipantStatus.ACTIVE;
  participant.joinedAt = now;
  participant.leftAt = null;
  const saved = await repo.save(participant);

  await addFeedItem(m, {
    tenantId: user.tenantId,
    challengeId: challenge.id,
    userId: user.userId,
    displayName: user.name,
    type: FeedItemType.JOINED,
    message: feedMessages.joined(user.name),
  });
  await outbox.add(m, [challengeJoinedEvent(user, challenge, activityId, now)]);
  return saved;
}

/** Marks the participant LEFT, adds the LEFT feed line and ChallengeLeft. Returns false when there was nothing to leave. */
export async function recordLeave(m: EntityManager, outbox: OutboxService, args: { user: Member; challengeId: string; now?: Date }): Promise<boolean> {
  const { user, challengeId } = args;
  const now = args.now ?? new Date();
  const repo = m.getRepository(ParticipantEntity);
  const participant = await repo.findOneBy({ challengeId, userId: user.userId });
  if (!participant || participant.status !== ParticipantStatus.ACTIVE) return false;
  participant.status = ParticipantStatus.LEFT;
  participant.leftAt = now;
  await repo.save(participant);
  await addFeedItem(m, {
    tenantId: user.tenantId,
    challengeId,
    userId: user.userId,
    displayName: user.name,
    type: FeedItemType.LEFT,
    message: feedMessages.left(user.name),
  });
  await outbox.add(m, [challengeLeftEvent(user, challengeId, now)]);
  return true;
}

/** Records the invitee's answer (ACCEPTED / DECLINED) and stages ChallengeInviteResponded. The invite must still be PENDING. */
export async function recordInviteResponse(
  m: EntityManager,
  outbox: OutboxService,
  args: { user: Pick<AuthUser, 'userId' | 'tenantId'>; invite: InviteEntity; status: typeof InviteStatus.ACCEPTED | typeof InviteStatus.DECLINED; now?: Date },
): Promise<InviteEntity> {
  const { user, invite, status } = args;
  if (invite.status !== InviteStatus.PENDING) throw new ConflictException(`Invite was already ${invite.status.toLowerCase()}`);
  invite.status = status;
  invite.respondedAt = args.now ?? new Date();
  const saved = await m.getRepository(InviteEntity).save(invite);
  await outbox.add(m, [inviteRespondedEvent(user, saved, status)]);
  return saved;
}
