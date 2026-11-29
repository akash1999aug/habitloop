import { Frequency, addDays, isScheduledOn, type ActivitySchedule, type LogStatus } from '@habitloop/contracts';
import type { DayCounts } from './types.js';

export interface StreakResult {
  currentStreak: number;
  longestStreak: number;
  lastDoneDate: string | null;
}

const DAILY_FALLBACK: ActivitySchedule = {
  frequency: Frequency.DAILY,
  daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
  preferredTime: '00:00',
  timezone: 'UTC',
};

/**
 * Per-activity streaks (spec 8.1), evaluated against the activity's *current* schedule.
 *
 * Walking the scheduled days from the first logged day up to `today` (the local date in the activity's
 * time zone):
 *  - a scheduled day with DONE extends the run;
 *  - a scheduled day with MISSED, or without any log, ends the run;
 *  - TODAY without a log is still pending and therefore does not end the run (the user can still do it);
 *  - days the schedule does not cover are skipped (they neither extend nor end the run).
 * `currentStreak` is the run still alive at the end of the walk, `longestStreak` the best run seen.
 * Logs dated after `today` (clock skew) are ignored for streaks. Days before the first log are never
 * counted as misses.
 */
export function computeStreaks(
  days: ReadonlyArray<{ date: string; status: LogStatus }>,
  schedule: ActivitySchedule | null,
  today: string,
): StreakResult {
  const s = schedule && (schedule.frequency === Frequency.DAILY || schedule.daysOfWeek.length > 0) ? schedule : DAILY_FALLBACK;
  const byDate = new Map<string, LogStatus>();
  let lastDoneDate: string | null = null;
  let first: string | null = null;
  for (const d of days) {
    byDate.set(d.date, d.status);
    if (d.status === 'DONE' && (lastDoneDate === null || d.date > lastDoneDate)) lastDoneDate = d.date;
    if (d.date <= today && (first === null || d.date < first)) first = d.date;
  }
  if (first === null) return { currentStreak: 0, longestStreak: 0, lastDoneDate };

  let run = 0;
  let best = 0;
  for (let date = first; date <= today; date = addDays(date, 1)) {
    if (!isScheduledOn(s, date)) continue;
    const status = byDate.get(date);
    if (status === 'DONE') {
      run += 1;
      if (run > best) best = run;
    } else if (status === undefined && date === today) {
      // today is still open - keeps the streak alive without extending it
    } else {
      run = 0;
    }
  }
  return { currentStreak: run, longestStreak: best, lastDoneDate };
}

export interface OverallStreaks {
  currentStreak: number;
  bestStreak: number;
}

/**
 * Overall streak across all activities: consecutive local days with at least one DONE.
 * The current streak counts back from `today`, or from yesterday when nothing is done today yet.
 */
export function computeOverallStreaks(days: ReadonlyArray<DayCounts>, today: string): OverallStreaks {
  const doneDates = [...new Set(days.filter((d) => d.done > 0).map((d) => d.date))].sort();
  if (doneDates.length === 0) return { currentStreak: 0, bestStreak: 0 };

  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const date of doneDates) {
    run = prev !== null && addDays(prev, 1) === date ? run + 1 : 1;
    if (run > best) best = run;
    prev = date;
  }

  const done = new Set(doneDates);
  let cursor = done.has(today) ? today : addDays(today, -1);
  let current = 0;
  while (done.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }
  return { currentStreak: current, bestStreak: best };
}
