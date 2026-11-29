import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { DeleteTableCommand } from '@aws-sdk/client-dynamodb';
import { NotFoundException } from '@nestjs/common';
import { UUID_RE, type AuthUser, type EventPublisher, type SqsConsumer } from '@habitloop/common';
import { addDays, type ActivityStatsDto, type AnalyticsUpdatedData, type DomainEvent, type EventBridgeEnvelope } from '@habitloop/contracts';
import { Aggregator } from '../aggregation/aggregator.js';
import { type Clock } from '../aggregation/clock.js';
import { AnalyticsQueryService } from '../api/query.service.js';
import { AnalyticsEventHandlers } from '../events/handlers.js';
import { InvalidEventError } from '../events/ids.js';
import { createDocumentClient, createDynamoClient, ensureTable } from '../store/dynamo.module.js';
import { AnalyticsRepository } from '../store/repository.js';
import {
  activityArchived,
  activityLogged,
  activityScheduleChanged,
  challengeCreated,
  challengeJoined,
  challengeSnapshot,
  dailySchedule,
  envelope,
  snapshot,
  userProfileUpdated,
  userRegistered,
  weeklySchedule,
} from './fixtures.js';
import { buildScenario, dispatchTo, newScenarioIds, SCENARIO_TZ } from './scenario.js';

/**
 * End-to-end test of handlers + repository + query service against a real DynamoDB (DynamoDB Local).
 * Skipped unless ANALYTICS_TEST_DYNAMODB_ENDPOINT is set, e.g.
 *   ANALYTICS_TEST_DYNAMODB_ENDPOINT=http://localhost:8001 npm test -w @habitloop/analytics-service
 * The fixed clock makes every number deterministic: "now" is Sun 2026-11-29 15:30 in Asia/Kolkata.
 */
const endpoint = process.env.ANALYTICS_TEST_DYNAMODB_ENDPOINT;
const NOW = new Date('2026-11-29T10:00:00.000Z');
const TODAY = '2026-11-29';

const clock: Clock = { now: () => NOW };

function authUser(actor: { tenantId: string; userId: string }, name = 'Test'): AuthUser {
  return { userId: actor.userId, tenantId: actor.tenantId, tenantSlug: 'test', role: 'MEMBER', email: 'a@example.com', name, timezone: SCENARIO_TZ, token: 'x' };
}

