import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { EventBus, HISTORY_SIZE } from '../bus.js';
import type { DeliveryOutcome } from '../delivery.js';
import { buildEnvelope } from '../envelope.js';
import { createHttpServer } from '../http.js';
import { silentLogger } from '../log.js';
import { parseRuleSet, localRules, type LocalRuleTarget } from '../rules.js';

const rules = localRules(
  parseRuleSet({
    busName: 'test-bus',
    rules: [
      {
        name: 'activity-to-analytics',
        eventPattern: { source: ['habitloop.activity'] },
        targets: [{ id: 'analytics-service-queue', type: 'sqs', queue: 'analytics-service-queue' }],
      },
      {
        name: 'checkins',
        eventPattern: { source: ['habitloop.activity'], detail: { data: { challengeId: [{ exists: true }] } } },
        targets: [{ id: 'challenge-service-queue', type: 'sqs', queue: 'challenge-service-queue' }],
      },
      {
        name: 'to-lambda',
        eventPattern: { 'detail-type': ['PartnerEventReceived'] },
        targets: [{ id: 'processor', type: 'lambda', function: 'processor' }],
      },
      { name: 'audit', awsOnly: true, eventPattern: { source: [{ prefix: 'habitloop.' }] }, targets: [{ id: 'cw', type: 'cloudwatch-logs', logGroup: '/x' }] },
    ],
  }).rules,
);

const AWS_JSON = 'application/x-amz-json-1.1';

describe('EventBridge emulator HTTP API', () => {
  let delivered: { target: string; detailType: string }[];
  let failTarget: string | undefined;
  let bus: EventBus;
  let server: ReturnType<typeof createHttpServer>;
  let base: string;

  beforeEach(async () => {
    delivered = [];
    failTarget = undefined;
    bus = new EventBus(
      { busName: 'test-bus', accountId: '000000000000', region: 'us-east-1' },
      rules,
      {
        deliver: async (target: LocalRuleTarget, envelope): Promise<DeliveryOutcome> => {
          delivered.push({ target: target.id, detailType: envelope['detail-type'] });
          return target.id === failTarget ? { ok: false, attempts: 3, error: 'unreachable' } : { ok: true, attempts: 1 };
        },
      },
      silentLogger,
    );
    server = createHttpServer(bus, { rules: rules.length, awsOnlyRules: 1 });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await bus.idle();
    await new Promise((resolve) => server.close(resolve));
  });

  const putEvents = (entries: unknown[], headers: Record<string, string> = { 'x-amz-target': 'AWSEvents.PutEvents' }) =>
    fetch(base, { method: 'POST', headers: { 'content-type': AWS_JSON, ...headers }, body: JSON.stringify({ Entries: entries }) });

  const entry = (overrides: Record<string, unknown> = {}) => ({
    EventBusName: 'test-bus',
    Source: 'habitloop.activity',
    DetailType: 'ActivityLogged',
    Detail: JSON.stringify({ eventId: 'evt-1', data: { challengeId: 'c-1' } }),
    Time: 1_795_000_000.123,
    ...overrides,
  });

  it('accepts PutEvents, answers with event ids and delivers asynchronously to matching targets', async () => {
    const res = await putEvents([entry(), entry({ Detail: JSON.stringify({ eventId: 'evt-2', data: {} }) })]);

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), AWS_JSON);
    assert.ok(res.headers.get('x-amzn-requestid'));
    const body = (await res.json()) as { FailedEntryCount: number; Entries: { EventId: string }[] };
    assert.equal(body.FailedEntryCount, 0);
    assert.equal(body.Entries.length, 2);
    assert.match(body.Entries[0].EventId, /^[0-9a-f-]{36}$/);
    assert.notEqual(body.Entries[0].EventId, body.Entries[1].EventId);

    await bus.idle();
    assert.deepEqual(delivered.map((d) => d.target).sort(), ['analytics-service-queue', 'analytics-service-queue', 'challenge-service-queue']);
  });

  it('reports invalid entries individually without dropping the valid ones', async () => {
    const res = await putEvents([
      entry({ Detail: '{not json' }),
      entry({ Source: undefined }),
      entry({ Detail: '[1,2]' }),
      entry({ EventBusName: 'other-bus' }),
      entry(),
    ]);
    const body = (await res.json()) as { FailedEntryCount: number; Entries: Record<string, string>[] };

    assert.equal(res.status, 200);
    assert.equal(body.FailedEntryCount, 4);
    assert.equal(body.Entries[0].ErrorCode, 'MalformedDetail');
    assert.match(body.Entries[0].ErrorMessage, /Detail is malformed/);
    assert.equal(body.Entries[1].ErrorCode, 'InvalidArgument');
    assert.match(body.Entries[1].ErrorMessage, /Source/);
    assert.equal(body.Entries[2].ErrorCode, 'MalformedDetail');
    assert.equal(body.Entries[3].ErrorCode, 'ResourceNotFoundException');
    assert.ok(body.Entries[4].EventId);
    await bus.idle();
    assert.equal(delivered.length, 2);
  });

  it('rejects unknown operations and malformed requests with AWS-style errors', async () => {
    const unknown = await putEvents([entry()], { 'x-amz-target': 'AWSEvents.ListRules' });
    assert.equal(unknown.status, 400);
    assert.equal(((await unknown.json()) as { __type: string }).__type, 'UnknownOperationException');

    const noTarget = await putEvents([entry()], {});
    assert.equal(noTarget.status, 400);
    assert.equal(((await noTarget.json()) as { __type: string }).__type, 'UnknownOperationException');

    const garbage = await fetch(base, { method: 'POST', headers: { 'x-amz-target': 'AWSEvents.PutEvents' }, body: 'nope' });
    assert.equal(garbage.status, 400);
    assert.equal(((await garbage.json()) as { __type: string }).__type, 'SerializationException');

    const empty = await putEvents([]);
    assert.equal(empty.status, 400);
    assert.equal(((await empty.json()) as { __type: string }).__type, 'ValidationException');

    const tooMany = await putEvents(Array.from({ length: 11 }, () => entry()));
    assert.equal(tooMany.status, 400);

    assert.equal((await fetch(`${base}/nope`)).status, 404);
    assert.equal(delivered.length, 0);
  });

  it('serves /health and /events with matched rules and delivery status', async () => {
    const health = await (await fetch(`${base}/health`)).json();
    assert.deepEqual(health, { status: 'ok', rules: 3, awsOnlyRules: 1 });

    failTarget = 'challenge-service-queue';
    await putEvents([entry()]);
    await putEvents([entry({ Source: 'habitloop.integration', DetailType: 'PartnerEventReceived', Detail: '{}' })]);
    await bus.idle();

    const events = (await (await fetch(`${base}/events`)).json()) as {
      detailType: string;
      eventId?: string;
      matchedRules: string[];
      deliveries: { rule: string; target: string; status: string; attempts: number; error?: string }[];
    }[];
    assert.equal(events.length, 2);
    assert.equal(events[0].detailType, 'PartnerEventReceived', 'newest first');
    assert.deepEqual(events[0].matchedRules, ['to-lambda']);
    assert.equal(events[0].eventId, undefined);

    assert.equal(events[1].eventId, 'evt-1');
    assert.deepEqual(events[1].matchedRules, ['activity-to-analytics', 'checkins']);
    assert.deepEqual(events[1].deliveries, [
      { rule: 'activity-to-analytics', target: 'analytics-service-queue', status: 'delivered', attempts: 1 },
      { rule: 'checkins', target: 'challenge-service-queue', status: 'failed', attempts: 3, error: 'unreachable' },
    ]);

    const limited = (await (await fetch(`${base}/events?limit=1`)).json()) as unknown[];
    assert.equal(limited.length, 1);
  });

  it('keeps only the most recent 200 events', async () => {
    for (let i = 0; i < HISTORY_SIZE + 5; i++) {
      bus.publish([entry({ Detail: JSON.stringify({ eventId: `evt-${i}` }) })]);
    }
    await bus.idle();
    const recent = bus.recent(1000);
    assert.equal(recent.length, HISTORY_SIZE);
    assert.equal(recent[0].eventId, `evt-${HISTORY_SIZE + 4}`);
  });
});

