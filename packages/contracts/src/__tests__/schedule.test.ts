import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeSchedule, isScheduledOn, normalizeSchedule, sameSchedule, validateSchedule } from '../schedule.js';
import { buildProviderPayload, getProviderMetric, PARTNER_PROVIDERS } from '../providers.js';
import { newEvent, stripUndefined, EventSources, DetailTypes } from '../events.js';

const base = { frequency: 'WEEKLY' as const, daysOfWeek: [5, 1, 3, 3], preferredTime: '06:00', timezone: 'Asia/Kolkata' };

test('validateSchedule reports problems', () => {
  assert.deepEqual(validateSchedule(base), []);
  assert.ok(validateSchedule({ ...base, preferredTime: '6am' }).some((e) => e.includes('preferredTime')));
  assert.ok(validateSchedule({ ...base, daysOfWeek: [] }).length > 0);
  assert.ok(validateSchedule({ ...base, timezone: 'Nowhere/City' }).length > 0);
  assert.deepEqual(validateSchedule({ frequency: 'DAILY', daysOfWeek: [], preferredTime: '07:00', timezone: 'UTC' }), []);
});

test('normalizeSchedule sorts, dedupes and promotes 7-day weekly to DAILY', () => {
  assert.deepEqual(normalizeSchedule(base).daysOfWeek, [1, 3, 5]);
  const all = normalizeSchedule({ ...base, daysOfWeek: [0, 1, 2, 3, 4, 5, 6] });
  assert.equal(all.frequency, 'DAILY');
  assert.equal(normalizeSchedule({ ...base, frequency: 'DAILY', daysOfWeek: [] }).daysOfWeek.length, 7);
});

test('isScheduledOn / describeSchedule / sameSchedule', () => {
  const s = normalizeSchedule(base);
  assert.equal(isScheduledOn(s, '2026-11-30'), true); // Monday
  assert.equal(isScheduledOn(s, '2026-11-29'), false); // Sunday
  assert.equal(describeSchedule(s), 'Mon, Wed, Fri at 06:00');
  assert.equal(describeSchedule({ ...s, frequency: 'DAILY' }), 'Daily at 06:00');
  assert.equal(sameSchedule(base, s), true);
  assert.equal(sameSchedule(s, { ...s, preferredTime: '07:30' }), false);
});

test('provider payload builders produce provider-specific formats', () => {
  const at = new Date('2026-11-29T02:00:00Z');
  for (const p of PARTNER_PROVIDERS) {
    for (const m of p.metrics) {
      const payload = buildProviderPayload(p.id, { metric: m.key, value: m.defaultThreshold, occurredAt: at, eventId: 'e1' });
      assert.equal(typeof payload, 'object');
    }
  }
  const run = buildProviderPayload('stridesync', { metric: 'run_distance_km', value: 5, occurredAt: at, eventId: 'r1' });
  assert.equal(run.distanceMeters, 5000);
  assert.equal(run.durationSeconds, 1800);
  const zen = buildProviderPayload('zenmind', { metric: 'meditation_minutes', value: 12, occurredAt: at, eventId: 'z1' });
  assert.equal(zen.finished_at, Math.floor(at.getTime() / 1000));
  assert.equal(getProviderMetric('fitpulse', 'steps')?.defaultThreshold, 8000);
  assert.throws(() => buildProviderPayload('fitpulse', { metric: 'nope', value: 1, occurredAt: at, eventId: 'x' }));
});

test('newEvent builds a detail envelope and stripUndefined removes undefined keys', () => {
  const e = newEvent({
    source: EventSources.ACTIVITY,
    detailType: DetailTypes.ActivityLogged,
    tenantId: 't1',
    userId: 'u1',
    producer: 'test',
    data: { a: 1, b: undefined, nested: { c: undefined, d: 2 } },
  });
  assert.equal(e.detail.eventVersion, 1);
  assert.match(e.detail.eventId, /^[0-9a-f-]{36}$/);
  const clean = stripUndefined(e.detail.data);
  assert.deepEqual(clean, { a: 1, nested: { d: 2 } });
});
