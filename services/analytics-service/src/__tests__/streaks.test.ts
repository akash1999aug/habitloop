import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Frequency, addDays, dowOf, type ActivitySchedule, type LogStatus } from '@habitloop/contracts';
import { computeOverallStreaks, computeStreaks } from '../domain/streaks.js';
import type { DayCounts } from '../domain/types.js';

// 2026-11-29 is a Sunday; the calendar of the weeks used below:
//   Mon 23  Tue 24  Wed 25  Thu 26  Fri 27  Sat 28  Sun 29
const TODAY = '2026-11-29';

const daily: ActivitySchedule = { frequency: Frequency.DAILY, daysOfWeek: [0, 1, 2, 3, 4, 5, 6], preferredTime: '07:00', timezone: 'UTC' };
const weekly = (...days: number[]): ActivitySchedule => ({ frequency: Frequency.WEEKLY, daysOfWeek: days, preferredTime: '07:00', timezone: 'UTC' });

function log(date: string, status: LogStatus = 'DONE'): { date: string; status: LogStatus } {
  return { date, status };
}
function done(...dates: string[]) {
  return dates.map((d) => log(d, 'DONE'));
}

test('fixture sanity: 2026-11-29 is a Sunday', () => {
  assert.equal(dowOf(TODAY), 0);
  assert.equal(dowOf('2026-11-23'), 1);
});

