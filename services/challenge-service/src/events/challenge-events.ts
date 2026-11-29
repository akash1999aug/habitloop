import { requestContext, type AuthUser } from '@habitloop/common';
import {
  DetailTypes,
  EventSources,
  newEvent,
  type ChallengeCreatedData,
  type ChallengeInviteRespondedData,
  type ChallengeInviteSentData,
  type ChallengeJoinedData,
  type ChallengeLeftData,
  type ChallengeSnapshot,
  type DomainEvent,
  type InviteStatus,
} from '@habitloop/contracts';
import { SERVICE_NAME } from '../config.js';
import type { ChallengeEntity } from '../entities/challenge.entity.js';
import type { InviteEntity } from '../entities/invite.entity.js';

/** Builders for the domain events this service stages in the transactional outbox. */

type Actor = Pick<AuthUser, 'userId' | 'tenantId'>;

export function snapshotOf(c: Pick<ChallengeEntity, 'id' | 'title' | 'visibility' | 'ownerId' | 'startDate' | 'endDate' | 'goalCount'>): ChallengeSnapshot {
  return {
    challengeId: c.id,
    title: c.title,
    visibility: c.visibility,
    ownerId: c.ownerId,
    startDate: c.startDate,
    endDate: c.endDate,
    goalCount: c.goalCount,
  };
}

function base(actor: Actor): { source: typeof EventSources.CHALLENGE; tenantId: string; userId: string; producer: string; correlationId?: string } {
  return {
    source: EventSources.CHALLENGE,
    tenantId: actor.tenantId,
    userId: actor.userId,
    producer: SERVICE_NAME,
    correlationId: requestContext.get()?.requestId,
  };
}

export function challengeCreatedEvent(actor: Actor, challenge: ChallengeEntity): DomainEvent<ChallengeCreatedData> {
  return newEvent({ ...base(actor), detailType: DetailTypes.ChallengeCreated, data: { challenge: snapshotOf(challenge) } });
}

export function challengeJoinedEvent(
  actor: Actor & { name: string },
  challenge: ChallengeEntity,
  activityId: string,
  joinedAt: Date,
): DomainEvent<ChallengeJoinedData> {
  return newEvent({
    ...base(actor),
    detailType: DetailTypes.ChallengeJoined,
    occurredAt: joinedAt,
    data: {
      challengeId: challenge.id,
      userId: actor.userId,
      displayName: actor.name,
      activityId,
      joinedAt: joinedAt.toISOString(),
      challenge: snapshotOf(challenge),
    },
  });
}

export function challengeLeftEvent(actor: Actor, challengeId: string, leftAt: Date): DomainEvent<ChallengeLeftData> {
  return newEvent({
    ...base(actor),
    detailType: DetailTypes.ChallengeLeft,
    occurredAt: leftAt,
    data: { challengeId, userId: actor.userId, leftAt: leftAt.toISOString() },
  });
}

export function inviteSentEvent(actor: Actor, invite: InviteEntity, challengeTitle: string): DomainEvent<ChallengeInviteSentData> {
  return newEvent({
    ...base(actor),
    detailType: DetailTypes.ChallengeInviteSent,
    data: {
      inviteId: invite.id,
      challengeId: invite.challengeId,
      challengeTitle,
      inviterId: invite.inviterId,
      inviteeId: invite.inviteeId,
    },
  });
}

export function inviteRespondedEvent(actor: Actor, invite: InviteEntity, status: InviteStatus): DomainEvent<ChallengeInviteRespondedData> {
  return newEvent({
    ...base(actor),
    detailType: DetailTypes.ChallengeInviteResponded,
    data: { inviteId: invite.id, challengeId: invite.challengeId, inviteeId: invite.inviteeId, status },
  });
}
