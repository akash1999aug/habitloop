import { randomUUID } from 'node:crypto';
import {
  DetailTypes,
  EventSources,
  Frequency,
  dowOf,
  type ActivityArchivedData,
  type ActivityCategory,
  type ActivityCreatedData,
  type ActivityLoggedData,
  type ActivitySchedule,
  type ActivityScheduleChangedData,
  type ActivitySnapshot,
  type ActivityStatus,
  type ChallengeCreatedData,
  type ChallengeJoinedData,
  type ChallengeLeftData,
  type ChallengeSnapshot,
  type EventBridgeEnvelope,
  type LogSource,
  type LogStatus,
  type UserProfileUpdatedData,
  type UserRegisteredData,
} from '@habitloop/contracts';

/**
 * Builders for realistic EventBridge envelopes (what the SQS consumer hands to the handlers). Shared by the
 * integration test and the live verification scripts - side-effect free.
 */

export interface Actor {
  tenantId: string;
  userId: string;
}

export function envelope<T>(
  detailType: string,
  source: string,
  detail: { tenantId: string; userId?: string; occurredAt: string; data: T; eventId?: string },
): EventBridgeEnvelope<T> {
  return {
    version: '0',
    id: randomUUID(),
    'detail-type': detailType,
    source,
    account: '000000000000',
    time: detail.occurredAt,
    region: 'us-east-1',
    resources: [],
    detail: {
      eventId: detail.eventId ?? randomUUID(),
      eventVersion: 1,
      occurredAt: detail.occurredAt,
      tenantId: detail.tenantId,
      ...(detail.userId ? { userId: detail.userId } : {}),
      producer: 'fixtures',
      data: detail.data,
    },
  };
}

export function dailySchedule(timezone: string, preferredTime = '06:30'): ActivitySchedule {
  return { frequency: Frequency.DAILY, daysOfWeek: [0, 1, 2, 3, 4, 5, 6], preferredTime, timezone };
}

export function weeklySchedule(timezone: string, daysOfWeek: number[], preferredTime = '21:00'): ActivitySchedule {
  return { frequency: Frequency.WEEKLY, daysOfWeek, preferredTime, timezone };
}

export function snapshot(
  actor: Actor,
  p: { activityId: string; name: string; category?: ActivityCategory; schedule: ActivitySchedule; status?: ActivityStatus; challengeId?: string },
): ActivitySnapshot {
  return {
    activityId: p.activityId,
    userId: actor.userId,
    name: p.name,
    category: p.category ?? 'FITNESS',
    schedule: p.schedule,
    targetValue: null,
    targetUnit: null,
    status: p.status ?? 'ACTIVE',
    ...(p.challengeId ? { challengeId: p.challengeId } : {}),
  };
}

export function userRegistered(
  actor: Actor,
  p: { displayName: string; timezone: string; registeredAt: string; email?: string; eventId?: string },
): EventBridgeEnvelope<UserRegisteredData> {
  return envelope(DetailTypes.UserRegistered, EventSources.USER, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    occurredAt: p.registeredAt,
    eventId: p.eventId,
    data: {
      userId: actor.userId,
      email: p.email ?? 'a@example.com',
      displayName: p.displayName,
      role: 'MEMBER',
      timezone: p.timezone,
      tenantSlug: 'test',
      registeredAt: p.registeredAt,
    },
  });
}

export function userProfileUpdated(actor: Actor, p: { displayName: string; timezone: string; at: string }): EventBridgeEnvelope<UserProfileUpdatedData> {
  return envelope(DetailTypes.UserProfileUpdated, EventSources.USER, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    occurredAt: p.at,
    data: { userId: actor.userId, displayName: p.displayName, timezone: p.timezone },
  });
}

export function activityCreated(actor: Actor, activity: ActivitySnapshot, at: string): EventBridgeEnvelope<ActivityCreatedData> {
  return envelope(DetailTypes.ActivityCreated, EventSources.ACTIVITY, { tenantId: actor.tenantId, userId: actor.userId, occurredAt: at, data: { activity } });
}

