import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { countDayStatuses, computeSummaryTotals, fillTrend } from '../domain/summary.js';
import type { DayCounts } from '../domain/types.js';

const TODAY = '2026-11-29';

describe('countDayStatuses', () => {
  test('counts DONE and MISSED markers and ignores anything else', () => {
    assert.deepEqual(countDayStatuses('2026-11-28', ['DONE', 'MISSED', 'DONE', 'whatever', 3, null]), { date: '2026-11-28', done: 2, missed: 1 });
    assert.deepEqual(countDayStatuses('2026-11-28', []), { date: '2026-11-28', done: 0, missed: 0 });
  });
});

describe('computeSummaryTotals', () => {
  test('sums lifetime totals and isolates today', () => {
    const days: DayCounts[] = [
      { date: '2026-11-27', done: 2, missed: 1 },
      { date: '2026-11-28', done: 1, missed: 0 },
      { date: TODAY, done: 3, missed: 2 },
    ];
    assert.deepEqual(computeSummaryTotals(days, TODAY), { totalDone: 6, totalMissed: 3, doneToday: 3, missedToday: 2 });
  });

  test('nothing logged today -> zero today counts', () => {
    assert.deepEqual(computeSummaryTotals([{ date: '2026-11-28', done: 1, missed: 1 }], TODAY), {
      totalDone: 1,
      totalMissed: 1,
      doneToday: 0,
      missedToday: 0,
    });
  });

  test('no days at all', () => {
    assert.deepEqual(computeSummaryTotals([], TODAY), { totalDone: 0, totalMissed: 0, doneToday: 0, missedToday: 0 });
  });
});

describe('fillTrend', () => {
  test('returns exactly `days` points, oldest first, ending today', () => {
    const trend = fillTrend([], TODAY, 7);
    assert.equal(trend.length, 7);
    assert.equal(trend[0].date, '2026-11-23');
    assert.equal(trend[6].date, TODAY);
  });

  test('missing days are zero with a null completion rate', () => {
    const trend = fillTrend([], TODAY, 7);
    for (const p of trend) assert.deepEqual({ done: p.done, missed: p.missed, completionRate: p.completionRate }, { done: 0, missed: 0, completionRate: null });
  });

  test('known days are placed on their date with a completion rate', () => {
    const trend = fillTrend(
      [
        { date: '2026-11-25', done: 2, missed: 1 },
        { date: '2026-11-27', done: 0, missed: 3 },
        { date: TODAY, done: 1, missed: 0 },
      ],
      TODAY,
      7,
    );
    assert.deepEqual(trend.find((p) => p.date === '2026-11-25'), { date: '2026-11-25', done: 2, missed: 1, completionRate: 0.6667 });
    assert.deepEqual(trend.find((p) => p.date === '2026-11-27'), { date: '2026-11-27', done: 0, missed: 3, completionRate: 0 });
    assert.deepEqual(trend[6], { date: TODAY, done: 1, missed: 0, completionRate: 1 });
    assert.equal(trend.filter((p) => p.completionRate === null).length, 4);
  });

  test('days outside the window are dropped; month boundaries are handled', () => {
    const trend = fillTrend([{ date: '2026-01-01', done: 9, missed: 9 }], '2026-12-02', 7);
    assert.equal(trend.length, 7);
    assert.equal(trend[0].date, '2026-11-26');
    assert.equal(trend.reduce((s, p) => s + p.done, 0), 0);
  });

  test('works for the maximum window', () => {
    const trend = fillTrend([], TODAY, 180);
    assert.equal(trend.length, 180);
    assert.equal(trend[0].date, '2026-06-03');
    assert.equal(new Set(trend.map((p) => p.date)).size, 180);
  });
});
