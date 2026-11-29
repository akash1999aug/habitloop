import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SqsConsumer } from '@habitloop/common';
import { DetailTypes, EventSources, newEvent, type EventBridgeEnvelope, type PartnerEventNormalizedData, type PartnerEventRejectedData } from '@habitloop/contracts';
import { OutcomeConsumer } from '../events/outcome-consumer.js';
import { buildNormalizedSummary, toLatin1Safe } from '../events/summary.js';
import { FakeTenantDb } from './fakes.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const RAW_EVENT = '55555555-5555-4555-8555-555555555555';

// everything Latin-1 can represent: U+0000 .. U+00FF
const outsideLatin1 = (text: string): boolean => [...text].some((ch) => ch.codePointAt(0)! > 0xff);

test('toLatin1Safe maps the summary symbols to ASCII', () => {
  assert.equal(toLatin1Safe('steps 10432 ≥ 8000 ✓ (mapped)'), 'steps 10432 >= 8000 ok (mapped)');
  assert.equal(toLatin1Safe('a ≤ b …'), 'a <= b ...');
});

test('toLatin1Safe keeps Latin-1 letters and replaces every other character with ?', () => {
  assert.equal(toLatin1Safe('café déjà vu'), 'café déjà vu');
  assert.equal(toLatin1Safe('デバイス ok'), '???? ok');
  assert.equal(outsideLatin1(toLatin1Safe('mix ≥ ✓ 日本語 😀')), false);
});

function envelope<T>(detailType: string, data: T): EventBridgeEnvelope<T> {
  const e = newEvent({ source: EventSources.PROCESSOR, detailType: detailType as never, tenantId: TENANT, producer: 'partner-event-processor', data });
  return { version: '0', id: 'env', 'detail-type': detailType, source: e.source, account: '0', time: new Date().toISOString(), region: 'us-east-1', resources: [], detail: e.detail };
}

/** A database whose server encoding is not UTF-8: it refuses text outside Latin-1 and rolls the transaction back. */
function latin1Database() {
  const processed = new Set<string>();
  const stored: Array<{ summary: string; reasons: string | null }> = [];
  const db = new FakeTenantDb((sql, params) => {
    if (sql.includes('INSERT INTO processed_events')) {
      processed.add(String(params[0]));
      return [{ event_id: params[0] }];
    }
    if (sql.includes('UPDATE partner_events')) {
      const summary = String(params[2]);
      const reasons = params[3] === null ? null : String(params[3]);
      if (outsideLatin1(summary) || (reasons !== null && outsideLatin1(JSON.parse(reasons).join('')))) {
        // the failed statement aborts the transaction: the processed marker is rolled back too
        processed.clear();
        throw Object.assign(new Error('character with byte sequence 0xe2 0x89 0xa5 in encoding "UTF8" has no equivalent in encoding "WIN1252"'), {
          driverError: { code: '22P05' },
        });
      }
      stored.push({ summary, reasons });
      return [[{ id: RAW_EVENT }], 1];
    }
    return [];
  });
  const sqs = { on: () => undefined } as unknown as SqsConsumer;
  return { db, stored, processed, consumer: new OutcomeConsumer(sqs, db.asTenantDb()) };
}

test('a non-UTF-8 database (22P05) gets a Latin-1-safe summary instead of a poison message', async () => {
  const { consumer, db, stored } = latin1Database();
  const data: PartnerEventNormalizedData = {
    rawEventId: RAW_EVENT,
    connectionId: '33333333-3333-4333-8333-333333333333',
    provider: 'fitpulse',
    externalEventId: 'evt-1',
    userId: '22222222-2222-4222-8222-222222222222',
    timezone: 'Asia/Kolkata',
    metrics: [{ metric: 'steps', value: 10432, unit: 'count', occurredAt: '2026-11-29T07:00:00.000Z', localDate: '2026-11-29', localMinute: 750, dow: 0, activityId: 'a', threshold: 8000, meetsTarget: true }],
    normalizedAt: '2026-11-29T07:00:05.000Z',
    processorVersion: '1.0.0',
  };
  assert.ok(outsideLatin1(buildNormalizedSummary(data.metrics)), 'precondition: the spec summary uses ≥ and ✓');

  await consumer.onNormalized(envelope(DetailTypes.PartnerEventNormalized, data));

  assert.deepEqual(stored, [{ summary: 'steps 10432 >= 8000 ok (mapped)', reasons: null }]);
  assert.equal(db.statements('UPDATE partner_events').length, 2, 'first attempt failed, retry succeeded');
  assert.equal(db.statements('INSERT INTO processed_events').length, 2, 'the retry re-marks the event inside its own transaction');
});

test('REJECTED reasons outside Latin-1 are retried the same way', async () => {
  const { consumer, stored } = latin1Database();
  const data: PartnerEventRejectedData = {
    rawEventId: RAW_EVENT,
    connectionId: '33333333-3333-4333-8333-333333333333',
    provider: 'zenmind',
    externalEventId: 'evt-2',
    userId: '22222222-2222-4222-8222-222222222222',
    reasons: ['minutes ≥ 600 ✗ out of range'],
    rejectedAt: '2026-11-29T07:00:05.000Z',
    processorVersion: '1.0.0',
  };
  await consumer.onRejected(envelope(DetailTypes.PartnerEventRejected, data));
  assert.equal(stored.length, 1);
  assert.equal(stored[0]!.summary, 'rejected: minutes >= 600 ? out of range');
  assert.deepEqual(JSON.parse(stored[0]!.reasons!), ['minutes >= 600 ? out of range']);
});

test('other database errors are NOT swallowed (the message stays on the queue for retry / DLQ)', async () => {
  const db = new FakeTenantDb((sql) => {
    if (sql.includes('INSERT INTO processed_events')) return [{ event_id: 'x' }];
    throw Object.assign(new Error('connection terminated'), { code: '57P01' });
  });
  const consumer = new OutcomeConsumer({ on: () => undefined } as unknown as SqsConsumer, db.asTenantDb());
  const data = { rawEventId: RAW_EVENT, connectionId: 'c', provider: 'fitpulse', externalEventId: 'e', userId: 'u', reasons: ['x'], rejectedAt: new Date().toISOString(), processorVersion: '1' };
  await assert.rejects(consumer.onRejected(envelope(DetailTypes.PartnerEventRejected, data)), /connection terminated/);
  assert.equal(db.statements('UPDATE partner_events').length, 1, 'no retry for unrelated errors');
});