export function activityScheduleChanged(
  actor: Actor,
  p: { activity: ActivitySnapshot; previous: ActivitySchedule; at: string },
): EventBridgeEnvelope<ActivityScheduleChangedData> {
  return envelope(DetailTypes.ActivityScheduleChanged, EventSources.ACTIVITY, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    occurredAt: p.at,
    data: { activityId: p.activity.activityId, previous: p.previous, current: p.activity.schedule, reason: 'USER', activity: p.activity },
  });
}

export function activityArchived(actor: Actor, activity: ActivitySnapshot, at: string): EventBridgeEnvelope<ActivityArchivedData> {
  return envelope(DetailTypes.ActivityArchived, EventSources.ACTIVITY, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    occurredAt: at,
    data: { activityId: activity.activityId, activity: { ...activity, status: 'ARCHIVED' } },
  });
}

export function activityLogged(
  actor: Actor,
  p: {
    activityId: string;
    name: string;
    category?: ActivityCategory;
    schedule: ActivitySchedule;
    date: string;
    minute: number;
    status: LogStatus;
    /** When the event happened (orders overwrites). */
    at: string;
    source?: LogSource;
    challengeId?: string;
    previousStatus?: LogStatus;
    logId?: string;
    eventId?: string;
  },
): EventBridgeEnvelope<ActivityLoggedData> {
  return envelope(DetailTypes.ActivityLogged, EventSources.ACTIVITY, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    occurredAt: p.at,
    eventId: p.eventId,
    data: {
      logId: p.logId ?? randomUUID(),
      activityId: p.activityId,
      activityName: p.name,
      category: p.category ?? 'FITNESS',
      status: p.status,
      ...(p.previousStatus ? { previousStatus: p.previousStatus } : {}),
      occurredAt: p.at,
      localDate: p.date,
      localMinute: p.minute,
      dow: dowOf(p.date),
      source: p.source ?? 'MANUAL',
      ...(p.challengeId ? { challengeId: p.challengeId } : {}),
      schedule: p.schedule,
    },
  });
}

export function challengeSnapshot(p: {
  challengeId: string;
  title: string;
  ownerId: string;
  startDate: string;
  endDate: string;
  goalCount: number;
  visibility?: 'PUBLIC' | 'PRIVATE';
}): ChallengeSnapshot {
  return {
    challengeId: p.challengeId,
    title: p.title,
    visibility: p.visibility ?? 'PUBLIC',
    ownerId: p.ownerId,
    startDate: p.startDate,
    endDate: p.endDate,
    goalCount: p.goalCount,
  };
}

export function challengeCreated(actor: Actor, challenge: ChallengeSnapshot, at: string): EventBridgeEnvelope<ChallengeCreatedData> {
  return envelope(DetailTypes.ChallengeCreated, EventSources.CHALLENGE, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    occurredAt: at,
    data: { challenge },
  });
}

export function challengeJoined(
  actor: Actor,
  p: { challenge: ChallengeSnapshot; displayName: string; activityId: string; at: string },
): EventBridgeEnvelope<ChallengeJoinedData> {
  return envelope(DetailTypes.ChallengeJoined, EventSources.CHALLENGE, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    occurredAt: p.at,
    data: { challengeId: p.challenge.challengeId, userId: actor.userId, displayName: p.displayName, activityId: p.activityId, joinedAt: p.at, challenge: p.challenge },
  });
}

export function challengeLeft(actor: Actor, p: { challengeId: string; at: string }): EventBridgeEnvelope<ChallengeLeftData> {
  return envelope(DetailTypes.ChallengeLeft, EventSources.CHALLENGE, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    occurredAt: p.at,
    data: { challengeId: p.challengeId, userId: actor.userId, leftAt: p.at },
  });
}