describe('computeStreaks - DAILY', () => {
  test('no logs -> zero streaks and no last done date', () => {
    assert.deepEqual(computeStreaks([], daily, TODAY), { currentStreak: 0, longestStreak: 0, lastDoneDate: null });
  });

  test('consecutive DONE ending today count today', () => {
    const r = computeStreaks(done('2026-11-27', '2026-11-28', '2026-11-29'), daily, TODAY);
    assert.deepEqual(r, { currentStreak: 3, longestStreak: 3, lastDoneDate: '2026-11-29' });
  });

  test('today not logged yet does NOT break the streak', () => {
    const r = computeStreaks(done('2026-11-26', '2026-11-27', '2026-11-28'), daily, TODAY);
    assert.equal(r.currentStreak, 3);
    assert.equal(r.longestStreak, 3);
    assert.equal(r.lastDoneDate, '2026-11-28');
  });

  test('an explicit MISSED today does break the streak, the longest is kept', () => {
    const r = computeStreaks([...done('2026-11-26', '2026-11-27', '2026-11-28'), log(TODAY, 'MISSED')], daily, TODAY);
    assert.equal(r.currentStreak, 0);
    assert.equal(r.longestStreak, 3);
  });

  test('a scheduled day without any log (not today) ends the streak', () => {
    // 25, 26 done, 27 forgotten, 28 done, today pending
    const r = computeStreaks(done('2026-11-25', '2026-11-26', '2026-11-28'), daily, TODAY);
    assert.equal(r.currentStreak, 1);
    assert.equal(r.longestStreak, 2);
  });

  test('a MISSED day ends the streak', () => {
    const r = computeStreaks([...done('2026-11-25', '2026-11-26'), log('2026-11-27', 'MISSED'), ...done('2026-11-28')], daily, TODAY);
    assert.equal(r.currentStreak, 1);
    assert.equal(r.longestStreak, 2);
  });

  test('yesterday missed and today pending -> current 0', () => {
    const r = computeStreaks([...done('2026-11-26', '2026-11-27'), log('2026-11-28', 'MISSED')], daily, TODAY);
    assert.equal(r.currentStreak, 0);
    assert.equal(r.longestStreak, 2);
  });

  test('longest streak may be older than the current one', () => {
    const r = computeStreaks(done('2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-28'), daily, TODAY);
    assert.equal(r.longestStreak, 5);
    assert.equal(r.currentStreak, 1);
  });

  test('days before the first log are not counted as misses', () => {
    const r = computeStreaks(done('2026-11-28'), daily, TODAY);
    assert.equal(r.currentStreak, 1);
  });

  test('input order is irrelevant (out-of-order / backfilled logs)', () => {
    const ordered = done('2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28');
    const shuffled = [ordered[3], ordered[0], ordered[4], ordered[2], ordered[1]];
    assert.deepEqual(computeStreaks(shuffled, daily, TODAY), computeStreaks(ordered, daily, TODAY));
    assert.equal(computeStreaks(shuffled, daily, TODAY).currentStreak, 5);
  });

  test('a backfilled log that closes a gap merges two runs', () => {
    const before = computeStreaks(done('2026-11-24', '2026-11-25', '2026-11-27', '2026-11-28'), daily, TODAY);
    assert.equal(before.currentStreak, 2);
    assert.equal(before.longestStreak, 2);
    const after = computeStreaks(done('2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28'), daily, TODAY);
    assert.equal(after.currentStreak, 5);
    assert.equal(after.longestStreak, 5);
  });

  test('an overwritten day status changes the result (MISSED -> DONE and back)', () => {
    const asMissed = computeStreaks([...done('2026-11-26', '2026-11-28'), log('2026-11-27', 'MISSED')], daily, TODAY);
    assert.equal(asMissed.currentStreak, 1);
    const asDone = computeStreaks(done('2026-11-26', '2026-11-27', '2026-11-28'), daily, TODAY);
    assert.equal(asDone.currentStreak, 3);
    const backToMissed = computeStreaks([...done('2026-11-26', '2026-11-28'), log('2026-11-27', 'MISSED')], daily, TODAY);
    assert.deepEqual(backToMissed, asMissed);
  });

  test('logs dated after today are ignored for streaks but not for lastDoneDate', () => {
    const r = computeStreaks(done('2026-11-28', '2026-11-30'), daily, TODAY);
    assert.equal(r.currentStreak, 1);
    assert.equal(r.longestStreak, 1);
    assert.equal(r.lastDoneDate, '2026-11-30');
  });

  test('only future logs -> no streak', () => {
    assert.deepEqual(computeStreaks(done('2026-12-05'), daily, TODAY), { currentStreak: 0, longestStreak: 0, lastDoneDate: '2026-12-05' });
  });

  test('a null schedule behaves like DAILY', () => {
    assert.equal(computeStreaks(done('2026-11-27', '2026-11-28'), null, TODAY).currentStreak, 2);
  });

  test('a degenerate WEEKLY schedule without days falls back to DAILY instead of looping', () => {
    assert.equal(computeStreaks(done('2026-11-27', '2026-11-28'), weekly(), TODAY).currentStreak, 2);
  });

  test('streaks crossing month and year boundaries', () => {
    const r = computeStreaks(done('2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'), daily, '2027-01-02');
    assert.equal(r.currentStreak, 4);
  });

  test('a long history is walked without trouble', () => {
    const dates: string[] = [];
    for (let i = 0; i < 1500; i++) dates.push(addDays('2022-10-01', i));
    const r = computeStreaks(done(...dates), daily, addDays('2022-10-01', 1499));
    assert.equal(r.currentStreak, 1500);
    assert.equal(r.longestStreak, 1500);
  });
});

