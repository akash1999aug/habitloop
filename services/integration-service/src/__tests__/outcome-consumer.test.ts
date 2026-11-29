import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SqsConsumer } from '@habitloop/common';
import {
  DetailTypes,
  EventSources,
  newEvent,
  type EventBridgeEnvelope,
  type NormalizedMetric,
  type PartnerEventNormalizedData,
  type PartnerEventRejectedData,
} from '@habitloop/contracts';
import { OutcomeConsumer } from '../events/outcome-consumer.js';
import { FakeTenantDb } from './fakes.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const CONNECTION = '33333333-3333-4333-8333-333333333333';
const RAW_EVENT = '55555555-5555-4555-8555-555555555555';

function envelope<T>(detailType: string, data: T, eventId?: string): EventBridgeEnvelope<T> {
  const e = newEvent({ source: EventSources.PROCESSOR, detailType: detailType as never, tenantId: TENANT, userId: USER, producer: 'partner-event-processor', data, eventId });
  return { version: '0', id: 'env-1', 'detail-type': detailType, source: e.source, account: '0', time: new Date().toISOString(), region: 'us-east-1', resources: [], detail: e.detail };
}

const metric = (over: Partial<NormalizedMetric> = {}): NormalizedMetric => ({
  metric: 'steps',
  value: 10432,
  unit: 'count',
  occurredAt: '2026-11-29T07:00:00.000Z',
  localDate: '2026-11-29',
  localMinute: 750,
  dow: 0,
  activityId: '44444444-4444-4444-8444-444444444444',
  threshold: 8000,
  meetsTarget: true,
  ...over,
});

const normalized = (over: Partial<PartnerEventNormalizedData> = {}): PartnerEventNormalizedData => ({
  rawEventId: RAW_EVENT,
  connectionId: CONNECTION,
  provider: 'fitpulse',
  externalEventId: 'evt-1',
  userId: USER,
  timezone: 'Asia/Kolkata',
  metrics: [metric()],
  normalizedAt: '2026-11-29T07:00:05.000Z',
  processorVersion: '1.0.0',
  ...over,
});

const rejected = (over: Partial<PartnerEventRejectedData> = {}): PartnerEventRejectedData => ({
  rawEventId: RAW_EVENT,
  connectionId: CONNECTION,
  provider: 'fitpulse',
  externalEventId: 'evt-1',
  userId: USER,
  reasons: ['value 250000 exceeds 100000'],
  rejectedAt: '2026-11-29T07:00:05.000Z',
  processorVersion: '1.0.0',
  ...over,
});

interface Options {
  /** event ids already present in processed_events */
  processed?: Set<string>;
  /** does a RECEIVED partner event with RAW_EVENT exist? */
  receivedEventExists?: boolean;
}

function setup(opts: Options = {}) {
  const processed = opts.processed ?? new Set<string>();
  const db = new FakeTenantDb((sql, params) => {
    if (sql.includes('INSERT INTO processed_events')) {
      const id = String(params[0]);
      if (processed.has(id)) return [];
      processed.add(id);
      return [{ event_id: id }];
    }
    if (sql.includes('UPDATE partner_events')) {
      const hit = (opts.receivedEventExists ?? true) && params[0] === RAW_EVENT;
      return [hit ? [{ id: RAW_EVENT }] : [], hit ? 1 : 0];
    }
    return [];
  });
  const handlers = new Map<string, unknown>();
  const sqs = { on: (type: string, h: unknown) => handlers.set(type, h) } as unknown as SqsConsumer;
  const consumer = new OutcomeConsumer(sqs, db.asTenantDb());
  return { db, consumer, handlers, processed };
}

test('registers handlers for PartnerEventNormalized and PartnerEventRejected', () => {
  const { consumer, handlers } = setup();
  consumer.onModuleInit();
  assert.deepEqual([...handlers.keys()].sort(), ['PartnerEventNormalized', 'PartnerEventRejected']);
});

