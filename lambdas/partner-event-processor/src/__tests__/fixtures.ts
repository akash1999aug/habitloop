import type { EventBridgeEnvelope, MetricMapping, PartnerEventReceivedData } from '@habitloop/contracts';

/** Fixed "current time" used by every test (a Friday, 12:00 UTC). */
export const NOW = new Date('2026-11-27T12:00:00.000Z');

export const TENANT_ID = '11111111-1111-4111-8111-111111111111';
export const USER_ID = '22222222-2222-4222-8222-222222222222';
export const ACTIVITY_ID = '33333333-3333-4333-8333-333333333333';
export const CONNECTION_ID = '44444444-4444-4444-8444-444444444444';

export function minutesFromNow(minutes: number): string {
  return new Date(NOW.getTime() + minutes * 60_000).toISOString();
}

export function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * 86_400_000).toISOString();
}

/** A valid FitPulse payload with optional overrides. */
export function fitpulsePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'fp-evt-1',
    kind: 'activity.summary',
    metric: 'steps',
    value: 10432,
    unit: 'count',
    recorded_at: '2026-11-27T06:30:00Z',
    device: { model: 'FitPulse 3' },
    ...overrides,
  };
}

export interface ReceivedOptions {
  provider?: string;
  payload?: unknown;
  timezone?: string;
  mappings?: MetricMapping[];
  rawEventId?: string;
  correlationId?: string;
}

/** A `PartnerEventReceived` envelope as delivered by EventBridge. */
export function receivedEnvelope(options: ReceivedOptions = {}): EventBridgeEnvelope<PartnerEventReceivedData> {
  const rawEventId = options.rawEventId ?? '55555555-5555-4555-8555-555555555555';
  return {
    version: '0',
    id: '66666666-6666-4666-8666-666666666666',
    'detail-type': 'PartnerEventReceived',
    source: 'habitloop.integration',
    account: '000000000000',
    time: NOW.toISOString(),
    region: 'us-east-1',
    resources: [],
    detail: {
      eventId: rawEventId,
      eventVersion: 1,
      occurredAt: NOW.toISOString(),
      tenantId: TENANT_ID,
      userId: USER_ID,
      ...(options.correlationId ? { correlationId: options.correlationId } : {}),
      producer: 'integration-service',
      data: {
        rawEventId,
        connectionId: CONNECTION_ID,
        provider: options.provider ?? 'fitpulse',
        externalEventId: 'fp-evt-1',
        receivedAt: NOW.toISOString(),
        payload: (options.payload ?? fitpulsePayload()) as Record<string, unknown>,
        context: {
          userId: USER_ID,
          timezone: options.timezone ?? 'UTC',
          mappings: options.mappings ?? [{ metric: 'steps', activityId: ACTIVITY_ID }],
        },
      },
    },
  };
}
