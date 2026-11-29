import { ALL_DAYS, WEEKDAY_LONG, roundMinutes } from '@habitloop/contracts';

export const MINUTES_PER_DAY = 1440;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Rounds to 2 decimals (confidence and rates). */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Median of a non-empty list (mean of the two middle values for even sizes). */
export function median(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError('median of an empty list');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Shortest distance between two minutes-of-day on the 24 h clock (23:50 and 00:10 are 20 minutes apart). */
export function circularDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % MINUTES_PER_DAY;
  return Math.min(d, MINUTES_PER_DAY - d);
}

export interface MinuteWindow {
  /** Minute-of-day of the first completion inside the window (the window opens there). */
  start: number;
  /** Offsets (0..width) of the contained completions relative to `start`, ascending. */
  offsets: number[];
  /** Offset of the last contained completion: the real span of the cluster. */
  span: number;
}

/**
 * Densest window of `width` minutes over a set of minute-of-day samples on the 24 h clock. The clock
 * wraps around midnight, so 23:30 and 00:15 belong to the same 90-minute window.
 *
 * An optimal window can always be anchored on a sample, so every sample is tried as the window start.
 * Ties go to the tighter cluster, then to the earlier start - the result is deterministic.
 */
export function densestWindow(minutes: readonly number[], width: number): MinuteWindow | null {
  let best: MinuteWindow | null = null;
  for (const start of new Set(minutes)) {
    const offsets = minutes
      .map((m) => (((m - start) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY)
      .filter((d) => d <= width)
      .sort((a, b) => a - b);
    const span = offsets[offsets.length - 1];
    const better =
      best === null ||
      offsets.length > best.offsets.length ||
      (offsets.length === best.offsets.length && (span < best.span || (span === best.span && start < best.start)));
    if (better) best = { start, offsets, span };
  }
  return best;
}

/** Median minute-of-day of a window, rounded to `step` minutes and wrapped into 0..1439. */
export function windowCenter(window: MinuteWindow, step: number): number {
  const center = (window.start + median(window.offsets)) % MINUTES_PER_DAY;
  return roundMinutes(center, step);
}

/** Laplace-smoothed success rate of a weekday: `(done + 1) / (done + missed + 2)`. Unknown days score 0.5. */
export function smoothedRate(done: number, missed: number): number {
  return (done + 1) / (done + missed + 2);
}

/** Weekdays Monday-first (1..6, then Sunday) - the order people read a week in. */
export const WEEK_ORDER_MON_FIRST: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

export function sortDaysMonFirst(days: readonly number[]): number[] {
  return [...days].sort((a, b) => WEEK_ORDER_MON_FIRST.indexOf(a) - WEEK_ORDER_MON_FIRST.indexOf(b));
}

/** Distance between two weekdays on the 7-day cycle (Sunday and Saturday are neighbours). */
export function weekdayDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 7;
  return Math.min(d, 7 - d);
}

/** `Monday`, `Monday and Friday`, `Monday, Wednesday and Friday` (Monday-first). */
export function describeDays(days: readonly number[]): string {
  const names = sortDaysMonFirst(days).map((d) => WEEKDAY_LONG[d]);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function percent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

export function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}

export function allDays(): number[] {
  return [...ALL_DAYS];
}
