import type {
  ActivityCategory,
  ActivityStatus,
  ChallengeVisibility,
  InviteStatus,
  LogSource,
  LogStatus,
  RecommendationType,
  UserRole,
} from './enums.js';
import type { ActivitySchedule } from './schedule.js';

/**
 * Event catalogue for the HabitLoop event bus (Amazon EventBridge custom bus, emulated locally).
 *
 * Every event published on the bus has:
 *   source       -> one of EventSources (identifies the producing service)
 *   detail-type  -> one of DetailTypes
 *   detail       -> EventDetail<T> (common metadata + typed `data` payload)
 *
 * Consumers MUST be idempotent: deduplicate on `detail.eventId` (stable across retries / redelivery).
 */

export const EVENT_BUS_DEFAULT_NAME = 'habitloop-events';

export const EventSources = {
  USER: 'habitloop.user',
  ACTIVITY: 'habitloop.activity',
  CHALLENGE: 'habitloop.challenge',
  INTEGRATION: 'habitloop.integration',
  PROCESSOR: 'habitloop.integration.processor',
  ANALYTICS: 'habitloop.analytics',
  RECOMMENDATION: 'habitloop.recommendation',
} as const;
export type EventSource = (typeof EventSources)[keyof typeof EventSources];

export const DetailTypes = {
  UserRegistered: 'UserRegistered',
  UserProfileUpdated: 'UserProfileUpdated',

  ActivityCreated: 'ActivityCreated',
  ActivityUpdated: 'ActivityUpdated',
  ActivityScheduleChanged: 'ActivityScheduleChanged',
  ActivityCompleted: 'ActivityCompleted',
  ActivityArchived: 'ActivityArchived',
  ActivityLogged: 'ActivityLogged',

  ChallengeCreated: 'ChallengeCreated',
  ChallengeJoined: 'ChallengeJoined',
  ChallengeLeft: 'ChallengeLeft',
  ChallengeInviteSent: 'ChallengeInviteSent',
  ChallengeInviteResponded: 'ChallengeInviteResponded',

  IntegrationConnected: 'IntegrationConnected',
  IntegrationDisconnected: 'IntegrationDisconnected',
  PartnerEventReceived: 'PartnerEventReceived',
  PartnerEventNormalized: 'PartnerEventNormalized',
  PartnerEventRejected: 'PartnerEventRejected',

  AnalyticsUpdated: 'AnalyticsUpdated',

  RecommendationGenerated: 'RecommendationGenerated',
  RecommendationAccepted: 'RecommendationAccepted',
  RecommendationDismissed: 'RecommendationDismissed',
} as const;
export type DetailType = (typeof DetailTypes)[keyof typeof DetailTypes];

/** The `detail` object of every HabitLoop event. */
export interface EventDetail<T = unknown> {
  /** Unique, stable id used for idempotent processing. */
  eventId: string;
  eventVersion: 1;
  /** ISO-8601 instant the domain fact happened. */
  occurredAt: string;
  tenantId: string;
  userId?: string;
  /** Request / trace correlation id propagated across services. */
  correlationId?: string;
  /** Name of the producing component, e.g. `activity-service`. */
  producer: string;
  data: T;
}

/** Shape EventBridge delivers to targets (Lambda payload / SQS message body). */
export interface EventBridgeEnvelope<T = unknown> {
  version: string;
  id: string;
  'detail-type': string;
  source: string;
  account: string;
  time: string;
  region: string;
  resources: string[];
  detail: EventDetail<T>;
}

/** A not-yet-published domain event (what producers hand to the publisher / outbox). */
export interface DomainEvent<T = unknown> {
  source: EventSource;
  detailType: DetailType;
  detail: EventDetail<T>;
}

// ---------------------------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------------------------

export interface UserRegisteredData {
  userId: string;
  email: string;
  displayName: string;
  role: UserRole;
  timezone: string;
  tenantSlug: string;
  registeredAt: string;
}

