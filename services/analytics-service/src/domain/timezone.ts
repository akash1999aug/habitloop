import { isValidTimeZone, localParts } from '@habitloop/contracts';

/** First valid IANA time zone of the candidates, else `UTC`. */
export function resolveTimezone(...candidates: Array<string | null | undefined>): string {
  for (const c of candidates) if (c && isValidTimeZone(c)) return c;
  return 'UTC';
}

/** Local calendar date of an ISO instant in a time zone. */
export function localDateOf(instant: string, timeZone: string): string {
  return localParts(instant, timeZone).date;
}

/** Normalises any parseable instant to a canonical UTC ISO string (so string comparison orders events). */
export function normalizeInstant(value: string | undefined | null, fallback: Date): string {
  if (value) {
    const t = new Date(value);
    if (!Number.isNaN(t.getTime())) return t.toISOString();
  }
  return fallback.toISOString();
}
