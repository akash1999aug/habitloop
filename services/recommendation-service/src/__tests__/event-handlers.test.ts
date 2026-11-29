import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DetailTypes,
  type ActivityArchivedData,
  type ActivityCompletedData,
  type ActivitySchedule,
  type ActivityScheduleChangedData,
  type ActivitySnapshot,
  type AnalyticsUpdatedData,
} from '@habitloop/contracts';
import { ACTIVITY, OTHER_ACTIVITY, TENANT, USER, lateMorningStats, makeActivity, makeStats } from './fixtures.js';
import { ACTIVITY_SOURCE, ANALYTICS_SOURCE, buildHarness, envelope, type Harness } from './support.js';

function snapshot(schedule: ActivitySchedule, status: ActivitySnapshot['status'] = 'ACTIVE'): ActivitySnapshot {
  return {
    activityId: ACTIVITY,
    userId: USER,
    name: 'Morning Run',
    category: 'FITNESS',
    schedule,
    targetValue: null,
    targetUnit: null,
    status,
  };
}

function analyticsUpdated(activityId: string | undefined, extra: Partial<AnalyticsUpdatedData> = {}, eventId?: string) {
  return envelope<AnalyticsUpdatedData>(
    DetailTypes.AnalyticsUpdated,
    ANALYTICS_SOURCE,
    { userId: USER, ...(activityId ? { activityId } : {}), reason: 'ACTIVITY_LOGGED', summaryVersion: 7, ...extra },
    { eventId },
  );
}

function seed(h: Harness): void {
  h.activities.put(makeActivity());
  h.analytics.put(lateMorningStats());
}

describe('AnalyticsUpdated', () => {
  test("with an activityId it (re)generates that activity's recommendations", async () => {
    const h = buildHarness();
    seed(h);
    await h.handlers.onAnalyticsUpdated(analyticsUpdated(ACTIVITY));

    const pending = await h.service.list(TENANT, USER);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].type, 'TIMING');
    assert.deepEqual(h.publisher.types(), ['RecommendationGenerated']);
  });

  test('without an activityId (summary-level update) it does nothing', async () => {
    const h = buildHarness();
    seed(h);
    await h.handlers.onAnalyticsUpdated(analyticsUpdated(undefined, { reason: 'CHALLENGE_CHANGED', challengeId: 'c1' }));
    assert.equal(h.repo.all().length, 0);
    assert.equal(h.analytics.calls, 0);
    assert.equal(h.repo.events.size, 0);
  });

  test('a redelivered event is skipped (processed-event record)', async () => {
    const h = buildHarness();
    seed(h);
    const event = analyticsUpdated(ACTIVITY, {}, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    await h.handlers.onAnalyticsUpdated(event);
    assert.equal(h.analytics.calls, 1);
    assert.deepEqual([...h.repo.events.keys()], ['recommendation-service#aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']);
    const ttl = [...h.repo.events.values()][0];
    assert.ok(Math.abs(ttl - (Date.now() / 1000 + 30 * 86_400)) < 60, 'ttl is 30 days');

    await h.handlers.onAnalyticsUpdated(event);
    assert.equal(h.analytics.calls, 1, 'second delivery did no work');
    assert.equal(h.repo.all().length, 1);
  });

  test('a different event for the same activity is processed (and is idempotent in effect)', async () => {
    const h = buildHarness();
    seed(h);
    await h.handlers.onAnalyticsUpdated(analyticsUpdated(ACTIVITY));
    await h.handlers.onAnalyticsUpdated(analyticsUpdated(ACTIVITY));
    assert.equal(h.analytics.calls, 2);
    assert.equal(h.repo.all().length, 1, 'no duplicate recommendation');
    assert.equal(h.publisher.published.length, 1);
  });

  test('regenerates: a suggestion whose evidence vanished expires', async () => {
    const h = buildHarness();
    seed(h);
    await h.handlers.onAnalyticsUpdated(analyticsUpdated(ACTIVITY));
    h.analytics.put(makeStats({ doneMinutes: [360], missedMinutes: [] }));
    await h.handlers.onAnalyticsUpdated(analyticsUpdated(ACTIVITY));
    assert.deepEqual(await h.service.list(TENANT, USER), []);
    assert.deepEqual((await h.service.list(TENANT, USER, { status: 'EXPIRED' })).map((r) => r.type), ['TIMING']);
  });

  test('a failing run is not recorded, so SQS redelivery retries it', async () => {
    const h = buildHarness();
    seed(h);
    h.analytics.failWith = new Error('analytics down');
    const event = analyticsUpdated(ACTIVITY);
    await assert.rejects(() => h.handlers.onAnalyticsUpdated(event), /analytics down/);
    assert.equal(h.repo.events.size, 0);

    h.analytics.failWith = undefined;
    await h.handlers.onAnalyticsUpdated(event);
    assert.equal(h.repo.all().length, 1);
    assert.equal(h.repo.events.size, 1);
  });

  test('falls back to the payload userId when the event detail carries none', async () => {
    const h = buildHarness();
    seed(h);
    const data: AnalyticsUpdatedData = { userId: USER, activityId: ACTIVITY, reason: 'ACTIVITY_LOGGED', summaryVersion: 1 };
    await h.handlers.onAnalyticsUpdated(envelope(DetailTypes.AnalyticsUpdated, ANALYTICS_SOURCE, data, { userId: null }));
    assert.equal(h.repo.all().length, 1);
  });

  test('events without any user are acknowledged and ignored', async () => {
    const h = buildHarness();
    seed(h);
    const e = envelope(DetailTypes.ActivityArchived, ACTIVITY_SOURCE, { activityId: ACTIVITY } as ActivityArchivedData, { userId: null });
    await h.handlers.onActivityArchived(e);
    assert.equal(h.repo.events.size, 0);
  });
});

