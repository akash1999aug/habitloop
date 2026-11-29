import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { dowOf, isoWeek } from '@habitloop/contracts';
import { buildCohortRow, cohortWindow, isoWeekMonday } from '../domain/cohorts.js';
import type { DayCounts } from '../domain/types.js';

describe('isoWeekMonday', () => {
  test('known weeks', () => {
    assert.equal(isoWeekMonday('2026-W48'), '2026-11-23');
    assert.equal(isoWeekMonday('2026-W01'), '2025-12-29'); // week 1 of 2026 starts in 2025
    assert.equal(isoWeekMonday('2026-W53'), '2026-12-28');
    assert.equal(isoWeekMonday('2027-W01'), '2027-01-04');
  });

  test('round trips with isoWeek for every day of two years', () => {
    for (let i = 0; i < 730; i++) {
      const date = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
      const label = isoWeek(date);
      const monday = isoWeekMonday(label);
      assert.equal(dowOf(monday), 1, `${label} must start on a Monday`);
      assert.equal(isoWeek(monday), label);
      assert.ok(monday <= date, `${monday} <= ${date}`);
    }
  });

  test('rejects malformed labels', () => {
    assert.throws(() => isoWeekMonday('2026-48'), RangeError);
    assert.throws(() => isoWeekMonday('nope'), RangeError);
  });
});

describe('cohortWindow', () => {
  test('spans the requested number of ISO weeks ending with the current one', () => {
    assert.deepEqual(cohortWindow('2026-11-29', 1), { fromWeek: '2026-W48', toWeek: '2026-W48' });
    assert.deepEqual(cohortWindow('2026-11-29', 8), { fromWeek: '2026-W41', toWeek: '2026-W48' });
  });

  test('crosses the year boundary', () => {
    assert.deepEqual(cohortWindow('2027-01-10', 4), { fromWeek: '2026-W51', toWeek: '2027-W01' });
  });
});

describe('buildCohortRow', () => {
  // cohort 2026-W46 starts Monday 2026-11-09; today (Sun 2026-11-29) is in cohort week index 2
  const day = (date: string, done: number, missed = 0): DayCounts => ({ date, done, missed });
  const TODAY = '2026-11-29';

  test('retention[N] = share of users with a DONE in the N-th week after the signup week', () => {
    const row = buildCohortRow(
      '2026-W46',
      [
        { userId: 'A', days: [day('2026-11-10', 1), day('2026-11-17', 2)] }, // week 0 + week 1
        { userId: 'B', days: [day('2026-11-11', 1), day('2026-11-24', 1)] }, // week 0 + week 2
        { userId: 'C', days: [day('2026-11-12', 0, 1)] }, // only a miss
      ],
      TODAY,
    );
    assert.equal(row.cohort, '2026-W46');
    assert.equal(row.users, 3);
    assert.deepEqual(row.retention, [0.6667, 0.3333, 0.3333]);
    assert.equal(row.completionRate, 0.8333); // 5 done, 1 missed
  });

  test('only weeks that have started are reported', () => {
    const thisWeek = buildCohortRow('2026-W48', [{ userId: 'A', days: [day('2026-11-24', 1)] }], TODAY);
    assert.deepEqual(thisWeek.retention, [1]);
    const lastWeek = buildCohortRow('2026-W47', [{ userId: 'A', days: [] }], TODAY);
    assert.deepEqual(lastWeek.retention, [0, 0]);
  });

  test('multiple DONE logs in one week count the user once', () => {
    const row = buildCohortRow('2026-W48', [{ userId: 'A', days: [day('2026-11-23', 3), day('2026-11-24', 2), day('2026-11-25', 1)] }], TODAY);
    assert.deepEqual(row.retention, [1]);
  });

  test('logs before the signup week and after today are ignored', () => {
    const row = buildCohortRow(
      '2026-W47',
      [{ userId: 'A', days: [day('2026-11-15', 5, 5), day('2026-12-20', 1)] }], // before the cohort week / far in the future
      TODAY,
    );
    assert.deepEqual(row.retention, [0, 0]);
    assert.equal(row.completionRate, null, 'neither the pre-signup nor the future log counts');
  });

  test('a cohort without logs has a null completion rate', () => {
    const row = buildCohortRow('2026-W46', [{ userId: 'A', days: [] }, { userId: 'B', days: [] }], TODAY);
    assert.equal(row.completionRate, null);
    assert.deepEqual(row.retention, [0, 0, 0]);
    assert.equal(row.users, 2);
  });

  test('a cohort week in the future (clock skew) still yields one entry', () => {
    const row = buildCohortRow('2026-W50', [{ userId: 'A', days: [] }], TODAY);
    assert.deepEqual(row.retention, [0]);
  });
});
