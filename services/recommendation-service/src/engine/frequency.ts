import { Frequency, RecommendationType, WEEKDAY_LONG, normalizeSchedule } from '@habitloop/contracts';
import { baseEvidence, weekdayRates, type EngineContext } from './context.js';
import { allDays, clamp, describeDays, percent, plural, round2 } from './math.js';
import { rankDays } from './ranking.js';
import type { Candidate } from './types.js';

/**
 * FREQUENCY - how often. Two mutually exclusive rules (one needs a DAILY, the other a WEEKLY schedule),
 * so there is at most one FREQUENCY candidate per activity.
 */
export function frequencyCandidate(ctx: EngineContext): Candidate | null {
  if (ctx.schedule.frequency === Frequency.DAILY) return dailyToWeekly(ctx);
  return levelUp(ctx);
}

/**
 * DAILY with >= 7 logs in the last 14 days and a 14-day rate < 50 %  ->  WEEKLY on the K strongest weekdays,
 *   `K = clamp(round(7 * rate14) + 1, 3, 5)`, ranked by Laplace-smoothed weekday success.
 *
 *   confidence = clamp(0.40 + 0.30*min(1, (0.5 - rate14)/0.5) + 0.25*min(1, logs14/14), 0, 0.90)
 *                (the lower the recent rate and the more recent data, the surer we are)
 *   current    = the 14-day rate (the evidence that triggered the rule)
 *   expected   = max(rate14, Laplace rate of the chosen weekdays), at most 0.95
 */
function dailyToWeekly(ctx: EngineContext): Candidate | null {
  const t = ctx.thresholds;
  const done14 = Math.max(0, Math.trunc(ctx.stats.last14Done ?? 0));
  const missed14 = Math.max(0, Math.trunc(ctx.stats.last14Missed ?? 0));
  const logs14 = done14 + missed14;
  if (logs14 < t.dailyMinLogs14) return null;
  const rate14 = done14 / logs14;
  if (rate14 >= t.dailyMaxRate14) return null;

  const k = clamp(Math.round(7 * rate14) + 1, t.weeklyMinDays, t.weeklyMaxDays);
  const ranked = rankDays(ctx, allDays()).slice(0, k);
  const days = ranked.map((r) => r.day).sort((a, b) => a - b);

  const chosenDone = ranked.reduce((sum, r) => sum + r.done, 0);
  const chosenMissed = ranked.reduce((sum, r) => sum + r.missed, 0);
  const chosenRate = (chosenDone + 1) / (chosenDone + chosenMissed + 2);
  const expected = round2(Math.min(0.95, Math.max(rate14, chosenRate)));
  const confidence = round2(
    clamp(0.4 + 0.3 * Math.min(1, (t.dailyMaxRate14 - rate14) / t.dailyMaxRate14) + 0.25 * Math.min(1, logs14 / 14), 0, 0.9),
  );
  const history =
    chosenDone + chosenMissed > 0
      ? ` (you completed ${percent(chosenDone / (chosenDone + chosenMissed))} of the times it was logged on those days)`
      : '';

  return {
    type: RecommendationType.FREQUENCY,
    title: `Make "${ctx.activity.name}" a ${k}-day-a-week habit`,
    message:
      `You completed "${ctx.activity.name}" on ${done14} of the last ${logs14} logged days (${percent(rate14)}). ` +
      `A lighter plan on ${describeDays(days)} - your strongest days${history} - is easier to keep up and builds consistency before you scale back up.`,
    current: { frequency: Frequency.DAILY, daysOfWeek: allDays() },
    suggested: { frequency: Frequency.WEEKLY, daysOfWeek: days },
    confidence,
    currentCompletionRate: round2(rate14),
    expectedCompletionRate: expected,
    evidence: { ...baseEvidence(ctx), dowRates: weekdayRates(ctx) },
  };
}

/**
 * WEEKLY (< 7 days) with >= 8 logs and a completion rate >= 85 %  ->  "level up": add the strongest
 * unscheduled weekday (ties: Monday-first).
 *
 *   confidence = clamp(0.35 + 0.35*min(1, (rate - 0.85)/0.15) + 0.25*min(1, logs/20), 0, 0.90)
 *   expected   = null - a level-up is a stretch goal, no completion uplift is promised.
 */
function levelUp(ctx: EngineContext): Candidate | null {
  const t = ctx.thresholds;
  const scheduled = ctx.schedule.daysOfWeek;
  if (scheduled.length === 0 || scheduled.length >= 7) return null;
  if (ctx.logs < t.levelUpMinLogs || ctx.rate === null) return null;
  const rate = ctx.done / ctx.logs;
  if (rate < t.levelUpMinRate) return null;

  const unscheduled = allDays().filter((d) => !scheduled.includes(d));
  const best = rankDays(ctx, unscheduled)[0];
  const next = normalizeSchedule({ ...ctx.schedule, daysOfWeek: [...scheduled, best.day] });

  const confidence = round2(
    clamp(0.35 + 0.35 * Math.min(1, (rate - t.levelUpMinRate) / (1 - t.levelUpMinRate)) + 0.25 * Math.min(1, ctx.logs / 20), 0, 0.9),
  );
  const onDay =
    best.done + best.missed > 0
      ? `${WEEKDAY_LONG[best.day]} is your strongest unscheduled day (${best.done} of ${plural(best.done + best.missed, 'log')} completed)`
      : `${WEEKDAY_LONG[best.day]} is a fresh day with no misses on record`;

  return {
    type: RecommendationType.FREQUENCY,
    title: `Level up "${ctx.activity.name}": add ${WEEKDAY_LONG[best.day]}`,
    message:
      `You completed ${percent(rate)} of ${ctx.logs} scheduled sessions of "${ctx.activity.name}" on ${describeDays(scheduled)}. ` +
      `You are ready for more: ${onDay}, so adding it would build on your momentum.`,
    current: { frequency: ctx.schedule.frequency, daysOfWeek: [...scheduled] },
    suggested: { frequency: next.frequency, daysOfWeek: next.daysOfWeek },
    confidence,
    currentCompletionRate: ctx.rate,
    expectedCompletionRate: null,
    evidence: { ...baseEvidence(ctx), dowRates: weekdayRates(ctx) },
  };
}
