import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha256Hex } from '@habitloop/common';
import { buildProviderPayload, PARTNER_PROVIDERS, type NormalizedMetric } from '@habitloop/contracts';
import { buildNormalizedSummary, buildRejectedSummary, MAX_SUMMARY_LENGTH } from '../events/summary.js';
import { extractExternalEventId } from '../webhooks/external-event-id.js';

// ---- external event id -----------------------------------------------------------------

test('external event id is read from the provider-specific field', () => {
  const raw = Buffer.from('{}');
  assert.equal(extractExternalEventId('fitpulse', { id: 'fp-1' }, raw), 'fp-1');
  assert.equal(extractExternalEventId('stridesync', { eventId: 'ss-1' }, raw), 'ss-1');
  assert.equal(extractExternalEventId('zenmind', { uuid: 'zm-1' }, raw), 'zm-1');
  assert.equal(extractExternalEventId('aquatrack', { event_id: 'aq-1' }, raw), 'aq-1');
});

test('every provider payload built by the contracts yields the event id that was put in', () => {
  for (const p of PARTNER_PROVIDERS) {
    const metric = p.metrics[0]!;
    const payload = buildProviderPayload(p.id, { metric: metric.key, value: 5, occurredAt: new Date(), eventId: `evt-${p.id}` });
    assert.equal(extractExternalEventId(p.id, payload, Buffer.from(JSON.stringify(payload))), `evt-${p.id}`);
  }
});

test('falls back to the SHA-256 of the raw body when the id is missing, empty, too long or of the wrong type', () => {
  const raw = Buffer.from('{"some":"body"}');
  const expected = sha256Hex(raw);
  assert.equal(extractExternalEventId('fitpulse', {}, raw), expected);
  assert.equal(extractExternalEventId('fitpulse', { id: '   ' }, raw), expected);
  assert.equal(extractExternalEventId('fitpulse', { id: 'x'.repeat(121) }, raw), expected);
  assert.equal(extractExternalEventId('fitpulse', { id: { nested: true } }, raw), expected);
  assert.equal(extractExternalEventId('fitpulse', { id: null }, raw), expected);
  assert.equal(extractExternalEventId('unknown-provider', { id: 'x' }, raw), expected);
});

test('numeric ids are accepted and a 120 char id is the maximum', () => {
  const raw = Buffer.from('{}');
  assert.equal(extractExternalEventId('aquatrack', { event_id: 42 }, raw), '42');
  assert.equal(extractExternalEventId('aquatrack', { event_id: 'y'.repeat(120) }, raw), 'y'.repeat(120));
});

// ---- summaries -------------------------------------------------------------------------

function metric(over: Partial<NormalizedMetric>): NormalizedMetric {
  return { metric: 'steps', value: 10432, unit: 'count', occurredAt: '2026-11-29T07:00:00.000Z', localDate: '2026-11-29', localMinute: 750, dow: 0, meetsTarget: null, ...over };
}

test('summary: mapped metric that met its target', () => {
  const s = buildNormalizedSummary([metric({ activityId: 'a1', threshold: 8000, meetsTarget: true })]);
  assert.equal(s, 'steps 10432 ≥ 8000 ✓ (mapped)');
});

test('summary: mapped metric below its threshold', () => {
  const s = buildNormalizedSummary([metric({ value: 5000, activityId: 'a1', threshold: 8000, meetsTarget: false })]);
  assert.equal(s, 'steps 5000 < 8000');
});

test('summary: unmapped metric', () => {
  assert.equal(buildNormalizedSummary([metric({})]), 'steps 10432 (not mapped)');
});

test('summary: several metrics are joined and numbers are tidied', () => {
  const s = buildNormalizedSummary([
    metric({ metric: 'run_distance_km', value: 5.125, activityId: 'a1', threshold: 3, meetsTarget: true }),
    metric({ metric: 'run_duration_min', value: 30.5, activityId: 'a2', threshold: 20.0, meetsTarget: true }),
    metric({ metric: 'sleep_hours', value: 0.1 + 0.2 }),
  ]);
  assert.equal(s, 'run_distance_km 5.13 ≥ 3 ✓ (mapped); run_duration_min 30.5 ≥ 20 ✓ (mapped); sleep_hours 0.3 (not mapped)');
});

test('summary: degenerate inputs', () => {
  assert.equal(buildNormalizedSummary([]), 'no metrics extracted');
  assert.equal(buildNormalizedSummary([metric({ activityId: 'a1', meetsTarget: true })]), 'steps 10432 ✓ (mapped)');
});

test('summary never exceeds the varchar(280) column', () => {
  const many = Array.from({ length: 40 }, (_, i) => metric({ metric: `metric_number_${i}`, activityId: 'a', threshold: 1, meetsTarget: true }));
  const s = buildNormalizedSummary(many);
  assert.equal(s.length, MAX_SUMMARY_LENGTH);
  assert.ok(s.endsWith('…'));
  assert.ok(buildRejectedSummary(['x'.repeat(500)]).length <= MAX_SUMMARY_LENGTH);
});

test('rejected summary lists the reasons', () => {
  assert.equal(buildRejectedSummary(['value out of range', 'unit mismatch']), 'rejected: value out of range; unit mismatch');
  assert.equal(buildRejectedSummary([]), 'rejected');
});
