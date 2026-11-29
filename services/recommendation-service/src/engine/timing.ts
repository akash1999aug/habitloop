import { isValidTime, minutesToTime, timeToMinutes, RecommendationType } from '@habitloop/contracts';
import { baseEvidence, type EngineContext } from './context.js';
import { circularDistance, clamp, densestWindow, percent, plural, round2, windowCenter } from './math.js';
import type { Candidate } from './types.js';

/**
 * TIMING - "do it when you actually do it".
 *
 *  1. Needs >= 4 logs and >= 3 DONE.
 *  2. Densest 90-minute window over the recent DONE minutes (wraps past midnight);
 *     `windowShare = inWindow / recentDone` must be >= 0.6.
 *  3. `suggested = round15(median(minutes in window))`, `current = preferredTime`; the suggestion must be
 *     >= 45 minutes away from the current time and at most 40 % of the completions may fall within
 *     +-45 minutes of the current time (otherwise the current time already works).
 *  4. `confidence = clamp(0.35 + 0.4*windowShare + 0.25*min(1, n/14), 0, 0.95)`
 *     `expected   = min(0.95, (done + missed*windowShare*0.5) / n)`  where n = done + missed.
 */
export function timingCandidate(ctx: EngineContext): Candidate | null {
  const t = ctx.thresholds;
  const { schedule, activity, stats } = ctx;
  if (ctx.logs < t.timingMinLogs || ctx.done < t.timingMinDone) return null;
  if (!isValidTime(schedule.preferredTime)) return null;

  const minutes = (stats.recentDoneMinutes ?? []).filter((m) => Number.isFinite(m) && m >= 0 && m < 1440);
  if (minutes.length < t.timingMinDone) return null;

  const window = densestWindow(minutes, t.timingWindowMinutes);
  if (!window) return null;
  const windowShare = window.offsets.length / minutes.length;
  if (windowShare < t.timingMinWindowShare) return null;

  const currentMinute = timeToMinutes(schedule.preferredTime);
  const suggestedMinute = windowCenter(window, t.timingRoundToMinutes);
  if (circularDistance(suggestedMinute, currentMinute) < t.timingMinShiftMinutes) return null;

  const nearCurrent = minutes.filter((m) => circularDistance(m, currentMinute) <= t.timingNearMinutes).length;
  if (nearCurrent / minutes.length > t.timingMaxShareNearCurrent) return null;

  const suggestedTime = minutesToTime(suggestedMinute);
  const windowStart = minutesToTime(window.start);
  const windowEnd = minutesToTime(window.start + window.span);
  const missedAtCurrent = ctx.hourMissed[Math.floor(currentMinute / 60)];

  const confidence = round2(clamp(0.35 + 0.4 * windowShare + 0.25 * Math.min(1, ctx.logs / 14), 0, 0.95));
  const expected = round2(Math.min(0.95, (ctx.done + ctx.missed * windowShare * 0.5) / ctx.logs));

  const message =
    `${window.offsets.length} of your ${minutes.length} recent completions of "${activity.name}" happened between ` +
    `${windowStart} and ${windowEnd}, but it is scheduled for ${schedule.preferredTime}` +
    (nearCurrent === 0
      ? ' and none happened close to that time'
      : ` and only ${plural(nearCurrent, 'completion')} happened within ${t.timingNearMinutes} minutes of it`) +
    (missedAtCurrent > 0 ? ` (${plural(missedAtCurrent, 'miss', 'misses')} logged around then)` : '') +
    `. Moving it to ${suggestedTime} matches when you actually do it` +
    (ctx.rate !== null && expected > ctx.rate
      ? ` and could lift your completion rate from ${percent(ctx.rate)} to ${percent(expected)}`
      : '') +
    '.';

  return {
    type: RecommendationType.TIMING,
    title: `Move "${activity.name}" to ${suggestedTime}`,
    message,
    current: { preferredTime: schedule.preferredTime },
    suggested: { preferredTime: suggestedTime },
    confidence,
    currentCompletionRate: ctx.rate,
    expectedCompletionRate: expected,
    evidence: {
      ...baseEvidence(ctx),
      windowStart,
      windowEnd,
      doneInWindow: window.offsets.length,
      missedAtCurrent,
    },
  };
}
