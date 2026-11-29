import type { LeaderboardEntryDto } from '@habitloop/contracts';
import { completionRate } from './math.js';

export interface ParticipantRow {
  userId: string;
  displayName: string;
  activityId: string | null;
  active: boolean;
  doneCount: number;
  missedCount: number;
  currentStreak: number;
  lastCheckIn: string | null;
}

/**
 * Orders participants: active ones first, then by completed check-ins (desc), current streak (desc) and
 * display name; ranks are the 1-based positions (remaining ties are broken deterministically by user id).
 */
export function rankLeaderboard(participants: ReadonlyArray<ParticipantRow>): LeaderboardEntryDto[] {
  const sorted = [...participants].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      b.doneCount - a.doneCount ||
      b.currentStreak - a.currentStreak ||
      a.displayName.localeCompare(b.displayName, 'en', { sensitivity: 'base' }) ||
      (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
  );
  return sorted.map((p, i) => ({
    rank: i + 1,
    userId: p.userId,
    displayName: p.displayName,
    activityId: p.activityId,
    doneCount: p.doneCount,
    missedCount: p.missedCount,
    currentStreak: p.currentStreak,
    completionRate: completionRate(p.doneCount, p.missedCount),
    lastCheckIn: p.lastCheckIn,
  }));
}
