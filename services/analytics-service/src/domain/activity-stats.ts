import { addDays, type ActivityStatsDto, type DayStatusDto } from '@habitloop/contracts';
import { clampInt, completionRate } from './math.js';
import { computeStreaks } from './streaks.js';
import type { ActivityMeta, DayRecord } from './types.js';

export const RECENT_DONE_MINUTES_MAX = 60;
export const RECENT_DAYS_MAX = 30;
export const LAST_DAYS_WINDOW = 14;

export interface ActivityStatsInput {
  activityId: string;
  meta: ActivityMeta;
  /** All day items of the activity, in any order. */
  days: ReadonlyArray<DayRecord>;
  /** Today's local date in the activity's time zone (injected so the function stays pure). */
  today: string;
  /** Instant of the computation (ISO). */
  updatedAt: string;
}

/**
 * Recomputes every aggregate of one activity from its day items. Pure and idempotent: the same days always
 * give the same stats, whatever order events arrived in.
 */
export function computeActivityStats(input: ActivityStatsInput): ActivityStatsDto {
  const { activityId, meta, days, today, updatedAt } = input;
  const hourDone = new Array<number>(24).fill(0);
  const hourMissed = new Array<number>(24).fill(0);
  const dowDone = new Array<number>(7).fill(0);
  const dowMissed = new Array<number>(7).fill(0);
  let doneCount = 0;
  let missedCount = 0;
  let last14Done = 0;
  let last14Missed = 0;
  const windowStart = addDays(today, -(LAST_DAYS_WINDOW - 1));

  const newestFirst = [...days].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const recentDoneMinutes: number[] = [];
  const recentDays: DayStatusDto[] = [];

  for (const day of newestFirst) {
    const hour = clampInt(Math.floor(day.minute / 60), 0, 23);
    const dow = clampInt(day.dow, 0, 6);
    const inLast14 = day.date >= windowStart && day.date <= today;
    if (day.status === 'DONE') {
      doneCount += 1;
      hourDone[hour] += 1;
      dowDone[dow] += 1;
      if (inLast14) last14Done += 1;
      if (recentDoneMinutes.length < RECENT_DONE_MINUTES_MAX) recentDoneMinutes.push(clampInt(day.minute, 0, 1439));
    } else {
      missedCount += 1;
      hourMissed[hour] += 1;
      dowMissed[dow] += 1;
      if (inLast14) last14Missed += 1;
    }
    if (recentDays.length < RECENT_DAYS_MAX) recentDays.push({ date: day.date, status: day.status });
  }

  const streaks = computeStreaks(days, meta.schedule, today);
  return {
    activityId,
    name: meta.name,
    category: meta.category,
    status: meta.status,
    schedule: meta.schedule,
    challengeId: meta.challengeId,
    doneCount,
    missedCount,
    completionRate: completionRate(doneCount, missedCount),
    currentStreak: streaks.currentStreak,
    longestStreak: streaks.longestStreak,
    lastDoneDate: streaks.lastDoneDate,
    hourDone,
    hourMissed,
    dowDone,
    dowMissed,
    recentDoneMinutes,
    recentDays,
    last14Done,
    last14Missed,
    updatedAt,
  };
}
