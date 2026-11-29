import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import type { AuthUser } from '@habitloop/common';
import { OutboxService, TenantDb } from '@habitloop/common/typeorm';
import { ChallengeStatus, FeedItemType, InviteStatus, ParticipantStatus, type ChallengeInviteDto } from '@habitloop/contracts';
import { UserDirectory } from '../clients/user-directory.js';
import { feedMessages } from '../domain/feed-messages.js';
import { deriveStatus, selectInvitees } from '../domain/rules.js';
import type { InviteMembersDto } from '../dto/challenges.dto.js';
import { ChallengeEntity } from '../entities/challenge.entity.js';
import { InviteEntity } from '../entities/invite.entity.js';
import { ParticipantEntity } from '../entities/participant.entity.js';
import { inviteSentEvent } from '../events/challenge-events.js';
import { dateOnly, toInviteDto } from '../mappers.js';
import { loadVisibleChallenge, lockChallenge } from './read-model.js';
import { addFeedItem, recordInviteResponse } from './writes.js';

@Injectable()
export class InvitesService {
  constructor(
    private readonly db: TenantDb,
    private readonly outbox: OutboxService,
    private readonly users: UserDirectory,
  ) {}

  /**
   * Invites tenant members to a challenge. Only the owner or an active participant may invite. Members who already take part, or
   * already have a PENDING invite, are skipped silently; ids the user directory does not know fail the whole request with 404
   * (nothing is created), so a typo is reported instead of being swallowed. Returns only the newly created invites.
   */
  async send(user: AuthUser, challengeId: string, dto: InviteMembersDto): Promise<ChallengeInviteDto[]> {
    if (dto.inviteeIds.includes(user.userId)) throw new BadRequestException('You cannot invite yourself');

    // 1) authorise (no locks held while talking to the user-service)
    await this.db.run(user.tenantId, async (m) => {
      const { challenge, relation } = await loadVisibleChallenge(m, user.userId, challengeId);
      if (!relation.isOwner && !relation.isParticipant) throw new ForbiddenException('Only the owner or a participant can invite members');
      if (deriveStatus(dateOnly(challenge.startDate), dateOnly(challenge.endDate)) === ChallengeStatus.ENDED) {
        throw new ConflictException('This challenge has ended');
      }
    });

    // 2) resolve names through the user-service internal API
    const directory = new Map((await this.users.lookup(user.tenantId, dto.inviteeIds)).map((u) => [u.id, u]));
    const unknown = dto.inviteeIds.filter((id) => !directory.has(id));
    if (unknown.length > 0) throw new NotFoundException(`Unknown user(s) in this tenant: ${unknown.join(', ')}`);

    // 3) create the invites; the challenge row lock makes "already invited?" checks race free
    return this.db.run(user.tenantId, async (m) => {
      const challenge = await lockChallenge(m, challengeId);
      const [participants, pending] = await Promise.all([
        m.getRepository(ParticipantEntity).findBy({ challengeId, userId: In(dto.inviteeIds), status: ParticipantStatus.ACTIVE }),
        m.getRepository(InviteEntity).findBy({ challengeId, inviteeId: In(dto.inviteeIds), status: InviteStatus.PENDING }),
      ]);
      const selection = selectInvitees(dto.inviteeIds, {
        knownUserIds: new Set(directory.keys()),
        activeParticipantIds: new Set(participants.map((p) => p.userId)),
        pendingInviteeIds: new Set(pending.map((i) => i.inviteeId)),
      });
      if (selection.toInvite.length === 0) return [];

      const repo = m.getRepository(InviteEntity);
      const message = dto.message?.trim() || null;
      const created = await repo.save(
        selection.toInvite.map((inviteeId) =>
          repo.create({
            tenantId: user.tenantId,
            challengeId,
            inviterId: user.userId,
            inviterName: user.name,
            inviteeId,
            inviteeName: directory.get(inviteeId)?.displayName ?? '',
            status: InviteStatus.PENDING,
            message,
            respondedAt: null,
          }),
        ),
      );
      for (const invite of created) {
        await addFeedItem(m, {
          tenantId: user.tenantId,
          challengeId,
          userId: user.userId,
          displayName: user.name,
          type: FeedItemType.INVITED,
          message: feedMessages.invited(user.name, invite.inviteeName),
        });
      }
      await this.outbox.add(
        m,
        created.map((invite) => inviteSentEvent(user, invite, challenge.title)),
      );
      return created.map((invite) => toInviteDto(invite, challenge.title));
    });
  }

  /** Invites addressed to the caller, newest first (`status` defaults to PENDING, `all` returns every status). */
  list(user: AuthUser, status: InviteStatus | 'all' = InviteStatus.PENDING): Promise<ChallengeInviteDto[]> {
    return this.db.run(user.tenantId, async (m) => {
      const invites = await m.getRepository(InviteEntity).find({
        where: status === 'all' ? { inviteeId: user.userId } : { inviteeId: user.userId, status },
        order: { createdAt: 'DESC' },
      });
      if (invites.length === 0) return [];
      const challenges = await m.getRepository(ChallengeEntity).findBy({ id: In([...new Set(invites.map((i) => i.challengeId))]) });
      const titles = new Map(challenges.map((c) => [c.id, c.title]));
      return invites.map((i) => toInviteDto(i, titles.get(i.challengeId) ?? ''));
    });
  }

  async decline(user: AuthUser, inviteId: string): Promise<ChallengeInviteDto> {
    return this.db.run(user.tenantId, async (m) => {
      const found = await m.getRepository(InviteEntity).findOneBy({ id: inviteId, inviteeId: user.userId });
      if (!found) throw new NotFoundException('Invite not found');
      const challenge = await lockChallenge(m, found.challengeId);
      // re-read after taking the lock: a concurrent accept may have answered the invite in the meantime
      const invite = await m.getRepository(InviteEntity).findOneByOrFail({ id: inviteId });
      const saved = await recordInviteResponse(m, this.outbox, { user, invite, status: InviteStatus.DECLINED });
      return toInviteDto(saved, challenge.title);
    });
  }
}
