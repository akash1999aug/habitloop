import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { getLogger, type AuthUser } from '@habitloop/common';
import { OutboxService, TenantDb } from '@habitloop/common/typeorm';
import { InviteStatus, ParticipantStatus, type ChallengeDetailDto } from '@habitloop/contracts';
import { ActivityClient } from '../clients/activity.client.js';
import { deriveStatus, joinBlocker, type ViewerRelation } from '../domain/rules.js';
import type { ChallengeEntity } from '../entities/challenge.entity.js';
import { InviteEntity } from '../entities/invite.entity.js';
import { dateOnly } from '../mappers.js';
import { ParticipantEntity } from '../entities/participant.entity.js';
import { withCompensation } from './compensation.js';
import { buildDetail, loadViewerState, loadVisibleChallenge, lockChallenge, relationOf } from './read-model.js';
import { recordInviteResponse, recordJoin, recordLeave } from './writes.js';

@Injectable()
export class ParticipationService {
  private readonly logger = getLogger('ParticipationService');

  constructor(
    private readonly db: TenantDb,
    private readonly outbox: OutboxService,
    private readonly activities: ActivityClient,
  ) {}

  /** Joins a PUBLIC challenge, or a PRIVATE one the caller owns or has a pending invite for (which is accepted as part of joining). */
  async join(user: AuthUser, challengeId: string): Promise<ChallengeDetailDto> {
    const challenge = await this.db.run(user.tenantId, async (m) => {
      const { challenge, relation } = await loadVisibleChallenge(m, user.userId, challengeId);
      assertJoinable(challenge, relation);
      return challenge;
    });
    return this.joinWithActivity(user, challenge);
  }

  /** Accepts an invite addressed to the caller and joins the challenge. */
  async acceptInvite(user: AuthUser, inviteId: string): Promise<ChallengeDetailDto> {
    const challenge = await this.db.run(user.tenantId, async (m) => {
      const invite = await m.getRepository(InviteEntity).findOneBy({ id: inviteId, inviteeId: user.userId });
      if (!invite) throw new NotFoundException('Invite not found');
      if (invite.status !== InviteStatus.PENDING) throw new ConflictException(`Invite was already ${invite.status.toLowerCase()}`);
      const { challenge, relation } = await loadVisibleChallenge(m, user.userId, invite.challengeId);
      assertJoinable(challenge, relation);
      return challenge;
    });
    return this.joinWithActivity(user, challenge, inviteId);
  }

  /** Leaves a challenge: archives the participant's activity, then marks the participant LEFT. */
  async leave(user: AuthUser, challengeId: string): Promise<void> {
    const participant = await this.db.run(user.tenantId, async (m) => {
      await loadVisibleChallenge(m, user.userId, challengeId);
      return m.getRepository(ParticipantEntity).findOneBy({ challengeId, userId: user.userId });
    });
    if (participant?.status !== ParticipantStatus.ACTIVE) throw new ConflictException('You are not participating in this challenge');

    // Archive first: if this fails nothing has changed and the user can simply retry (a missing activity counts as archived).
    await this.activities.archive(user.token, participant.activityId);

    await this.db.run(user.tenantId, async (m) => {
      await lockChallenge(m, challengeId);
      await recordLeave(m, this.outbox, { user, challengeId });
    });
  }

  /**
   * Remote step (create the participant's activity) + local transaction (participant, feed, events), compensated by archiving
   * the new activity if the transaction fails.
   */
  private joinWithActivity(user: AuthUser, challenge: ChallengeEntity, inviteId?: string): Promise<ChallengeDetailDto> {
    return withCompensation({
      create: () => this.activities.createForChallenge(user, challenge),
      commit: (activity) => this.commitJoin(user, challenge.id, activity.id, inviteId),
      compensate: (activity) => this.activities.archive(user.token, activity.id),
      onCompensationFailed: (activity, error) =>
        this.logger.failure('Could not archive the activity created for a failed join', error, {
          event: 'challenge.compensation_failed',
          challengeId: challenge.id,
          activityId: activity.id,
        }),
    });
  }

  private commitJoin(user: AuthUser, challengeId: string, activityId: string, inviteId?: string): Promise<ChallengeDetailDto> {
    return this.db.run(user.tenantId, async (m) => {
      // serialise with concurrent joins / invites / responses and re-validate against the committed state
      const challenge = await lockChallenge(m, challengeId);
      const state = await loadViewerState(m, user.userId, challengeId);
      const relation = relationOf(challenge, user.userId, state);
      assertJoinable(challenge, relation);

      const pending = state.pendingInvites.get(challengeId);
      if (inviteId && pending?.id !== inviteId) throw new ConflictException('Invite is no longer pending');

      await recordJoin(m, this.outbox, { user, challenge, activityId });
      // joining answers any pending invite of the user for this challenge
      if (pending) await recordInviteResponse(m, this.outbox, { user, invite: pending, status: InviteStatus.ACCEPTED });
      return buildDetail(m, user.userId, challenge);
    });
  }
}

/** Maps the domain's join blocker to the matching HTTP error. */
function assertJoinable(challenge: ChallengeEntity, relation: ViewerRelation): void {
  const status = deriveStatus(dateOnly(challenge.startDate), dateOnly(challenge.endDate));
  switch (joinBlocker({ visibility: challenge.visibility, status }, relation)) {
    case 'ALREADY_JOINED':
      throw new ConflictException('You have already joined this challenge');
    case 'ENDED':
      throw new ConflictException('This challenge has ended');
    case 'INVITE_REQUIRED':
      throw new ForbiddenException('An invitation is required to join this private challenge');
    case null:
      return;
  }
}