describe('analytics service on DynamoDB', { skip: endpoint ? false : 'set ANALYTICS_TEST_DYNAMODB_ENDPOINT to run' }, () => {
  const tableName = `analytics-it-${Date.now()}`;
  const published: Array<DomainEvent<AnalyticsUpdatedData>> = [];
  const ids = newScenarioIds(randomUUID(), randomUUID());
  const otherTenant = { tenantId: randomUUID(), userId: ids.ana.userId };

  let client: ReturnType<typeof createDynamoClient>;
  let repo: AnalyticsRepository;
  let handlers: AnalyticsEventHandlers;
  let queries: AnalyticsQueryService;
  let events: EventBridgeEnvelope[];

  const handlersAt = (c: Clock): { handlers: AnalyticsEventHandlers; queries: AnalyticsQueryService } => {
    const aggregator = new Aggregator(repo, c);
    const publisher = { publish: async (list: DomainEvent[]) => void published.push(...(list as Array<DomainEvent<AnalyticsUpdatedData>>)) } as unknown as EventPublisher;
    const consumer = { on() { return this; } } as unknown as SqsConsumer;
    return {
      handlers: new AnalyticsEventHandlers(repo, aggregator, publisher, consumer, c, 'analytics-service'),
      queries: new AnalyticsQueryService(repo, aggregator, c),
    };
  };

  before(async () => {
    process.env.AWS_ACCESS_KEY_ID ??= 'local';
    process.env.AWS_SECRET_ACCESS_KEY ??= 'local';
    client = createDynamoClient({ region: 'us-east-1', dynamoDbEndpoint: endpoint });
    await ensureTable(client, tableName);
    repo = new AnalyticsRepository(createDocumentClient(client), tableName);
    ({ handlers, queries } = handlersAt(clock));
    events = buildScenario(ids, TODAY);
    for (const e of events) await dispatchTo(handlers, e);
  });

  after(async () => {
    await client.send(new DeleteTableCommand({ TableName: tableName }));
    client.destroy();
  });

  const ana = (): AuthUser => authUser(ids.ana, 'Ana');
  const runStats = async (): Promise<ActivityStatsDto> => queries.activity(ids.tenantId, ids.ana.userId, ids.run);

  test('health: the table is ACTIVE', async () => {
    await repo.ping();
  });

  test('activity stats of the daily run (counts, streaks, histograms, windows)', async () => {
    const s = await runStats();
    assert.equal(s.name, 'Morning run');
    assert.equal(s.status, 'ACTIVE');
    assert.equal(s.challengeId, ids.challengeId);
    assert.equal(s.doneCount, 18);
    assert.equal(s.missedCount, 2);
    assert.equal(s.completionRate, 0.9);
    assert.equal(s.currentStreak, 11, 'Nov 18..28; Nov 17 was missed and today (Nov 29) is still open');
    assert.equal(s.longestStreak, 11);
    assert.equal(s.lastDoneDate, '2026-11-28');
    assert.equal(s.hourDone[6], 18);
    assert.equal(s.hourMissed[18], 1);
    assert.equal(s.hourMissed[20], 1, 'only the Nov 12 miss: the Nov 27 miss was overwritten with DONE');
    assert.deepEqual(s.dowDone, [2, 3, 2, 3, 2, 3, 3]);
    assert.deepEqual(s.dowMissed, [0, 0, 1, 0, 1, 0, 0]);
    assert.equal(s.last14Done, 12);
    assert.equal(s.last14Missed, 1);
    assert.equal(s.recentDays.length, 20);
    assert.deepEqual(s.recentDays[0], { date: '2026-11-28', status: 'DONE' });
    assert.deepEqual(s.recentDays.find((d) => d.date === '2026-11-27'), { date: '2026-11-27', status: 'DONE' });
    assert.equal(s.recentDoneMinutes.length, 18);
    assert.equal(s.recentDoneMinutes[0], 403);
    assert.equal(s.recentDoneMinutes[1], 395, 'the overwriting DONE of Nov 27');
  });

  test('activity stats of the Mon/Wed/Fri reading habit (weekly schedule)', async () => {
    const s = await queries.activity(ids.tenantId, ids.ana.userId, ids.read);
    assert.equal(s.doneCount, 8);
    assert.equal(s.missedCount, 1);
    assert.equal(s.currentStreak, 4, 'Nov 20, 23, 25, 27 - weekends and Tue/Thu are skipped, Sunday today is not scheduled');
    assert.equal(s.longestStreak, 4);
    assert.equal(s.lastDoneDate, '2026-11-27');
    assert.equal(s.hourDone[21], 8);
    assert.equal(s.hourMissed[21], 1);
    assert.deepEqual(s.dowDone, [0, 3, 0, 2, 0, 3, 0], 'Mon 9/16/23, Wed 11/25 (18 missed), Fri 13/20/27');
    assert.deepEqual(s.dowMissed, [0, 0, 0, 1, 0, 0, 0]);
  });

  test('summary', async () => {
    const s = await queries.summary(ana());
    assert.equal(s.userId, ids.ana.userId);
    assert.equal(s.totalDone, 26);
    assert.equal(s.totalMissed, 3);
    assert.equal(s.completionRate, 0.8966);
    assert.equal(s.activeActivities, 2);
    assert.equal(s.currentStreak, 11);
    assert.equal(s.bestStreak, 11);
    assert.equal(s.doneToday, 0);
    assert.equal(s.missedToday, 0);
    assert.equal(s.version, 33, '2 activity creations + 21 run logs (one overwrite) + 9 reading logs + 1 challenge join');
    assert.deepEqual(s.activities.map((a) => a.name), ['Evening reading', 'Morning run']);
    assert.equal(s.lastEvent?.reason, 'ACTIVITY_LOGGED');
    assert.equal(s.lastEvent?.activityName, 'Morning run');
    assert.equal(s.lastEvent?.status, 'DONE');
    assert.equal(s.lastEvent?.source, 'MANUAL');
    assert.ok(s.updatedAt);
  });

  test('trends: filled with zeros, per-day totals across activities', async () => {
    const week = await queries.trends(ana(), 7);
    assert.deepEqual(
      week.map((p) => [p.date, p.done, p.missed, p.completionRate]),
      [
        ['2026-11-23', 2, 0, 1],
        ['2026-11-24', 1, 0, 1],
        ['2026-11-25', 2, 0, 1],
        ['2026-11-26', 1, 0, 1],
        ['2026-11-27', 2, 0, 1],
        ['2026-11-28', 1, 0, 1],
        ['2026-11-29', 0, 0, null],
      ],
    );
    const long = await queries.trends(ana(), 30);
    assert.equal(long.length, 30);
    assert.equal(long[0].date, '2026-10-31');
    assert.equal(long[0].date, addDays(TODAY, -29));
    assert.deepEqual(long.find((p) => p.date === '2026-11-18'), { date: '2026-11-18', done: 1, missed: 1, completionRate: 0.5 });
    assert.deepEqual(long.find((p) => p.date === '2026-11-05'), { date: '2026-11-05', done: 0, missed: 0, completionRate: null });
    assert.equal(long.reduce((n, p) => n + p.done, 0), 26);
  });

  test('leaderboard: active first, doneCount desc; only check-ins inside the challenge window count', async () => {
    const board = await queries.leaderboard(ana(), ids.challengeId);
    assert.deepEqual(
      board.map((e) => [e.rank, e.displayName, e.doneCount, e.missedCount, e.currentStreak, e.lastCheckIn]),
      [
        [1, 'Ana', 12, 1, 11, '2026-11-28'],
        [2, 'Ben', 6, 0, 0, '2026-11-24'],
        [3, 'Cleo', 3, 0, 0, '2026-11-19'],
      ],
    );
    assert.equal(board[0].activityId, ids.run);
    assert.equal(board[0].completionRate, 0.9231);
    assert.equal(board[2].userId, ids.cleo.userId, 'Cleo left the challenge: listed after the active participants');
  });

  test('cohorts: retention by signup week', async () => {
    const rows = await queries.cohorts(ana(), 8);
    assert.deepEqual(rows, [
      { cohort: '2026-W46', users: 2, retention: [0.5, 1, 0.5], completionRate: 0.9063 },
      { cohort: '2026-W47', users: 1, retention: [1, 1], completionRate: 1 },
    ]);
    assert.deepEqual((await queries.cohorts(ana(), 1)).map((r) => r.cohort), [], 'nobody signed up this week');
    assert.deepEqual((await queries.cohorts(ana(), 2)).map((r) => r.cohort), ['2026-W47']);
  });

  test('internal list returns every activity of the user', async () => {
    const list = await queries.activities(ids.tenantId, ids.ana.userId);
    assert.deepEqual(list.map((a) => a.name), ['Evening reading', 'Morning run']);
  });

  test('tenant isolation: the same user id in another tenant sees nothing', async () => {
    const other = authUser(otherTenant);
    const summary = await queries.summary(other);
    assert.equal(summary.totalDone, 0);
    assert.equal(summary.version, 0);
    assert.deepEqual(summary.activities, []);
    assert.equal((await queries.trends(other, 7)).reduce((n, p) => n + p.done, 0), 0);
    assert.deepEqual(await queries.cohorts(other, 8), []);
    await assert.rejects(() => queries.activity(otherTenant.tenantId, otherTenant.userId, ids.run), NotFoundException);
    await assert.rejects(() => queries.leaderboard(other, ids.challengeId), NotFoundException);
  });

  test('a user cannot read another user\'s activity (keys include the user)', async () => {
    await assert.rejects(() => queries.activity(ids.tenantId, ids.ben.userId, ids.run), NotFoundException);
  });

  test('every processed event published AnalyticsUpdated with a monotonic version and a valid, unique id', () => {
    const anaEvents = published.filter((e) => e.detail.userId === ids.ana.userId);
    assert.ok(anaEvents.length >= 33);
    for (const e of anaEvents) {
      assert.equal(e.source, 'habitloop.analytics');
      assert.equal(e.detailType, 'AnalyticsUpdated');
      assert.equal(e.detail.tenantId, ids.tenantId);
      assert.match(e.detail.eventId, UUID_RE);
      assert.ok(['ACTIVITY_LOGGED', 'ACTIVITY_CHANGED', 'CHALLENGE_CHANGED'].includes(e.detail.data.reason));
    }
    const versions = anaEvents.map((e) => e.detail.data.summaryVersion);
    assert.deepEqual(versions, [...versions].sort((a, b) => a - b));
    assert.equal(new Set(anaEvents.map((e) => e.detail.eventId)).size, anaEvents.length);
    assert.equal(versions.at(-1), 33);
    const logged = anaEvents.filter((e) => e.detail.data.reason === 'ACTIVITY_LOGGED');
    assert.ok(logged.every((e) => e.detail.data.activityId && e.detail.data.source === 'MANUAL'));
    assert.ok(logged.some((e) => e.detail.data.challengeId === ids.challengeId));
  });

  describe('idempotency', () => {
    test('a redelivered event is skipped: no version bump, no second AnalyticsUpdated', async () => {
      const lastLog = [...events].reverse().find((e) => e['detail-type'] === 'ActivityLogged' && e.detail.userId === ids.ana.userId);
      assert.ok(lastLog);
      const prior = await queries.summary(ana());
      const publishedBefore = published.length;
      await dispatchTo(handlers, lastLog);
      await dispatchTo(handlers, lastLog);
      const after = await queries.summary(ana());
      assert.equal(after.version, prior.version);
      assert.equal(published.length, publishedBefore);
      assert.deepEqual(after.activities, prior.activities);
    });

    test('re-applying the same facts under a NEW event id leaves every aggregate unchanged (recompute-from-days)', async () => {
      const log = activityLogged(ids.ana, {
        activityId: ids.run,
        name: 'Morning run',
        schedule: dailySchedule(SCENARIO_TZ, '06:30'),
        date: '2026-11-28',
        minute: 403,
        status: 'DONE',
        at: '2026-11-28T01:13:00.000Z',
        challengeId: ids.challengeId,
      });
      const prior = await queries.summary(ana());
      const boardBefore = await queries.leaderboard(ana(), ids.challengeId);
      await dispatchTo(handlers, log);
      const after = await queries.summary(ana());
      assert.equal(after.version, prior.version + 1, 'only the version counter moves');
      assert.deepEqual({ ...after, version: 0, lastEvent: null, updatedAt: null, activities: [] }, { ...prior, version: 0, lastEvent: null, updatedAt: null, activities: [] });
      assert.deepEqual(after.activities, prior.activities);
      assert.deepEqual(await queries.leaderboard(ana(), ids.challengeId), boardBefore);
    });

    test('a late, older event never overwrites a newer log of the same day', async () => {
      // Nov 27 was MISSED at 14:30Z (event 1) and corrected to DONE on Nov 28 (event 2); event 1 arrives again late
      const late = activityLogged(ids.ana, {
        activityId: ids.run,
        name: 'Morning run',
        schedule: dailySchedule(SCENARIO_TZ, '06:30'),
        date: '2026-11-27',
        minute: 1200,
        status: 'MISSED',
        at: '2026-11-27T14:30:00.000Z',
        challengeId: ids.challengeId,
      });
      await dispatchTo(handlers, late);
      const s = await runStats();
      assert.equal(s.doneCount, 18);
      assert.equal(s.missedCount, 2);
      assert.deepEqual(s.recentDays.find((d) => d.date === '2026-11-27'), { date: '2026-11-27', status: 'DONE' });
      assert.equal(s.currentStreak, 11);
      const summary = await queries.summary(ana());
      assert.equal(summary.totalMissed, 3);
    });

    test('a newer log overwrites the day, and an even newer overwrite flips it back', async () => {
      const mk = (status: 'DONE' | 'MISSED', at: string, minute: number) =>
        activityLogged(ids.ana, {
          activityId: ids.run,
          name: 'Morning run',
          schedule: dailySchedule(SCENARIO_TZ, '06:30'),
          date: '2026-11-26',
          minute,
          status,
          at,
          challengeId: ids.challengeId,
        });
      await dispatchTo(handlers, mk('MISSED', '2026-11-29T05:00:00.000Z', 600));
      let s = await runStats();
      assert.equal(s.doneCount, 17);
      assert.equal(s.missedCount, 3);
      assert.equal(s.currentStreak, 2, 'Nov 27 and 28; Nov 26 is MISSED now');
      await dispatchTo(handlers, mk('DONE', '2026-11-29T06:00:00.000Z', 395));
      s = await runStats();
      assert.equal(s.doneCount, 18);
      assert.equal(s.missedCount, 2);
      assert.equal(s.currentStreak, 11);
    });

    test('stale schedule metadata is ignored, newer metadata wins and re-evaluates the streak', async () => {
      const current = snapshot(ids.ana, { activityId: ids.read, name: 'Evening reading', category: 'LEARNING', schedule: weeklySchedule(SCENARIO_TZ, [1, 3, 5]) });
      const oldChange = activityScheduleChanged(ids.ana, {
        activity: { ...current, name: 'STALE NAME', schedule: weeklySchedule(SCENARIO_TZ, [2, 4]) },
        previous: current.schedule,
        at: '2026-11-01T00:00:00.000Z',
      });
      await dispatchTo(handlers, oldChange);
      let s = await queries.activity(ids.tenantId, ids.ana.userId, ids.read);
      assert.equal(s.name, 'Evening reading');
      assert.deepEqual(s.schedule?.daysOfWeek, [1, 3, 5]);
      assert.equal(s.currentStreak, 4);

      const newChange = activityScheduleChanged(ids.ana, {
        activity: { ...current, schedule: weeklySchedule(SCENARIO_TZ, [2, 4]) },
        previous: current.schedule,
        at: '2026-11-29T07:00:00.000Z',
      });
      await dispatchTo(handlers, newChange);
      s = await queries.activity(ids.tenantId, ids.ana.userId, ids.read);
      assert.deepEqual(s.schedule?.daysOfWeek, [2, 4]);
      assert.equal(s.currentStreak, 0, 'Tue/Thu have no DONE logs under the new schedule');

      // restore
      await dispatchTo(handlers, activityScheduleChanged(ids.ana, { activity: current, previous: current.schedule, at: '2026-11-29T08:00:00.000Z' }));
      s = await queries.activity(ids.tenantId, ids.ana.userId, ids.read);
      assert.equal(s.currentStreak, 4);
    });
  });

  describe('lifecycle and profile', () => {
    test('archiving hides the activity from the summary but keeps its stats readable', async () => {
      const read = snapshot(ids.ana, { activityId: ids.read, name: 'Evening reading', category: 'LEARNING', schedule: weeklySchedule(SCENARIO_TZ, [1, 3, 5]) });
      const prior = await queries.summary(ana());
      await dispatchTo(handlers, activityArchived(ids.ana, read, '2026-11-29T09:00:00.000Z'));
      const after = await queries.summary(ana());
      assert.deepEqual(after.activities.map((a) => a.name), ['Morning run']);
      assert.equal(after.activeActivities, 1);
      assert.equal(after.totalDone, prior.totalDone, 'history still counts');
      assert.ok(after.version > prior.version);
      assert.equal(after.lastEvent?.reason, 'ACTIVITY_CHANGED');
      assert.equal((await queries.activity(ids.tenantId, ids.ana.userId, ids.read)).status, 'ARCHIVED');
      assert.equal((await queries.activities(ids.tenantId, ids.ana.userId)).length, 2);
    });

    test('a profile update changes the time zone used for "today" and recomputes the summary without a live update', async () => {
      const prior = await queries.summary(ana());
      // 10:00Z is already 2026-11-30 in Pacific/Kiritimati (UTC+14): the streak is then counted back from Nov 29, which has no DONE
      await dispatchTo(handlers, userProfileUpdated(ids.ana, { displayName: 'Ana B.', timezone: 'Pacific/Kiritimati', at: '2026-11-29T09:30:00.000Z' }));
      const after = await queries.summary(ana());
      assert.equal(after.version, prior.version, 'profile changes are not live updates');
      assert.equal(after.currentStreak, 0, 'Nov 29 (yesterday in Kiritimati) has no DONE');
      // and back
      await dispatchTo(handlers, userProfileUpdated(ids.ana, { displayName: 'Ana', timezone: SCENARIO_TZ, at: '2026-11-29T09:45:00.000Z' }));
      assert.equal((await queries.summary(ana())).currentStreak, 11);
      // an older profile event arriving late is ignored
      await dispatchTo(handlers, userProfileUpdated(ids.ana, { displayName: 'Old Name', timezone: 'Pacific/Kiritimati', at: '2026-11-01T00:00:00.000Z' }));
      assert.equal((await repo.getSummary(ids.tenantId, ids.ana.userId))?.timezone, SCENARIO_TZ);
      assert.equal((await repo.getSummary(ids.tenantId, ids.ana.userId))?.displayName, 'Ana');
    });
  });

  describe('private challenges', () => {
    test('are only visible to their owner and participants', async () => {
      const privateId = randomUUID();
      const snap = challengeSnapshot({ challengeId: privateId, title: 'Secret', ownerId: ids.ben.userId, startDate: addDays(TODAY, -1), endDate: addDays(TODAY, 20), goalCount: 5, visibility: 'PRIVATE' });
      await dispatchTo(handlers, challengeCreated(ids.ben, snap, '2026-11-29T09:00:00.000Z'));
      await dispatchTo(handlers, challengeJoined(ids.ben, { challenge: snap, displayName: 'Ben', activityId: ids.walk, at: '2026-11-29T09:01:00.000Z' }));
      assert.equal((await queries.leaderboard(authUser(ids.ben), privateId)).length, 1);
      await assert.rejects(() => queries.leaderboard(ana(), privateId), NotFoundException);
      await assert.rejects(() => queries.leaderboard(ana(), randomUUID()), NotFoundException);
    });
  });

  describe('day rollover', () => {
    test('streaks and windows are refreshed on read once the local day has changed', async () => {
      const tomorrow: Clock = { now: () => new Date(NOW.getTime() + 24 * 3600 * 1000) }; // Mon 2026-11-30 15:30 IST
      const later = handlersAt(tomorrow);
      const run = await later.queries.activity(ids.tenantId, ids.ana.userId, ids.run);
      assert.equal(run.currentStreak, 0, 'Nov 29 was scheduled and never logged, so the streak ended');
      assert.equal(run.longestStreak, 11);
      assert.equal(run.last14Done, 11, 'window is now Nov 17..Nov 30');
      assert.equal(run.last14Missed, 1);
      const summary = await later.queries.summary(authUser(ids.ana));
      assert.equal(summary.currentStreak, 0);
      assert.equal(summary.doneToday, 0);
      const trend = await later.queries.trends(authUser(ids.ana), 7);
      assert.equal(trend.at(-1)?.date, '2026-11-30');
      // the refreshed values were persisted: reading with the original clock does not flip them back unexpectedly
      assert.equal((await repo.getActivityStats(ids.tenantId, ids.ana.userId, ids.run))?.currentStreak, 0);
      const board = await later.queries.leaderboard(authUser(ids.ana), ids.challengeId);
      assert.equal(board[0].currentStreak, 0);
    });
  });

  describe('poison events', () => {
    test('malformed events fail loudly (so they end up in the DLQ) and are not recorded as processed', async () => {
      const noUser = envelope('ActivityLogged', 'habitloop.activity', {
        tenantId: ids.tenantId,
        occurredAt: '2026-11-29T09:00:00.000Z',
        data: { logId: 'l', activityId: ids.run, activityName: 'x', category: 'FITNESS', status: 'DONE', occurredAt: '', localDate: TODAY, localMinute: 1, dow: 0, source: 'MANUAL', schedule: dailySchedule('UTC') },
      });
      await assert.rejects(() => dispatchTo(handlers, noUser), InvalidEventError);
      assert.equal(await repo.isEventProcessed('analytics-service', noUser.detail.eventId), false);

      const badDate = activityLogged(ids.ana, { activityId: ids.run, name: 'x', schedule: dailySchedule('UTC'), date: TODAY, minute: 1, status: 'DONE', at: '2026-11-29T09:00:00.000Z' });
      badDate.detail.data.localDate = '2026-02-31';
      await assert.rejects(() => dispatchTo(handlers, badDate), InvalidEventError);

      const hostile = activityLogged({ tenantId: 'a#b', userId: ids.ana.userId }, { activityId: ids.run, name: 'x', schedule: dailySchedule('UTC'), date: TODAY, minute: 1, status: 'DONE', at: '2026-11-29T09:00:00.000Z' });
      await assert.rejects(() => dispatchTo(handlers, hostile), RangeError);
    });
  });

  test('registration + profile events create the summary profile and the cohort membership', async () => {
    const summary = await repo.getSummary(ids.tenantId, ids.ben.userId);
    assert.equal(summary?.displayName, 'Ben');
    assert.equal(summary?.timezone, SCENARIO_TZ);
    assert.equal(summary?.cohort, '2026-W47');
    assert.equal(summary?.registeredAt, '2026-11-17T03:00:00.000Z');
    const members = await repo.listCohortMembers(ids.tenantId, '2026-W47', '2026-W47');
    assert.deepEqual(members.map((m) => m.userId), [ids.ben.userId]);
    // redelivery under a new event id re-applies the same facts: nothing changes
    await dispatchTo(handlers, userRegistered(ids.ben, { displayName: 'Ben', timezone: SCENARIO_TZ, registeredAt: '2026-11-17T03:00:00.000Z', email: 'b@example.com' }));
    const again = await repo.getSummary(ids.tenantId, ids.ben.userId);
    assert.equal(again?.displayName, 'Ben');
    assert.equal(again?.cohort, '2026-W47');
    assert.equal((await repo.listCohortMembers(ids.tenantId, '2026-W47', '2026-W47')).length, 1);
  });
});
