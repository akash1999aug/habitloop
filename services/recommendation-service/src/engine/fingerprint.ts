import type { ActivitySchedule, RecommendationType } from '@habitloop/contracts';

/** JSON with sorted object keys and sorted `daysOfWeek`, so equal suggestions always serialize identically. */
export function stableJson(value: unknown): string {
  return JSON.stringify(canonical(value));
}

function canonical(value: unknown, key?: string): unknown {
  if (Array.isArray(value)) {
    const items = value.map((v) => canonical(v));
    return key === 'daysOfWeek' ? [...(items as number[])].sort((a, b) => a - b) : items;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = canonical(v, k);
    }
    return out;
  }
  return value;
}

/**
 * Identity of a suggestion across engine runs: `${activityId}:${type}:${stable JSON of suggested}`.
 * Metrics that drift (confidence, counts, message) do not change it; a different suggestion does.
 */
export function fingerprint(activityId: string, type: RecommendationType, suggested: Partial<ActivitySchedule>): string {
  return `${activityId}:${type}:${stableJson(suggested)}`;
}

/**
 * True when every field of `current` still holds on `schedule` (days compared as sorted lists).
 * Used to detect recommendations that were made for a schedule which has since changed.
 */
export function currentMatches(current: Partial<ActivitySchedule>, schedule: ActivitySchedule): boolean {
  return (Object.keys(current) as (keyof ActivitySchedule)[]).every((field) => {
    const expected = current[field];
    if (expected === undefined) return true;
    return stableJson({ [field]: expected }) === stableJson({ [field]: schedule[field] });
  });
}
