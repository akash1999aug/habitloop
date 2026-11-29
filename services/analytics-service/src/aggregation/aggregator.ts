import { Inject, Injectable } from '@nestjs/common';
import { todayIn, type LastAnalyticsEventDto } from '@habitloop/contracts';
import { computeActivityStats } from '../domain/activity-stats.js';
import { computeParticipantProgress, type ParticipantProgress } from '../domain/challenge-progress.js';
import { computeSummaryTotals } from '../domain/summary.js';
import { computeOverallStreaks } from '../domain/streaks.js';
import { localDateOf, resolveTimezone } from '../domain/timezone.js';
import type { DayRecord } from '../domain/types.js';
import { toActivityStatsItem, type ActivityStatsItem, type ParticipantItem, type SummaryItem } from '../store/items.js';
import { activityStatsKey } from '../store/keys.js';
import { AnalyticsRepository } from '../store/repository.js';
import { CLOCK, type Clock } from './clock.js';
import { mergeActivityMeta, type IncomingMeta } from './meta.js';

export interface RefreshActivityOptions {
  /** Metadata of the event being processed (omitted for pure refreshes). */
  incoming?: IncomingMeta;
  /** Instant of the event (orders metadata updates); defaults to now. */
  at?: string;
  /** Already loaded day items, to avoid a second query. */
  days?: DayRecord[];
}

export interface RefreshSummaryOptions {
  /** Used (and persisted if the summary has no time zone yet) when the profile time zone is unknown. */
  fallbackTimezone?: string;
  lastEvent?: LastAnalyticsEventDto;
  bump: boolean;
}

export interface RefreshedParticipant extends ParticipantProgress {
  timezone: string;
}

/**
 * Recompute-from-day-items building blocks shared by the event handlers and by the read path (which
 * refreshes aggregates whose local day has rolled over since they were computed). Every method overwrites
 * attributes with freshly computed values, so running one twice - or after a duplicate / out-of-order event -
 * yields the same stored state.
 */
