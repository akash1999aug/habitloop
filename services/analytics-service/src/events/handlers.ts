import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { EventPublisher, SqsConsumer, getLogger } from '@habitloop/common';
import {
  DetailTypes,
  EventSources,
  isValidDate,
  isoWeek,
  newEvent,
  type ActivityArchivedData,
  type ActivityCompletedData,
  type ActivityCreatedData,
  type ActivityLoggedData,
  type ActivityScheduleChangedData,
  type ActivitySnapshot,
  type ActivityStatus,
  type ActivityUpdatedData,
  type AnalyticsUpdatedData,
  type ChallengeCreatedData,
  type ChallengeJoinedData,
  type ChallengeLeftData,
  type ChallengeSnapshot,
  type EventBridgeEnvelope,
  type LastAnalyticsEventDto,
  type LogSource,
  type UserProfileUpdatedData,
  type UserRegisteredData,
} from '@habitloop/contracts';
import { Aggregator } from '../aggregation/aggregator.js';
import { CLOCK, type Clock } from '../aggregation/clock.js';
import type { IncomingMeta } from '../aggregation/meta.js';
import { clampInt } from '../domain/math.js';
import { localDateOf, normalizeInstant, resolveTimezone } from '../domain/timezone.js';
import { AnalyticsRepository } from '../store/repository.js';
import { deriveEventId, InvalidEventError } from './ids.js';

/** Name under which processed events are recorded (`EVT#<consumer>#<eventId>`). */
export const CONSUMER_NAME = Symbol('HL_ANALYTICS_CONSUMER_NAME');

interface EventContext {
  tenantId: string;
  eventId: string;
  /** When the domain fact happened (normalised ISO instant) - orders late events. */
  at: string;
  detailUserId?: string;
  correlationId?: string;
}

/** What an `AnalyticsUpdated` event reports (the user id and ids of the event come from the context). */
interface UpdatedInfo {
  reason: AnalyticsUpdatedData['reason'];
  summaryVersion: number;
  activityId?: string | null;
  challengeId?: string | null;
  source?: LogSource;
}

/**
 * Applies HabitLoop events to the analytics table (spec 8.2). There is one public method per detail type so
 * tests and scripts can feed an EventBridge envelope straight in.
 *
 * Idempotency, in layers:
 *  1. every aggregate is recomputed from the day items and overwritten (re-processing is harmless);
 *  2. late events cannot overwrite newer state (instant-guarded conditional writes);
 *  3. processed event ids are recorded for 30 days and duplicates are skipped;
 *  4. republished `AnalyticsUpdated` events carry an id derived from the source event.
 * The processed marker is written LAST: a crash earlier means the event is redelivered and re-applied.
 */
@Injectable()
export class AnalyticsEventHandlers implements OnModuleInit {
  private readonly logger = getLogger('AnalyticsEventHandlers');

