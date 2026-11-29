import type {
  ActivityCategory,
  ActivitySchedule,
  ActivityStatsDto,
  ActivityStatus,
  ChallengeVisibility,
  DayStatusDto,
  LastAnalyticsEventDto,
  LogSource,
  LogStatus,
  ParticipantStatus,
} from '@habitloop/contracts';
import { completionRate } from '../domain/math.js';
import type { ItemKey } from './keys.js';

/** `A#<activityId>` under the user partition: the recomputed aggregates of one activity. */
export interface ActivityStatsItem extends ItemKey {
  entity: 'ACTIVITY_STATS';
  tenantId: string;
  userId: string;
  activityId: string;
  name: string;
  category?: ActivityCategory;
  status: ActivityStatus;
  schedule?: ActivitySchedule;
  challengeId?: string;
  /** Instant (ISO) of the newest activity event that supplied the metadata above (ordering guard). */
  metaAt: string;
  doneCount: number;
  missedCount: number;
  currentStreak: number;
  longestStreak: number;
  lastDoneDate?: string;
  hourDone: number[];
  hourMissed: number[];
  dowDone: number[];
  dowMissed: number[];
  recentDoneMinutes: number[];
  recentDays: DayStatusDto[];
  last14Done: number;
  last14Missed: number;
  updatedAt: string;
}

export function toActivityStatsItem(
  key: ItemKey,
  ids: { tenantId: string; userId: string },
  dto: ActivityStatsDto,
  metaAt: string,
): ActivityStatsItem {
  return {
    ...key,
    entity: 'ACTIVITY_STATS',
    tenantId: ids.tenantId,
    userId: ids.userId,
    activityId: dto.activityId,
    name: dto.name,
    ...(dto.category ? { category: dto.category } : {}),
    status: dto.status ?? 'ACTIVE',
    ...(dto.schedule ? { schedule: dto.schedule } : {}),
    ...(dto.challengeId ? { challengeId: dto.challengeId } : {}),
    metaAt,
    doneCount: dto.doneCount,
    missedCount: dto.missedCount,
    currentStreak: dto.currentStreak,
    longestStreak: dto.longestStreak,
    ...(dto.lastDoneDate ? { lastDoneDate: dto.lastDoneDate } : {}),
    hourDone: dto.hourDone,
    hourMissed: dto.hourMissed,
    dowDone: dto.dowDone,
    dowMissed: dto.dowMissed,
    recentDoneMinutes: dto.recentDoneMinutes,
    recentDays: dto.recentDays,
    last14Done: dto.last14Done,
    last14Missed: dto.last14Missed,
    updatedAt: dto.updatedAt ?? new Date(0).toISOString(),
  };
}

export function fromActivityStatsItem(item: ActivityStatsItem): ActivityStatsDto {
  return {
    activityId: item.activityId,
    name: item.name,
    category: item.category ?? null,
    status: item.status,
    schedule: item.schedule ?? null,
    challengeId: item.challengeId ?? null,
    doneCount: item.doneCount,
    missedCount: item.missedCount,
    completionRate: completionRate(item.doneCount, item.missedCount),
    currentStreak: item.currentStreak,
    longestStreak: item.longestStreak,
    lastDoneDate: item.lastDoneDate ?? null,
    hourDone: item.hourDone,
    hourMissed: item.hourMissed,
    dowDone: item.dowDone,
    dowMissed: item.dowMissed,
    recentDoneMinutes: item.recentDoneMinutes,
    recentDays: item.recentDays,
    last14Done: item.last14Done,
    last14Missed: item.last14Missed,
    updatedAt: item.updatedAt,
  };
}

/** `D#<yyyy-mm-dd>` under the per-activity partition: one occurrence outcome. */
export interface ActivityDayItem extends ItemKey {
  entity: 'ACTIVITY_DAY';
  status: LogStatus;
  minute: number;
  dow: number;
  source: LogSource;
  value?: number;
  logId: string;
  /** Instant of the event that wrote the day (ordering guard against late, older events). */
  updatedAt: string;
}

/** Input for writing a day item. */
export interface ActivityDayInput {
  date: string;
  status: LogStatus;
  minute: number;
  dow: number;
  source: LogSource;
  value?: number;
  logId: string;
  updatedAt: string;
}

/** `SUMMARY` under the user partition. Fields appear as the corresponding events are processed. */
export interface SummaryItem extends ItemKey {
  entity?: 'SUMMARY';
  displayName?: string;
  timezone?: string;
  registeredAt?: string;
  cohort?: string;
  /** Instant of the newest user-profile event applied (ordering guard). */
  profileAt?: string;
  totalDone?: number;
  totalMissed?: number;
  activeActivities?: number;
  currentStreak?: number;
  bestStreak?: number;
  doneToday?: number;
  missedToday?: number;
  version?: number;
  lastEvent?: LastAnalyticsEventDto;
  updatedAt?: string;
}

export interface SummaryHead {
  version: number;
  lastEvent?: LastAnalyticsEventDto;
  updatedAt?: string;
}

export interface CohortMemberItem extends ItemKey {
  entity: 'COHORT_MEMBER';
  userId: string;
  registeredAt: string;
}

export interface ChallengeMetaItem extends ItemKey {
  entity: 'CHALLENGE_META';
  title: string;
  goalCount: number;
  startDate: string;
  endDate: string;
  visibility?: ChallengeVisibility;
  ownerId?: string;
}

export interface ParticipantItem extends ItemKey {
  entity: 'CHALLENGE_PARTICIPANT';
  tenantId: string;
  challengeId: string;
  userId: string;
  displayName: string;
  activityId?: string;
  status: ParticipantStatus;
  joinedAt?: string;
  leftAt?: string;
  /** Instant of the newest join/leave event applied (ordering guard). */
  statusAt: string;
  doneCount: number;
  missedCount: number;
  currentStreak: number;
  lastCheckIn?: string;
  /** Time zone the participant's streak was evaluated in (for day-rollover refreshes). */
  timezone?: string;
  updatedAt?: string;
}
