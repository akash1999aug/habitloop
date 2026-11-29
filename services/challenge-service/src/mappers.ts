import type { ChallengeDetailDto, ChallengeDto, ChallengeInviteDto, ChallengeParticipantDto, FeedItemDto } from '@habitloop/contracts';
import { deriveStatus } from './domain/rules.js';
import type { ChallengeEntity } from './entities/challenge.entity.js';
import type { InviteEntity } from './entities/invite.entity.js';
import type { ParticipantEntity } from './entities/participant.entity.js';

export function iso(value: Date | string): string {
  return new Date(value).toISOString();
}

/** `date` columns are plain calendar dates; normalise whatever the driver hands back to `YYYY-MM-DD`. */
export function dateOnly(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  // the pg driver materialises `date` values at LOCAL midnight, so read the local parts
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** What the requesting user needs to know about a challenge besides its own columns. */
export interface ChallengeViewContext {
  participantCount: number;
  /** The user's participant row (any status). */
  participant?: ParticipantEntity | undefined;
  pendingInviteId?: string | undefined;
}

export function toChallengeDto(c: ChallengeEntity, view: ChallengeViewContext, today?: string): ChallengeDto {
  const startDate = dateOnly(c.startDate);
  const endDate = dateOnly(c.endDate);
  const joined = view.participant?.status === 'ACTIVE';
  return {
    id: c.id,
    tenantId: c.tenantId,
    ownerId: c.ownerId,
    ownerName: c.ownerName,
    title: c.title,
    description: c.description,
    visibility: c.visibility,
    category: c.category,
    startDate,
    endDate,
    goalCount: c.goalCount,
    activityTemplate: c.activityTemplate,
    coverColor: c.coverColor,
    status: deriveStatus(startDate, endDate, today),
    participantCount: view.participantCount,
    joined,
    myActivityId: joined && view.participant ? view.participant.activityId : null,
    pendingInviteId: view.pendingInviteId ?? null,
    createdAt: iso(c.createdAt),
  };
}

export function toParticipantDto(p: ParticipantEntity): ChallengeParticipantDto {
  return { userId: p.userId, displayName: p.displayName, activityId: p.activityId, joinedAt: iso(p.joinedAt), status: p.status };
}

export function toDetailDto(challenge: ChallengeDto, participants: ParticipantEntity[]): ChallengeDetailDto {
  return { ...challenge, participants: participants.map(toParticipantDto) };
}

export function toInviteDto(i: InviteEntity, challengeTitle: string): ChallengeInviteDto {
  return {
    id: i.id,
    challengeId: i.challengeId,
    challengeTitle,
    inviterId: i.inviterId,
    inviterName: i.inviterName,
    inviteeId: i.inviteeId,
    inviteeName: i.inviteeName,
    status: i.status,
    message: i.message,
    createdAt: iso(i.createdAt),
    respondedAt: i.respondedAt ? iso(i.respondedAt) : null,
  };
}

/** Row returned by the feed query (feed item joined with its challenge title). */
export interface FeedRow {
  id: string;
  challenge_id: string;
  challenge_title: string;
  user_id: string;
  display_name: string;
  type: FeedItemDto['type'];
  message: string;
  created_at: Date | string;
}

export function toFeedItemDto(r: FeedRow): FeedItemDto {
  return {
    id: r.id,
    challengeId: r.challenge_id,
    challengeTitle: r.challenge_title,
    userId: r.user_id,
    displayName: r.display_name,
    type: r.type,
    message: r.message,
    createdAt: iso(r.created_at),
  };
}
