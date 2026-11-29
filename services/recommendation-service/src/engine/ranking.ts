import { type EngineContext } from './context.js';
import { WEEK_ORDER_MON_FIRST, smoothedRate, weekdayDistance } from './math.js';

export interface RankedDay {
  day: number;
  /** Laplace-smoothed success rate `(done + 1) / (done + missed + 2)`. */
  score: number;
  done: number;
  missed: number;
}

/**
 * Ranks weekdays by Laplace-smoothed success (best first). Ties go to the day closest to `anchor`
 * (the smallest change to the user's routine) and finally to the Monday-first order, so the result
 * is deterministic.
 */
export function rankDays(ctx: EngineContext, days: readonly number[], anchor?: number): RankedDay[] {
  const ranked = days.map((day) => ({
    day,
    done: ctx.dowDone[day],
    missed: ctx.dowMissed[day],
    score: smoothedRate(ctx.dowDone[day], ctx.dowMissed[day]),
  }));
  return ranked.sort(
    (a, b) =>
      b.score - a.score ||
      (anchor === undefined ? 0 : weekdayDistance(a.day, anchor) - weekdayDistance(b.day, anchor)) ||
      WEEK_ORDER_MON_FIRST.indexOf(a.day) - WEEK_ORDER_MON_FIRST.indexOf(b.day),
  );
}
