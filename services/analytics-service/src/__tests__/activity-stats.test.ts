import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Frequency, addDays, type ActivitySchedule } from '@habitloop/contracts';
import { computeActivityStats, type ActivityStatsInput } from '../domain/activity-stats.js';
import { completionRate, share } from '../domain/math.js';
import type { ActivityMeta, DayRecord } from '../domain/types.js';

const TODAY = '2026-11-29';
const NOW = '2026-11-29T10:00:00.000Z';

const schedule: ActivitySchedule = { frequency: Frequency.DAILY, daysOfWeek: [0, 1, 2, 3, 4, 5, 6], preferredTime: '06:30', timezone: 'Asia/Kolkata' };
const meta: ActivityMeta = { name: 'Morning run', category: 'FITNESS', status: 'ACTIVE', schedule, challengeId: null };

function day(date: string, status: 'DONE' | 'MISSED', minute = 390, dow = 0): DayRecord {
  return { date, status, minute, dow };
}

function stats(days: DayRecord[], overrides: Partial<ActivityStatsInput> = {}) {
  return computeActivityStats({ activityId: 'a1', meta, days, today: TODAY, updatedAt: NOW, ...overrides });
}

describe('computeActivityStats', () => {
  test('empty activity', () => {
    const s = stats([]);
    assert.equal(s.doneCount, 0);
    assert.equal(s.missedCount, 0);
    assert.equal(s.completionRate, null);
    assert.equal(s.currentStreak, 0);
    assert.equal(s.longestStreak, 0);
    assert.equal(s.lastDoneDate, null);
    assert.deepEqual(s.hourDone, new Array(24).fill(0));
    assert.deepEqual(s.dowMissed, new Array(7).fill(0));
    assert.deepEqual(s.recentDoneMinutes, []);
    assert.deepEqual(s.recentDays, []);
    assert.equal(s.last14Done + s.last14Missed, 0);
  });

  test('copies the metadata and timestamps', () => {
    const s = stats([]);
    assert.equal(s.activityId, 'a1');
    assert.equal(s.name, 'Morning run');
    assert.equal(s.category, 'FITNESS');
    assert.equal(s.status, 'ACTIVE');
    assert.equal(s.schedule, schedule);
    assert.equal(s.challengeId, null);
    assert.equal(s.updatedAt, NOW);
  });

  test('counts, completion rate and last done date', () => {
    const s = stats([day('2026-11-25', 'DONE'), day('2026-11-26', 'MISSED'), day('2026-11-27', 'DONE'), day('2026-11-28', 'DONE')]);
    assert.equal(s.doneCount, 3);
    assert.equal(s.missedCount, 1);
    assert.equal(s.completionRate, 0.75);
    assert.equal(s.lastDoneDate, '2026-11-28');
    assert.equal(s.currentStreak, 2);
    assert.equal(s.longestStreak, 2);
  });

  test('hour histograms use the local minute of day, split by status', () => {
    const s = stats([
      day('2026-11-24', 'DONE', 6 * 60 + 5),
      day('2026-11-25', 'DONE', 6 * 60 + 59),
      day('2026-11-26', 'DONE', 7 * 60),
      day('2026-11-27', 'MISSED', 21 * 60 + 30),
      day('2026-11-28', 'DONE', 23 * 60 + 59),
      day('2026-11-29', 'DONE', 0),
    ]);
    assert.equal(s.hourDone[6], 2);
    assert.equal(s.hourDone[7], 1);
    assert.equal(s.hourDone[23], 1);
    assert.equal(s.hourDone[0], 1);
    assert.equal(s.hourMissed[21], 1);
    assert.equal(s.hourDone.reduce((a, b) => a + b, 0), 5);
    assert.equal(s.hourMissed.reduce((a, b) => a + b, 0), 1);
    assert.equal(s.hourDone.length, 24);
  });

  test('weekday histograms use the stored dow (0 = Sunday)', () => {
    const s = stats([
      day('2026-11-23', 'DONE', 400, 1),
      day('2026-11-24', 'MISSED', 400, 2),
      day('2026-11-25', 'DONE', 400, 3),
      day('2026-11-29', 'DONE', 400, 0),
      day('2026-11-22', 'MISSED', 400, 0),
    ]);
    assert.deepEqual(s.dowDone, [1, 1, 0, 1, 0, 0, 0]);
    assert.deepEqual(s.dowMissed, [1, 0, 1, 0, 0, 0, 0]);
  });

  test('recentDoneMinutes: DONE only, newest first, at most 60', () => {
    const days: DayRecord[] = [];
    for (let i = 0; i < 70; i++) days.push(day(addDays('2026-09-01', i), 'DONE', i)); // minute == age rank (older = smaller)
    days.push(day('2026-11-20', 'MISSED', 999));
    const s = stats(days);
    assert.equal(s.recentDoneMinutes.length, 60);
    // newest DONE is 2026-09-01 + 69 days -> minute 69, then 68, ...
    assert.equal(s.recentDoneMinutes[0], 69);
    assert.equal(s.recentDoneMinutes[59], 10);
    assert.ok(!s.recentDoneMinutes.includes(999));
    assert.equal(s.doneCount, 70);
  });

  test('recentDays: all statuses, newest first, at most 30', () => {
    const days: DayRecord[] = [];
    for (let i = 0; i < 40; i++) days.push(day(addDays('2026-10-01', i), i % 2 === 0 ? 'DONE' : 'MISSED'));
    const s = stats(days);
    assert.equal(s.recentDays.length, 30);
    assert.deepEqual(s.recentDays[0], { date: '2026-11-09', status: 'MISSED' });
    assert.deepEqual(s.recentDays[29], { date: '2026-10-11', status: 'DONE' });
    for (let i = 1; i < s.recentDays.length; i++) assert.ok(s.recentDays[i - 1].date > s.recentDays[i].date);
  });

  test('last-14-day window: today and today-13 are in, today-14 and the future are out', () => {
    const s = stats([
      day(addDays(TODAY, -14), 'DONE'),
      day(addDays(TODAY, -13), 'DONE'),
      day(addDays(TODAY, -5), 'MISSED'),
      day(TODAY, 'DONE'),
      day(addDays(TODAY, 1), 'DONE'),
    ]);
    assert.equal(s.last14Done, 2);
    assert.equal(s.last14Missed, 1);
    assert.equal(s.doneCount, 4);
  });

  test('the last-14 window is relative to the injected today', () => {
    const days = [day('2026-11-10', 'DONE'), day('2026-11-20', 'DONE')];
    assert.equal(stats(days, { today: '2026-11-23' }).last14Done, 2);
    assert.equal(stats(days, { today: '2026-11-29' }).last14Done, 1);
    assert.equal(stats(days, { today: '2026-12-31' }).last14Done, 0);
  });

  test('is order independent and idempotent', () => {
    const days = [day('2026-11-26', 'DONE', 400), day('2026-11-27', 'MISSED', 500), day('2026-11-28', 'DONE', 410), day('2026-11-24', 'DONE', 395)];
    const a = stats(days);
    const b = stats([...days].reverse());
    assert.deepEqual(a, b);
    assert.deepEqual(stats(days), a);
  });

  test('an overwritten day (same date, new status) is reflected after recompute', () => {
    const before = stats([day('2026-11-27', 'MISSED', 500), day('2026-11-28', 'DONE')]);
    assert.equal(before.missedCount, 1);
    assert.equal(before.currentStreak, 1);
    const after = stats([day('2026-11-27', 'DONE', 480), day('2026-11-28', 'DONE')]);
    assert.equal(after.missedCount, 0);
    assert.equal(after.doneCount, 2);
    assert.equal(after.currentStreak, 2);
    assert.equal(after.hourMissed.reduce((a, b) => a + b, 0), 0);
  });

  test('out-of-range minute / dow values are clamped, never throw', () => {
    const s = stats([day('2026-11-28', 'DONE', 5000, 12), day('2026-11-27', 'DONE', -5, -1)]);
    assert.equal(s.hourDone[23], 1);
    assert.equal(s.hourDone[0], 1);
    assert.equal(s.dowDone[6], 1);
    assert.equal(s.dowDone[0], 1);
    assert.deepEqual(s.recentDoneMinutes, [1439, 0]);
  });

  test('streaks use the schedule of the metadata', () => {
    const mondayOnly: ActivityMeta = { ...meta, schedule: { ...schedule, frequency: Frequency.WEEKLY, daysOfWeek: [1] } };
    const s = stats([day('2026-11-16', 'DONE', 400, 1), day('2026-11-23', 'DONE', 400, 1)], { meta: mondayOnly });
    assert.equal(s.currentStreak, 2);
  });
});

describe('rates', () => {
  test('completionRate', () => {
    assert.equal(completionRate(0, 0), null);
    assert.equal(completionRate(1, 2), 0.3333);
    assert.equal(completionRate(2, 1), 0.6667);
    assert.equal(completionRate(5, 0), 1);
    assert.equal(completionRate(0, 5), 0);
  });

  test('share', () => {
    assert.equal(share(1, 3), 0.3333);
    assert.equal(share(0, 0), 0);
    assert.equal(share(3, 3), 1);
  });
});
