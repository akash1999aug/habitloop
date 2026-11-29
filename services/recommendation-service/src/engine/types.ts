import type { ActivitySchedule, RecommendationEvidenceDto, RecommendationType } from '@habitloop/contracts';

/**
 * A recommendation proposed by the engine. It carries no identity or lifecycle state - the service
 * wraps it into a stored recommendation (id, status, fingerprint, timestamps).
 */
export interface Candidate {
  type: RecommendationType;
  title: string;
  message: string;
  /** Only the schedule fields that would change (TIMING: preferredTime; FREQUENCY/DAYS: frequency + daysOfWeek). */
  current: Partial<ActivitySchedule>;
  suggested: Partial<ActivitySchedule>;
  /** 0..1, rounded to 2 decimals. */
  confidence: number;
  /** Observed completion rate (0..1) the recommendation starts from, null without data. */
  currentCompletionRate: number | null;
  /** Completion rate the change is expected to reach (0..1), null when no uplift is promised. */
  expectedCompletionRate: number | null;
  evidence: RecommendationEvidenceDto;
}

/** Tunable thresholds of the engine - the defaults implement spec 8.2. */
export interface EngineThresholds {
  /** TIMING: minimum number of logs (DONE + MISSED) and of DONE logs. */
  timingMinLogs: number;
  timingMinDone: number;
  /** TIMING: width of the sliding window over completion times, in minutes. */
  timingWindowMinutes: number;
  /** TIMING: minimum share of completions inside the densest window. */
  timingMinWindowShare: number;
  /** TIMING: minimum distance between suggested and current time, in minutes. */
  timingMinShiftMinutes: number;
  /** TIMING: maximum share of completions within `timingNearMinutes` of the current time. */
  timingMaxShareNearCurrent: number;
  timingNearMinutes: number;
  /** TIMING: the suggested time is rounded to a multiple of this many minutes. */
  timingRoundToMinutes: number;

  /** FREQUENCY (DAILY -> WEEKLY): minimum logs in the last 14 days and the rate below which we step in. */
  dailyMinLogs14: number;
  dailyMaxRate14: number;
  /** FREQUENCY (DAILY -> WEEKLY): bounds of the number of weekdays kept. */
  weeklyMinDays: number;
  weeklyMaxDays: number;
  /** FREQUENCY (WEEKLY level-up): minimum logs and completion rate. */
  levelUpMinLogs: number;
  levelUpMinRate: number;

  /** DAYS: a weekday is "weak" with at least this many samples and this share of misses. */
  daysMinSamples: number;
  daysMinMissShare: number;
  /** DAYS: a replacement weekday needs at least this Laplace-smoothed success rate. */
  daysMinReplacementRate: number;
}

export const DEFAULT_THRESHOLDS: Readonly<EngineThresholds> = Object.freeze({
  timingMinLogs: 4,
  timingMinDone: 3,
  timingWindowMinutes: 90,
  timingMinWindowShare: 0.6,
  timingMinShiftMinutes: 45,
  timingMaxShareNearCurrent: 0.4,
  timingNearMinutes: 45,
  timingRoundToMinutes: 15,

  dailyMinLogs14: 7,
  dailyMaxRate14: 0.5,
  weeklyMinDays: 3,
  weeklyMaxDays: 5,
  levelUpMinLogs: 8,
  levelUpMinRate: 0.85,

  daysMinSamples: 3,
  daysMinMissShare: 0.7,
  daysMinReplacementRate: 0.5,
});

export type EngineOptions = Partial<EngineThresholds>;
