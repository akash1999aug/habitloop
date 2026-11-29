import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Frequency, type ActivitySchedule } from '@habitloop/contracts';
import { mergeActivityMeta, type IncomingMeta } from '../aggregation/meta.js';
import { deriveEventId } from '../events/ids.js';
import { buildUpdate, isConditionalCheckFailed } from '../store/expressions.js';
import type { ActivityStatsItem } from '../store/items.js';
import {
  activityDayKey,
  activityDayPk,
  activityStatsKey,
  challengeMetaKey,
  cohortMemberKey,
  cohortPk,
  participantKey,
  processedEventKey,
  summaryKey,
  userDayAttribute,
  userDayKey,
  userPk,
} from '../store/keys.js';
import { UUID_RE } from '@habitloop/common';

const T = '11111111-1111-4111-8111-111111111111';
const U = '22222222-2222-4222-8222-222222222222';
const A = '33333333-3333-4333-8333-333333333333';
const C = '44444444-4444-4444-8444-444444444444';

describe('key design', () => {
  test('keys follow the documented layout', () => {
    assert.equal(userPk(T, U), `T#${T}#U#${U}`);
    assert.deepEqual(activityStatsKey(T, U, A), { PK: `T#${T}#U#${U}`, SK: `A#${A}` });
    assert.deepEqual(activityDayKey(T, U, A, '2026-11-28'), { PK: `T#${T}#U#${U}#A#${A}`, SK: 'D#2026-11-28' });
    assert.deepEqual(userDayKey(T, U, '2026-11-28'), { PK: `T#${T}#U#${U}`, SK: 'DAY#2026-11-28' });
    assert.deepEqual(summaryKey(T, U), { PK: `T#${T}#U#${U}`, SK: 'SUMMARY' });
    assert.deepEqual(cohortMemberKey(T, '2026-W48', U), { PK: `T#${T}#COHORTS`, SK: `W#2026-W48#U#${U}` });
    assert.deepEqual(challengeMetaKey(T, C), { PK: `T#${T}#C#${C}`, SK: 'META' });
    assert.deepEqual(participantKey(T, C, U), { PK: `T#${T}#C#${C}`, SK: `P#${U}` });
    assert.deepEqual(processedEventKey('analytics-service', A), { PK: `EVT#analytics-service#${A}`, SK: 'EVT' });
    assert.equal(userDayAttribute(A), `A_${A}`);
    assert.equal(cohortPk(T), `T#${T}#COHORTS`);
    assert.equal(activityDayPk(T, U, A), `T#${T}#U#${U}#A#${A}`);
  });

  test('different tenants never share a partition', () => {
    const other = '99999999-9999-4999-8999-999999999999';
    assert.notEqual(userPk(T, U), userPk(other, U));
    assert.notEqual(activityDayPk(T, U, A), activityDayPk(other, U, A));
    assert.notEqual(cohortPk(T), cohortPk(other));
    assert.ok(userPk(T, U).startsWith(`T#${T}#`));
  });

  test('ids that could forge another key are rejected', () => {
    assert.throws(() => userPk(T, `${U}#A#${A}`), RangeError);
    assert.throws(() => userPk(`${T}#U#x`, U), RangeError);
    assert.throws(() => userPk('', U), RangeError);
    assert.throws(() => activityStatsKey(T, U, 'a/b'), RangeError);
    assert.throws(() => userPk('x'.repeat(200), U), RangeError);
    assert.throws(() => userDayAttribute('a b'), RangeError);
  });

  test('dates and weeks are validated', () => {
    assert.throws(() => userDayKey(T, U, '2026-13-40'), RangeError);
    assert.throws(() => activityDayKey(T, U, A, 'yesterday'), RangeError);
    assert.throws(() => cohortMemberKey(T, '2026-48', U), RangeError);
  });

  test('day SKs sort chronologically (zero padded ISO dates)', () => {
    const sks = ['2026-12-01', '2026-02-10', '2025-12-31', '2026-11-09'].map((d) => userDayKey(T, U, d).SK).sort();
    assert.deepEqual(sks, ['DAY#2025-12-31', 'DAY#2026-02-10', 'DAY#2026-11-09', 'DAY#2026-12-01']);
  });
});

