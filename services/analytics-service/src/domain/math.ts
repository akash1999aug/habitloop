const RATE_DIGITS = 10_000;

/** `done / (done + missed)` rounded to 4 digits; `null` when nothing was logged. */
export function completionRate(done: number, missed: number): number | null {
  const total = done + missed;
  return total <= 0 ? null : Math.round((done / total) * RATE_DIGITS) / RATE_DIGITS;
}

/** `part / whole` rounded to 4 digits; 0 when `whole` is 0. */
export function share(part: number, whole: number): number {
  return whole <= 0 ? 0 : Math.round((part / whole) * RATE_DIGITS) / RATE_DIGITS;
}

/** Truncates to an integer and clamps into `[min, max]` (non-finite values become `min`). */
export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
