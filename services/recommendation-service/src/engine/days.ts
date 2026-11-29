import { Frequency, RecommendationType, WEEKDAY_LONG } from '@habitloop/contracts';
import { baseEvidence, weekdayRates, weekdaySamples, type EngineContext } from './context.js';
import { WEEK_ORDER_MON_FIRST, allDays, clamp, describeDays, percent, round2 } from './math.js';
import { rankDays } from './ranking.js';
import type { Candidate } from './types.js';

/**
 * DAYS (WEEKLY schedules) - a scheduled weekday with >= 3 samples and >= 70 % misses is swapped for the best
 * unscheduled weekday, or dropped when no unscheduled weekday looks better (a replacement needs a smoothed
 * success rate of at least 0.5, i.e. no worse than "unknown"). One change at a time: the worst weekday goes
 * first (highest miss share, then most samples, then Monday-first); the next one is handled after the
 * schedule changed and new data arrived. A schedule is never emptied.
 *
 *   confidence = clamp(0.30 + 0.35*missShare + 0.20*min(1, samples/6) + 0.10*replacementRate, 0, 0.90)
 *   expected   = completion rate if the weak weekday's logs had succeeded at the replacement's rate
 *                (swap) or had never been scheduled (drop); never below today's rate, at most 0.95.
 */
export function daysCandidate(ctx: EngineContext): Candidate | null {
  const t = ctx.thresholds;
  const scheduled = ctx.schedule.daysOfWeek;
  if (ctx.schedule.frequency !== Frequency.WEEKLY || scheduled.length === 0) return null;

  const weak = scheduled
    .map((day) => ({ day, samples: weekdaySamples(ctx, day), missed: ctx.dowMissed[day], done: ctx.dowDone[day] }))
    .filter((d) => d.samples >= t.daysMinSamples && d.missed / d.samples >= t.daysMinMissShare)
    .sort(
      (a, b) =>
        b.missed / b.samples - a.missed / a.samples ||
        b.samples - a.samples ||
        WEEK_ORDER_MON_FIRST.indexOf(a.day) - WEEK_ORDER_MON_FIRST.indexOf(b.day),
    )[0];
  if (!weak) return null;

  const unscheduled = allDays().filter((d) => !scheduled.includes(d));
  const replacement = rankDays(ctx, unscheduled, weak.day).find((r) => r.score >= t.daysMinReplacementRate);
  if (!replacement && scheduled.length === 1) return null; // dropping would leave nothing scheduled

  const remaining = scheduled.filter((d) => d !== weak.day);
  const days = (replacement ? [...remaining, replacement.day] : remaining).sort((a, b) => a - b);
  const weakName = WEEKDAY_LONG[weak.day];
  const missShare = weak.missed / weak.samples;

  const expectedRate = replacement
    ? (ctx.done - weak.done + weak.samples * replacement.score) / ctx.logs
    : ctx.logs - weak.samples > 0
      ? (ctx.done - weak.done) / (ctx.logs - weak.samples)
      : 0;
  const expected = round2(Math.min(0.95, Math.max(expectedRate, ctx.rate ?? 0)));
  const confidence = round2(
    clamp(0.3 + 0.35 * missShare + 0.2 * Math.min(1, weak.samples / 6) + 0.1 * (replacement?.score ?? 0), 0, 0.9),
  );

  const problem = `You missed ${weak.missed} of your ${weak.samples} scheduled ${weakName}s (${percent(missShare)}).`;
  let title: string;
  let message: string;
  if (replacement) {
    const replName = WEEKDAY_LONG[replacement.day];
    const track =
      replacement.done + replacement.missed > 0
        ? `${replName} has a better track record (${replacement.done} of ${replacement.done + replacement.missed} completed)`
        : `You have no history on ${replName} yet, so it is a fresh start`;
    title = `Swap ${weakName} for ${replName} on "${ctx.activity.name}"`;
    message =
      `${problem} ${track}. Moving "${ctx.activity.name}" from ${weakName} to ${replName} ` +
      `- your plan would be ${describeDays(days)} - should fit your routine better.`;
  } else {
    title = `Drop ${weakName} from "${ctx.activity.name}"`;
    message =
      `${problem} None of the unscheduled days looks any better, so dropping ${weakName} keeps your plan realistic: ` +
      `${describeDays(days)}.`;
  }

  return {
    type: RecommendationType.DAYS,
    title,
    message,
    current: { frequency: ctx.schedule.frequency, daysOfWeek: [...scheduled] },
    suggested: { frequency: Frequency.WEEKLY, daysOfWeek: days },
    confidence,
    currentCompletionRate: ctx.rate,
    expectedCompletionRate: expected,
    evidence: { ...baseEvidence(ctx), dowRates: weekdayRates(ctx) },
  };
}
