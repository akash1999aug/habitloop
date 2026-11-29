import type { NormalizedMetric } from '@habitloop/contracts';

/** Column `partner_events.summary` is varchar(280). */
export const MAX_SUMMARY_LENGTH = 280;

function truncate(text: string): string {
  return text.length <= MAX_SUMMARY_LENGTH ? text : `${text.slice(0, MAX_SUMMARY_LENGTH - 1)}…`;
}

/** 10432 -> "10432", 4.5 -> "4.5", 0.1 + 0.2 -> "0.3" (at most 2 decimals, no trailing zeros). */
function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** One metric as a human-readable evaluation, e.g. `steps 10432 ≥ 8000 ✓ (mapped)`. */
export function describeMetric(m: NormalizedMetric): string {
  const value = formatNumber(m.value);
  if (m.meetsTarget === null || m.meetsTarget === undefined || m.activityId === undefined) return `${m.metric} ${value} (not mapped)`;
  const threshold = m.threshold === undefined ? undefined : formatNumber(m.threshold);
  if (m.meetsTarget) return threshold === undefined ? `${m.metric} ${value} ✓ (mapped)` : `${m.metric} ${value} ≥ ${threshold} ✓ (mapped)`;
  return threshold === undefined ? `${m.metric} ${value} (target not met)` : `${m.metric} ${value} < ${threshold}`;
}

/** Summary stored on a NORMALIZED partner event (all metrics, `; `-separated). */
export function buildNormalizedSummary(metrics: readonly NormalizedMetric[]): string {
  if (metrics.length === 0) return 'no metrics extracted';
  return truncate(metrics.map(describeMetric).join('; '));
}

/** Summary stored on a REJECTED partner event. */
export function buildRejectedSummary(reasons: readonly string[]): string {
  return truncate(reasons.length === 0 ? 'rejected' : `rejected: ${reasons.join('; ')}`);
}

const LATIN1_FALLBACKS: ReadonlyArray<readonly [string, string]> = [
  ['≥', '>='],
  ['≤', '<='],
  ['✓', 'ok'],
  ['…', '...'],
];

/**
 * Latin-1-safe rendering of a summary / reason. Only used when the database cannot store the original
 * text (a non-UTF-8 server encoding, e.g. a native Windows Postgres created with WIN1252): known symbols
 * get ASCII equivalents, anything else outside Latin-1 becomes `?`.
 */
export function toLatin1Safe(text: string): string {
  let out = text;
  for (const [symbol, replacement] of LATIN1_FALLBACKS) out = out.replaceAll(symbol, replacement);
  return out.replace(/[^\u0000-\u00ff]/g, '?');
}