export interface UserProfileUpdatedData {
  userId: string;
  displayName: string;
  timezone: string;
}

/** Snapshot of an activity carried by activity events (event-carried state transfer). */
export interface ActivitySnapshot {
  activityId: string;
  userId: string;
  name: string;
  category: ActivityCategory;
  schedule: ActivitySchedule;
  targetValue: number | null;
  targetUnit: string | null;
  status: ActivityStatus;
  /** Omitted when the activity is not linked to a challenge. */
  challengeId?: string;
}

export interface ActivityCreatedData {
  activity: ActivitySnapshot;
}

export interface ActivityUpdatedData {
  activity: ActivitySnapshot;
  changedFields: string[];
}

export interface ActivityScheduleChangedData {
  activityId: string;
  previous: ActivitySchedule;
  current: ActivitySchedule;
  reason: 'USER' | 'RECOMMENDATION';
  recommendationId?: string;
  activity: ActivitySnapshot;
}

export interface ActivityCompletedData {
  activityId: string;
  completedAt: string;
  activity: ActivitySnapshot;
}

export interface ActivityArchivedData {
  activityId: string;
  activity: ActivitySnapshot;
}

export interface ActivityLoggedData {
  logId: string;
  activityId: string;
  activityName: string;
  category: ActivityCategory;
  status: LogStatus;
  /** Present when an existing log for the same local day was overwritten. */
  previousStatus?: LogStatus;
  occurredAt: string;
  /** Local calendar date of the occurrence in the activity's time zone. */
  localDate: string;
  /** Minutes since local midnight when it happened. */
  localMinute: number;
  /** 0 = Sunday .. 6 = Saturday. */
  dow: number;
  value?: number;
  unit?: string;
  source: LogSource;
  sourceEventId?: string;
  /** Omitted when the activity is not linked to a challenge. */
  challengeId?: string;
  schedule: ActivitySchedule;
}

export interface ChallengeSnapshot {
  challengeId: string;
  title: string;
  visibility: ChallengeVisibility;
  ownerId: string;
  startDate: string;
  endDate: string;
  goalCount: number;
}

export interface ChallengeCreatedData {
  challenge: ChallengeSnapshot;
}

export interface ChallengeJoinedData {
  challengeId: string;
  userId: string;
  displayName: string;
  activityId: string;
  joinedAt: string;
  challenge: ChallengeSnapshot;
}

export interface ChallengeLeftData {
  challengeId: string;
  userId: string;
  leftAt: string;
}

export interface ChallengeInviteSentData {
  inviteId: string;
  challengeId: string;
  challengeTitle: string;
  inviterId: string;
  inviteeId: string;
}

export interface ChallengeInviteRespondedData {
  inviteId: string;
  challengeId: string;
  inviteeId: string;
  status: InviteStatus;
}

/** Maps a partner metric to one of the user's activities. */
export interface MetricMapping {
  metric: string;
  activityId: string;
  /** Minimum value that counts the occurrence as DONE (defaults to the provider metric default). */
  threshold?: number;
}

export interface IntegrationConnectedData {
  connectionId: string;
  provider: string;
  userId: string;
  mappings: MetricMapping[];
}

export interface IntegrationDisconnectedData {
  connectionId: string;
  provider: string;
  userId: string;
}

/** Raw partner/wearable event accepted by the Integration Service webhook (step 3 of the E2E flow). */
export interface PartnerEventReceivedData {
  rawEventId: string;
  connectionId: string;
  provider: string;
  externalEventId: string;
  receivedAt: string;
  payload: Record<string, unknown>;
  context: {
    userId: string;
    timezone: string;
    mappings: MetricMapping[];
  };
}

/** One canonical measurement extracted by the partner-event-processor Lambda. */
export interface NormalizedMetric {
  metric: string;
  value: number;
  unit: string;
  occurredAt: string;
  localDate: string;
  localMinute: number;
  dow: number;
  /** Activity the metric is mapped to (absent when the user did not map this metric). */
  activityId?: string;
  threshold?: number;
  /** true/false when mapped and compared against the threshold, null when unmapped. */
  meetsTarget: boolean | null;
}

