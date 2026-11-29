import { Injectable, type OnModuleInit } from '@nestjs/common';
import { getLogger, SqsConsumer } from '@habitloop/common';
import { markProcessed, TenantDb } from '@habitloop/common/typeorm';
import {
  DetailTypes,
  FeedItemType,
  LogStatus,
  ParticipantStatus,
  type ActivityLoggedData,
  type EventBridgeEnvelope,
  type UserProfileUpdatedData,
} from '@habitloop/contracts';
import { addFeedItem } from '../challenges/writes.js';
import { SERVICE_NAME } from '../config.js';
import { feedMessages } from '../domain/feed-messages.js';
import { ParticipantEntity } from '../entities/participant.entity.js';

/**
 * Reacts to events from the other services (queue `challenge-service-queue`).
 * Handlers are idempotent: `markProcessed` records the event id inside the same tenant transaction as the effect, so a redelivered
 * event is acknowledged without being applied twice.
 */
@Injectable()
export class ChallengeEventsConsumer implements OnModuleInit {
  private readonly logger = getLogger('ChallengeEventsConsumer');

  constructor(
    private readonly consumer: SqsConsumer,
    private readonly db: TenantDb,
  ) {}

  onModuleInit(): void {
    this.consumer
      .on<ActivityLoggedData>(DetailTypes.ActivityLogged, (event) => this.onActivityLogged(event))
      .on<UserProfileUpdatedData>(DetailTypes.UserProfileUpdated, (event) => this.onUserProfileUpdated(event));
  }

  /** A DONE log of a challenge activity becomes a CHECKED_IN feed item (re-saves of an already DONE day are ignored). */
  async onActivityLogged(event: EventBridgeEnvelope<ActivityLoggedData>): Promise<void> {
    const { detail } = event;
    const data = detail.data;
    if (!data.challengeId || data.status !== LogStatus.DONE) return;
    if (data.previousStatus === LogStatus.DONE) return;
    const userId = detail.userId;
    if (!userId) {
      this.logger.warning('ActivityLogged without userId - cannot attribute the check-in', { eventId: detail.eventId });
      return;
    }
    const challengeId = data.challengeId;

    await this.db.run(detail.tenantId, async (m) => {
      if (!(await markProcessed(m, SERVICE_NAME, detail.eventId))) return;
      const participant = await m.getRepository(ParticipantEntity).findOneBy({ challengeId, userId });
      if (!participant || participant.status !== ParticipantStatus.ACTIVE) return;
      // only the activity created when joining counts - a user-created activity that merely carries the
      // challengeId must not be able to post check-ins into the feed
      if (participant.activityId !== data.activityId) {
        this.logger.event('challenge.checkin_ignored', { challengeId, userId, activityId: data.activityId, reason: 'not the participant activity' }, 'warn');
        return;
      }
      await addFeedItem(m, {
        tenantId: detail.tenantId,
        challengeId,
        userId,
        displayName: participant.displayName,
        type: FeedItemType.CHECKED_IN,
        message: feedMessages.checkedIn(participant.displayName, data.activityName),
      });
    });
  }

  /** Keeps denormalised display names (participants, owner, names on pending invites) in sync with the user's profile. */
  async onUserProfileUpdated(event: EventBridgeEnvelope<UserProfileUpdatedData>): Promise<void> {
    const { detail } = event;
    const { userId, displayName } = detail.data;
    if (!userId || !displayName) return;

    await this.db.run(detail.tenantId, async (m) => {
      if (!(await markProcessed(m, SERVICE_NAME, detail.eventId))) return;
      await m.query(`UPDATE challenge_participants SET display_name = $2 WHERE user_id = $1 AND display_name <> $2`, [userId, displayName]);
      await m.query(`UPDATE challenges SET owner_name = $2 WHERE owner_id = $1 AND owner_name <> $2`, [userId, displayName]);
      await m.query(`UPDATE challenge_invites SET inviter_name = $2 WHERE inviter_id = $1 AND status = 'PENDING' AND inviter_name <> $2`, [userId, displayName]);
      await m.query(`UPDATE challenge_invites SET invitee_name = $2 WHERE invitee_id = $1 AND status = 'PENDING' AND invitee_name <> $2`, [userId, displayName]);
    });
  }
}
