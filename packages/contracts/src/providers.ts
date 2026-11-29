/**
 * Catalogue of (mock) partner apps and wearables that HabitLoop can ingest events from.
 * Each provider deliberately uses its own payload format so the partner-event-processor Lambda
 * has real normalization work to do (field names, units, timestamp formats differ).
 */

export type ProviderId = 'fitpulse' | 'stridesync' | 'zenmind' | 'aquatrack';

export interface PartnerMetric {
  key: string;
  label: string;
  unit: string;
  /** Default threshold for counting an occurrence as DONE. */
  defaultThreshold: number;
}

export interface PartnerProvider {
  id: ProviderId;
  name: string;
  kind: 'WEARABLE' | 'PARTNER_APP';
  description: string;
  color: string;
  metrics: PartnerMetric[];
}

export const PARTNER_PROVIDERS: readonly PartnerProvider[] = [
  {
    id: 'fitpulse',
    name: 'FitPulse Band',
    kind: 'WEARABLE',
    description: 'Wrist wearable that syncs daily steps, active minutes and sleep.',
    color: '#ef4444',
    metrics: [
      { key: 'steps', label: 'Steps', unit: 'count', defaultThreshold: 8000 },
      { key: 'active_minutes', label: 'Active minutes', unit: 'min', defaultThreshold: 30 },
      { key: 'sleep_hours', label: 'Sleep', unit: 'h', defaultThreshold: 7 },
    ],
  },
  {
    id: 'stridesync',
    name: 'StrideSync',
    kind: 'PARTNER_APP',
    description: 'Running app that reports completed runs (distance and duration).',
    color: '#f97316',
    metrics: [
      { key: 'run_distance_km', label: 'Run distance', unit: 'km', defaultThreshold: 3 },
      { key: 'run_duration_min', label: 'Run duration', unit: 'min', defaultThreshold: 20 },
    ],
  },
  {
    id: 'zenmind',
    name: 'ZenMind',
    kind: 'PARTNER_APP',
    description: 'Meditation app that reports finished mindfulness sessions.',
    color: '#8b5cf6',
    metrics: [{ key: 'meditation_minutes', label: 'Meditation', unit: 'min', defaultThreshold: 10 }],
  },
  {
    id: 'aquatrack',
    name: 'AquaTrack Bottle',
    kind: 'WEARABLE',
    description: 'Smart bottle that reports the daily water intake total.',
    color: '#0ea5e9',
    metrics: [{ key: 'water_ml', label: 'Water intake', unit: 'ml', defaultThreshold: 2000 }],
  },
] as const;

export function getProvider(id: string): PartnerProvider | undefined {
  return PARTNER_PROVIDERS.find((p) => p.id === id);
}

export function getProviderMetric(providerId: string, metric: string): PartnerMetric | undefined {
  return getProvider(providerId)?.metrics.find((m) => m.key === metric);
}

export interface SamplePayloadInput {
  metric: string;
  value: number;
  occurredAt: Date;
  eventId: string;
}

/**
 * Build a payload in the provider's native wire format (used by the device simulator and seed tool).
 * Throws for unknown provider / metric combinations.
 */
export function buildProviderPayload(providerId: string, input: SamplePayloadInput): Record<string, unknown> {
  const metric = getProviderMetric(providerId, input.metric);
  if (!metric) throw new Error(`Unknown metric '${input.metric}' for provider '${providerId}'`);
  const iso = input.occurredAt.toISOString();
  switch (providerId) {
    case 'fitpulse':
      return {
        id: input.eventId,
        kind: 'activity.summary',
        metric: input.metric,
        value: input.value,
        unit: metric.unit,
        recorded_at: iso,
        device: { model: 'FitPulse 3', firmware: '2.4.1' },
      };
    case 'stridesync': {
      // A run reports both distance and duration; derive the other using a 6 min/km pace.
      const distanceKm = input.metric === 'run_distance_km' ? input.value : input.value / 6;
      const durationMin = input.metric === 'run_duration_min' ? input.value : input.value * 6;
      const endedAt = input.occurredAt;
      const startedAt = new Date(endedAt.getTime() - Math.round(durationMin * 60_000));
      return {
        eventId: input.eventId,
        type: 'run.completed',
        distanceMeters: Math.round(distanceKm * 1000),
        durationSeconds: Math.round(durationMin * 60),
        startedAt: startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
      };
    }
    case 'zenmind':
      return {
        uuid: input.eventId,
        event: 'session_finished',
        minutes: input.value,
        finished_at: Math.floor(input.occurredAt.getTime() / 1000),
      };
    case 'aquatrack':
      return {
        event_id: input.eventId,
        kind: 'daily_total',
        daily_total_ml: input.value,
        ts: iso,
      };
    default:
      throw new Error(`Unknown provider '${providerId}'`);
  }
}

/** Header names used by partner webhooks. */
export const WEBHOOK_HEADERS = {
  signature: 'x-habitloop-signature',
  timestamp: 'x-habitloop-timestamp',
} as const;

/** Maximum allowed clock skew for signed webhooks (replay protection). */
export const WEBHOOK_TOLERANCE_SECONDS = 300;