export interface PartnerEventNormalizedData {
  rawEventId: string;
  connectionId: string;
  provider: string;
  externalEventId: string;
  userId: string;
  timezone: string;
  metrics: NormalizedMetric[];
  normalizedAt: string;
  processorVersion: string;
}

export interface PartnerEventRejectedData {
  rawEventId: string;
  connectionId: string;
  provider: string;
  externalEventId: string;
  userId: string;
  reasons: string[];
  rejectedAt: string;
  processorVersion: string;
}

export interface AnalyticsUpdatedData {
  userId: string;
  activityId?: string;
  challengeId?: string;
  reason: 'ACTIVITY_LOGGED' | 'ACTIVITY_CHANGED' | 'CHALLENGE_CHANGED';
  source?: LogSource;
  summaryVersion: number;
}

export interface RecommendationGeneratedData {
  recommendationId: string;
  activityId: string;
  type: RecommendationType;
  title: string;
}

export interface RecommendationAcceptedData {
  recommendationId: string;
  activityId: string;
  type: RecommendationType;
  previous: Partial<ActivitySchedule>;
  suggested: Partial<ActivitySchedule>;
}

export interface RecommendationDismissedData {
  recommendationId: string;
  activityId: string;
  type: RecommendationType;
  reason?: string;
}

/** Map of detail-type -> payload type, handy for typed handlers. */
export interface EventPayloads {
  UserRegistered: UserRegisteredData;
  UserProfileUpdated: UserProfileUpdatedData;
  ActivityCreated: ActivityCreatedData;
  ActivityUpdated: ActivityUpdatedData;
  ActivityScheduleChanged: ActivityScheduleChangedData;
  ActivityCompleted: ActivityCompletedData;
  ActivityArchived: ActivityArchivedData;
  ActivityLogged: ActivityLoggedData;
  ChallengeCreated: ChallengeCreatedData;
  ChallengeJoined: ChallengeJoinedData;
  ChallengeLeft: ChallengeLeftData;
  ChallengeInviteSent: ChallengeInviteSentData;
  ChallengeInviteResponded: ChallengeInviteRespondedData;
  IntegrationConnected: IntegrationConnectedData;
  IntegrationDisconnected: IntegrationDisconnectedData;
  PartnerEventReceived: PartnerEventReceivedData;
  PartnerEventNormalized: PartnerEventNormalizedData;
  PartnerEventRejected: PartnerEventRejectedData;
  AnalyticsUpdated: AnalyticsUpdatedData;
  RecommendationGenerated: RecommendationGeneratedData;
  RecommendationAccepted: RecommendationAcceptedData;
  RecommendationDismissed: RecommendationDismissedData;
}

export interface NewEventInput<T> {
  source: EventSource;
  detailType: DetailType;
  tenantId: string;
  userId?: string;
  correlationId?: string;
  producer: string;
  data: T;
  eventId?: string;
  occurredAt?: string | Date;
}

/** Build a DomainEvent with a fresh eventId / timestamp. */
export function newEvent<T>(input: NewEventInput<T>): DomainEvent<T> {
  const occurredAt =
    input.occurredAt instanceof Date ? input.occurredAt.toISOString() : (input.occurredAt ?? new Date().toISOString());
  const detail: EventDetail<T> = {
    eventId: input.eventId ?? globalThis.crypto.randomUUID(),
    eventVersion: 1,
    occurredAt,
    tenantId: input.tenantId,
    producer: input.producer,
    data: input.data,
  };
  if (input.userId) detail.userId = input.userId;
  if (input.correlationId) detail.correlationId = input.correlationId;
  return { source: input.source, detailType: input.detailType, detail };
}

/** Recursively drops `undefined` values (EventBridge patterns treat missing keys as "not exists"). */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripUndefined(v)) as unknown as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}
