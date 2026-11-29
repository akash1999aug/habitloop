import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { DetailTypes, EventSources } from '@habitloop/contracts';
import { MalformedEnvelopeError, PRODUCER, deterministicEventId, processPartnerEvent, type ProcessorDeps } from '../processor.js';
import { ACTIVITY_ID, CONNECTION_ID, NOW, TENANT_ID, USER_ID, fitpulsePayload, receivedEnvelope } from './fixtures.js';

const deps: ProcessorDeps = { now: () => NOW, processorVersion: '9.9.9' };

const UUID_V5_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('processPartnerEvent', () => {
  it('builds a PartnerEventNormalized event carrying the incoming identity', () => {
    const outcome = processPartnerEvent(receivedEnvelope({ correlationId: 'req-42', timezone: 'Europe/Berlin' }), deps);
    assert.equal(outcome.status, 'normalized');
    const { event } = outcome;
    assert.equal(event.source, EventSources.PROCESSOR);
    assert.equal(event.detailType, DetailTypes.PartnerEventNormalized);
    assert.equal(event.detail.producer, PRODUCER);
    assert.equal(event.detail.tenantId, TENANT_ID);
    assert.equal(event.detail.userId, USER_ID);
    assert.equal(event.detail.correlationId, 'req-42');
    assert.equal(event.detail.occurredAt, NOW.toISOString());
    assert.equal(event.detail.eventVersion, 1);
    assert.match(event.detail.eventId, UUID_V5_SHAPE);

    const data = outcome.event.detail.data;
    assert.equal(data.rawEventId, '55555555-5555-4555-8555-555555555555');
    assert.equal(data.connectionId, CONNECTION_ID);
    assert.equal(data.provider, 'fitpulse');
    assert.equal(data.externalEventId, 'fp-evt-1');
    assert.equal(data.userId, USER_ID);
    assert.equal(data.timezone, 'Europe/Berlin');
    assert.equal(data.normalizedAt, NOW.toISOString());
    assert.equal(data.processorVersion, '9.9.9');
    assert.equal(data.metrics.length, 1);
    assert.equal(data.metrics[0].activityId, ACTIVITY_ID);
    assert.equal(data.metrics[0].meetsTarget, true);
  });

  it('builds a PartnerEventRejected event with all reasons for an invalid payload', () => {
    const outcome = processPartnerEvent(
      receivedEnvelope({ payload: fitpulsePayload({ kind: 'nope', value: -1 }) }),
      deps,
    );
    assert.equal(outcome.status, 'rejected');
    assert.equal(outcome.event.detailType, DetailTypes.PartnerEventRejected);
    assert.equal(outcome.event.source, EventSources.PROCESSOR);
    assert.equal(outcome.event.detail.tenantId, TENANT_ID);
    assert.equal(outcome.event.detail.userId, USER_ID);
    assert.equal('correlationId' in outcome.event.detail, false);
    const data = outcome.event.detail.data;
    assert.equal(data.reasons.length, 2);
    assert.equal(data.rejectedAt, NOW.toISOString());
    assert.equal(data.processorVersion, '9.9.9');
    assert.equal(data.rawEventId, '55555555-5555-4555-8555-555555555555');
    assert.equal(data.connectionId, CONNECTION_ID);
  });

  it('rejects unknown providers instead of failing', () => {
    const outcome = processPartnerEvent(receivedEnvelope({ provider: 'garmin' }), deps);
    assert.equal(outcome.status, 'rejected');
    assert.deepEqual(outcome.event.detail.data.reasons, ['unknown provider "garmin"']);
  });

  it('treats a missing or invalid context time zone as UTC and ignores malformed mappings', () => {
    const envelope = receivedEnvelope();
    const { context } = envelope.detail.data;
    Object.assign(context, { timezone: 'Nowhere/Land', mappings: [{ metric: 'steps' }, 'junk', { metric: 'steps', activityId: ACTIVITY_ID, threshold: 'many' }] });
    const outcome = processPartnerEvent(envelope, deps);
    assert.equal(outcome.status, 'normalized');
    if (outcome.status !== 'normalized') return;
    assert.equal(outcome.event.detail.data.timezone, 'UTC');
    assert.equal(outcome.event.detail.data.metrics[0].threshold, 8000);
    assert.equal(outcome.event.detail.data.metrics[0].activityId, ACTIVITY_ID);

    Object.assign(context, { timezone: undefined, mappings: undefined });
    const unmapped = processPartnerEvent(envelope, deps);
    assert.equal(unmapped.status, 'normalized');
    if (unmapped.status !== 'normalized') return;
    assert.equal(unmapped.event.detail.data.timezone, 'UTC');
    assert.equal(unmapped.event.detail.data.metrics[0].meetsTarget, null);
  });

  it('falls back to context.userId when the detail has none', () => {
    const envelope = receivedEnvelope();
    delete envelope.detail.userId;
    const outcome = processPartnerEvent(envelope, deps);
    assert.equal(outcome.event.detail.userId, USER_ID);
  });

  it('throws MalformedEnvelopeError listing every missing identifier', () => {
    const envelope = receivedEnvelope();
    Object.assign(envelope.detail.data, { rawEventId: undefined, connectionId: '' });
    assert.throws(
      () => processPartnerEvent(envelope, deps),
      (err: unknown) =>
        err instanceof MalformedEnvelopeError &&
        err.message.includes('detail.data.rawEventId') &&
        err.message.includes('detail.data.connectionId'),
    );
    assert.throws(() => processPartnerEvent({ ...envelope, detail: undefined as never }, deps), MalformedEnvelopeError);
  });
});

describe('deterministicEventId', () => {
  it('is stable for the same detail type and raw event id', () => {
    const a = deterministicEventId(DetailTypes.PartnerEventNormalized, 'raw-1');
    const b = deterministicEventId(DetailTypes.PartnerEventNormalized, 'raw-1');
    assert.equal(a, b);
    assert.match(a, UUID_V5_SHAPE);
  });

  it('differs per detail type and per raw event id', () => {
    const normalized = deterministicEventId(DetailTypes.PartnerEventNormalized, 'raw-1');
    assert.notEqual(normalized, deterministicEventId(DetailTypes.PartnerEventRejected, 'raw-1'));
    assert.notEqual(normalized, deterministicEventId(DetailTypes.PartnerEventNormalized, 'raw-2'));
  });

  it('is identical across reprocessing of the same envelope (retry safety)', () => {
    const first = processPartnerEvent(receivedEnvelope(), deps);
    const retry = processPartnerEvent(receivedEnvelope(), { ...deps, now: () => new Date(NOW.getTime() + 60_000) });
    assert.equal(first.event.detail.eventId, retry.event.detail.eventId);
  });

  it('matches the documented derivation (SHA-256 of "<detailType>:<rawEventId>" as a v5-style UUID)', () => {
    assert.equal(
      deterministicEventId(DetailTypes.PartnerEventNormalized, 'raw-1'),
      expectedId('PartnerEventNormalized:raw-1'),
    );
  });
});

/** Independent re-derivation using bit arithmetic on a Buffer rather than string slicing. */
function expectedId(input: string): string {
  const digest = createHash('sha256').update(input).digest().subarray(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
