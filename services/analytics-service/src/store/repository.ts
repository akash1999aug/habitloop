import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { Inject, Injectable } from '@nestjs/common';
import type { ChallengeVisibility, LastAnalyticsEventDto, LogStatus } from '@habitloop/contracts';
import type { DayCounts, DayRecord } from '../domain/types.js';
import { countDayStatuses } from '../domain/summary.js';
import { buildUpdate, isConditionalCheckFailed, type UpdateSpec } from './expressions.js';
import {
  USER_DAY_ATTR_PREFIX,
  SK_PREFIX,
  activityDayKey,
  activityDayPk,
  activityStatsKey,
  challengeMetaKey,
  challengePk,
  cohortMemberKey,
  cohortPk,
  participantKey,
  processedEventKey,
  summaryKey,
  userDayAttribute,
  userDayKey,
  userPk,
  type ItemKey,
} from './keys.js';
import type {
  ActivityDayInput,
  ActivityDayItem,
  ActivityStatsItem,
  ChallengeMetaItem,
  CohortMemberItem,
  ParticipantItem,
  SummaryHead,
  SummaryItem,
} from './items.js';
import { DYNAMO_DOC, TABLE_NAME } from './tokens.js';

const EVENT_TTL_SECONDS = 30 * 24 * 3600;

export interface SummaryStatsWrite {
  totalDone: number;
  totalMissed: number;
  activeActivities: number;
  currentStreak: number;
  bestStreak: number;
  doneToday: number;
  missedToday: number;
}

export interface SummaryWriteOptions {
  /** Time zone to persist when the summary has none yet (never overrides the profile time zone). */
  fallbackTimezone?: string;
  lastEvent?: LastAnalyticsEventDto;
  /** Increment the live-update version counter. */
  bump: boolean;
  /** Instant (ISO) of the computation. */
  now: string;
}

export interface ParticipantStatsWrite {
  doneCount: number;
  missedCount: number;
  currentStreak: number;
  lastCheckIn: string | null;
  timezone: string;
  updatedAt: string;
}

export interface ChallengeMetaWrite {
  title: string;
  goalCount: number;
  startDate: string;
  endDate: string;
  visibility?: ChallengeVisibility;
  ownerId?: string;
}

/**
 * All DynamoDB access of the analytics service (single table `habitloop-analytics`, see README for the key
 * design). Reads are strongly consistent because handlers read back what they just wrote. Writes that must
 * not be reordered by late-arriving older events carry an instant and a `ConditionExpression`.
 */
@Injectable()
export class AnalyticsRepository {
  constructor(
    @Inject(DYNAMO_DOC) private readonly doc: DynamoDBDocumentClient,
    @Inject(TABLE_NAME) readonly tableName: string,
  ) {}

  // ---- low level ------------------------------------------------------------------------------

