import {
  ALL_DAYS,
  Frequency,
  daysBetween,
  isScheduledOn,
  isValidDate,
  localParts,
  normalizeSchedule,
  todayIn,
  validateSchedule,
  zonedTimeToUtc,
  type ActivitySchedule,
  type ActivityTodayDto,
  type LogStatus,
} from '@habitloop/contracts';

/** Thrown for business-rule violations of an occurrence (mapped to HTTP 400 by the service). */
export class OccurrenceRuleError extends Error {}

export interface OccurrenceInput {
  status: LogStatus;
  /** Exact instant (ISO-8601). Mutually exclusive with `localDate`. */
  occurredAt?: string;
  /** Local calendar day (`YYYY-MM-DD`) in the activity's time zone. */
  localDate?: string;
  /** Local wall-clock time (`HH:mm`) used together with `localDate` (or for today). */
  time?: string;
}

export interface ResolvedOccurrence {
  occurredAt: Date;
  localDate: string;
  /** Minutes since local midnight. */
  localMinute: number;
  dow: number;
}

export const MAX_BACKFILL_DAYS = 365;
const FUTURE_TOLERANCE_MS = 5 * 60_000;

/**
 * Resolves when an occurrence happened and which local day it belongs to.
 *  - `localDate` given  -> that day at `time` (or the preferred time; DONE today without a time = now)
 *  - `occurredAt` given -> that instant, day derived in the activity's time zone
 *  - neither            -> DONE: now, MISSED: today at the preferred time
 * Rejects future days, DONE instants in the future and days older than MAX_BACKFILL_DAYS.
 */
export function resolveOccurrence(input: OccurrenceInput, schedule: ActivitySchedule, now: Date = new Date()): ResolvedOccurrence {
  const tz = schedule.timezone;
  const today = todayIn(tz, now);
  if (input.occurredAt && input.localDate) throw new OccurrenceRuleError('Provide either occurredAt or localDate, not both');
  if (input.occurredAt && input.time) throw new OccurrenceRuleError('time can only be combined with localDate');

  let occurredAt: Date;
  let localDate: string;
  if (input.occurredAt) {
    occurredAt = new Date(input.occurredAt);
    if (Number.isNaN(occurredAt.getTime())) throw new OccurrenceRuleError('occurredAt is not a valid ISO-8601 instant');
    localDate = localParts(occurredAt, tz).date;
  } else {
    localDate = input.localDate ?? today;
    if (!isValidDate(localDate)) throw new OccurrenceRuleError('localDate must be a valid YYYY-MM-DD date');
    if (input.time) occurredAt = zonedTimeToUtc(localDate, input.time, tz);
    else if (input.status === 'DONE' && localDate === today) occurredAt = now;
    else occurredAt = zonedTimeToUtc(localDate, schedule.preferredTime, tz);
  }

  if (localDate > today) throw new OccurrenceRuleError('Cannot log an occurrence for a future day');
  if (daysBetween(localDate, today) > MAX_BACKFILL_DAYS) throw new OccurrenceRuleError(`Cannot log more than ${MAX_BACKFILL_DAYS} days back`);
  if (input.status === 'DONE' && occurredAt.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) {
    throw new OccurrenceRuleError('A DONE occurrence cannot be in the future');
  }
  const parts = localParts(occurredAt, tz);
  return { occurredAt, localDate, localMinute: parts.minuteOfDay, dow: parts.dow };
}

export interface SchedulePatch {
  frequency?: ActivitySchedule['frequency'];
  daysOfWeek?: number[];
  preferredTime?: string;
  timezone?: string;
  durationMinutes?: number | null;
}

/** Merges a partial schedule update into the current schedule; returns the normalized result or throws. */
export function mergeSchedule(current: ActivitySchedule, patch: SchedulePatch): ActivitySchedule {
  const merged: ActivitySchedule = {
    frequency: patch.frequency ?? current.frequency,
    daysOfWeek: patch.daysOfWeek ?? current.daysOfWeek,
    preferredTime: patch.preferredTime ?? current.preferredTime,
    timezone: patch.timezone ?? current.timezone,
    durationMinutes: patch.durationMinutes === undefined ? current.durationMinutes : patch.durationMinutes,
  };
  if (merged.frequency === Frequency.DAILY) merged.daysOfWeek = [...ALL_DAYS];
  return buildSchedule(merged);
}

/** Validates and normalizes a complete schedule (throws OccurrenceRuleError with all problems). */
export function buildSchedule(input: ActivitySchedule): ActivitySchedule {
  const candidate: ActivitySchedule = {
    ...input,
    daysOfWeek: input.frequency === Frequency.DAILY ? [...ALL_DAYS] : (input.daysOfWeek ?? []),
  };
  const errors = validateSchedule(candidate);
  if (errors.length) throw new OccurrenceRuleError(errors.join('; '));
  const normalized = normalizeSchedule(candidate);
  if (normalized.durationMinutes == null) delete normalized.durationMinutes;
  return normalized;
}

/** Today's status of an activity in its own time zone. */
export function todayFor(
  schedule: ActivitySchedule,
  todayLog: { id: string; status: LogStatus } | undefined,
  now: Date = new Date(),
): ActivityTodayDto {
  const localDate = todayIn(schedule.timezone, now);
  return {
    localDate,
    scheduled: isScheduledOn(schedule, localDate),
    status: todayLog?.status ?? null,
    logId: todayLog?.id ?? null,
  };
}
