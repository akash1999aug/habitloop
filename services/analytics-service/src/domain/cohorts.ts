import { addDays, daysBetween, dowOf, isoWeek, type CohortRowDto } from '@habitloop/contracts';
import { completionRate, share } from './math.js';
import type { DayCounts } from './types.js';

/** Monday (`YYYY-MM-DD`) of an ISO week label such as `2026-W48`. */
export function isoWeekMonday(label: string): string {
  const m = /^(\d{4})-W(\d{2})$/.exec(label);
  if (!m) throw new RangeError(`Invalid ISO week label: ${label}`);
  const year = Number(m[1]);
  const week = Number(m[2]);
  const jan4 = `${String(year).padStart(4, '0')}-01-04`; // January 4th is always in ISO week 1
  const week1Monday = addDays(jan4, -((dowOf(jan4) + 6) % 7));
  return addDays(week1Monday, (week - 1) * 7);
}

/** Inclusive ISO-week range covering the last `weeks` weeks up to the one containing `today`. */
export function cohortWindow(today: string, weeks: number): { fromWeek: string; toWeek: string } {
  return { fromWeek: isoWeek(addDays(today, -7 * (weeks - 1))), toWeek: isoWeek(today) };
}

export interface CohortUser {
  userId: string;
  /** Per-day totals of the user (any range that covers the cohort week up to today). */
  days: ReadonlyArray<DayCounts>;
}

/**
 * Retention of one signup cohort. `retention[N]` is the share of cohort users with at least one DONE in the
 * N-th ISO week after their signup week (N = 0 is the signup week itself); only weeks that have started
 * (fully or partially elapsed) up to `today` are reported. `completionRate` spans all logs of the cohort.
 */
export function buildCohortRow(cohort: string, users: ReadonlyArray<CohortUser>, today: string): CohortRowDto {
  const start = isoWeekMonday(cohort);
  const lastWeekIndex = Math.max(0, Math.floor(daysBetween(start, today) / 7));
  const retained: Array<Set<string>> = Array.from({ length: lastWeekIndex + 1 }, () => new Set<string>());
  let done = 0;
  let missed = 0;
  for (const user of users) {
    for (const day of user.days) {
      if (day.date > today) continue; // not possible in practice (clock skew); never counts
      const weekIndex = Math.floor(daysBetween(start, day.date) / 7);
      if (weekIndex < 0) continue; // before the signup week
      done += day.done;
      missed += day.missed;
      if (day.done > 0 && weekIndex <= lastWeekIndex) retained[weekIndex].add(user.userId);
    }
  }
  return {
    cohort,
    users: users.length,
    retention: retained.map((set) => share(set.size, users.length)),
    completionRate: completionRate(done, missed),
  };
}
