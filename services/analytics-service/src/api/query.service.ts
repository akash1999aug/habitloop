import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '@habitloop/common';
import {
  addDays,
  todayIn,
  type ActivityStatsDto,
  type AnalyticsSummaryDto,
  type CohortRowDto,
  type LeaderboardEntryDto,
  type TrendPointDto,
} from '@habitloop/contracts';
import { Aggregator } from '../aggregation/aggregator.js';
import { CLOCK, type Clock } from '../aggregation/clock.js';
import { buildCohortRow, cohortWindow, isoWeekMonday, type CohortUser } from '../domain/cohorts.js';
import { rankLeaderboard } from '../domain/leaderboard.js';
import { completionRate } from '../domain/math.js';
import { fillTrend } from '../domain/summary.js';
import { resolveTimezone } from '../domain/timezone.js';
import { fromActivityStatsItem, type SummaryHead } from '../store/items.js';
import { AnalyticsRepository } from '../store/repository.js';

const COHORT_FETCH_CONCURRENCY = 8;
const REFRESH_CONCURRENCY = 6;

/** Maps `items` with at most `limit` calls in flight, preserving order. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Read side of the analytics service. Everything is scoped by the tenant / user of the verified token (or of
 * the internal route), which are part of every DynamoDB partition key - there is no way to address another
 * tenant's data. Aggregates whose local day rolled over since they were last computed are refreshed on read, so
 * "current streak" and "last 14 days" are never stale after midnight.
 */
@Injectable()
export class AnalyticsQueryService {
  constructor(
    private readonly repo: AnalyticsRepository,
    private readonly aggregator: Aggregator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async summary(user: AuthUser): Promise<AnalyticsSummaryDto> {
    const { tenantId, userId } = user;
    const [summary, activities] = await Promise.all([
      this.aggregator.freshSummary(tenantId, userId, user.timezone),
      this.activeActivityStats(tenantId, userId),
    ]);
    const totalDone = summary?.totalDone ?? 0;
    const totalMissed = summary?.totalMissed ?? 0;
    return {
      userId,
      totalDone,
      totalMissed,
      completionRate: completionRate(totalDone, totalMissed),
      activeActivities: activities.filter((a) => a.status === 'ACTIVE').length,
      currentStreak: summary?.currentStreak ?? 0,
      bestStreak: summary?.bestStreak ?? 0,
      doneToday: summary?.doneToday ?? 0,
      missedToday: summary?.missedToday ?? 0,
      version: summary?.version ?? 0,
      updatedAt: summary?.updatedAt ?? null,
      lastEvent: summary?.lastEvent ?? null,
      activities,
    };
  }

  async trends(user: AuthUser, days: number): Promise<TrendPointDto[]> {
    const { tenantId, userId } = user;
    const summary = await this.repo.getSummary(tenantId, userId);
    const today = todayIn(resolveTimezone(summary?.timezone, user.timezone), this.clock.now());
    const counts = await this.repo.listUserDays(tenantId, userId, { from: addDays(today, -(days - 1)), to: today });
    return fillTrend(counts, today, days);
  }

  /** Stats of one activity of a user; 404 when the user has no such activity. */
  async activity(tenantId: string, userId: string, activityId: string): Promise<ActivityStatsDto> {
    const item = await this.repo.getActivityStats(tenantId, userId, activityId);
    if (!item) throw new NotFoundException('Activity not found');
    return fromActivityStatsItem(await this.aggregator.freshActivity(item));
  }

  /** Stats of every activity of a user (all lifecycle statuses, name order). */
  async activities(tenantId: string, userId: string): Promise<ActivityStatsDto[]> {
    return this.freshActivityStats(tenantId, userId, () => true);
  }

  async leaderboard(user: AuthUser, challengeId: string): Promise<LeaderboardEntryDto[]> {
    const { tenantId, userId } = user;
    const meta = await this.repo.getChallengeMeta(tenantId, challengeId);
    if (!meta) throw new NotFoundException('Challenge not found');
    const participants = await this.repo.listParticipants(tenantId, challengeId);
    // private challenges are only visible to their owner and their ACTIVE participants (people who left lose access,
    // matching the Challenge Service visibility rules)
    const involved = meta.ownerId === userId || participants.some((p) => p.userId === userId && p.status === 'ACTIVE');
    if (meta.visibility === 'PRIVATE' && !involved) throw new NotFoundException('Challenge not found');
    const fresh = await mapLimit(participants, REFRESH_CONCURRENCY, (p) => this.aggregator.freshParticipant(p));
    return rankLeaderboard(
      fresh.map((p) => ({
        userId: p.userId,
        displayName: p.displayName || 'Former member',
        activityId: p.activityId ?? null,
        active: p.status === 'ACTIVE',
        doneCount: p.doneCount,
        missedCount: p.missedCount,
        currentStreak: p.currentStreak,
        lastCheckIn: p.lastCheckIn ?? null,
      })),
    );
  }

  /** Retention by signup week for the last `weeks` ISO weeks (oldest first, empty weeks omitted). */
  async cohorts(user: AuthUser, weeks: number): Promise<CohortRowDto[]> {
    const { tenantId } = user;
    const today = todayIn(resolveTimezone(user.timezone), this.clock.now());
    const window = cohortWindow(today, weeks);
    const members = await this.repo.listCohortMembers(tenantId, window.fromWeek, window.toWeek);

    const byWeek = new Map<string, string[]>();
    for (const m of members) {
      const week = m.SK.split('#')[1];
      const list = byWeek.get(week) ?? [];
      list.push(m.userId);
      byWeek.set(week, list);
    }
    const cohorts = [...byWeek.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return mapLimit(cohorts, 1, async (cohort) => {
      const from = isoWeekMonday(cohort);
      const users: CohortUser[] = await mapLimit(byWeek.get(cohort) ?? [], COHORT_FETCH_CONCURRENCY, async (cohortUserId) => ({
        userId: cohortUserId,
        days: await this.repo.listUserDays(tenantId, cohortUserId, { from }),
      }));
      return buildCohortRow(cohort, users, today);
    });
  }

  /** Version + last event of the caller's summary (what the SSE stream polls). */
  streamHead(user: AuthUser): Promise<SummaryHead> {
    return this.repo.getSummaryHead(user.tenantId, user.userId);
  }

  // ---- helpers ----------------------------------------------------------------------------------

  private activeActivityStats(tenantId: string, userId: string): Promise<ActivityStatsDto[]> {
    return this.freshActivityStats(tenantId, userId, (status) => status !== 'ARCHIVED');
  }

  private async freshActivityStats(tenantId: string, userId: string, include: (status: string) => boolean): Promise<ActivityStatsDto[]> {
    const items = (await this.repo.listActivityStats(tenantId, userId)).filter((i) => include(i.status));
    const fresh = await mapLimit(items, REFRESH_CONCURRENCY, (i) => this.aggregator.freshActivity(i));
    return fresh
      .map(fromActivityStatsItem)
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.activityId.localeCompare(b.activityId));
  }
}