describe('computeStreaks - WEEKLY', () => {
  const monWedFri = weekly(1, 3, 5);

  test('non-scheduled days are skipped (they neither extend nor break the streak)', () => {
    // Mon 23, Wed 25, Fri 27 done; Sat/Sun are not scheduled
    const r = computeStreaks(done('2026-11-23', '2026-11-25', '2026-11-27'), monWedFri, TODAY);
    assert.equal(r.currentStreak, 3);
    assert.equal(r.longestStreak, 3);
  });

  test('a missed scheduled day breaks the streak', () => {
    // Fri 27 forgotten (today is Sunday, so Friday is in the past)
    const r = computeStreaks(done('2026-11-23', '2026-11-25'), monWedFri, TODAY);
    assert.equal(r.currentStreak, 0);
    assert.equal(r.longestStreak, 2);
  });

  test('today scheduled but not logged yet keeps the streak alive', () => {
    const wednesday = '2026-11-25';
    assert.equal(dowOf(wednesday), 3);
    const r = computeStreaks(done('2026-11-20', '2026-11-23'), monWedFri, wednesday);
    // Fri 20 and Mon 23 done, Wed 25 (today) still open
    assert.equal(r.currentStreak, 2);
  });

  test('a DONE on a day the schedule does not cover is not part of the streak', () => {
    const mondayOnly = weekly(1);
    // Mon 16, Sat 21 (not scheduled!), Mon 23
    const r = computeStreaks(done('2026-11-16', '2026-11-21', '2026-11-23'), mondayOnly, TODAY);
    assert.equal(r.currentStreak, 2);
    assert.equal(r.longestStreak, 2);
    assert.equal(r.lastDoneDate, '2026-11-23');
  });

  test('a missed Monday in a Monday-only schedule resets it, the next Monday restarts', () => {
    const mondayOnly = weekly(1);
    const r = computeStreaks([...done('2026-11-02', '2026-11-09'), log('2026-11-16', 'MISSED'), ...done('2026-11-23')], mondayOnly, TODAY);
    assert.equal(r.currentStreak, 1);
    assert.equal(r.longestStreak, 2);
  });

  test('a skipped week (no log on any scheduled day) ends the streak', () => {
    const r = computeStreaks(done('2026-11-02', '2026-11-04', '2026-11-06', '2026-11-23', '2026-11-25', '2026-11-27'), monWedFri, TODAY);
    assert.equal(r.longestStreak, 3);
    assert.equal(r.currentStreak, 3);
    const broken = computeStreaks(done('2026-11-02', '2026-11-04', '2026-11-06', '2026-11-23', '2026-11-25'), monWedFri, TODAY);
    assert.equal(broken.currentStreak, 0);
    assert.equal(broken.longestStreak, 3);
  });

  test('changing the schedule re-evaluates history against the new schedule', () => {
    const logs = done('2026-11-23', '2026-11-25', '2026-11-27');
    assert.equal(computeStreaks(logs, monWedFri, TODAY).currentStreak, 3);
    // moving to Tue/Thu: Tue 24 and Thu 26 have no DONE -> broken
    assert.equal(computeStreaks(logs, weekly(2, 4), TODAY).currentStreak, 0);
  });
});

describe('computeOverallStreaks', () => {
  const counts = (spec: Array<[string, number, number?]>): DayCounts[] => spec.map(([date, d, m]) => ({ date, done: d, missed: m ?? 0 }));

  test('no days -> zero', () => {
    assert.deepEqual(computeOverallStreaks([], TODAY), { currentStreak: 0, bestStreak: 0 });
  });

  test('counts back from today when something was done today', () => {
    const r = computeOverallStreaks(counts([['2026-11-27', 1], ['2026-11-28', 2], [TODAY, 1]]), TODAY);
    assert.deepEqual(r, { currentStreak: 3, bestStreak: 3 });
  });

  test('counts back from yesterday when nothing is done today yet', () => {
    const r = computeOverallStreaks(counts([['2026-11-27', 1], ['2026-11-28', 1]]), TODAY);
    assert.deepEqual(r, { currentStreak: 2, bestStreak: 2 });
  });

  test('a day with only MISSED logs does not count as a streak day', () => {
    const r = computeOverallStreaks(counts([['2026-11-26', 1], ['2026-11-27', 0, 2], ['2026-11-28', 1]]), TODAY);
    assert.deepEqual(r, { currentStreak: 1, bestStreak: 1 });
  });

  test('a gap resets the current streak but keeps the best', () => {
    const r = computeOverallStreaks(counts([['2026-11-01', 1], ['2026-11-02', 1], ['2026-11-03', 1], ['2026-11-04', 1], ['2026-11-28', 1]]), TODAY);
    assert.deepEqual(r, { currentStreak: 1, bestStreak: 4 });
  });

  test('last done before yesterday -> current 0', () => {
    const r = computeOverallStreaks(counts([['2026-11-20', 1], ['2026-11-21', 1]]), TODAY);
    assert.deepEqual(r, { currentStreak: 0, bestStreak: 2 });
  });

  test('input order does not matter', () => {
    const r = computeOverallStreaks(counts([['2026-11-28', 1], ['2026-11-26', 1], ['2026-11-27', 1]]), TODAY);
    assert.deepEqual(r, { currentStreak: 3, bestStreak: 3 });
  });
});