describe('ActivityScheduleChanged', () => {
  async function withTimingAndFrequency(h: Harness) {
    const dow = { 0: [1, 3], 1: [3, 1], 2: [1, 3], 3: [3, 1], 4: [0, 4], 5: [2, 2], 6: [4, 0] } as Record<number, [number, number]>;
    h.activities.put(makeActivity());
    h.analytics.put(lateMorningStats({ dow, last14Done: 4, last14Missed: 10 }));
    const recs = await h.service.generateFor(TENANT, USER, ACTIVITY);
    return { timing: recs.find((r) => r.type === 'TIMING')!, frequency: recs.find((r) => r.type === 'FREQUENCY')! };
  }

  function scheduleChanged(previous: ActivitySchedule, current: ActivitySchedule, eventId?: string) {
    return envelope<ActivityScheduleChangedData>(
      DetailTypes.ActivityScheduleChanged,
      ACTIVITY_SOURCE,
      { activityId: ACTIVITY, previous, current, reason: 'USER', activity: snapshot(current) },
      { eventId },
    );
  }

  test('expires only the PENDING recommendations whose current schedule no longer matches', async () => {
    const h = buildHarness();
    const { timing, frequency } = await withTimingAndFrequency(h);
    const previous = makeActivity().schedule;

    // the user moved the run to 07:00: the TIMING suggestion (made for 06:00) is stale, the FREQUENCY one is not
    await h.handlers.onActivityScheduleChanged(scheduleChanged(previous, { ...previous, preferredTime: '07:00' }));
    assert.equal((await h.service.get(TENANT, USER, timing.id)).status, 'EXPIRED');
    assert.equal((await h.service.get(TENANT, USER, frequency.id)).status, 'PENDING');

    // then the days changed: the FREQUENCY suggestion (made for DAILY) is stale now
    const moved = { ...previous, preferredTime: '07:00' };
    await h.handlers.onActivityScheduleChanged(scheduleChanged(moved, { ...moved, frequency: 'WEEKLY', daysOfWeek: [1, 2] }));
    assert.equal((await h.service.get(TENANT, USER, frequency.id)).status, 'EXPIRED');
  });

  test('a schedule change that still matches expires nothing (e.g. the echo of an accepted recommendation)', async () => {
    const h = buildHarness();
    const { timing, frequency } = await withTimingAndFrequency(h);
    const same = makeActivity().schedule;
    await h.handlers.onActivityScheduleChanged(scheduleChanged(same, { ...same, timezone: 'Europe/Berlin' }));
    assert.equal((await h.service.get(TENANT, USER, timing.id)).status, 'PENDING');
    assert.equal((await h.service.get(TENANT, USER, frequency.id)).status, 'PENDING');
  });

  test('is idempotent', async () => {
    const h = buildHarness();
    const { timing } = await withTimingAndFrequency(h);
    const previous = makeActivity().schedule;
    const event = scheduleChanged(previous, { ...previous, preferredTime: '07:00' }, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    await h.handlers.onActivityScheduleChanged(event);
    await h.handlers.onActivityScheduleChanged(event);
    assert.equal((await h.service.get(TENANT, USER, timing.id)).status, 'EXPIRED');
    assert.equal(h.repo.events.size, 1);
  });

  test('other activities are untouched', async () => {
    const h = buildHarness();
    await withTimingAndFrequency(h);
    h.activities.put(makeActivity({ id: OTHER_ACTIVITY, name: 'Other' }));
    h.analytics.put(lateMorningStats({ activityId: OTHER_ACTIVITY }));
    const [other] = await h.service.generateFor(TENANT, USER, OTHER_ACTIVITY);
    const previous = makeActivity().schedule;
    await h.handlers.onActivityScheduleChanged(scheduleChanged(previous, { ...previous, preferredTime: '07:00' }));
    assert.equal((await h.service.get(TENANT, USER, other.id)).status, 'PENDING');
  });
});

describe('ActivityCompleted / ActivityArchived', () => {
  test('expire every PENDING recommendation of the activity', async () => {
    for (const kind of ['completed', 'archived'] as const) {
      const h = buildHarness();
      seed(h);
      const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
      h.activities.put(makeActivity({ id: OTHER_ACTIVITY, name: 'Other' }));
      h.analytics.put(lateMorningStats({ activityId: OTHER_ACTIVITY }));
      const [other] = await h.service.generateFor(TENANT, USER, OTHER_ACTIVITY);

      if (kind === 'completed') {
        await h.handlers.onActivityCompleted(
          envelope<ActivityCompletedData>(DetailTypes.ActivityCompleted, ACTIVITY_SOURCE, {
            activityId: ACTIVITY,
            completedAt: '2026-11-29T10:00:00.000Z',
            activity: snapshot(makeActivity().schedule, 'COMPLETED'),
          }),
        );
      } else {
        await h.handlers.onActivityArchived(
          envelope<ActivityArchivedData>(DetailTypes.ActivityArchived, ACTIVITY_SOURCE, {
            activityId: ACTIVITY,
            activity: snapshot(makeActivity().schedule, 'ARCHIVED'),
          }),
        );
      }
      assert.equal((await h.service.get(TENANT, USER, rec.id)).status, 'EXPIRED', kind);
      assert.equal((await h.service.get(TENANT, USER, other.id)).status, 'PENDING', kind);
    }
  });

  test('history (accepted / dismissed) is kept', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    await h.service.dismiss(TENANT, USER, rec.id);
    await h.handlers.onActivityArchived(
      envelope<ActivityArchivedData>(DetailTypes.ActivityArchived, ACTIVITY_SOURCE, {
        activityId: ACTIVITY,
        activity: snapshot(makeActivity().schedule, 'ARCHIVED'),
      }),
    );
    assert.equal((await h.service.get(TENANT, USER, rec.id)).status, 'DISMISSED');
  });
});
