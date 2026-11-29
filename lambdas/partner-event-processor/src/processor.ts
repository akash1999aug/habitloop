import { createHash } from 'node:crypto';
import {
  DetailTypes,
  EventSources,
  newEvent,
  stripUndefined,
  type DetailType,
  type DomainEvent,
  type EventBridgeEnvelope,
  type MetricMapping,
  type PartnerEventNormalizedData,
  type PartnerEventRejectedData,
} from '@habitloop/contracts';
import { isRecord, normalizePartnerPayload, resolveTimeZone } from './normalize.js';

/** `detail.producer` of every event emitted by this Lambda. */
export const PRODUCER = 'partner-event-processor';

export interface ProcessorDeps {
  now: () => Date;
  processorVersion: string;
}

export type ProcessOutcome =
  | { status: 'normalized'; event: DomainEvent<PartnerEventNormalizedData> }
  | { status: 'rejected'; event: DomainEvent<PartnerEventRejectedData> };

/**
 * The PartnerEventReceived envelope lacks identifiers the platform needs to attribute an outcome
 * (a producer bug, not a partner mistake). Not retried into a rejection: it fails the invocation so
 * the event lands in the Lambda dead-letter queue for investigation.
 */
export class MalformedEnvelopeError extends Error {
  constructor(missing: string[]) {
    super(`PartnerEventReceived envelope is missing: ${missing.join(', ')}`);
    this.name = 'MalformedEnvelopeError';
  }
}

/**
 * Turns a `PartnerEventReceived` envelope into the `PartnerEventNormalized` or `PartnerEventRejected`
 * domain event. Pure apart from the injected clock; publishing is the caller's concern.
 */
export function processPartnerEvent(envelope: EventBridgeEnvelope, deps: ProcessorDeps): ProcessOutcome {
  const received = readReceivedEvent(envelope);
  const now = deps.now();
  const timezone = resolveTimeZone(received.timezone);

  const common = {
    source: EventSources.PROCESSOR,
    tenantId: received.tenantId,
    userId: received.userId,
    correlationId: received.correlationId,
    producer: PRODUCER,
    occurredAt: now,
  };
  const identity = {
    rawEventId: received.rawEventId,
    connectionId: received.connectionId,
    provider: received.provider,
    externalEventId: received.externalEventId,
    userId: received.userId,
  };

  const result = normalizePartnerPayload(
    { provider: received.provider, payload: received.payload, timezone, mappings: received.mappings },
    now,
  );

  if (!result.ok) {
    return {
      status: 'rejected',
      event: newEvent<PartnerEventRejectedData>({
        ...common,
        detailType: DetailTypes.PartnerEventRejected,
        eventId: deterministicEventId(DetailTypes.PartnerEventRejected, received.rawEventId),
        data: {
          ...identity,
          reasons: result.reasons,
          rejectedAt: now.toISOString(),
          processorVersion: deps.processorVersion,
        },
      }),
    };
  }
  return {
    status: 'normalized',
    event: newEvent<PartnerEventNormalizedData>({
      ...common,
      detailType: DetailTypes.PartnerEventNormalized,
      eventId: deterministicEventId(DetailTypes.PartnerEventNormalized, received.rawEventId),
      data: {
        ...identity,
        timezone,
        metrics: result.metrics,
        normalizedAt: now.toISOString(),
        processorVersion: deps.processorVersion,
      },
    }),
  };
}

/**
 * Stable event id for the outcome of one raw event: SHA-256 of `<detailType>:<rawEventId>` laid out as
 * a UUID (version nibble 5, RFC 4122 variant). Lambda retries and EventBridge redeliveries therefore
 * produce the same id, which downstream consumers use for idempotent processing.
 */
export function deterministicEventId(detailType: DetailType, rawEventId: string): string {
  const hex = createHash('sha256').update(`${detailType}:${rawEventId}`).digest('hex');
  const variant = ((Number.parseInt(hex[16], 16) & 0b0011) | 0b1000).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ---------------------------------------------------------------------------------------------
// Envelope reading
// ---------------------------------------------------------------------------------------------

interface ReceivedEvent {
  tenantId: string;
  userId: string;
  correlationId?: string;
  rawEventId: string;
  connectionId: string;
  provider: string;
  externalEventId: string;
  /** Provider-native body; validated by the normalizer (a bad payload is a rejection, not an error). */
  payload: unknown;
  timezone: unknown;
  mappings: MetricMapping[];
}

function readReceivedEvent(envelope: EventBridgeEnvelope): ReceivedEvent {
  const detail: Record<string, unknown> = isRecord(envelope.detail) ? envelope.detail : {};
  const data: Record<string, unknown> = isRecord(detail.data) ? detail.data : {};
  const context: Record<string, unknown> = isRecord(data.context) ? data.context : {};

  const missing: string[] = [];
  const required = (value: unknown, name: string): string => {
    if (typeof value === 'string' && value !== '') return value;
    missing.push(name);
    return '';
  };

  const received: ReceivedEvent = {
    tenantId: required(detail.tenantId, 'detail.tenantId'),
    userId: required(detail.userId ?? context.userId, 'detail.userId'),
    correlationId: typeof detail.correlationId === 'string' ? detail.correlationId : undefined,
    rawEventId: required(data.rawEventId, 'detail.data.rawEventId'),
    connectionId: required(data.connectionId, 'detail.data.connectionId'),
    provider: required(data.provider, 'detail.data.provider'),
    externalEventId: required(data.externalEventId, 'detail.data.externalEventId'),
    payload: data.payload,
    timezone: context.timezone,
    mappings: readMappings(context.mappings),
  };
  if (missing.length > 0) throw new MalformedEnvelopeError(missing);
  return received;
}

/** Keeps well-formed mappings only; anything else is treated as "metric not mapped". */
function readMappings(value: unknown): MetricMapping[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.metric !== 'string' || typeof entry.activityId !== 'string') return [];
    const threshold = typeof entry.threshold === 'number' && Number.isFinite(entry.threshold) ? entry.threshold : undefined;
    return [stripUndefined<MetricMapping>({ metric: entry.metric, activityId: entry.activityId, threshold })];
  });
}