describe('buildEnvelope', () => {
  const context = { busName: 'test-bus', accountId: '123456789012', region: 'eu-west-1', now: new Date('2026-11-27T12:00:00.789Z') };

  it('builds the EventBridge envelope with second-precision time', () => {
    const result = buildEnvelope(
      { Source: 'habitloop.user', DetailType: 'UserRegistered', Detail: '{"eventId":"e"}', Resources: ['arn:x', 7], Time: 1_795_000_000.123 },
      context,
    );
    assert.ok('envelope' in result);
    const { envelope } = result;
    assert.match(envelope.id, /^[0-9a-f-]{36}$/);
    assert.equal(envelope.version, '0');
    assert.equal(envelope.account, '123456789012');
    assert.equal(envelope.region, 'eu-west-1');
    assert.equal(envelope.source, 'habitloop.user');
    assert.equal(envelope['detail-type'], 'UserRegistered');
    assert.equal(envelope.time, '2026-11-18T11:06:40Z');
    assert.deepEqual(envelope.resources, ['arn:x']);
    assert.deepEqual(envelope.detail, { eventId: 'e' });
  });

  it('accepts ISO times, defaults to now, and treats a missing Detail as an empty object', () => {
    const iso = buildEnvelope({ Source: 's', DetailType: 't', Time: '2026-01-02T03:04:05.678Z' }, context);
    assert.ok('envelope' in iso);
    assert.equal(iso.envelope.time, '2026-01-02T03:04:05Z');
    assert.deepEqual(iso.envelope.detail, {});

    const now = buildEnvelope({ Source: 's', DetailType: 't' }, context);
    assert.ok('envelope' in now);
    assert.equal(now.envelope.time, '2026-11-27T12:00:00Z');
  });

  it('accepts an event bus ARN for the configured bus and rejects an invalid Time', () => {
    const arn = buildEnvelope({ Source: 's', DetailType: 't', EventBusName: 'arn:aws:events:eu-west-1:123456789012:event-bus/test-bus' }, context);
    assert.ok('envelope' in arn);
    const badTime = buildEnvelope({ Source: 's', DetailType: 't', Time: 'yesterday' }, context);
    assert.ok('error' in badTime);
    assert.equal(badTime.error.ErrorCode, 'InvalidArgument');
  });
});
