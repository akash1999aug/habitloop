import {
  getProviderMetric,
  isValidDate,
  isValidTimeZone,
  localParts,
  stripUndefined,
  type MetricMapping,
  type NormalizedMetric,
  type PartnerMetric,
  type ProviderId,
} from '@habitloop/contracts';

/**
 * Pure validation + normalization of provider-native payloads into HabitLoop's canonical metrics.
 * Nothing in this module performs I/O; the clock is injected so every rule is unit-testable.
 */

/** Events may be at most this far in the future (clock skew between partner and platform). */
export const MAX_FUTURE_MS = 10 * 60_000;
/** Events older than this are rejected (stale replays / bad device clocks). */
export const MAX_AGE_MS = 30 * 86_400_000;

export interface NormalizeInput {
  provider: string;
  /** The provider-native webhook body. */
  payload: unknown;
  /** IANA time zone of the user; missing or invalid values fall back to UTC. */
  timezone?: string;
  /** The user's metric -> activity mappings for this connection. */
  mappings?: readonly MetricMapping[];
}

export type NormalizationResult =
  | { ok: true; metrics: NormalizedMetric[] }
  | { ok: false; reasons: string[] };

/** The time zone used for local-date enrichment: the user's, or UTC when missing/invalid. */
export function resolveTimeZone(timezone: unknown): string {
  return typeof timezone === 'string' && isValidTimeZone(timezone) ? timezone : 'UTC';
}

/**
 * Validates `input.payload` against the provider's wire format and converts it to canonical metrics.
 * All violations are collected (not just the first) so the rejection explains everything that is wrong.
 */
export function normalizePartnerPayload(input: NormalizeInput, now: Date = new Date()): NormalizationResult {
  const parser = Object.hasOwn(PARSERS, input.provider) ? PARSERS[input.provider as ProviderId] : undefined;
  if (!parser) return { ok: false, reasons: [`unknown provider ${show(input.provider)}`] };
  if (!isRecord(input.payload)) return { ok: false, reasons: ['payload must be a JSON object'] };

  const reader = new PayloadReader(input.payload);
  const parsed = parser(reader);
  const reasons = reader.reasons;
  if (parsed.occurredAt) {
    const reason = timestampWindowReason(parsed.occurredAt, parsed.timestampField, now);
    if (reason) reasons.push(reason);
  }
  if (reasons.length > 0 || !parsed.occurredAt) return { ok: false, reasons };

  const timezone = resolveTimeZone(input.timezone);
  const mappings = input.mappings ?? [];
  const occurredAt = parsed.occurredAt;
  return {
    ok: true,
    metrics: parsed.measurements.map((m) => enrich(input.provider, m, occurredAt, timezone, mappings)),
  };
}

// ---------------------------------------------------------------------------------------------
// Enrichment
// ---------------------------------------------------------------------------------------------

function enrich(
  provider: string,
  measurement: Measurement,
  occurredAt: Date,
  timezone: string,
  mappings: readonly MetricMapping[],
): NormalizedMetric {
  const catalog = catalogMetric(provider, measurement.metric);
  const local = localParts(occurredAt, timezone);
  const mapping = mappings.find((m) => m.metric === measurement.metric);
  const threshold = mapping?.threshold ?? catalog.defaultThreshold;
  return stripUndefined<NormalizedMetric>({
    metric: measurement.metric,
    value: measurement.value,
    unit: catalog.unit,
    occurredAt: occurredAt.toISOString(),
    localDate: local.date,
    localMinute: local.minuteOfDay,
    dow: local.dow,
    activityId: mapping?.activityId,
    threshold,
    meetsTarget: mapping ? measurement.value >= threshold : null,
  });
}

function catalogMetric(provider: string, metric: string): PartnerMetric {
  const entry = getProviderMetric(provider, metric);
  if (!entry) throw new Error(`Metric '${metric}' is missing from the '${provider}' provider catalogue`);
  return entry;
}

// ---------------------------------------------------------------------------------------------
// Provider parsers
// ---------------------------------------------------------------------------------------------

/** A value extracted from a payload, before unit canonicalization and enrichment. */
interface Measurement {
  metric: string;
  value: number;
}

interface ParsedPayload {
  measurements: Measurement[];
  /** Absent when the payload carries no usable timestamp (a reason has been recorded). */
  occurredAt?: Date;
  /** Field name reported in timestamp-window rejections. */
  timestampField: string;
}

type PayloadParser = (reader: PayloadReader) => ParsedPayload;

const FITPULSE_METRICS = {
  steps: { max: 100_000, units: ['count'] },
  active_minutes: { max: 1_440, units: ['min', 'minutes'] },
  sleep_hours: { max: 24, units: ['h', 'hours'] },
} as const;

const parseFitpulse: PayloadParser = (r) => {
  r.string('id');
  r.expect('kind', 'activity.summary');
  const metric = r.oneOf('metric', Object.keys(FITPULSE_METRICS) as (keyof typeof FITPULSE_METRICS)[]);
  const rules = metric ? FITPULSE_METRICS[metric] : undefined;
  const value = r.number('value', 0, rules?.max);
  const unit = r.string('unit');
  if (metric && rules && unit !== undefined && !(rules.units as readonly string[]).includes(unit.trim().toLowerCase())) {
    r.fail(`'unit' ${show(unit)} does not match metric '${metric}' (expected ${rules.units.join(' or ')})`);
  }
  const occurredAt = r.isoTimestamp('recorded_at');
  return {
    measurements: metric && value !== undefined ? [{ metric, value }] : [],
    occurredAt,
    timestampField: 'recorded_at',
  };
};

