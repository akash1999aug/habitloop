import type {
  ActivityCategory,
  ActivityStatus,
  ChallengeStatus,
  ChallengeVisibility,
  ConnectionStatus,
  FeedItemType,
  InviteStatus,
  LogSource,
  LogStatus,
  ParticipantStatus,
  PartnerEventStatus,
  RecommendationStatus,
  RecommendationType,
  UserRole,
} from './enums.js';
import type { MetricMapping } from './events.js';
import type { ActivitySchedule } from './schedule.js';

/**
 * Response shapes returned by the HabitLoop REST APIs and consumed by the SvelteKit BFF.
 * Timestamps are ISO-8601 strings; local dates are `YYYY-MM-DD`.
 */

export interface ApiErrorBody {
  statusCode: number;
  error: string;
  message: string | string[];
  requestId?: string;
  path?: string;
  timestamp: string;
}

// ---- User Service --------------------------------------------------------------------------

export interface TenantDto {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
  /** Only returned to tenant admins. */
  joinCode?: string;
  memberCount?: number;
}

export interface UserDto {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: UserRole;
  timezone: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AuthResponseDto {
  tokenType: 'Bearer';
  accessToken: string;
  /** Access token lifetime in seconds. */
  expiresIn: number;
  refreshToken: string;
  refreshExpiresIn: number;
  user: UserDto;
  tenant: TenantDto;
}

/** Claims carried by HabitLoop access tokens (RS256, issued by the User Service). */
export interface AccessTokenClaims {
  sub: string;
  tid: string;
  tslug: string;
  role: UserRole;
  email: string;
  name: string;
  tz: string;
  iss: string;
  aud: string | string[];
  iat: number;
  exp: number;
  jti?: string;
}

// ---- Activity Service ----------------------------------------------------------------------

export interface ActivityTodayDto {
  localDate: string;
  scheduled: boolean;
  status: LogStatus | null;
  logId: string | null;
}

export interface ActivityDto {
  id: string;
  tenantId: string;
  userId: string;
  name: string;
  description: string | null;
  category: ActivityCategory;
  schedule: ActivitySchedule;
  targetValue: number | null;
  targetUnit: string | null;
  status: ActivityStatus;
  challengeId: string | null;
  color: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  today?: ActivityTodayDto;
}

export interface ActivityLogDto {
  id: string;
  activityId: string;
  activityName?: string;
  userId: string;
  status: LogStatus;
  occurredAt: string;
  localDate: string;
  value: number | null;
  unit: string | null;
  note: string | null;
  source: LogSource;
  sourceEventId: string | null;
  createdAt: string;
}

// ---- Challenge Service ---------------------------------------------------------------------

export interface ActivityTemplate {
  name: string;
  category: ActivityCategory;
  frequency: ActivitySchedule['frequency'];
  daysOfWeek: number[];
  preferredTime: string;
  targetValue: number | null;
  targetUnit: string | null;
}

export interface ChallengeDto {
  id: string;
  tenantId: string;
  ownerId: string;
  ownerName: string;
  title: string;
  description: string | null;
  visibility: ChallengeVisibility;
  category: ActivityCategory;
  startDate: string;
  endDate: string;
  goalCount: number;
  activityTemplate: ActivityTemplate;
  coverColor: string | null;
  status: ChallengeStatus;
  participantCount: number;
  joined: boolean;
  myActivityId: string | null;
  pendingInviteId: string | null;
  createdAt: string;
}

export interface ChallengeParticipantDto {
  userId: string;
  displayName: string;
  activityId: string;
  joinedAt: string;
  status: ParticipantStatus;
}

export interface ChallengeDetailDto extends ChallengeDto {
  participants: ChallengeParticipantDto[];
}

export interface ChallengeInviteDto {
  id: string;
  challengeId: string;
  challengeTitle: string;
  inviterId: string;
  inviterName: string;
  inviteeId: string;
  inviteeName: string;
  status: InviteStatus;
  message: string | null;
  createdAt: string;
  respondedAt: string | null;
}

export interface FeedItemDto {
  id: string;
  challengeId: string;
  challengeTitle: string;
  userId: string;
  displayName: string;
  type: FeedItemType;
  message: string;
  createdAt: string;
}

// ---- Integration Service -------------------------------------------------------------------

export interface ConnectionDto {
  id: string;
  provider: string;
  providerName: string;
  status: ConnectionStatus;
  externalAccountId: string;
  mappings: MetricMapping[];
  timezone: string;
  /** Public webhook URL the partner must call (signed with the connection secret). */
  webhookPath: string;
  lastEventAt: string | null;
  eventCount: number;
  createdAt: string;
  /** Returned exactly once, when the connection is created. */
  webhookSecret?: string;
}

export interface PartnerEventDto {
  id: string;
  connectionId: string;
  provider: string;
  externalEventId: string;
  status: PartnerEventStatus;
  reasons: string[] | null;
  summary: string | null;
  receivedAt: string;
  processedAt: string | null;
}

export interface WebhookAckDto {
  eventId: string;
  status: PartnerEventStatus;
  duplicate: boolean;
}

// ---- Analytics Service ---------------------------------------------------------------------

export interface DayStatusDto {
  date: string;
  status: LogStatus;
}

export interface ActivityStatsDto {
  activityId: string;
  name: string;
  category: ActivityCategory | null;
  status: ActivityStatus | null;
  schedule: ActivitySchedule | null;
  challengeId: string | null;
  doneCount: number;
  missedCount: number;
  /** done / (done + missed), 0..1, null when nothing logged. */
  completionRate: number | null;
  currentStreak: number;
  longestStreak: number;
  lastDoneDate: string | null;
  /** 24 buckets (local hour of day). */
  hourDone: number[];
  hourMissed: number[];
  /** 7 buckets (0 = Sunday). */
  dowDone: number[];
  dowMissed: number[];
  /** Local minute-of-day of the most recent DONE occurrences (newest first, max 60). */
  recentDoneMinutes: number[];
  /** Last 30 local days with a log, newest first. */
  recentDays: DayStatusDto[];
  /** Number of logs in the last 14 days (for frequency decisions). */
  last14Done: number;
  last14Missed: number;
  updatedAt: string | null;
}

export interface LastAnalyticsEventDto {
  reason: 'ACTIVITY_LOGGED' | 'ACTIVITY_CHANGED' | 'CHALLENGE_CHANGED';
  activityId: string | null;
  activityName: string | null;
  status: LogStatus | null;
  source: LogSource | null;
  at: string;
}

export interface AnalyticsSummaryDto {
  userId: string;
  totalDone: number;
  totalMissed: number;
  completionRate: number | null;
  activeActivities: number;
  /** Consecutive local days (up to today) with at least one DONE occurrence. */
  currentStreak: number;
  bestStreak: number;
  doneToday: number;
  missedToday: number;
  version: number;
  updatedAt: string | null;
  lastEvent: LastAnalyticsEventDto | null;
  activities: ActivityStatsDto[];
}

export interface TrendPointDto {
  date: string;
  done: number;
  missed: number;
  completionRate: number | null;
}

export interface LeaderboardEntryDto {
  rank: number;
  userId: string;
  displayName: string;
  activityId: string | null;
  doneCount: number;
  missedCount: number;
  currentStreak: number;
  completionRate: number | null;
  lastCheckIn: string | null;
}

export interface CohortRowDto {
  /** ISO week the users registered in, e.g. `2026-W46`. */
  cohort: string;
  users: number;
  /** Share of cohort users with >= 1 DONE log in week N after signup (N = index). */
  retention: number[];
  completionRate: number | null;
}

export interface AnalyticsStreamEventDto {
  type: 'analytics.updated' | 'connected';
  version: number;
  reason?: LastAnalyticsEventDto['reason'];
  activityId?: string | null;
  activityName?: string | null;
  status?: LogStatus | null;
  source?: LogSource | null;
  at: string;
}

// ---- Recommendation Service ----------------------------------------------------------------

export interface RecommendationEvidenceDto {
  sampleSize: number;
  doneCount: number;
  missedCount: number;
  hourDone: number[];
  hourMissed: number[];
  dowDone: number[];
  dowMissed: number[];
  /** For TIMING: the local window (`HH:mm`) that contains most completions. */
  windowStart?: string;
  windowEnd?: string;
  doneInWindow?: number;
  missedAtCurrent?: number;
  /** For DAYS/FREQUENCY: per weekday completion rate (null = no data). */
  dowRates?: (number | null)[];
}

export interface RecommendationDto {
  id: string;
  activityId: string;
  activityName: string;
  type: RecommendationType;
  status: RecommendationStatus;
  title: string;
  message: string;
  current: Partial<ActivitySchedule>;
  suggested: Partial<ActivitySchedule>;
  /** 0..1 */
  confidence: number;
  currentCompletionRate: number | null;
  expectedCompletionRate: number | null;
  evidence: RecommendationEvidenceDto;
  createdAt: string;
  updatedAt: string;
  respondedAt: string | null;
}
