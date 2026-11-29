import {
  ACTIVITY_CATEGORIES,
  ChallengeStatus,
  ChallengeVisibility,
  daysBetween,
  isValidDate,
  normalizeSchedule,
  todayIn,
  validateSchedule,
  type ActivityCategory,
  type ActivityTemplate,
  type Frequency,
} from '@habitloop/contracts';

/**
 * Pure challenge domain rules (no I/O) - status derivation, visibility, scopes, ordering and validation.
 * Everything here is unit tested; the services only orchestrate persistence around these functions.
 */

export const MAX_DURATION_DAYS = 366;
export const MIN_GOAL_COUNT = 1;
export const MAX_GOAL_COUNT = 366;
export const MAX_TEMPLATE_NAME = 80;
export const MAX_TARGET_UNIT = 20;
export const MAX_TARGET_VALUE = 9_999_999_999;
export const COVER_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

// ---- status ---------------------------------------------------------------------------------

/** Status is derived from the UTC calendar date: UPCOMING before startDate, ENDED after endDate, ACTIVE in between (inclusive). */
export function deriveStatus(startDate: string, endDate: string, today: string = todayIn('UTC')): ChallengeStatus {
  if (today < startDate) return ChallengeStatus.UPCOMING;
  if (today > endDate) return ChallengeStatus.ENDED;
  return ChallengeStatus.ACTIVE;
}

// ---- visibility & scopes --------------------------------------------------------------------

/** How the requesting user relates to one challenge. */
export interface ViewerRelation {
  isOwner: boolean;
  /** An ACTIVE participant (a user who left is no longer a participant). */
  isParticipant: boolean;
  hasPendingInvite: boolean;
}

/** A challenge is visible when it is PUBLIC, or the user is its owner, an active participant, or has a PENDING invite. */
export function canView(visibility: ChallengeVisibility, relation: ViewerRelation): boolean {
  return visibility === ChallengeVisibility.PUBLIC || relation.isOwner || relation.isParticipant || relation.hasPendingInvite;
}

export const CHALLENGE_SCOPES = ['all', 'discover', 'joined', 'invited'] as const;
export type ChallengeScope = (typeof CHALLENGE_SCOPES)[number];

/**
 *  - all      every challenge visible to the user
 *  - discover PUBLIC challenges the user can still join (not joined, not ended)
 *  - joined   challenges the user actively participates in (any status, so finished ones stay in the history)
 *  - invited  challenges with a PENDING invite for the user (that they have not already joined)
 */
export function matchesScope(
  scope: ChallengeScope,
  challenge: { visibility: ChallengeVisibility; status: ChallengeStatus },
  relation: ViewerRelation,
): boolean {
  switch (scope) {
    case 'all':
      return canView(challenge.visibility, relation);
    case 'joined':
      return relation.isParticipant;
    case 'invited':
      return relation.hasPendingInvite && !relation.isParticipant;
    case 'discover':
      return challenge.visibility === ChallengeVisibility.PUBLIC && !relation.isParticipant && challenge.status !== ChallengeStatus.ENDED;
  }
}

const STATUS_RANK: Record<ChallengeStatus, number> = {
  [ChallengeStatus.ACTIVE]: 0,
  [ChallengeStatus.UPCOMING]: 1,
  [ChallengeStatus.ENDED]: 2,
};

export interface SortableChallenge {
  id: string;
  status: ChallengeStatus;
  startDate: string;
  endDate: string;
  /** ISO-8601 instant. */
  createdAt: string;
}

/**
 * List order: ACTIVE first (ending soonest first), then UPCOMING (starting soonest first), then ENDED (most recently ended first).
 * Ties are broken by newest creation, then id, so the order is deterministic.
 */
