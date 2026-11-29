import type { ActivitySchedule } from '@habitloop/contracts';
import { computeStreaks } from './streaks.js';
import type { DayRecord } from './types.js';

export interface ChallengeWindow {
  startDate: string;
  endDate: string;
}

export interface ParticipantProgress {
  doneCount: number;
  missedCount: number;
  currentStreak: number;
  /** Local date of the latest DONE inside the challenge window. */
  lastCheckIn: string | null;
}

/**
 * A participant's progress in a challenge, recomputed from the day items of the linked activity.
 * Only days inside the challenge window count, and the streak is evaluated as of the end of the window once
 * the challenge is over, so the leaderboard freezes when the challenge ends.
 */
export function computeParticipantProgress(
  days: ReadonlyArray<DayRecord>,
  schedule: ActivitySchedule | null,
  today: string,
  window?: ChallengeWindow,
): ParticipantProgress {
  const inWindow = window ? days.filter((d) => d.date >= window.startDate && d.date <= window.endDate) : [...days];
  const asOf = window && window.endDate < today ? window.endDate : today;
  let doneCount = 0;
  let missedCount = 0;
  for (const d of inWindow) {
    if (d.status === 'DONE') doneCount += 1;
    else missedCount += 1;
  }
  const streaks = computeStreaks(inWindow, schedule, asOf);
  return { doneCount, missedCount, currentStreak: streaks.currentStreak, lastCheckIn: streaks.lastDoneDate };
}
