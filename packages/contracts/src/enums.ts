/**
 * Shared enumerations. Each is a frozen const object plus a union type of its values so that
 * the same symbol works at runtime (validation, DB enums, Swagger) and at type level.
 */

function values<T extends Record<string, string>>(o: T): T[keyof T][] {
  return Object.values(o) as T[keyof T][];
}

export const UserRole = { ADMIN: 'ADMIN', MEMBER: 'MEMBER' } as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];
export const USER_ROLES = values(UserRole);

export const ActivityCategory = {
  FITNESS: 'FITNESS',
  MINDFULNESS: 'MINDFULNESS',
  LEARNING: 'LEARNING',
  HEALTH: 'HEALTH',
  PRODUCTIVITY: 'PRODUCTIVITY',
  SOCIAL: 'SOCIAL',
  OTHER: 'OTHER',
} as const;
export type ActivityCategory = (typeof ActivityCategory)[keyof typeof ActivityCategory];
export const ACTIVITY_CATEGORIES = values(ActivityCategory);

/** Lifecycle of an activity (habit). COMPLETED = the habit/goal as a whole is finished. */
export const ActivityStatus = {
  ACTIVE: 'ACTIVE',
  PAUSED: 'PAUSED',
  COMPLETED: 'COMPLETED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type ActivityStatus = (typeof ActivityStatus)[keyof typeof ActivityStatus];
export const ACTIVITY_STATUSES = values(ActivityStatus);

/** Outcome of a single scheduled occurrence (one per activity per local day). */
export const LogStatus = { DONE: 'DONE', MISSED: 'MISSED' } as const;
export type LogStatus = (typeof LogStatus)[keyof typeof LogStatus];
export const LOG_STATUSES = values(LogStatus);

export const LogSource = { MANUAL: 'MANUAL', INTEGRATION: 'INTEGRATION' } as const;
export type LogSource = (typeof LogSource)[keyof typeof LogSource];
export const LOG_SOURCES = values(LogSource);

export const Frequency = { DAILY: 'DAILY', WEEKLY: 'WEEKLY' } as const;
export type Frequency = (typeof Frequency)[keyof typeof Frequency];
export const FREQUENCIES = values(Frequency);

export const ChallengeVisibility = { PUBLIC: 'PUBLIC', PRIVATE: 'PRIVATE' } as const;
export type ChallengeVisibility = (typeof ChallengeVisibility)[keyof typeof ChallengeVisibility];
export const CHALLENGE_VISIBILITIES = values(ChallengeVisibility);

export const ChallengeStatus = { UPCOMING: 'UPCOMING', ACTIVE: 'ACTIVE', ENDED: 'ENDED' } as const;
export type ChallengeStatus = (typeof ChallengeStatus)[keyof typeof ChallengeStatus];

export const ParticipantStatus = { ACTIVE: 'ACTIVE', LEFT: 'LEFT' } as const;
export type ParticipantStatus = (typeof ParticipantStatus)[keyof typeof ParticipantStatus];

export const InviteStatus = {
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  DECLINED: 'DECLINED',
  REVOKED: 'REVOKED',
} as const;
export type InviteStatus = (typeof InviteStatus)[keyof typeof InviteStatus];
export const INVITE_STATUSES = values(InviteStatus);

export const FeedItemType = {
  CHALLENGE_CREATED: 'CHALLENGE_CREATED',
  JOINED: 'JOINED',
  LEFT: 'LEFT',
  CHECKED_IN: 'CHECKED_IN',
  INVITED: 'INVITED',
} as const;
export type FeedItemType = (typeof FeedItemType)[keyof typeof FeedItemType];

export const ConnectionStatus = { CONNECTED: 'CONNECTED', DISCONNECTED: 'DISCONNECTED' } as const;
export type ConnectionStatus = (typeof ConnectionStatus)[keyof typeof ConnectionStatus];

/** Processing state of a raw partner/wearable event stored by the Integration Service. */
export const PartnerEventStatus = {
  RECEIVED: 'RECEIVED',
  NORMALIZED: 'NORMALIZED',
  REJECTED: 'REJECTED',
} as const;
export type PartnerEventStatus = (typeof PartnerEventStatus)[keyof typeof PartnerEventStatus];

export const RecommendationType = {
  /** Move the preferred time of day. */
  TIMING: 'TIMING',
  /** Change how often (e.g. daily -> 4 specific days). */
  FREQUENCY: 'FREQUENCY',
  /** Swap a consistently-missed weekday for a better one. */
  DAYS: 'DAYS',
} as const;
export type RecommendationType = (typeof RecommendationType)[keyof typeof RecommendationType];
export const RECOMMENDATION_TYPES = values(RecommendationType);

export const RecommendationStatus = {
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  DISMISSED: 'DISMISSED',
  EXPIRED: 'EXPIRED',
} as const;
export type RecommendationStatus = (typeof RecommendationStatus)[keyof typeof RecommendationStatus];
export const RECOMMENDATION_STATUSES = values(RecommendationStatus);
