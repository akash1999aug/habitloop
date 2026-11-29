import { NotFoundException } from '@nestjs/common';
import type { EntityManager, FindOptionsWhere } from 'typeorm';
import { InviteStatus, ParticipantStatus, type ChallengeDetailDto, type ChallengeDto, type FeedItemDto } from '@habitloop/contracts';
import { canView, compareChallenges, matchesScope, type ChallengeScope, type ViewerRelation } from '../domain/rules.js';
import { ChallengeEntity } from '../entities/challenge.entity.js';
import { InviteEntity } from '../entities/invite.entity.js';
import { ParticipantEntity } from '../entities/participant.entity.js';
import { toChallengeDto, toDetailDto, toFeedItemDto, type FeedRow } from '../mappers.js';

/**
 * Read side of the service. Every function takes the EntityManager of a TenantDb transaction, so Row-Level Security
 * restricts all queries to the caller's tenant.
 */

/** The requesting user's own participations and pending invites. */
export interface ViewerState {
  /** The user's participant rows by challenge id (any status). */
  participants: Map<string, ParticipantEntity>;
  /** The user's PENDING invites by challenge id. */
  pendingInvites: Map<string, InviteEntity>;
}

/** Loads the user's state for all challenges, or only for `challengeId`. */
export async function loadViewerState(m: EntityManager, userId: string, challengeId?: string): Promise<ViewerState> {
  const participantWhere: FindOptionsWhere<ParticipantEntity> = challengeId ? { userId, challengeId } : { userId };
  const inviteWhere: FindOptionsWhere<InviteEntity> = challengeId
    ? { inviteeId: userId, status: InviteStatus.PENDING, challengeId }
    : { inviteeId: userId, status: InviteStatus.PENDING };
  const participants = await m.getRepository(ParticipantEntity).findBy(participantWhere);
  const invites = await m.getRepository(InviteEntity).findBy(inviteWhere);
  return {
    participants: new Map(participants.map((p) => [p.challengeId, p])),
    pendingInvites: new Map(invites.map((i) => [i.challengeId, i])),
  };
}

export function relationOf(challenge: Pick<ChallengeEntity, 'id' | 'ownerId'>, userId: string, state: ViewerState): ViewerRelation {
  return {
    isOwner: challenge.ownerId === userId,
    isParticipant: state.participants.get(challenge.id)?.status === ParticipantStatus.ACTIVE,
    hasPendingInvite: state.pendingInvites.has(challenge.id),
  };
}

/** Number of ACTIVE participants per challenge id. */
export async function countActiveParticipants(m: EntityManager, challengeIds: string[]): Promise<Map<string, number>> {
  if (challengeIds.length === 0) return new Map();
  const rows: Array<{ challenge_id: string; n: number }> = await m.query(
    `SELECT challenge_id, count(*)::int AS n FROM challenge_participants
      WHERE status = 'ACTIVE' AND challenge_id = ANY($1::uuid[]) GROUP BY challenge_id`,
    [challengeIds],
  );
  return new Map(rows.map((r) => [r.challenge_id, r.n]));
}

async function toDtos(m: EntityManager, userId: string, challenges: ChallengeEntity[], state: ViewerState): Promise<ChallengeDto[]> {
  const counts = await countActiveParticipants(
    m,
    challenges.map((c) => c.id),
  );
  return challenges.map((c) =>
    toChallengeDto(c, {
      participantCount: counts.get(c.id) ?? 0,
      participant: state.participants.get(c.id),
      pendingInviteId: state.pendingInvites.get(c.id)?.id,
    }),
  );
}

/** A challenge together with how the user relates to it. */
export interface ChallengeWithRelation {
  challenge: ChallengeDto;
  relation: ViewerRelation;
}

/**
 * Every challenge of the tenant that is visible to the user, ordered by `compareChallenges`.
 * The tenant's challenge set is small (a community, not the internet), so visibility is evaluated with the shared pure
 * predicate `canView` rather than duplicated in SQL.
 */
export async function loadVisibleChallenges(m: EntityManager, userId: string): Promise<ChallengeWithRelation[]> {
  const entities = await m.getRepository(ChallengeEntity).find({ order: { createdAt: 'DESC' } });
  const state = await loadViewerState(m, userId);
  const dtos = await toDtos(m, userId, entities, state);
  const byId = new Map(entities.map((e) => [e.id, e]));
  return dtos
    .map((challenge) => ({ challenge, relation: relationOf(byId.get(challenge.id) as ChallengeEntity, userId, state) }))
    .filter(({ challenge, relation }) => canView(challenge.visibility, relation))
    .sort((a, b) => compareChallenges(a.challenge, b.challenge));
}

export async function listChallenges(m: EntityManager, userId: string, scope: ChallengeScope): Promise<ChallengeDto[]> {
  const visible = await loadVisibleChallenges(m, userId);
  return visible.filter(({ challenge, relation }) => matchesScope(scope, challenge, relation)).map(({ challenge }) => challenge);
}

/** Loads a challenge the user may see; unknown AND hidden challenges both yield 404 (a PRIVATE challenge must not leak). */
export async function loadVisibleChallenge(
  m: EntityManager,
  userId: string,
  challengeId: string,
): Promise<{ challenge: ChallengeEntity; relation: ViewerRelation; state: ViewerState }> {
  const challenge = await m.getRepository(ChallengeEntity).findOneBy({ id: challengeId });
  if (challenge) {
    const state = await loadViewerState(m, userId, challengeId);
    const relation = relationOf(challenge, userId, state);
    if (canView(challenge.visibility, relation)) return { challenge, relation, state };
  }
  throw new NotFoundException('Challenge not found');
}

/** Locks the challenge row for the rest of the transaction: join / leave / invite / respond are serialised per challenge. */
export async function lockChallenge(m: EntityManager, challengeId: string): Promise<ChallengeEntity> {
  const challenge = await m.getRepository(ChallengeEntity).findOne({ where: { id: challengeId }, lock: { mode: 'pessimistic_write' } });
  if (!challenge) throw new NotFoundException('Challenge not found');
  return challenge;
}

/** Detail view (challenge + ACTIVE participants) for the given user. */
export async function buildDetail(m: EntityManager, userId: string, challenge: ChallengeEntity): Promise<ChallengeDetailDto> {
  const state = await loadViewerState(m, userId, challenge.id);
  const [dto] = await toDtos(m, userId, [challenge], state);
  const participants = await m.getRepository(ParticipantEntity).find({
    where: { challengeId: challenge.id, status: ParticipantStatus.ACTIVE },
    order: { joinedAt: 'ASC' },
  });
  return toDetailDto(dto as ChallengeDto, participants);
}

/** Newest-first feed lines of the given challenges (callers pass only challenges the user may see). */
export async function loadFeed(m: EntityManager, challengeIds: string[], limit: number): Promise<FeedItemDto[]> {
  if (challengeIds.length === 0) return [];
  const rows: FeedRow[] = await m.query(
    `SELECT f.id, f.challenge_id, c.title AS challenge_title, f.user_id, f.display_name, f.type, f.message, f.created_at
       FROM feed_items f
       JOIN challenges c ON c.id = f.challenge_id
      WHERE f.challenge_id = ANY($1::uuid[])
      ORDER BY f.created_at DESC, f.id DESC
      LIMIT $2`,
    [challengeIds, limit],
  );
  return rows.map(toFeedItemDto);
}