@Injectable()
export class Aggregator {
  constructor(
    private readonly repo: AnalyticsRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Recomputes and stores the stats item of one activity. `undefined` when its metadata is unknown. */
  async refreshActivity(
    tenantId: string,
    userId: string,
    activityId: string,
    options: RefreshActivityOptions = {},
  ): Promise<ActivityStatsItem | undefined> {
    const now = this.clock.now();
    const existing = await this.repo.getActivityStats(tenantId, userId, activityId);
    const merged = mergeActivityMeta(existing, options.incoming, options.at ?? now.toISOString());
    if (!merged) return undefined;
    const days = options.days ?? (await this.repo.listActivityDays(tenantId, userId, activityId));
    const timezone = resolveTimezone(merged.meta.schedule?.timezone);
    const dto = computeActivityStats({
      activityId,
      meta: merged.meta,
      days,
      today: todayIn(timezone, now),
      updatedAt: now.toISOString(),
    });
    const item = toActivityStatsItem(activityStatsKey(tenantId, userId, activityId), { tenantId, userId }, dto, merged.metaAt);
    await this.repo.putActivityStats(item);
    return item;
  }

  /** Recomputes the user's summary from the user-day items and the stored activity stats. */
  async refreshSummary(tenantId: string, userId: string, options: RefreshSummaryOptions): Promise<SummaryItem> {
    const now = this.clock.now();
    const summary = await this.repo.getSummary(tenantId, userId);
    const timezone = resolveTimezone(summary?.timezone, options.fallbackTimezone);
    const today = todayIn(timezone, now);
    const [activities, days] = await Promise.all([this.repo.listActivityStats(tenantId, userId), this.repo.listUserDays(tenantId, userId)]);
    const totals = computeSummaryTotals(days, today);
    const streaks = computeOverallStreaks(days, today);
    return this.repo.writeSummaryStats(
      tenantId,
      userId,
      {
        ...totals,
        activeActivities: activities.filter((a) => a.status === 'ACTIVE').length,
        currentStreak: streaks.currentStreak,
        bestStreak: streaks.bestStreak,
      },
      {
        ...(options.fallbackTimezone ? { fallbackTimezone: resolveTimezone(options.fallbackTimezone) } : {}),
        ...(options.lastEvent ? { lastEvent: options.lastEvent } : {}),
        bump: options.bump,
        now: now.toISOString(),
      },
    );
  }

  /**
   * Recomputes a challenge participant's progress from the day items of the participant's activity.
   * `prefetched` avoids re-reading data the caller already loaded. `undefined` when the user is not (yet) a
   * participant - the join event seeds the stats later.
   */
  async refreshParticipant(
    tenantId: string,
    userId: string,
    challengeId: string,
    prefetched?: { stats: ActivityStatsItem; days: DayRecord[] },
  ): Promise<RefreshedParticipant | undefined> {
    const participant = await this.repo.getParticipant(tenantId, challengeId, userId);
    const activityId = participant?.activityId;
    if (!participant || !activityId) return undefined;
    const usable = prefetched && prefetched.stats.activityId === activityId ? prefetched : undefined;
    const [stats, days, meta] = await Promise.all([
      usable ? Promise.resolve(usable.stats) : this.repo.getActivityStats(tenantId, userId, activityId),
      usable ? Promise.resolve(usable.days) : this.repo.listActivityDays(tenantId, userId, activityId),
      this.repo.getChallengeMeta(tenantId, challengeId),
    ]);
    const now = this.clock.now();
    const timezone = resolveTimezone(stats?.schedule?.timezone);
    const progress = computeParticipantProgress(
      days,
      stats?.schedule ?? null,
      todayIn(timezone, now),
      meta ? { startDate: meta.startDate, endDate: meta.endDate } : undefined,
    );
    const exists = await this.repo.updateParticipantStats(tenantId, challengeId, userId, {
      ...progress,
      timezone,
      updatedAt: now.toISOString(),
    });
    return exists ? { ...progress, timezone } : undefined;
  }

  // ---- read path: refresh data whose local day has rolled over ---------------------------------

  /** Stats of an activity, recomputed first when "today" in its time zone changed since the last computation. */
  async freshActivity(item: ActivityStatsItem): Promise<ActivityStatsItem> {
    const timezone = resolveTimezone(item.schedule?.timezone);
    if (localDateOf(item.updatedAt, timezone) === todayIn(timezone, this.clock.now())) return item;
    return (await this.refreshActivity(item.tenantId, item.userId, item.activityId)) ?? item;
  }

  /** The user's summary, recomputed first (without bumping the version) when the local day rolled over. */
  async freshSummary(tenantId: string, userId: string, userTimezone?: string): Promise<SummaryItem | undefined> {
    const item = await this.repo.getSummary(tenantId, userId);
    if (!item?.updatedAt) return item;
    const timezone = resolveTimezone(item.timezone, userTimezone);
    if (localDateOf(item.updatedAt, timezone) === todayIn(timezone, this.clock.now())) return item;
    return this.refreshSummary(tenantId, userId, { ...(userTimezone ? { fallbackTimezone: userTimezone } : {}), bump: false });
  }

  /** A participant's progress, recomputed first when the local day rolled over in their time zone. */
  async freshParticipant(participant: ParticipantItem): Promise<ParticipantItem> {
    if (!participant.updatedAt || !participant.timezone) return participant;
    const timezone = resolveTimezone(participant.timezone);
    if (localDateOf(participant.updatedAt, timezone) === todayIn(timezone, this.clock.now())) return participant;
    const refreshed = await this.refreshParticipant(participant.tenantId, participant.userId, participant.challengeId);
    if (!refreshed) return participant;
    const { lastCheckIn: _stale, ...rest } = participant;
    return {
      ...rest,
      doneCount: refreshed.doneCount,
      missedCount: refreshed.missedCount,
      currentStreak: refreshed.currentStreak,
      ...(refreshed.lastCheckIn ? { lastCheckIn: refreshed.lastCheckIn } : {}),
    };
  }
}
