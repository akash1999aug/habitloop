import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import { getLogger, type AuthUser } from '@habitloop/common';
import { OutboxService, TenantDb } from '@habitloop/common/typeorm';
import { ChallengeStatus, FeedItemType, type ChallengeDetailDto, type ChallengeDto, type FeedItemDto } from '@habitloop/contracts';
import { ActivityClient } from '../clients/activity.client.js';
import { feedMessages } from '../domain/feed-messages.js';
import { deriveStatus, normalizeTemplate, validateChallengeInput, type ChallengeScope } from '../domain/rules.js';
import type { CreateChallengeDto } from '../dto/challenges.dto.js';
import { ChallengeEntity } from '../entities/challenge.entity.js';
import { challengeCreatedEvent } from '../events/challenge-events.js';
import { withCompensation } from './compensation.js';
import { buildDetail, listChallenges, loadFeed, loadVisibleChallenge, loadVisibleChallenges } from './read-model.js';
import { addFeedItem, recordJoin } from './writes.js';

const blankToNull = (value: string | null | undefined): string | null => {
  return value?.trim() || null;
};

@Injectable()
export class ChallengesService {
  private readonly logger = getLogger('ChallengesService');

  constructor(
    private readonly db: TenantDb,
    private readonly outbox: OutboxService,
    private readonly activities: ActivityClient,
  ) {}

  /**
   * Creates a challenge. With `autoJoin` (default) the creator joins in the same transaction: their activity is created in the
   * Activity Service first and archived again if the local transaction fails.
   */
  async create(user: AuthUser, dto: CreateChallengeDto): Promise<ChallengeDetailDto> {
    const errors = validateChallengeInput(dto);
    if (errors.length > 0) throw new BadRequestException(errors);

    const template = normalizeTemplate(dto.activityTemplate);
    const challenge = Object.assign(new ChallengeEntity(), {
      id: randomUUID(),
      tenantId: user.tenantId,
      ownerId: user.userId,
      ownerName: user.name,
      title: dto.title.trim(),
      description: blankToNull(dto.description),
      visibility: dto.visibility,
      category: template.category,
      startDate: dto.startDate,
      endDate: dto.endDate,
      goalCount: dto.goalCount,
      activityTemplate: template,
      coverColor: dto.coverColor ?? null,
    } satisfies Partial<ChallengeEntity>);

    const commit = (activityId?: string): Promise<ChallengeDetailDto> =>
      this.db.run(user.tenantId, async (m) => {
        const saved = await m.getRepository(ChallengeEntity).save(challenge);
        await addFeedItem(m, {
          tenantId: user.tenantId,
          challengeId: saved.id,
          userId: user.userId,
          displayName: user.name,
          type: FeedItemType.CHALLENGE_CREATED,
          message: feedMessages.created(user.name, saved.title),
        });
        await this.outbox.add(m, [challengeCreatedEvent(user, saved)]);
        if (activityId) await recordJoin(m, this.outbox, { user, challenge: saved, activityId });
        return buildDetail(m, user.userId, saved);
      });

    // an already finished challenge cannot be joined, so there is nothing to auto-join
    const joinNow = (dto.autoJoin ?? true) && deriveStatus(dto.startDate, dto.endDate) !== ChallengeStatus.ENDED;
    if (!joinNow) return commit();

    return withCompensation({
      create: () => this.activities.createForChallenge(user, challenge),
      commit: (activity) => commit(activity.id),
      compensate: (activity) => this.activities.archive(user.token, activity.id),
      onCompensationFailed: (activity, error) =>
        this.logger.failure('Could not archive the activity created for a failed challenge creation', error, {
          event: 'challenge.compensation_failed',
          challengeId: challenge.id,
          activityId: activity.id,
        }),
    });
  }

  list(user: AuthUser, scope: ChallengeScope = 'all'): Promise<ChallengeDto[]> {
    return this.db.run(user.tenantId, (m) => listChallenges(m, user.userId, scope));
  }

  get(user: AuthUser, challengeId: string): Promise<ChallengeDetailDto> {
    return this.db.run(user.tenantId, async (m) => {
      const { challenge } = await loadVisibleChallenge(m, user.userId, challengeId);
      return buildDetail(m, user.userId, challenge);
    });
  }

  /** Feed of every challenge visible to the caller, newest first. */
  feed(user: AuthUser, limit: number): Promise<FeedItemDto[]> {
    return this.db.run(user.tenantId, async (m) => {
      const visible = await loadVisibleChallenges(m, user.userId);
      return loadFeed(
        m,
        visible.map((v) => v.challenge.id),
        limit,
      );
    });
  }

  challengeFeed(user: AuthUser, challengeId: string, limit: number): Promise<FeedItemDto[]> {
    return this.db.run(user.tenantId, async (m) => {
      await loadVisibleChallenge(m, user.userId, challengeId);
      return loadFeed(m, [challengeId], limit);
    });
  }
}