describe('buildUpdate', () => {
  test('builds SET / ADD / REMOVE with placeholders for every name', () => {
    const u = buildUpdate({ set: { status: 'DONE', timezone: 'UTC' }, add: { version: 1 }, remove: ['leftAt'] });
    assert.equal(u.UpdateExpression, 'SET #n0 = :v0, #n1 = :v1 ADD #n2 :v2 REMOVE #n3');
    assert.deepEqual(u.ExpressionAttributeNames, { '#n0': 'status', '#n1': 'timezone', '#n2': 'version', '#n3': 'leftAt' });
    assert.deepEqual(u.ExpressionAttributeValues, { ':v0': 'DONE', ':v1': 'UTC', ':v2': 1 });
  });

  test('skips undefined values and supports if_not_exists', () => {
    const u = buildUpdate({ set: { a: 1, b: undefined }, setIfAbsent: { tz: 'UTC', skipped: undefined } });
    assert.equal(u.UpdateExpression, 'SET #n0 = :v0, #n1 = if_not_exists(#n1, :v1)');
    assert.deepEqual(u.ExpressionAttributeNames, { '#n0': 'a', '#n1': 'tz' });
    assert.deepEqual(u.ExpressionAttributeValues, { ':v0': 1, ':v1': 'UTC' });
  });

  test('a REMOVE-only update has no values', () => {
    const u = buildUpdate({ remove: ['x'] });
    assert.equal(u.UpdateExpression, 'REMOVE #n0');
    assert.equal(u.ExpressionAttributeValues, undefined);
  });

  test('an empty spec is an error', () => {
    assert.throws(() => buildUpdate({ set: { only: undefined } }));
  });

  test('isConditionalCheckFailed recognises the DynamoDB error by name', () => {
    assert.equal(isConditionalCheckFailed(Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' })), true);
    assert.equal(isConditionalCheckFailed(new Error('x')), false);
    assert.equal(isConditionalCheckFailed(undefined), false);
  });
});

describe('mergeActivityMeta (late events never regress newer metadata)', () => {
  const dailySchedule: ActivitySchedule = { frequency: Frequency.DAILY, daysOfWeek: [0, 1, 2, 3, 4, 5, 6], preferredTime: '07:00', timezone: 'UTC' };
  const weeklySchedule: ActivitySchedule = { frequency: Frequency.WEEKLY, daysOfWeek: [1], preferredTime: '09:00', timezone: 'UTC' };

  const existing = (over: Partial<ActivityStatsItem> = {}): ActivityStatsItem =>
    ({
      ...activityStatsKey(T, U, A),
      entity: 'ACTIVITY_STATS',
      tenantId: T,
      userId: U,
      activityId: A,
      name: 'Run',
      category: 'FITNESS',
      status: 'PAUSED',
      schedule: dailySchedule,
      metaAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-11-20T10:00:00.000Z',
      ...over,
    }) as ActivityStatsItem;

  const incoming = (over: Partial<IncomingMeta> = {}): IncomingMeta => ({ name: 'Run v2', category: 'HEALTH', schedule: weeklySchedule, ...over });

  test('nothing stored and nothing incoming -> undefined', () => {
    assert.equal(mergeActivityMeta(undefined, undefined, '2026-11-21T00:00:00.000Z'), undefined);
  });

  test('stored only -> unchanged', () => {
    const m = mergeActivityMeta(existing(), undefined, '2026-11-21T00:00:00.000Z');
    assert.equal(m?.meta.name, 'Run');
    assert.equal(m?.metaAt, '2026-11-20T10:00:00.000Z');
  });

  test('a newer event replaces the metadata; the lifecycle status is kept when the event has none', () => {
    const m = mergeActivityMeta(existing(), incoming(), '2026-11-21T00:00:00.000Z');
    assert.equal(m?.meta.name, 'Run v2');
    assert.equal(m?.meta.category, 'HEALTH');
    assert.equal(m?.meta.schedule, weeklySchedule);
    assert.equal(m?.meta.status, 'PAUSED');
    assert.equal(m?.metaAt, '2026-11-21T00:00:00.000Z');
  });

  test('an explicit status in the event wins', () => {
    assert.equal(mergeActivityMeta(existing(), incoming({ status: 'ARCHIVED' }), '2026-11-21T00:00:00.000Z')?.meta.status, 'ARCHIVED');
  });

  test('an OLDER event is ignored', () => {
    const m = mergeActivityMeta(existing(), incoming(), '2026-11-19T00:00:00.000Z');
    assert.equal(m?.meta.name, 'Run');
    assert.equal(m?.meta.schedule, dailySchedule);
    assert.equal(m?.metaAt, '2026-11-20T10:00:00.000Z');
  });

  test('an event with the same instant is applied (idempotent redelivery)', () => {
    assert.equal(mergeActivityMeta(existing(), incoming(), '2026-11-20T10:00:00.000Z')?.meta.name, 'Run v2');
  });

  test('first event creates the metadata with status ACTIVE and no challenge', () => {
    const m = mergeActivityMeta(undefined, incoming(), '2026-11-21T00:00:00.000Z');
    assert.equal(m?.meta.status, 'ACTIVE');
    assert.equal(m?.meta.challengeId, null);
  });

  test('a newer event without challengeId unlinks the challenge', () => {
    const linked = existing({ challengeId: C });
    assert.equal(mergeActivityMeta(linked, incoming(), '2026-11-21T00:00:00.000Z')?.meta.challengeId, null);
    assert.equal(mergeActivityMeta(linked, incoming({ challengeId: C }), '2026-11-21T00:00:00.000Z')?.meta.challengeId, C);
  });
});

describe('deriveEventId', () => {
  test('is deterministic, UUID shaped and seed dependent', () => {
    const a = deriveEventId('AnalyticsUpdated:ACTIVITY_LOGGED:evt-1');
    assert.equal(a, deriveEventId('AnalyticsUpdated:ACTIVITY_LOGGED:evt-1'));
    assert.notEqual(a, deriveEventId('AnalyticsUpdated:ACTIVITY_LOGGED:evt-2'));
    assert.match(a, UUID_RE);
  });
});