  private async getItem<T>(key: ItemKey, consistent = true, projection?: { expression: string; names: Record<string, string> }): Promise<T | undefined> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: key,
        ConsistentRead: consistent,
        ...(projection ? { ProjectionExpression: projection.expression, ExpressionAttributeNames: projection.names } : {}),
      }),
    );
    return res.Item as T | undefined;
  }

  private async putItem(item: object, condition?: { expression: string; names?: Record<string, string>; values?: Record<string, unknown> }): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: item as Record<string, unknown>,
        ...(condition
          ? {
              ConditionExpression: condition.expression,
              ...(condition.names ? { ExpressionAttributeNames: condition.names } : {}),
              ...(condition.values ? { ExpressionAttributeValues: condition.values } : {}),
            }
          : {}),
      }),
    );
  }

  private async updateItem<T>(
    key: ItemKey,
    spec: UpdateSpec,
    options: { returnValues?: 'ALL_NEW' | 'ALL_OLD'; condition?: { expression: string; names?: Record<string, string>; values?: Record<string, unknown> } } = {},
  ): Promise<T | undefined> {
    const built = buildUpdate(spec);
    const names = { ...built.ExpressionAttributeNames, ...(options.condition?.names ?? {}) };
    const values = { ...(built.ExpressionAttributeValues ?? {}), ...(options.condition?.values ?? {}) };
    const res = await this.doc.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: key,
        UpdateExpression: built.UpdateExpression,
        ExpressionAttributeNames: names,
        ...(Object.keys(values).length ? { ExpressionAttributeValues: values } : {}),
        ...(options.condition ? { ConditionExpression: options.condition.expression } : {}),
        ...(options.returnValues ? { ReturnValues: options.returnValues } : {}),
      }),
    );
    return res.Attributes as T | undefined;
  }

  /** Runs a query to completion (follows `LastEvaluatedKey`). */
  private async queryAll<T>(input: Omit<QueryCommandInput, 'TableName' | 'ExclusiveStartKey' | 'ConsistentRead'>): Promise<T[]> {
    const out: T[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const res = await this.doc.send(
        new QueryCommand({ ...input, TableName: this.tableName, ConsistentRead: true, ...(startKey ? { ExclusiveStartKey: startKey } : {}) }),
      );
      out.push(...((res.Items ?? []) as T[]));
      startKey = res.LastEvaluatedKey;
    } while (startKey);
    return out;
  }

  /** Readiness probe: the table exists and is ACTIVE. */
  async ping(): Promise<void> {
    const res = await this.doc.send(new DescribeTableCommand({ TableName: this.tableName }));
    const status = res.Table?.TableStatus;
    if (status !== 'ACTIVE' && status !== 'UPDATING') throw new Error(`table ${this.tableName} is ${status ?? 'missing'}`);
  }

  // ---- processed events (idempotency ledger) ---------------------------------------------------

  async isEventProcessed(consumer: string, eventId: string): Promise<boolean> {
    return (await this.getItem(processedEventKey(consumer, eventId))) !== undefined;
  }

  async markEventProcessed(consumer: string, eventId: string, now: Date): Promise<void> {
    await this.putItem({
      ...processedEventKey(consumer, eventId),
      entity: 'PROCESSED_EVENT',
      processedAt: now.toISOString(),
      ttl: Math.floor(now.getTime() / 1000) + EVENT_TTL_SECONDS,
    });
  }

  // ---- activity day items ----------------------------------------------------------------------

  /**
   * Writes the day item unless a newer event already wrote that day (last event wins). Returns false when
   * the incoming event was stale; the caller then keeps using the stored (newer) item.
   */
  async putActivityDay(tenantId: string, userId: string, activityId: string, input: ActivityDayInput): Promise<boolean> {
    const item: ActivityDayItem = {
      ...activityDayKey(tenantId, userId, activityId, input.date),
      entity: 'ACTIVITY_DAY',
      status: input.status,
      minute: input.minute,
      dow: input.dow,
      source: input.source,
      ...(input.value !== undefined ? { value: input.value } : {}),
      logId: input.logId,
      updatedAt: input.updatedAt,
    };
    try {
      await this.putItem(item, {
        expression: 'attribute_not_exists(PK) OR #u <= :at',
        names: { '#u': 'updatedAt' },
        values: { ':at': input.updatedAt },
      });
      return true;
    } catch (err) {
      if (isConditionalCheckFailed(err)) return false;
      throw err;
    }
  }

  async listActivityDays(tenantId: string, userId: string, activityId: string): Promise<DayRecord[]> {
    const items = await this.queryAll<ActivityDayItem>({
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)',
      ExpressionAttributeValues: { ':pk': activityDayPk(tenantId, userId, activityId), ':p': SK_PREFIX.activityDay },
    });
    return items.map((i) => ({
      date: i.SK.slice(SK_PREFIX.activityDay.length),
      status: i.status,
      minute: i.minute,
      dow: i.dow,
    }));
  }

  // ---- activity stats --------------------------------------------------------------------------

  getActivityStats(tenantId: string, userId: string, activityId: string): Promise<ActivityStatsItem | undefined> {
    return this.getItem<ActivityStatsItem>(activityStatsKey(tenantId, userId, activityId));
  }

  listActivityStats(tenantId: string, userId: string): Promise<ActivityStatsItem[]> {
    return this.queryAll<ActivityStatsItem>({
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)',
      ExpressionAttributeValues: { ':pk': userPk(tenantId, userId), ':p': SK_PREFIX.activityStats },
    });
  }

  async putActivityStats(item: ActivityStatsItem): Promise<void> {
    await this.putItem(item);
  }

  // ---- user-day items --------------------------------------------------------------------------

  /** Idempotent overwrite of one activity's outcome for a day. */
  async setUserDayStatus(tenantId: string, userId: string, date: string, activityId: string, status: LogStatus): Promise<void> {
    await this.updateItem(userDayKey(tenantId, userId, date), { set: { entity: 'USER_DAY', [userDayAttribute(activityId)]: status } });
  }

  /** Per-day done/missed totals, optionally restricted to an inclusive date range. */
  async listUserDays(tenantId: string, userId: string, range: { from?: string; to?: string } = {}): Promise<DayCounts[]> {
    const items = await this.queryAll<Record<string, unknown> & ItemKey>({
      KeyConditionExpression: 'PK = :pk AND SK BETWEEN :from AND :to',
      ExpressionAttributeValues: {
        ':pk': userPk(tenantId, userId),
        ':from': `${SK_PREFIX.userDay}${range.from ?? '0000-00-00'}`,
        ':to': `${SK_PREFIX.userDay}${range.to ?? '9999-99-99'}`,
      },
    });
    return items.map((item) => {
      const statuses = Object.entries(item)
        .filter(([name]) => name.startsWith(USER_DAY_ATTR_PREFIX))
        .map(([, value]) => value);
      return countDayStatuses(item.SK.slice(SK_PREFIX.userDay.length), statuses);
    });
  }

  // ---- summary ---------------------------------------------------------------------------------

  getSummary(tenantId: string, userId: string): Promise<SummaryItem | undefined> {
    return this.getItem<SummaryItem>(summaryKey(tenantId, userId));
  }

  /** Cheap read used by the SSE poll: only the version and the last event (eventually consistent). */
  async getSummaryHead(tenantId: string, userId: string): Promise<SummaryHead> {
    const item = await this.getItem<SummaryItem>(summaryKey(tenantId, userId), false, {
      expression: '#v, #le, #u',
      names: { '#v': 'version', '#le': 'lastEvent', '#u': 'updatedAt' },
    });
    return {
      version: item?.version ?? 0,
      ...(item?.lastEvent ? { lastEvent: item.lastEvent } : {}),
      ...(item?.updatedAt ? { updatedAt: item.updatedAt } : {}),
    };
  }

  /** Overwrites the recomputed aggregates; `version` is the only attribute that uses ADD (atomic counter). */
  async writeSummaryStats(tenantId: string, userId: string, stats: SummaryStatsWrite, options: SummaryWriteOptions): Promise<SummaryItem> {
    const item = await this.updateItem<SummaryItem>(
      summaryKey(tenantId, userId),
      {
        set: { entity: 'SUMMARY', tenantId, userId, ...stats, updatedAt: options.now, lastEvent: options.lastEvent },
        setIfAbsent: { timezone: options.fallbackTimezone },
        add: { version: options.bump ? 1 : 0 },
      },
      { returnValues: 'ALL_NEW' },
    );
    return item as SummaryItem;
  }

  /** Bumps the version and records the last event without recomputing anything (challenge changes). */
  async touchSummary(tenantId: string, userId: string, lastEvent: LastAnalyticsEventDto): Promise<number> {
    const item = await this.updateItem<SummaryItem>(
      summaryKey(tenantId, userId),
      { set: { entity: 'SUMMARY', tenantId, userId, lastEvent }, add: { version: 1 } },
      { returnValues: 'ALL_NEW' },
    );
    return item?.version ?? 0;
  }

  /** Registration facts never change, so this write is unconditional and idempotent. */
  async setRegistration(tenantId: string, userId: string, registeredAt: string, cohort: string): Promise<void> {
    await this.updateItem(summaryKey(tenantId, userId), { set: { entity: 'SUMMARY', tenantId, userId, registeredAt, cohort } });
  }

  /**
   * Applies display name / time zone unless a newer profile event was applied before. Returns whether the
   * write happened and the previous item (to detect a time-zone change).
   */
  async applyProfile(
    tenantId: string,
    userId: string,
    profile: { displayName: string; timezone: string; at: string },
  ): Promise<{ applied: boolean; previous?: SummaryItem }> {
    try {
      const previous = await this.updateItem<SummaryItem>(
        summaryKey(tenantId, userId),
        { set: { entity: 'SUMMARY', tenantId, userId, displayName: profile.displayName, timezone: profile.timezone, profileAt: profile.at } },
        {
          returnValues: 'ALL_OLD',
          condition: { expression: 'attribute_not_exists(#cond) OR #cond <= :condAt', names: { '#cond': 'profileAt' }, values: { ':condAt': profile.at } },
        },
      );
      return { applied: true, ...(previous ? { previous } : {}) };
    } catch (err) {
      if (isConditionalCheckFailed(err)) return { applied: false };
      throw err;
    }
  }

  // ---- cohorts ---------------------------------------------------------------------------------

  async putCohortMember(tenantId: string, isoWeek: string, userId: string, registeredAt: string): Promise<void> {
    const item: CohortMemberItem = { ...cohortMemberKey(tenantId, isoWeek, userId), entity: 'COHORT_MEMBER', userId, registeredAt };
    await this.putItem(item);
  }

  /** Cohort members whose signup week lies in `[fromWeek, toWeek]` (inclusive ISO week labels). */
  listCohortMembers(tenantId: string, fromWeek: string, toWeek: string): Promise<CohortMemberItem[]> {
    return this.queryAll<CohortMemberItem>({
      KeyConditionExpression: 'PK = :pk AND SK BETWEEN :from AND :to',
      ExpressionAttributeValues: {
        ':pk': cohortPk(tenantId),
        ':from': `${SK_PREFIX.cohortWeek}${fromWeek}`,
        // '~' sorts after '#', so every `W#<toWeek>#U#...` item is included
        ':to': `${SK_PREFIX.cohortWeek}${toWeek}~`,
      },
    });
  }

  // ---- challenges ------------------------------------------------------------------------------

  async putChallengeMeta(tenantId: string, challengeId: string, meta: ChallengeMetaWrite): Promise<void> {
    await this.updateItem(challengeMetaKey(tenantId, challengeId), {
      set: { entity: 'CHALLENGE_META', tenantId, challengeId, ...meta },
    });
  }

  getChallengeMeta(tenantId: string, challengeId: string): Promise<ChallengeMetaItem | undefined> {
    return this.getItem<ChallengeMetaItem>(challengeMetaKey(tenantId, challengeId));
  }

  getParticipant(tenantId: string, challengeId: string, userId: string): Promise<ParticipantItem | undefined> {
    return this.getItem<ParticipantItem>(participantKey(tenantId, challengeId, userId));
  }

  listParticipants(tenantId: string, challengeId: string): Promise<ParticipantItem[]> {
    return this.queryAll<ParticipantItem>({
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)',
      ExpressionAttributeValues: { ':pk': challengePk(tenantId, challengeId), ':p': SK_PREFIX.participant },
    });
  }

  /**
   * Marks the participant ACTIVE unless a newer join/leave event was applied. When the event is stale only the
   * profile fields that are still missing are filled in. Returns whether the status was applied.
   */
  async joinParticipant(
    tenantId: string,
    challengeId: string,
    userId: string,
    join: { displayName: string; activityId: string; joinedAt: string; at: string },
  ): Promise<boolean> {
    const key = participantKey(tenantId, challengeId, userId);
    try {
      await this.updateItem(
        key,
        {
          set: {
            entity: 'CHALLENGE_PARTICIPANT',
            tenantId,
            challengeId,
            userId,
            displayName: join.displayName,
            activityId: join.activityId,
            status: 'ACTIVE',
            joinedAt: join.joinedAt,
            statusAt: join.at,
          },
          setIfAbsent: { doneCount: 0, missedCount: 0, currentStreak: 0 },
          remove: ['leftAt'],
        },
        { condition: { expression: 'attribute_not_exists(#cond) OR #cond <= :condAt', names: { '#cond': 'statusAt' }, values: { ':condAt': join.at } } },
      );
      return true;
    } catch (err) {
      if (!isConditionalCheckFailed(err)) throw err;
      await this.updateItem(key, {
        setIfAbsent: { displayName: join.displayName, activityId: join.activityId, joinedAt: join.joinedAt },
      });
      return false;
    }
  }

  /** Marks the participant LEFT unless a newer join/leave event was applied; returns the new item when applied. */
  async leaveParticipant(
    tenantId: string,
    challengeId: string,
    userId: string,
    leave: { leftAt: string; at: string },
  ): Promise<ParticipantItem | undefined> {
    try {
      return await this.updateItem<ParticipantItem>(
        participantKey(tenantId, challengeId, userId),
        {
          set: { entity: 'CHALLENGE_PARTICIPANT', tenantId, challengeId, userId, status: 'LEFT', leftAt: leave.leftAt, statusAt: leave.at },
          setIfAbsent: { displayName: '', doneCount: 0, missedCount: 0, currentStreak: 0 },
        },
        {
          returnValues: 'ALL_NEW',
          condition: { expression: 'attribute_not_exists(#cond) OR #cond <= :condAt', names: { '#cond': 'statusAt' }, values: { ':condAt': leave.at } },
        },
      );
    } catch (err) {
      if (isConditionalCheckFailed(err)) return undefined;
      throw err;
    }
  }

  /** Overwrites a participant's recomputed progress; no-op (false) when the participant does not exist. */
  async updateParticipantStats(tenantId: string, challengeId: string, userId: string, stats: ParticipantStatsWrite): Promise<boolean> {
    try {
      await this.updateItem(
        participantKey(tenantId, challengeId, userId),
        {
          set: {
            doneCount: stats.doneCount,
            missedCount: stats.missedCount,
            currentStreak: stats.currentStreak,
            lastCheckIn: stats.lastCheckIn ?? undefined,
            timezone: stats.timezone,
            updatedAt: stats.updatedAt,
          },
          remove: stats.lastCheckIn ? [] : ['lastCheckIn'],
        },
        { condition: { expression: 'attribute_exists(PK)' } },
      );
      return true;
    } catch (err) {
      if (isConditionalCheckFailed(err)) return false;
      throw err;
    }
  }
}