const parseStridesync: PayloadParser = (r) => {
  r.string('eventId');
  r.expect('type', 'run.completed');
  const distanceMeters = r.number('distanceMeters', 0, 300_000);
  const durationSeconds = r.number('durationSeconds', 0, 86_400);

  let occurredAt: Date | undefined;
  let timestampField = 'endedAt';
  if (r.present('endedAt') || !r.present('startedAt')) {
    occurredAt = r.isoTimestamp('endedAt');
  } else {
    // endedAt is optional: fall back to startedAt + duration.
    const startedAt = r.isoTimestamp('startedAt');
    if (startedAt && durationSeconds !== undefined) occurredAt = new Date(startedAt.getTime() + durationSeconds * 1000);
    timestampField = 'startedAt + durationSeconds';
  }

  const measurements: Measurement[] = [];
  if (distanceMeters !== undefined && durationSeconds !== undefined) {
    measurements.push(
      { metric: 'run_distance_km', value: roundTo(distanceMeters / 1000, 2) },
      { metric: 'run_duration_min', value: roundTo(durationSeconds / 60, 1) },
    );
  }
  return { measurements, occurredAt, timestampField };
};

const parseZenmind: PayloadParser = (r) => {
  r.string('uuid');
  r.expect('event', 'session_finished');
  const minutes = r.number('minutes', 0, 600);
  const occurredAt = r.epochSeconds('finished_at');
  return {
    measurements: minutes !== undefined ? [{ metric: 'meditation_minutes', value: minutes }] : [],
    occurredAt,
    timestampField: 'finished_at',
  };
};

const parseAquatrack: PayloadParser = (r) => {
  r.string('event_id');
  r.expect('kind', 'daily_total');
  const ml = r.number('daily_total_ml', 0, 20_000);
  const occurredAt = r.isoTimestamp('ts');
  return {
    measurements: ml !== undefined ? [{ metric: 'water_ml', value: ml }] : [],
    occurredAt,
    timestampField: 'ts',
  };
};

const PARSERS: Record<ProviderId, PayloadParser> = {
  fitpulse: parseFitpulse,
  stridesync: parseStridesync,
  zenmind: parseZenmind,
  aquatrack: parseAquatrack,
};

// ---------------------------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------------------------

/** ISO-8601 date-time with seconds optional and a mandatory `Z` / `+hh:mm` offset. */
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Reads typed fields from a payload and records one reason per violated rule. */
class PayloadReader {
  readonly reasons: string[] = [];

  constructor(private readonly payload: Record<string, unknown>) {}

  /** True when the field exists and is neither null nor undefined. */
  present(key: string): boolean {
    return this.payload[key] != null;
  }

  fail(reason: string): void {
    this.reasons.push(reason);
  }

  string(key: string): string | undefined {
    const value = this.payload[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
    this.fail(`'${key}' must be a non-empty string (got ${show(value)})`);
    return undefined;
  }

  expect(key: string, expected: string): void {
    const value = this.payload[key];
    if (value !== expected) this.fail(`'${key}' must be '${expected}' (got ${show(value)})`);
  }

  oneOf<T extends string>(key: string, allowed: readonly T[]): T | undefined {
    const value = this.payload[key];
    const match = allowed.find((candidate) => candidate === value);
    if (match === undefined) this.fail(`'${key}' must be one of ${allowed.join(', ')} (got ${show(value)})`);
    return match;
  }

  number(key: string, min: number, max = Number.POSITIVE_INFINITY): number | undefined {
    const value = this.payload[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) return value;
    const range = Number.isFinite(max) ? `between ${min} and ${max}` : `>= ${min}`;
    this.fail(`'${key}' must be a number ${range} (got ${show(value)})`);
    return undefined;
  }

  isoTimestamp(key: string): Date | undefined {
    const value = this.payload[key];
    if (typeof value === 'string' && ISO_TIMESTAMP_RE.test(value) && isValidDate(value.slice(0, 10))) {
      const date = new Date(value);
      if (!Number.isNaN(date.getTime())) return date;
    }
    this.fail(`'${key}' must be an ISO-8601 timestamp with a UTC offset (got ${show(value)})`);
    return undefined;
  }

  epochSeconds(key: string): Date | undefined {
    const value = this.payload[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      const date = new Date(value * 1000);
      if (!Number.isNaN(date.getTime())) return date;
    }
    this.fail(`'${key}' must be a timestamp in epoch seconds (got ${show(value)})`);
    return undefined;
  }
}

function timestampWindowReason(at: Date, field: string, now: Date): string | undefined {
  const skew = at.getTime() - now.getTime();
  if (skew > MAX_FUTURE_MS) return `'${field}' is more than 10 minutes in the future (${at.toISOString()})`;
  if (-skew > MAX_AGE_MS) return `'${field}' is older than 30 days (${at.toISOString()})`;
  return undefined;
}

/** Narrows to a plain JSON object (not null, not an array). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Rounds half up to `decimals` places (the epsilon nudge keeps 1.005 -> 1.01). */
function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/** Compact, length-bounded rendering of an offending value for rejection reasons. */
function show(value: unknown): string {
  if (value === undefined) return 'missing';
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}
