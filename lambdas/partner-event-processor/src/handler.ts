import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { DetailTypes, EVENT_BUS_DEFAULT_NAME, type EventBridgeEnvelope, type NormalizedMetric } from '@habitloop/contracts';
import { isRecord } from './normalize.js';
import { MalformedEnvelopeError, processPartnerEvent, type ProcessOutcome, type ProcessorDeps } from './processor.js';
import { EventBridgePublisher, type EventPublisher } from './publisher.js';

const SERVICE = 'partner-event-processor';

export type HandlerResult =
  | { status: 'normalized'; eventId: string; metrics: NormalizedMetric[] }
  | { status: 'rejected'; eventId: string; reasons: string[] }
  | { status: 'ignored'; detailType: string };

export type LogLevel = 'info' | 'warn' | 'error';
export type LogFn = (level: LogLevel, msg: string, fields: Record<string, unknown>) => void;

export interface HandlerDeps {
  publisher: EventPublisher;
  processor: ProcessorDeps;
  log: LogFn;
}

/** One JSON object per line, matching the services' log format (CloudWatch Logs Insights / metric filters). */
export const writeLogLine: LogFn = (level, msg, fields) => {
  const line = JSON.stringify({ level, time: new Date().toISOString(), service: SERVICE, msg, ...fields });
  (level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
};

/**
 * Builds the Lambda entry point. Invoked asynchronously by EventBridge (or the local emulator) with a
 * `PartnerEventReceived` envelope. Returning normally acknowledges the event; throwing (publish failure
 * or malformed envelope) lets Lambda's async retries and the on-failure destination take over.
 */
export function createHandler(deps: HandlerDeps): (event: unknown) => Promise<HandlerResult> {
  const { publisher, processor, log } = deps;

  return async (input) => {
    const started = Date.now();
    const elapsed = (): number => Date.now() - started;
    const detailType = isRecord(input) && typeof input['detail-type'] === 'string' ? input['detail-type'] : 'unknown';
    if (detailType !== DetailTypes.PartnerEventReceived) {
      log('warn', 'ignoring unexpected event', { event: 'partner_event.ignored', detailType });
      return { status: 'ignored', detailType };
    }
    const envelope = input as EventBridgeEnvelope;

    let outcome: ProcessOutcome;
    try {
      outcome = processPartnerEvent(envelope, processor);
    } catch (err) {
      log('error', 'could not process PartnerEventReceived envelope', {
        event: err instanceof MalformedEnvelopeError ? 'partner_event.malformed' : 'partner_event.processing_failed',
        envelopeId: envelope.id,
        error: errorMessage(err),
        durationMs: elapsed(),
      });
      throw err;
    }

    const { event } = outcome;
    const fields = {
      rawEventId: event.detail.data.rawEventId,
      provider: event.detail.data.provider,
      eventId: event.detail.eventId,
      tenantId: event.detail.tenantId,
    };
    try {
      await publisher.publish(event);
    } catch (err) {
      log('error', 'publishing the outcome failed', {
        event: 'partner_event.publish_failed',
        ...fields,
        detailType: event.detailType,
        error: errorMessage(err),
        durationMs: elapsed(),
      });
      throw err;
    }

    if (outcome.status === 'normalized') {
      const { metrics } = outcome.event.detail.data;
      log('info', 'partner event normalized', {
        event: 'partner_event.normalized',
        ...fields,
        metrics: metrics.map((m) => m.metric),
        durationMs: elapsed(),
      });
      return { status: 'normalized', eventId: event.detail.eventId, metrics };
    }
    const { reasons } = outcome.event.detail.data;
    log('warn', 'partner event rejected', { event: 'partner_event.rejected', ...fields, reasons, durationMs: elapsed() });
    return { status: 'rejected', eventId: event.detail.eventId, reasons };
  };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function createDefaultHandler(env: NodeJS.ProcessEnv): ReturnType<typeof createHandler> {
  const endpoint = env.AWS_ENDPOINT_URL_EVENTBRIDGE;
  const client = new EventBridgeClient({
    region: env.AWS_REGION ?? 'us-east-1',
    ...(endpoint ? { endpoint } : {}),
    maxAttempts: 3,
  });
  return createHandler({
    publisher: new EventBridgePublisher(client, env.EVENT_BUS_NAME ?? EVENT_BUS_DEFAULT_NAME),
    processor: { now: () => new Date(), processorVersion: env.PROCESSOR_VERSION ?? '1.0.0' },
    log: writeLogLine,
  });
}

/** Lambda entry point: `handler.handler`. */
export const handler = createDefaultHandler(process.env);