test('PartnerEventNormalized -> NORMALIZED with summary and processed_at, inside the event tenant', async () => {
  const { consumer, db } = setup();
  await consumer.onNormalized(envelope(DetailTypes.PartnerEventNormalized, normalized()));

  assert.deepEqual(db.tenantsSeen, [TENANT]);
  const update = db.statements('UPDATE partner_events')[0]!;
  assert.match(update.sql, /WHERE id = \$1 AND status = 'RECEIVED'/);
  const [id, status, summary, reasons, processedAt] = update.params;
  assert.equal(id, RAW_EVENT);
  assert.equal(status, 'NORMALIZED');
  assert.equal(summary, 'steps 10432 ≥ 8000 ✓ (mapped)');
  assert.equal(reasons, null);
  assert.equal((processedAt as Date).toISOString(), '2026-11-29T07:00:05.000Z');
});

test('summary reflects unmapped metrics and unmet thresholds', async () => {
  const unmapped = setup();
  await unmapped.consumer.onNormalized(envelope(DetailTypes.PartnerEventNormalized, normalized({ metrics: [metric({ activityId: undefined, threshold: undefined, meetsTarget: null })] })));
  assert.equal(unmapped.db.statements('UPDATE partner_events')[0]!.params[2], 'steps 10432 (not mapped)');

  const below = setup();
  await below.consumer.onNormalized(envelope(DetailTypes.PartnerEventNormalized, normalized({ metrics: [metric({ value: 5000, meetsTarget: false })] })));
  assert.equal(below.db.statements('UPDATE partner_events')[0]!.params[2], 'steps 5000 < 8000');
});

test('PartnerEventRejected -> REJECTED with reasons (json) and a summary', async () => {
  const { consumer, db } = setup();
  await consumer.onRejected(envelope(DetailTypes.PartnerEventRejected, rejected({ reasons: ['bad unit', 'too old'] })));
  const [id, status, summary, reasons] = db.statements('UPDATE partner_events')[0]!.params;
  assert.equal(id, RAW_EVENT);
  assert.equal(status, 'REJECTED');
  assert.equal(summary, 'rejected: bad unit; too old');
  assert.deepEqual(JSON.parse(reasons as string), ['bad unit', 'too old']);
});

test('redelivery of the same event id is idempotent (second delivery does not touch partner_events)', async () => {
  const { consumer, db } = setup();
  const env = envelope(DetailTypes.PartnerEventNormalized, normalized(), '66666666-6666-4666-8666-666666666666');
  await consumer.onNormalized(env);
  await consumer.onNormalized(env);
  assert.equal(db.statements('INSERT INTO processed_events').length, 2);
  assert.equal(db.statements('INSERT INTO processed_events')[0]!.params[1], 'integration-service');
  assert.equal(db.statements('UPDATE partner_events').length, 1);
});

test('an unknown rawEventId (or an already final event) is ignored gracefully - no throw, so the message is acknowledged', async () => {
  const { consumer, db } = setup({ receivedEventExists: false });
  await assert.doesNotReject(consumer.onNormalized(envelope(DetailTypes.PartnerEventNormalized, normalized())));
  await assert.doesNotReject(consumer.onRejected(envelope(DetailTypes.PartnerEventRejected, rejected())));
  assert.equal(db.statements('UPDATE partner_events').length, 2);
});

test('malformed ids are acknowledged without touching the database', async () => {
  const { consumer, db } = setup();
  await assert.doesNotReject(consumer.onNormalized(envelope(DetailTypes.PartnerEventNormalized, normalized({ rawEventId: 'not-a-uuid' }))));
  assert.equal(db.queries.length, 0);
});

test('an invalid processor timestamp falls back to now instead of failing', async () => {
  const { consumer, db } = setup();
  const before = Date.now();
  await consumer.onNormalized(envelope(DetailTypes.PartnerEventNormalized, normalized({ normalizedAt: 'garbage' })));
  const processedAt = db.statements('UPDATE partner_events')[0]!.params[4] as Date;
  assert.ok(processedAt.getTime() >= before);
});