  constructor(
    private readonly repo: AnalyticsRepository,
    private readonly aggregator: Aggregator,
    @Inject(EventPublisher) private readonly publisher: EventPublisher,
    @Inject(SqsConsumer) private readonly consumer: SqsConsumer,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONSUMER_NAME) private readonly consumerName: string,
  ) {}

  onModuleInit(): void {
    this.consumer
      .on<UserRegisteredData>(DetailTypes.UserRegistered, (e) => this.handleUserRegistered(e))
      .on<UserProfileUpdatedData>(DetailTypes.UserProfileUpdated, (e) => this.handleUserProfileUpdated(e))
      .on<ActivityCreatedData>(DetailTypes.ActivityCreated, (e) => this.handleActivityCreated(e))
      .on<ActivityUpdatedData>(DetailTypes.ActivityUpdated, (e) => this.handleActivityUpdated(e))
      .on<ActivityScheduleChangedData>(DetailTypes.ActivityScheduleChanged, (e) => this.handleActivityScheduleChanged(e))
      .on<ActivityCompletedData>(DetailTypes.ActivityCompleted, (e) => this.handleActivityCompleted(e))
      .on<ActivityArchivedData>(DetailTypes.ActivityArchived, (e) => this.handleActivityArchived(e))
      .on<ActivityLoggedData>(DetailTypes.ActivityLogged, (e) => this.handleActivityLogged(e))
      .on<ChallengeCreatedData>(DetailTypes.ChallengeCreated, (e) => this.handleChallengeCreated(e))
      .on<ChallengeJoinedData>(DetailTypes.ChallengeJoined, (e) => this.handleChallengeJoined(e))
      .on<ChallengeLeftData>(DetailTypes.ChallengeLeft, (e) => this.handleChallengeLeft(e));
  }

  // ---- user events ------------------------------------------------------------------------------

  /** Summary profile fields + signup cohort membership. */
  handleUserRegistered(envelope: EventBridgeEnvelope<UserRegisteredData>): Promise<void> {
    return this.once(envelope, async (ctx) => {
      const data = envelope.detail.data;
      const userId = this.requireUser(data.userId ?? ctx.detailUserId);
      const timezone = resolveTimezone(data.timezone);
      const registeredAt = normalizeInstant(data.registeredAt, new Date(ctx.at));
      const cohort = isoWeek(localDateOf(registeredAt, timezone));
      await this.repo.setRegistration(ctx.tenantId, userId, registeredAt, cohort);
      await this.repo.putCohortMember(ctx.tenantId, cohort, userId, registeredAt);
      await this.applyProfile(ctx, userId, data.displayName, timezone);
    });
  }

  /** Summary display name / time zone. */
  handleUserProfileUpdated(envelope: EventBridgeEnvelope<UserProfileUpdatedData>): Promise<void> {
    return this.once(envelope, async (ctx) => {
      const data = envelope.detail.data;
      const userId = this.requireUser(data.userId ?? ctx.detailUserId);
      await this.applyProfile(ctx, userId, data.displayName, resolveTimezone(data.timezone));
    });
  }

  private async applyProfile(ctx: EventContext, userId: string, displayName: string, timezone: string): Promise<void> {
    const { applied, previous } = await this.repo.applyProfile(ctx.tenantId, userId, { displayName, timezone, at: ctx.at });
    // "today" moved with the time zone, so numbers computed relative to it must be recomputed (no live update)
    if (applied && previous?.updatedAt && previous.timezone !== timezone) {
      await this.aggregator.refreshSummary(ctx.tenantId, userId, { bump: false });
    }
  }

  // ---- activity events --------------------------------------------------------------------------

  handleActivityCreated(envelope: EventBridgeEnvelope<ActivityCreatedData>): Promise<void> {
    return this.once(envelope, (ctx) => this.applyActivitySnapshot(ctx, envelope.detail.data.activity));
  }

  handleActivityUpdated(envelope: EventBridgeEnvelope<ActivityUpdatedData>): Promise<void> {
    return this.once(envelope, (ctx) => this.applyActivitySnapshot(ctx, envelope.detail.data.activity));
  }

  handleActivityScheduleChanged(envelope: EventBridgeEnvelope<ActivityScheduleChangedData>): Promise<void> {
    return this.once(envelope, (ctx) => this.applyActivitySnapshot(ctx, envelope.detail.data.activity));
  }

  handleActivityCompleted(envelope: EventBridgeEnvelope<ActivityCompletedData>): Promise<void> {
    return this.once(envelope, (ctx) => this.applyActivitySnapshot(ctx, envelope.detail.data.activity, 'COMPLETED'));
  }

  handleActivityArchived(envelope: EventBridgeEnvelope<ActivityArchivedData>): Promise<void> {
    return this.once(envelope, (ctx) => this.applyActivitySnapshot(ctx, envelope.detail.data.activity, 'ARCHIVED'));
  }

  /** Upsert activity meta -> recompute its stats -> recompute summary (+version) -> publish ACTIVITY_CHANGED. */
  private async applyActivitySnapshot(ctx: EventContext, activity: ActivitySnapshot, forcedStatus?: ActivityStatus): Promise<void> {
    if (!activity?.activityId) throw new InvalidEventError('activity event without an activity snapshot');
    const userId = this.requireUser(ctx.detailUserId ?? activity.userId);
    const stats = await this.aggregator.refreshActivity(ctx.tenantId, userId, activity.activityId, {
      incoming: {
        name: activity.name,
        category: activity.category,
        schedule: activity.schedule,
        challengeId: activity.challengeId ?? null,
        status: forcedStatus ?? activity.status,
      },
      at: ctx.at,
    });
    if (!stats) return;
    const lastEvent: LastAnalyticsEventDto = {
      reason: 'ACTIVITY_CHANGED',
      activityId: stats.activityId,
      activityName: stats.name,
      status: null,
      source: null,
      at: ctx.at,
    };
    const summary = await this.aggregator.refreshSummary(ctx.tenantId, userId, {
      fallbackTimezone: activity.schedule?.timezone,
      lastEvent,
      bump: true,
    });
    if (stats.challengeId) await this.aggregator.refreshParticipant(ctx.tenantId, userId, stats.challengeId);
    await this.publishUpdated(ctx, userId, {
      reason: 'ACTIVITY_CHANGED',
      activityId: stats.activityId,
      challengeId: stats.challengeId,
      summaryVersion: summary.version ?? 0,
    });
  }

  /**
   * put day item -> recompute activity stats -> set user-day attribute -> recompute summary (+version)
   * -> recompute challenge participant -> publish ACTIVITY_LOGGED.
   */
  handleActivityLogged(envelope: EventBridgeEnvelope<ActivityLoggedData>): Promise<void> {
    return this.once(envelope, async (ctx) => {
      const data = envelope.detail.data;
      const userId = this.requireUser(ctx.detailUserId);
      if (!data?.activityId || !data.logId) throw new InvalidEventError('ActivityLogged without activityId / logId');
      if (!isValidDate(data.localDate)) throw new InvalidEventError(`ActivityLogged with invalid localDate: ${String(data.localDate)}`);
      if (data.status !== 'DONE' && data.status !== 'MISSED') throw new InvalidEventError(`ActivityLogged with invalid status: ${String(data.status)}`);

      // 1. the day item (a late event never overwrites a newer log of the same day)
      await this.repo.putActivityDay(ctx.tenantId, userId, data.activityId, {
        date: data.localDate,
        status: data.status,
        minute: clampInt(data.localMinute, 0, 1439),
        dow: clampInt(data.dow, 0, 6),
        source: data.source,
        ...(data.value !== undefined ? { value: data.value } : {}),
        logId: data.logId,
        updatedAt: ctx.at,
      });
      const days = await this.repo.listActivityDays(ctx.tenantId, userId, data.activityId);

      // 2. activity stats (metadata comes with the event; the lifecycle status is kept)
      const incoming: IncomingMeta = {
        name: data.activityName,
        category: data.category,
        schedule: data.schedule,
        challengeId: data.challengeId ?? null,
      };
      const stats = await this.aggregator.refreshActivity(ctx.tenantId, userId, data.activityId, { incoming, at: ctx.at, days });
      if (!stats) throw new InvalidEventError('ActivityLogged without activity metadata');

      // 3. user-day attribute = the outcome that is actually stored for that day
      const stored = days.find((d) => d.date === data.localDate)?.status ?? data.status;
      await this.repo.setUserDayStatus(ctx.tenantId, userId, data.localDate, data.activityId, stored);

      // 4. summary (+ version for the live dashboard)
      const lastEvent: LastAnalyticsEventDto = {
        reason: 'ACTIVITY_LOGGED',
        activityId: data.activityId,
        activityName: stats.name,
        status: data.status,
        source: data.source,
        at: ctx.at,
      };
      const summary = await this.aggregator.refreshSummary(ctx.tenantId, userId, {
        fallbackTimezone: data.schedule?.timezone,
        lastEvent,
        bump: true,
      });

      // 5. challenge participant
      if (stats.challengeId) await this.aggregator.refreshParticipant(ctx.tenantId, userId, stats.challengeId, { stats, days });

      // 6. tell the world
      await this.publishUpdated(ctx, userId, {
        reason: 'ACTIVITY_LOGGED',
        activityId: data.activityId,
        challengeId: stats.challengeId,
        source: data.source,
        summaryVersion: summary.version ?? 0,
      });
    });
  }

  // ---- challenge events -------------------------------------------------------------------------

  handleChallengeCreated(envelope: EventBridgeEnvelope<ChallengeCreatedData>): Promise<void> {
    return this.once(envelope, async (ctx) => {
      const challenge = envelope.detail.data.challenge;
      if (!challenge?.challengeId) throw new InvalidEventError('ChallengeCreated without a challenge snapshot');
      await this.putChallengeMeta(ctx.tenantId, challenge);
    });
  }

  /** Participant ACTIVE (stats seeded from the activity's day items) -> bump version -> CHALLENGE_CHANGED. */
  handleChallengeJoined(envelope: EventBridgeEnvelope<ChallengeJoinedData>): Promise<void> {
    return this.once(envelope, async (ctx) => {
      const data = envelope.detail.data;
      const userId = this.requireUser(data.userId ?? ctx.detailUserId);
      if (!data.challengeId || !data.activityId) throw new InvalidEventError('ChallengeJoined without challengeId / activityId');
      if (data.challenge?.challengeId) await this.putChallengeMeta(ctx.tenantId, data.challenge);
      const applied = await this.repo.joinParticipant(ctx.tenantId, data.challengeId, userId, {
        displayName: data.displayName,
        activityId: data.activityId,
        joinedAt: normalizeInstant(data.joinedAt, new Date(ctx.at)),
        at: ctx.at,
      });
      if (!applied) return; // a newer leave/join was already applied
      await this.aggregator.refreshParticipant(ctx.tenantId, userId, data.challengeId);
      const stats = await this.repo.getActivityStats(ctx.tenantId, userId, data.activityId);
      await this.challengeChanged(ctx, userId, data.challengeId, data.activityId, stats?.name ?? null);
    });
  }

  /** Participant LEFT -> bump version -> CHALLENGE_CHANGED. */
  handleChallengeLeft(envelope: EventBridgeEnvelope<ChallengeLeftData>): Promise<void> {
    return this.once(envelope, async (ctx) => {
      const data = envelope.detail.data;
      const userId = this.requireUser(data.userId ?? ctx.detailUserId);
      if (!data.challengeId) throw new InvalidEventError('ChallengeLeft without challengeId');
      const participant = await this.repo.leaveParticipant(ctx.tenantId, data.challengeId, userId, {
        leftAt: normalizeInstant(data.leftAt, new Date(ctx.at)),
        at: ctx.at,
      });
      if (!participant) return; // a newer join/leave was already applied
      const activityId = participant.activityId;
      const stats = activityId ? await this.repo.getActivityStats(ctx.tenantId, userId, activityId) : undefined;
      await this.challengeChanged(ctx, userId, data.challengeId, activityId ?? null, stats?.name ?? null);
    });
  }

  private putChallengeMeta(tenantId: string, challenge: ChallengeSnapshot): Promise<void> {
    return this.repo.putChallengeMeta(tenantId, challenge.challengeId, {
      title: challenge.title,
      goalCount: challenge.goalCount,
      startDate: challenge.startDate,
      endDate: challenge.endDate,
      visibility: challenge.visibility,
      ownerId: challenge.ownerId,
    });
  }

  private async challengeChanged(
    ctx: EventContext,
    userId: string,
    challengeId: string,
    activityId: string | null,
    activityName: string | null,
  ): Promise<void> {
    const version = await this.repo.touchSummary(ctx.tenantId, userId, {
      reason: 'CHALLENGE_CHANGED',
      activityId,
      activityName,
      status: null,
      source: null,
      at: ctx.at,
    });
    await this.publishUpdated(ctx, userId, {
      reason: 'CHALLENGE_CHANGED',
      activityId: activityId ?? undefined,
      challengeId,
      summaryVersion: version,
    });
  }

  // ---- plumbing ---------------------------------------------------------------------------------

  /** Skips events that were already processed and records successful ones (marker written last). */
  private async once<T>(envelope: EventBridgeEnvelope<T>, work: (ctx: EventContext) => Promise<void>): Promise<void> {
    const ctx = this.context(envelope);
    if (await this.repo.isEventProcessed(this.consumerName, ctx.eventId)) {
      this.logger.event('analytics.event_duplicate', { detailType: envelope['detail-type'], eventId: ctx.eventId });
      return;
    }
    await work(ctx);
    await this.repo.markEventProcessed(this.consumerName, ctx.eventId, this.clock.now());
  }

  private context(envelope: EventBridgeEnvelope<unknown>): EventContext {
    const detail = envelope?.detail;
    if (!detail || typeof detail.eventId !== 'string' || detail.eventId === '') throw new InvalidEventError('event has no detail.eventId');
    if (typeof detail.tenantId !== 'string' || detail.tenantId === '') throw new InvalidEventError('event has no detail.tenantId');
    return {
      tenantId: detail.tenantId,
      eventId: detail.eventId,
      at: normalizeInstant(detail.occurredAt ?? envelope.time, this.clock.now()),
      ...(detail.userId ? { detailUserId: detail.userId } : {}),
      ...(detail.correlationId ? { correlationId: detail.correlationId } : {}),
    };
  }

  private requireUser(userId: string | undefined): string {
    if (!userId) throw new InvalidEventError('event carries no user id');
    return userId;
  }

  private async publishUpdated(ctx: EventContext, userId: string, data: UpdatedInfo): Promise<void> {
    const { reason } = data;
    await this.publisher.publish([
      newEvent<AnalyticsUpdatedData>({
        source: EventSources.ANALYTICS,
        detailType: DetailTypes.AnalyticsUpdated,
        tenantId: ctx.tenantId,
        userId,
        ...(ctx.correlationId ? { correlationId: ctx.correlationId } : {}),
        producer: this.consumerName,
        eventId: deriveEventId(`${DetailTypes.AnalyticsUpdated}:${reason}:${ctx.eventId}`),
        occurredAt: this.clock.now(),
        data: {
          userId,
          reason,
          summaryVersion: data.summaryVersion,
          ...(data.activityId ? { activityId: data.activityId } : {}),
          ...(data.challengeId ? { challengeId: data.challengeId } : {}),
          ...(data.source ? { source: data.source } : {}),
        },
      }),
    ]);
  }
}
