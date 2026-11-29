import { addDays, type TrendPointDto } from '@habitloop/contracts';
import { completionRate } from './math.js';
import type { DayCounts } from './types.js';

export interface SummaryTotals {
  totalDone: number;
  totalMissed: number;
  doneToday: number;
  missedToday: number;
}

/** Lifetime totals plus today's counts, from the per-day totals of all activities. */
export function computeSummaryTotals(days: ReadonlyArray<DayCounts>, today: string): SummaryTotals {
  let totalDone = 0;
  let totalMissed = 0;
  let doneToday = 0;
  let missedToday = 0;
  for (const d of days) {
    totalDone += d.done;
    totalMissed += d.missed;
    if (d.date === today) {
      doneToday += d.done;
      missedToday += d.missed;
    }
  }
  return { totalDone, totalMissed, doneToday, missedToday };
}

/** Counts the DONE / MISSED markers of a user-day item (one `A_<activityId>` attribute per activity). */
export function countDayStatuses(date: string, statuses: Iterable<unknown>): DayCounts {
  let done = 0;
  let missed = 0;
  for (const s of statuses) {
    if (s === 'DONE') done += 1;
    else if (s === 'MISSED') missed += 1;
  }
  return { date, done, missed };
}

/**
 * Trend over the last `days` local days ending at `today`; days without logs are filled with zeros
 * (and a `null` completion rate).
 */
export function fillTrend(counts: ReadonlyArray<DayCounts>, today: string, days: number): TrendPointDto[] {
  const byDate = new Map<string, DayCounts>();
  for (const c of counts) byDate.set(c.date, c);
  const out: TrendPointDto[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    const c = byDate.get(date);
    const done = c?.done ?? 0;
    const missed = c?.missed ?? 0;
    out.push({ date, done, missed, completionRate: completionRate(done, missed) });
  }
  return out;
}
