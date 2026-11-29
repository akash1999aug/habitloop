import { isValidDate } from '@habitloop/contracts';

/**
 * Key design of the single table `habitloop-analytics` (see README):
 * every partition key starts with the tenant (`T#<tenantId>#...`) so tenants can never read each other's
 * items - the tenant always comes from the verified JWT / event, never from request input.
 *
 * Id segments are validated so a crafted id can never contain the `#` separator and collide with another
 * key.
 */

const SEGMENT_RE = /^[A-Za-z0-9_-]{1,128}$/;
const WEEK_RE = /^\d{4}-W\d{2}$/;

function segment(value: string, what: string): string {
  if (typeof value !== 'string' || !SEGMENT_RE.test(value)) throw new RangeError(`Invalid ${what} for a DynamoDB key`);
  return value;
}

function localDate(value: string): string {
  if (!isValidDate(value)) throw new RangeError('Invalid local date for a DynamoDB key');
  return value;
}

export interface ItemKey {
  PK: string;
  SK: string;
}

export const SK_PREFIX = {
  activityStats: 'A#',
  activityDay: 'D#',
  userDay: 'DAY#',
  participant: 'P#',
  cohortWeek: 'W#',
} as const;

export const SUMMARY_SK = 'SUMMARY';
export const META_SK = 'META';
export const EVENT_SK = 'EVT';

/** `T#<t>#U#<u>` - partition of everything a user owns except per-activity day items. */
export function userPk(tenantId: string, userId: string): string {
  return `T#${segment(tenantId, 'tenantId')}#U#${segment(userId, 'userId')}`;
}

export function activityStatsKey(tenantId: string, userId: string, activityId: string): ItemKey {
  return { PK: userPk(tenantId, userId), SK: `${SK_PREFIX.activityStats}${segment(activityId, 'activityId')}` };
}

/** `T#<t>#U#<u>#A#<a>` - one partition per activity holding its day items. */
export function activityDayPk(tenantId: string, userId: string, activityId: string): string {
  return `${userPk(tenantId, userId)}#A#${segment(activityId, 'activityId')}`;
}

export function activityDayKey(tenantId: string, userId: string, activityId: string, date: string): ItemKey {
  return { PK: activityDayPk(tenantId, userId, activityId), SK: `${SK_PREFIX.activityDay}${localDate(date)}` };
}

export function userDayKey(tenantId: string, userId: string, date: string): ItemKey {
  return { PK: userPk(tenantId, userId), SK: `${SK_PREFIX.userDay}${localDate(date)}` };
}

export function summaryKey(tenantId: string, userId: string): ItemKey {
  return { PK: userPk(tenantId, userId), SK: SUMMARY_SK };
}

export function cohortPk(tenantId: string): string {
  return `T#${segment(tenantId, 'tenantId')}#COHORTS`;
}

export function cohortMemberKey(tenantId: string, isoWeek: string, userId: string): ItemKey {
  if (!WEEK_RE.test(isoWeek)) throw new RangeError('Invalid ISO week for a DynamoDB key');
  return { PK: cohortPk(tenantId), SK: `${SK_PREFIX.cohortWeek}${isoWeek}#U#${segment(userId, 'userId')}` };
}

export function challengePk(tenantId: string, challengeId: string): string {
  return `T#${segment(tenantId, 'tenantId')}#C#${segment(challengeId, 'challengeId')}`;
}

export function challengeMetaKey(tenantId: string, challengeId: string): ItemKey {
  return { PK: challengePk(tenantId, challengeId), SK: META_SK };
}

export function participantKey(tenantId: string, challengeId: string, userId: string): ItemKey {
  return { PK: challengePk(tenantId, challengeId), SK: `${SK_PREFIX.participant}${segment(userId, 'userId')}` };
}

/** Processed-event marker (idempotency ledger; event ids are globally unique so no tenant prefix). */
export function processedEventKey(consumer: string, eventId: string): ItemKey {
  return { PK: `EVT#${segment(consumer, 'consumer')}#${segment(eventId, 'eventId')}`, SK: EVENT_SK };
}

/** Attribute of a `DAY#` item that holds one activity's outcome for that day. */
export const USER_DAY_ATTR_PREFIX = 'A_';

export function userDayAttribute(activityId: string): string {
  return `${USER_DAY_ATTR_PREFIX}${segment(activityId, 'activityId')}`;
}
