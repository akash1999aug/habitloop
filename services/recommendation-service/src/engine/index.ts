import type { ActivityDto, ActivityStatsDto } from '@habitloop/contracts';
import { buildContext } from './context.js';
import { daysCandidate } from './days.js';
import { frequencyCandidate } from './frequency.js';
import { timingCandidate } from './timing.js';
import { DEFAULT_THRESHOLDS, type Candidate, type EngineOptions } from './types.js';

export * from './types.js';
export { fingerprint, currentMatches, stableJson } from './fingerprint.js';

/**
 * The recommendation engine - a pure function (no I/O, no clock): behaviour statistics from analytics-service plus
 * the current schedule from activity-service in, at most one candidate per type out (TIMING, FREQUENCY, DAYS).
 * Callers are responsible for skipping activities that are not ACTIVE.
 */
export function recommend(stats: ActivityStatsDto, activity: ActivityDto, opts: EngineOptions = {}): Candidate[] {
  const ctx = buildContext(stats, activity, { ...DEFAULT_THRESHOLDS, ...opts });
  return [timingCandidate(ctx), frequencyCandidate(ctx), daysCandidate(ctx)].filter((c): c is Candidate => c !== null);
}
