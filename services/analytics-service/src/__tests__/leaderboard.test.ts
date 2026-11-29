import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Frequency, type ActivitySchedule } from '@habitloop/contracts';
import { computeParticipantProgress } from '../domain/challenge-progress.js';
import { rankLeaderboard, type ParticipantRow } from '../domain/leaderboard.js';
import type { DayRecord } from '../domain/types.js';

function row(userId: string, over: Partial<ParticipantRow> = {}): ParticipantRow {
  return { userId, displayName: userId, activityId: `act-${userId}`, active: true, doneCount: 0, missedCount: 0, currentStreak: 0, lastCheckIn: null, ...over };
}

describe('rankLeaderboard', () => {
  test('orders by doneCount desc, then currentStreak desc, then display name', () => {
    const board = rankLeaderboard([
      row('u1', { displayName: 'Zed', doneCount: 5, currentStreak: 2 }),
      row('u2', { displayName: 'Ana', doneCount: 7, currentStreak: 1 }),
      row('u3', { displayName: 'Bob', doneCount: 5, currentStreak: 4 }),
      row('u4', { displayName: 'Amy', doneCount: 5, currentStreak: 2 }),
    ]);
    assert.deepEqual(board.map((e) => e.userId), ['u2', 'u3', 'u4', 'u1']);
    assert.deepEqual(board.map((e) => e.rank), [1, 2, 3, 4]);
  });

  test('active participants come before participants who left, whatever their score', () => {
    const board = rankLeaderboard([
      row('left', { active: false, doneCount: 99, currentStreak: 50 }),
      row('active', { active: true, doneCount: 1 }),
    ]);
    assert.deepEqual(board.map((e) => e.userId), ['active', 'left']);
    assert.deepEqual(board.map((e) => e.rank), [1, 2]);
  });

  test('display name ordering is case-insensitive and ties fall back to user id', () => {
    const board = rankLeaderboard([
      row('u9', { displayName: 'same', doneCount: 1 }),
      row('u1', { displayName: 'SAME', doneCount: 1 }),
      row('u5', { displayName: 'alpha', doneCount: 1 }),
    ]);
    assert.deepEqual(board.map((e) => e.userId), ['u5', 'u1', 'u9']);
  });

  test('computes the completion rate and passes the other fields through', () => {
    const [entry] = rankLeaderboard([row('u1', { doneCount: 3, missedCount: 1, currentStreak: 2, lastCheckIn: '2026-11-28', activityId: 'a1', displayName: 'Ana' })]);
    assert.deepEqual(entry, {
      rank: 1,
      userId: 'u1',
      displayName: 'Ana',
      activityId: 'a1',
      doneCount: 3,
      missedCount: 1,
      currentStreak: 2,
      completionRate: 0.75,
      lastCheckIn: '2026-11-28',
    });
    assert.equal(rankLeaderboard([row('u2')])[0].completionRate, null);
  });

  test('empty challenge and does not mutate its input', () => {
    assert.deepEqual(rankLeaderboard([]), []);
    const input = [row('b', { doneCount: 1 }), row('a', { doneCount: 2 })];
    rankLeaderboard(input);
    assert.deepEqual(input.map((r) => r.userId), ['b', 'a']);
  });
});

describe('computeParticipantProgress', () => {
  const schedule: ActivitySchedule = { frequency: Frequency.DAILY, daysOfWeek: [0, 1, 2, 3, 4, 5, 6], preferredTime: '07:00', timezone: 'UTC' };
  const d = (date: string, status: 'DONE' | 'MISSED'): DayRecord => ({ date, status, minute: 420, dow: 0 });
  const window = { startDate: '2026-11-10', endDate: '2026-11-20' };

  test('counts only days inside the challenge window', () => {
    const days = [d('2026-11-09', 'DONE'), d('2026-11-10', 'DONE'), d('2026-11-11', 'MISSED'), d('2026-11-20', 'DONE'), d('2026-11-21', 'DONE')];
    const p = computeParticipantProgress(days, schedule, '2026-11-15', window);
    assert.equal(p.doneCount, 2);
    assert.equal(p.missedCount, 1);
    assert.equal(p.lastCheckIn, '2026-11-20');
  });

  test('the streak is frozen at the end of the window once the challenge is over', () => {
    const days = [d('2026-11-18', 'DONE'), d('2026-11-19', 'DONE'), d('2026-11-20', 'DONE')];
    // today is 9 days after the end; without freezing the missing days would reset the streak
    const p = computeParticipantProgress(days, schedule, '2026-11-29', window);
    assert.equal(p.currentStreak, 3);
  });

  test('an upcoming challenge has no progress', () => {
    const p = computeParticipantProgress([d('2026-11-01', 'DONE')], schedule, '2026-11-05', { startDate: '2026-11-10', endDate: '2026-11-20' });
    assert.deepEqual(p, { doneCount: 0, missedCount: 0, currentStreak: 0, lastCheckIn: null });
  });

  test('without a window everything counts', () => {
    const p = computeParticipantProgress([d('2026-11-27', 'DONE'), d('2026-11-28', 'DONE')], schedule, '2026-11-29');
    assert.equal(p.doneCount, 2);
    assert.equal(p.currentStreak, 2);
  });
});
