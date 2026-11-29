import { Frequency } from './enums.js';
import { WEEKDAY_SHORT, dowOf, isValidTime, isValidTimeZone } from './time.js';

/**
 * Schedule rule of an activity (habit).
 *  - DAILY  : every day, `daysOfWeek` is always [0..6]
 *  - WEEKLY : only on the listed `daysOfWeek` (0 = Sunday .. 6 = Saturday)
 * `preferredTime` is the local wall-clock time the user intends to do it, in `timezone`.
 */
export interface ActivitySchedule {
  frequency: Frequency;
  daysOfWeek: number[];
  preferredTime: string;
  timezone: string;
  durationMinutes?: number | null;
}

export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/** Returns validation problems (empty array when valid). */
export function validateSchedule(s: Partial<ActivitySchedule> | null | undefined): string[] {
  const errors: string[] = [];
  if (!s || typeof s !== 'object') return ['schedule is required'];
  if (s.frequency !== Frequency.DAILY && s.frequency !== Frequency.WEEKLY) {
    errors.push('schedule.frequency must be DAILY or WEEKLY');
  }
  if (s.frequency === Frequency.WEEKLY) {
    if (!Array.isArray(s.daysOfWeek) || s.daysOfWeek.length === 0) {
      errors.push('schedule.daysOfWeek must contain at least one day for WEEKLY schedules');
    } else if (s.daysOfWeek.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      errors.push('schedule.daysOfWeek values must be integers 0 (Sun) .. 6 (Sat)');
    }
  }
  if (!s.preferredTime || !isValidTime(s.preferredTime)) errors.push('schedule.preferredTime must be HH:mm (24h)');
  if (!s.timezone || !isValidTimeZone(s.timezone)) errors.push('schedule.timezone must be a valid IANA time zone');
  if (s.durationMinutes != null && (!Number.isInteger(s.durationMinutes) || s.durationMinutes < 1 || s.durationMinutes > 1440)) {
    errors.push('schedule.durationMinutes must be an integer between 1 and 1440');
  }
  return errors;
}

/** Canonical form: sorted unique days, DAILY implies all days. Assumes the schedule is valid. */
export function normalizeSchedule(s: ActivitySchedule): ActivitySchedule {
  const days =
    s.frequency === Frequency.DAILY ? [...ALL_DAYS] : [...new Set(s.daysOfWeek)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
  const out: ActivitySchedule = {
    frequency: days.length === 7 ? Frequency.DAILY : s.frequency,
    daysOfWeek: days,
    preferredTime: s.preferredTime,
    timezone: s.timezone,
  };
  if (s.durationMinutes != null) out.durationMinutes = s.durationMinutes;
  return out;
}

export function isScheduledOn(s: ActivitySchedule, localDate: string): boolean {
  return s.frequency === Frequency.DAILY || s.daysOfWeek.includes(dowOf(localDate));
}

export function scheduledDaysPerWeek(s: ActivitySchedule): number {
  return s.frequency === Frequency.DAILY ? 7 : new Set(s.daysOfWeek).size;
}

/** Human readable summary, e.g. "Daily at 06:00" or "Mon, Wed, Fri at 07:30". */
export function describeSchedule(s: Pick<ActivitySchedule, 'frequency' | 'daysOfWeek' | 'preferredTime'>): string {
  if (s.frequency === Frequency.DAILY || s.daysOfWeek.length === 7) return `Daily at ${s.preferredTime}`;
  const days = [...s.daysOfWeek].sort((a, b) => a - b).map((d) => WEEKDAY_SHORT[d]);
  return `${days.join(', ')} at ${s.preferredTime}`;
}

export function sameSchedule(a: ActivitySchedule, b: ActivitySchedule): boolean {
  const na = normalizeSchedule(a);
  const nb = normalizeSchedule(b);
  return (
    na.frequency === nb.frequency &&
    na.preferredTime === nb.preferredTime &&
    na.timezone === nb.timezone &&
    na.daysOfWeek.join(',') === nb.daysOfWeek.join(',') &&
    (na.durationMinutes ?? null) === (nb.durationMinutes ?? null)
  );
}