export function compareChallenges(a: SortableChallenge, b: SortableChallenge): number {
  if (a.status !== b.status) return STATUS_RANK[a.status] - STATUS_RANK[b.status];
  switch (a.status) {
    case ChallengeStatus.ACTIVE:
      if (a.endDate !== b.endDate) return a.endDate < b.endDate ? -1 : 1;
      break;
    case ChallengeStatus.UPCOMING:
      if (a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
      break;
    case ChallengeStatus.ENDED:
      if (a.endDate !== b.endDate) return a.endDate < b.endDate ? 1 : -1;
      break;
  }
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// ---- joining --------------------------------------------------------------------------------

export type JoinBlocker = 'ALREADY_JOINED' | 'ENDED' | 'INVITE_REQUIRED';

/** Why the user cannot join right now (null = joining is allowed). Joining needs a PUBLIC challenge, or owner / pending invite for PRIVATE ones. */
export function joinBlocker(
  challenge: { visibility: ChallengeVisibility; status: ChallengeStatus },
  relation: ViewerRelation,
): JoinBlocker | null {
  if (relation.isParticipant) return 'ALREADY_JOINED';
  if (challenge.status === ChallengeStatus.ENDED) return 'ENDED';
  if (challenge.visibility === ChallengeVisibility.PRIVATE && !relation.isOwner && !relation.hasPendingInvite) return 'INVITE_REQUIRED';
  return null;
}

// ---- invites --------------------------------------------------------------------------------

export interface InviteSelection {
  /** Ids that get a new invite (input order, de-duplicated). */
  toInvite: string[];
  /** Ids that do not exist in the tenant. */
  unknown: string[];
  alreadyParticipating: string[];
  alreadyInvited: string[];
}

/**
 * Splits the requested invitee ids: unknown users, people who already take part, people with a PENDING invite, and the rest.
 * `knownUserIds` is the set of ids the user directory resolved.
 */
export function selectInvitees(
  requested: readonly string[],
  context: {
    knownUserIds: ReadonlySet<string>;
    activeParticipantIds: ReadonlySet<string>;
    pendingInviteeIds: ReadonlySet<string>;
  },
): InviteSelection {
  const out: InviteSelection = { toInvite: [], unknown: [], alreadyParticipating: [], alreadyInvited: [] };
  for (const id of new Set(requested)) {
    if (!context.knownUserIds.has(id)) out.unknown.push(id);
    else if (context.activeParticipantIds.has(id)) out.alreadyParticipating.push(id);
    else if (context.pendingInviteeIds.has(id)) out.alreadyInvited.push(id);
    else out.toInvite.push(id);
  }
  return out;
}

// ---- validation -----------------------------------------------------------------------------

export interface TemplateInput {
  name: string;
  category: string;
  frequency: string;
  daysOfWeek?: number[] | null;
  preferredTime: string;
  targetValue?: number | null;
  targetUnit?: string | null;
}

export interface ChallengeInput {
  title: string;
  startDate: string;
  endDate: string;
  goalCount: number;
  activityTemplate: TemplateInput;
  coverColor?: string | null;
}

/** Number of calendar days the challenge spans, both ends included. */
export function durationDays(startDate: string, endDate: string): number {
  return daysBetween(startDate, endDate) + 1;
}

/** Returns validation problems for the date window (empty = valid). */
export function validateDateRange(startDate: string, endDate: string): string[] {
  const errors: string[] = [];
  if (!isValidDate(startDate)) errors.push('startDate must be a valid date (YYYY-MM-DD)');
  if (!isValidDate(endDate)) errors.push('endDate must be a valid date (YYYY-MM-DD)');
  if (errors.length > 0) return errors;
  if (endDate < startDate) errors.push('endDate must be on or after startDate');
  else if (durationDays(startDate, endDate) > MAX_DURATION_DAYS) errors.push(`a challenge can last at most ${MAX_DURATION_DAYS} days`);
  return errors;
}

/** Returns validation problems for the activity template participants get on joining (empty = valid). */
export function validateTemplate(t: TemplateInput): string[] {
  const errors: string[] = [];
  const name = t.name?.trim() ?? '';
  if (name.length === 0 || name.length > MAX_TEMPLATE_NAME) errors.push(`activityTemplate.name must be 1-${MAX_TEMPLATE_NAME} characters`);
  if (!ACTIVITY_CATEGORIES.includes(t.category as ActivityCategory)) {
    errors.push(`activityTemplate.category must be one of ${ACTIVITY_CATEGORIES.join(', ')}`);
  }
  // reuse the shared schedule rules; the time zone is only known per participant, so validate with a placeholder
  for (const problem of validateSchedule({
    frequency: t.frequency as Frequency,
    daysOfWeek: t.daysOfWeek ?? [],
    preferredTime: t.preferredTime,
    timezone: 'UTC',
  })) {
    errors.push(problem.replace(/^schedule\./, 'activityTemplate.'));
  }
  if (t.targetValue != null && (!Number.isFinite(t.targetValue) || t.targetValue <= 0 || t.targetValue > MAX_TARGET_VALUE)) {
    errors.push('activityTemplate.targetValue must be a positive number');
  }
  if (t.targetUnit != null && t.targetUnit.trim().length > MAX_TARGET_UNIT) {
    errors.push(`activityTemplate.targetUnit must be at most ${MAX_TARGET_UNIT} characters`);
  }
  return errors;
}

/** Cross-field validation of a create-challenge request (field level checks live on the DTO). Empty array = valid. */
export function validateChallengeInput(input: ChallengeInput): string[] {
  const errors: string[] = [];
  if (!input.title || input.title.trim().length === 0) errors.push('title must not be blank');
  errors.push(...validateDateRange(input.startDate, input.endDate));
  if (!Number.isInteger(input.goalCount) || input.goalCount < MIN_GOAL_COUNT || input.goalCount > MAX_GOAL_COUNT) {
    errors.push(`goalCount must be an integer between ${MIN_GOAL_COUNT} and ${MAX_GOAL_COUNT}`);
  }
  if (input.coverColor != null && !COVER_COLOR_RE.test(input.coverColor)) errors.push('coverColor must be a #RRGGBB colour');
  errors.push(...validateTemplate(input.activityTemplate));
  return errors;
}

/** Canonical stored form of a (valid) template: DAILY implies all days, WEEKLY days are sorted and unique. */
export function normalizeTemplate(t: TemplateInput): ActivityTemplate {
  const schedule = normalizeSchedule({
    frequency: t.frequency as Frequency,
    daysOfWeek: t.daysOfWeek ?? [],
    preferredTime: t.preferredTime,
    timezone: 'UTC',
  });
  return {
    name: t.name.trim(),
    category: t.category as ActivityCategory,
    frequency: schedule.frequency,
    daysOfWeek: schedule.daysOfWeek,
    preferredTime: schedule.preferredTime,
    targetValue: t.targetValue ?? null,
    targetUnit: t.targetUnit?.trim() || null,
  };
}
