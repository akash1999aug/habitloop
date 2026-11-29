import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PutEventsCommand, type PutEventsCommandOutput } from '@aws-sdk/client-eventbridge';
import { DetailTypes, EventSources, type DomainEvent } from '@habitloop/contracts';
import { createHandler, type HandlerDeps, type LogLevel } from '../handler.js';
import { EventBridgePublisher, type EventPublisher, type PutEventsClient } from '../publisher.js';
import { NOW, fitpulsePayload, receivedEnvelope } from './fixtures.js';

interface LogLine {
  level: LogLevel;
  msg: string;
  [field: string]: unknown;
}

function harness(publisher: EventPublisher) {
  const logs: LogLine[] = [];
  const deps: HandlerDeps = {
    publisher,
    processor: { now: () => NOW, processorVersion: '1.0.0' },
    log: (level, msg, fields) => logs.push({ level, msg, ...fields }),
  };
  return { handler: createHandler(deps), logs };
}

function recordingPublisher() {
  const published: DomainEvent[] = [];
  const publisher: EventPublisher = {
    publish: async (event) => {
      published.push(event);
    },
  };
  return { publisher, published };
}

describe('handler', () => {
  it('publishes PartnerEventNormalized and returns the metrics', async () => {
    const { publisher, published } = recordingPublisher();
    const { handler, logs } = harness(publisher);

    const result = await handler(receivedEnvelope());

    assert.equal(result.status, 'normalized');
    assert.equal(published.length, 1);
    assert.equal(published[0].detailType, DetailTypes.PartnerEventNormalized);
    assert.equal(published[0].source, EventSources.PROCESSOR);
    if (result.status !== 'normalized') return;
    assert.equal(result.eventId, published[0].detail.eventId);
    assert.equal(result.metrics[0].metric, 'steps');

    assert.equal(logs.length, 1);
    assert.equal(logs[0].level, 'info');
    assert.equal(logs[0].event, 'partner_event.normalized');
    assert.equal(logs[0].rawEventId, '55555555-5555-4555-8555-555555555555');
    assert.equal(logs[0].provider, 'fitpulse');
    assert.equal(typeof logs[0].durationMs, 'number');
  });

  it('publishes PartnerEventRejected with the reasons for an invalid payload', async () => {
    const { publisher, published } = recordingPublisher();
    const { handler, logs } = harness(publisher);

    const result = await handler(receivedEnvelope({ payload: fitpulsePayload({ value: 'x', unit: 'kg' }) }));

    assert.equal(result.status, 'rejected');
    assert.equal(published[0].detailType, DetailTypes.PartnerEventRejected);
    if (result.status !== 'rejected') return;
    assert.equal(result.reasons.length, 2);
    assert.equal(logs[0].level, 'warn');
    assert.equal(logs[0].event, 'partner_event.rejected');
    assert.deepEqual(logs[0].reasons, result.reasons);
  });

  it('ignores other detail types without publishing', async () => {
    const { publisher, published } = recordingPublisher();
    const { handler, logs } = harness(publisher);

    const envelope = { ...receivedEnvelope(), 'detail-type': 'ActivityLogged' };
    assert.deepEqual(await handler(envelope), { status: 'ignored', detailType: 'ActivityLogged' });
    assert.deepEqual(await handler('not an envelope'), { status: 'ignored', detailType: 'unknown' });
    assert.equal(published.length, 0);
    assert.equal(logs[0].event, 'partner_event.ignored');
  });

  it('throws when publishing fails so that Lambda retries / dead-letters the invocation', async () => {
    const { handler, logs } = harness({
      publish: async () => {
        throw new Error('bus unavailable');
      },
    });

    await assert.rejects(handler(receivedEnvelope()), /bus unavailable/);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].level, 'error');
    assert.equal(logs[0].event, 'partner_event.publish_failed');
    assert.equal(logs[0].error, 'bus unavailable');
  });

  it('throws for an envelope without the identifiers needed to attribute an outcome', async () => {
    const { publisher, published } = recordingPublisher();
    const { handler, logs } = harness(publisher);
    const envelope = receivedEnvelope();
    Object.assign(envelope.detail.data, { rawEventId: undefined });

    await assert.rejects(handler(envelope), /missing: detail\.data\.rawEventId/);
    assert.equal(published.length, 0);
    assert.equal(logs[0].event, 'partner_event.malformed');
  });

  it('publishes through EventBridge PutEvents with the bus name, source, detail type and JSON detail', async () => {
    const commands: PutEventsCommand[] = [];
    const client: PutEventsClient = {
      send: async (command) => {
        commands.push(command);
        return { FailedEntryCount: 0, Entries: [{ EventId: 'abc' }], $metadata: {} } satisfies PutEventsCommandOutput;
      },
    };
    const { handler } = harness(new EventBridgePublisher(client, 'test-bus'));

    const result = await handler(receivedEnvelope());

    assert.equal(commands.length, 1);
    const [entry] = commands[0].input.Entries ?? [];
    assert.equal(entry.EventBusName, 'test-bus');
    assert.equal(entry.Source, 'habitloop.integration.processor');
    assert.equal(entry.DetailType, 'PartnerEventNormalized');
    assert.deepEqual(entry.Time, NOW);
    const detail = JSON.parse(entry.Detail ?? '{}');
    assert.equal(detail.tenantId, '11111111-1111-4111-8111-111111111111');
    assert.equal(detail.data.metrics[0].metric, 'steps');
    assert.equal(detail.eventId, result.status === 'ignored' ? undefined : result.eventId);
  });

  it('treats FailedEntryCount > 0 and client errors as publish failures', async () => {
    const failing: PutEventsClient = {
      send: async () => ({
        FailedEntryCount: 1,
        Entries: [{ ErrorCode: 'ThrottlingException', ErrorMessage: 'slow down' }],
        $metadata: {},
      }),
    };
    const rejected = harness(new EventBridgePublisher(failing, 'test-bus'));
    await assert.rejects(rejected.handler(receivedEnvelope()), /ThrottlingException slow down/);
    assert.equal(rejected.logs[0].event, 'partner_event.publish_failed');

    const throwing: PutEventsClient = {
      send: async () => {
        throw new Error('connect ECONNREFUSED');
      },
    };
    const unreachable = harness(new EventBridgePublisher(throwing, 'test-bus'));
    await assert.rejects(unreachable.handler(receivedEnvelope()), /ECONNREFUSED/);
  });
});
