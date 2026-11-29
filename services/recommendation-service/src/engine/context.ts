import { normalizeSchedule } from '@habitloop/contracts';
import type { ActivityDto, ActivitySchedule, ActivityStatsDto, RecommendationEvidenceDto } from '@habitloop/contracts';
import { round2 } from './math.js';
import type { EngineThresholds } from './types.js';

/** Everything a rule needs, derived once per `recommend()` call. */
export interface EngineContext {
  stats: ActivityStatsDto;
  activity: ActivityDto;
  /** The authoritative schedule (activity-service), normalized: sorted unique days, 7 days = DAILY. */
  schedule: ActivitySchedule;
  thresholds: EngineThresholds;
  done: number;
  missed: number;
  /** done + missed */
  logs: number;
  /** Lifetime completion rate (0..1), null without logs. */
  rate: number | null;
  /** Histograms padded to 24 / 7 buckets (defensive against short arrays). */
  hourDone: number[];
  hourMissed: number[];
  dowDone: number[];
  dowMissed: number[];
}

function pad(values: readonly number[] | undefined, size: number): number[] {
  return Array.from({ length: size }, (_, i) => Math.max(0, Number(values?.[i] ?? 0) || 0));
}

function count(value: number | undefined): number {
  return Math.max(0, Math.trunc(Number(value ?? 0) || 0));
}

export function buildContext(stats: ActivityStatsDto, activity: ActivityDto, thresholds: EngineThresholds): EngineContext {
  const done = count(stats.doneCount);
  const missed = count(stats.missedCount);
  const logs = done + missed;
  return {
    stats,
    activity,
    schedule: normalizeSchedule(activity.schedule),
    thresholds,
    done,
    missed,
    logs,
    rate: logs > 0 ? round2(done / logs) : null,
    hourDone: pad(stats.hourDone, 24),
    hourMissed: pad(stats.hourMissed, 24),
    dowDone: pad(stats.dowDone, 7),
    dowMissed: pad(stats.dowMissed, 7),
  };
}

/** Evidence fields shared by every recommendation type. */
export function baseEvidence(ctx: EngineContext): RecommendationEvidenceDto {
  return {
    sampleSize: ctx.logs,
    doneCount: ctx.done,
    missedCount: ctx.missed,
    hourDone: [...ctx.hourDone],
    hourMissed: [...ctx.hourMissed],
    dowDone: [...ctx.dowDone],
    dowMissed: [...ctx.dowMissed],
  };
}

/** Per-weekday completion rate (0..1, 2 decimals); null where the weekday has no data. */
export function weekdayRates(ctx: EngineContext): (number | null)[] {
  return ctx.dowDone.map((done, day) => {
    const total = done + ctx.dowMissed[day];
    return total > 0 ? round2(done / total) : null;
  });
}

export function weekdaySamples(ctx: EngineContext, day: number): number {
  return ctx.dowDone[day] + ctx.dowMissed[day];
}
