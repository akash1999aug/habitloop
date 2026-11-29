import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ActivitySchedule } from '@habitloop/contracts';
import { buildSchedule, mergeSchedule, OccurrenceRuleError, resolveOccurrence, todayFor } from '../domain/occurrence.js';

const schedule: ActivitySchedule = { frequency: 'DAILY', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], preferredTime: '06:00', timezone: 'Asia/Kolkata' };
// 2026-11-29 09:00 in Kolkata (UTC+05:30)
const now = new Date('2026-11-29T03:30:00Z');

test('DONE without dates is now, in the activity time zone', () => {
  const r = resolveOccurrence({ status: 'DONE' }, schedule, now);
  assert.equal(r.occurredAt.toISOString(), now.toISOString());
  assert.equal(r.localDate, '2026-11-29');
  assert.equal(r.localMinute, 9 * 60);
  assert.equal(r.dow, 0);
});

test('MISSED without dates is today at the preferred time', () => {
  const r = resolveOccurrence({ status: 'MISSED' }, schedule, now);
  assert.equal(r.occurredAt.toISOString(), '2026-11-29T00:30:00.000Z');
  assert.equal(r.localMinute, 360);
});

test('backfill with localDate + time', () => {
  const r = resolveOccurrence({ status: 'DONE', localDate: '2026-11-27', time: '07:30' }, schedule, now);
  assert.equal(r.localDate, '2026-11-27');
  assert.equal(r.occurredAt.toISOString(), '2026-11-27T02:00:00.000Z');
  assert.equal(r.localMinute, 450);
  assert.equal(r.dow, 5);
});

test('backfill without time uses the preferred time; DONE today without time is now', () => {
  assert.equal(resolveOccurrence({ status: 'DONE', localDate: '2026-11-20' }, schedule, now).localMinute, 360);
  assert.equal(resolveOccurrence({ status: 'DONE', localDate: '2026-11-29' }, schedule, now).occurredAt.toISOString(), now.toISOString());
});

test('occurredAt determines the local day (date line aware)', () => {
  const r = resolveOccurrence({ status: 'DONE', occurredAt: '2026-11-28T20:00:00Z' }, schedule, now); // 01:30 on the 29th in Kolkata
  assert.equal(r.localDate, '2026-11-29');
  assert.equal(r.localMinute, 90);
});

test('rule violations', () => {
  assert.throws(() => resolveOccurrence({ status: 'DONE', localDate: '2026-11-30' }, schedule, now), OccurrenceRuleError);
  assert.throws(() => resolveOccurrence({ status: 'DONE', localDate: '2025-01-01' }, schedule, now), /365/);
  assert.throws(() => resolveOccurrence({ status: 'DONE', localDate: '2026-11-29', time: '23:00' }, schedule, now), /future/);
  assert.throws(() => resolveOccurrence({ status: 'DONE', occurredAt: now.toISOString(), localDate: '2026-11-29' }, schedule, now), /either/);
  assert.throws(() => resolveOccurrence({ status: 'DONE', localDate: '2026-02-30' }, schedule, now), /valid/);
  // MISSED later today (scheduled time not reached yet) is allowed
  assert.doesNotThrow(() => resolveOccurrence({ status: 'MISSED', localDate: '2026-11-29', time: '21:00' }, schedule, now));
});

test('buildSchedule normalizes and validates', () => {
  const s = buildSchedule({ frequency: 'WEEKLY', daysOfWeek: [5, 1, 3], preferredTime: '07:00', timezone: 'UTC' });
  assert.deepEqual(s.daysOfWeek, [1, 3, 5]);
  assert.equal('durationMinutes' in s, false);
  assert.throws(() => buildSchedule({ frequency: 'WEEKLY', daysOfWeek: [], preferredTime: '07:00', timezone: 'UTC' }), OccurrenceRuleError);
  assert.equal(buildSchedule({ frequency: 'DAILY', daysOfWeek: [], preferredTime: '07:00', timezone: 'UTC' }).daysOfWeek.length, 7);
});

test('mergeSchedule applies partial updates', () => {
  const moved = mergeSchedule(schedule, { preferredTime: '07:30' });
  assert.equal(moved.preferredTime, '07:30');
  assert.equal(moved.frequency, 'DAILY');
  const weekly = mergeSchedule(schedule, { frequency: 'WEEKLY', daysOfWeek: [1, 2, 4] });
  assert.equal(weekly.frequency, 'WEEKLY');
  assert.deepEqual(weekly.daysOfWeek, [1, 2, 4]);
  const backToDaily = mergeSchedule(weekly, { frequency: 'DAILY' });
  assert.equal(backToDaily.daysOfWeek.length, 7);
  assert.throws(() => mergeSchedule(schedule, { preferredTime: '25:00' }), OccurrenceRuleError);
});

test('todayFor reports scheduled flag and status', () => {
  const weekly: ActivitySchedule = { ...schedule, frequency: 'WEEKLY', daysOfWeek: [1, 3, 5] };
  const t = todayFor(weekly, undefined, now); // Sunday
  assert.deepEqual(t, { localDate: '2026-11-29', scheduled: false, status: null, logId: null });
  const d = todayFor(schedule, { id: 'l1', status: 'DONE' }, now);
  assert.equal(d.scheduled, true);
  assert.equal(d.status, 'DONE');
  assert.equal(d.logId, 'l1');
});
