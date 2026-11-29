import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { BadGatewayException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import type { ActivityDto } from '@habitloop/contracts';
import { fingerprint } from '../engine/index.js';
import { ACTIVITY, OTHER_ACTIVITY, TENANT, USER, at, lateMorningStats, makeActivity, makeStats } from './fixtures.js';
import { buildHarness, type Harness } from './support.js';

const OTHER_USER = '99999999-9999-4999-8999-999999999999';
const OTHER_TENANT = '88888888-8888-4888-8888-888888888888';

/** The late-morning runner: scheduled 06:00, does it around 07:30 -> TIMING 07:30. */
function seed(h: Harness, activity: ActivityDto = makeActivity(), stats = lateMorningStats()): ActivityDto {
  h.activities.put(activity);
  h.analytics.put(stats);
  return activity;
}

const actor = { tenantId: TENANT, userId: USER, token: 'user-jwt' };

describe('generateFor', () => {
  test('creates a PENDING recommendation and publishes RecommendationGenerated', async () => {
    const h = buildHarness();
    seed(h);
    const recs = await h.service.generateFor(TENANT, USER, ACTIVITY);

    assert.equal(recs.length, 1);
    const rec = recs[0];
    assert.equal(rec.status, 'PENDING');
    assert.equal(rec.type, 'TIMING');
    assert.equal(rec.activityId, ACTIVITY);
    assert.equal(rec.activityName, 'Morning Run');
    assert.deepEqual(rec.suggested, { preferredTime: '07:30' });
    assert.equal(rec.respondedAt, null);
    assert.equal(rec.createdAt, '2026-11-29T10:00:00.000Z');
    assert.ok(!('fingerprint' in rec) && !('tenantId' in rec) && !('ttl' in rec), 'internal attributes are not exposed');

    const stored = h.repo.all()[0];
    assert.equal(stored.fingerprint, fingerprint(ACTIVITY, 'TIMING', { preferredTime: '07:30' }));
    assert.equal(stored.tenantId, TENANT);
    assert.equal(stored.userId, USER);
    assert.equal(stored.ttl, undefined, 'open recommendations never expire by TTL');

    assert.deepEqual(h.publisher.types(), ['RecommendationGenerated']);
    const event = h.publisher.published[0];
    assert.equal(event.source, 'habitloop.recommendation');
    assert.equal(event.detail.tenantId, TENANT);
    assert.equal(event.detail.userId, USER);
    assert.equal(event.detail.producer, 'recommendation-service');
    assert.deepEqual(event.detail.data, { recommendationId: rec.id, activityId: ACTIVITY, type: 'TIMING', title: 'Move "Morning Run" to 07:30' });
  });

  test('running again with the same data is a no-op (same id, no event, no write)', async () => {
    const h = buildHarness();
    seed(h);
    const [first] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    const saves = h.repo.saves;
    h.clock.advanceDays(1);
    const [second] = await h.service.generateFor(TENANT, USER, ACTIVITY);

    assert.equal(second.id, first.id);
    assert.equal(second.updatedAt, first.updatedAt);
    assert.equal(h.repo.saves, saves, 'nothing rewritten');
    assert.equal(h.repo.all().length, 1);
    assert.equal(h.publisher.published.length, 1);
  });

  test('same suggestion with fresh numbers is refreshed in place', async () => {
    const h = buildHarness();
    seed(h);
    const [first] = await h.service.generateFor(TENANT, USER, ACTIVITY);

    // two more completions at 07:30 -> same suggestion, higher sample size
    const more = lateMorningStats();
    more.recentDoneMinutes = [at('07:30'), at('07:30'), ...more.recentDoneMinutes];
    more.doneCount += 2;
    more.hourDone[7] += 2;
    h.analytics.put(more);
    h.clock.advanceDays(1);

    const [second] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    assert.equal(second.id, first.id, 'same recommendation');
    assert.deepEqual(second.suggested, first.suggested);
    assert.equal(second.evidence.doneCount, 14);
    assert.equal(second.evidence.doneInWindow, 12);
    assert.equal(second.createdAt, first.createdAt);
    assert.equal(second.updatedAt, '2026-11-30T10:00:00.000Z');
    assert.equal(h.repo.all().length, 1);
    assert.equal(h.publisher.published.length, 1, 'no second RecommendationGenerated');
  });

  test('a changed suggestion expires the old recommendation and creates a new one', async () => {
    const h = buildHarness();
    seed(h);
    const [first] = await h.service.generateFor(TENANT, USER, ACTIVITY);

    // the user now does it around 08:15
    h.analytics.put(makeStats({
      doneMinutes: Array.from({ length: 12 }, (_, i) => at('08:05') + (i % 4) * 5),
      missedMinutes: [at('06:00'), at('06:00')],
    }));
    const [second] = await h.service.generateFor(TENANT, USER, ACTIVITY);

    assert.notEqual(second.id, first.id);
    assert.deepEqual(second.suggested, { preferredTime: '08:15' });
    assert.equal((await h.service.get(TENANT, USER, first.id)).status, 'EXPIRED');
    const old = h.repo.all().find((r) => r.id === first.id);
    assert.ok(old?.ttl && old.ttl > Date.parse('2026-11-29T10:00:00Z') / 1000, 'closed recommendations get a retention TTL');
    assert.deepEqual(h.publisher.types(), ['RecommendationGenerated', 'RecommendationGenerated']);
  });

  test('a recommendation whose evidence disappeared is expired', async () => {
    const h = buildHarness();
    seed(h);
    const [first] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    h.analytics.put(makeStats({ doneMinutes: [at('06:00')] })); // too little data now
    assert.deepEqual(await h.service.generateFor(TENANT, USER, ACTIVITY), []);
    assert.equal((await h.service.get(TENANT, USER, first.id)).status, 'EXPIRED');
  });

  test('(h) non-ACTIVE activities get no recommendations and their PENDING ones expire', async () => {
    for (const status of ['PAUSED', 'COMPLETED', 'ARCHIVED'] as const) {
      const h = buildHarness();
      seed(h);
      const [first] = await h.service.generateFor(TENANT, USER, ACTIVITY);
      h.activities.put(makeActivity({ status }));
      h.analytics.calls = 0;

      assert.deepEqual(await h.service.generateFor(TENANT, USER, ACTIVITY), [], status);
      assert.equal((await h.service.get(TENANT, USER, first.id)).status, 'EXPIRED', status);
      assert.equal(h.analytics.calls, 0, 'the engine is not even consulted');
    }
  });

  test('a missing activity (404) expires its PENDING recommendations', async () => {
    const h = buildHarness();
    seed(h);
    const [first] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    h.activities.activities.clear();
    assert.deepEqual(await h.service.generateFor(TENANT, USER, ACTIVITY), []);
    assert.equal((await h.service.get(TENANT, USER, first.id)).status, 'EXPIRED');
  });

  test('an activity of another user is never analysed for this user', async () => {
    const h = buildHarness();
    seed(h, makeActivity({ userId: OTHER_USER }));
    assert.deepEqual(await h.service.generateFor(TENANT, USER, ACTIVITY), []);
    assert.equal(h.repo.all().length, 0);
  });

  test('no statistics yet (analytics 404) -> no recommendations, no error', async () => {
    const h = buildHarness();
    h.activities.put(makeActivity());
    assert.deepEqual(await h.service.generateFor(TENANT, USER, ACTIVITY), []);
  });

  test('upstream failures propagate (so the SQS message is retried) and change nothing', async () => {
    const h = buildHarness();
    seed(h);
    const [first] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    h.analytics.failWith = new BadGatewayException('analytics-service is unavailable');
    await assert.rejects(() => h.service.generateFor(TENANT, USER, ACTIVITY), BadGatewayException);
    assert.equal((await h.service.get(TENANT, USER, first.id)).status, 'PENDING');
  });

  test('a dismissed suggestion is suppressed for 7 days, then proposed again', async () => {
    const h = buildHarness();
    seed(h);
    const [first] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    await h.service.dismiss(TENANT, USER, first.id, 'not now');

    h.clock.advanceDays(6);
    assert.deepEqual(await h.service.generateFor(TENANT, USER, ACTIVITY), [], 'within the cool-down');
    assert.equal(h.repo.all().length, 1);

    h.clock.advanceDays(2); // day 8
    const [again] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    assert.notEqual(again.id, first.id);
    assert.equal(again.status, 'PENDING');
    assert.equal(h.publisher.published.filter((e) => e.detailType === 'RecommendationGenerated').length, 2);
  });

  test('the cool-down is configurable and only applies to the same suggestion', async () => {
    const h = buildHarness({ dismissCooldownDays: 1 });
    seed(h);
    const [first] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    await h.service.dismiss(TENANT, USER, first.id);
    h.clock.advanceDays(2);
    assert.equal((await h.service.generateFor(TENANT, USER, ACTIVITY)).length, 1);

    // a different suggestion is never suppressed by an old dismissal
    const h2 = buildHarness();
    seed(h2);
    const [a] = await h2.service.generateFor(TENANT, USER, ACTIVITY);
    await h2.service.dismiss(TENANT, USER, a.id);
    h2.analytics.put(makeStats({ doneMinutes: Array.from({ length: 12 }, (_, i) => at('08:05') + (i % 4) * 5), missedMinutes: [at('06:00')] }));
    const [b] = await h2.service.generateFor(TENANT, USER, ACTIVITY);
    assert.deepEqual(b.suggested, { preferredTime: '08:15' });
  });

  test('concurrent runs for one activity create a single recommendation', async () => {
    const h = buildHarness();
    seed(h);
    await Promise.all(Array.from({ length: 5 }, () => h.service.generateFor(TENANT, USER, ACTIVITY)));
    assert.equal(h.repo.all().length, 1);
    assert.equal(h.publisher.published.length, 1);
  });

  test('duplicates left behind by a cross-process race are collapsed (oldest wins)', async () => {
    const h = buildHarness();
    seed(h);
    const [first] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    const stored = h.repo.all()[0];
    await h.repo.save({ ...stored, id: '55555555-5555-4555-8555-555555555555', createdAt: '2026-11-29T10:00:01.000Z', updatedAt: '2026-11-29T10:00:01.000Z' });
    assert.equal(h.repo.all().filter((r) => r.status === 'PENDING').length, 2);

    const recs = await h.service.generateFor(TENANT, USER, ACTIVITY);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].id, first.id);
    assert.equal(h.repo.all().filter((r) => r.status === 'PENDING').length, 1);
  });

  test('a bus outage never fails the lifecycle', async () => {
    const h = buildHarness();
    seed(h);
    h.publisher.fail = true;
    const recs = await h.service.generateFor(TENANT, USER, ACTIVITY);
    assert.equal(recs.length, 1);
    assert.equal(h.repo.all().length, 1);
  });
});

describe('accept', () => {
  test('applies the suggestion as the user, then marks it ACCEPTED', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);

    const result = await h.service.accept(actor, rec.id);

    assert.equal(h.activities.applied.length, 1);
    const call = h.activities.applied[0];
    assert.equal(call.token, 'user-jwt', "the user's own JWT is forwarded");
    assert.equal(call.activityId, ACTIVITY);
    assert.deepEqual(call.body, { preferredTime: '07:30', reason: 'RECOMMENDATION', recommendationId: rec.id });

    assert.equal(result.recommendation.status, 'ACCEPTED');
    assert.ok(result.recommendation.respondedAt);
    assert.equal(result.activity.schedule.preferredTime, '07:30');
    assert.equal((await h.service.get(TENANT, USER, rec.id)).status, 'ACCEPTED');
    assert.equal(h.repo.all()[0].ttl !== undefined, true);
    assert.deepEqual(h.publisher.types(), ['RecommendationGenerated', 'RecommendationAccepted']);
    assert.deepEqual(h.publisher.published[1].detail.data, {
      recommendationId: rec.id,
      activityId: ACTIVITY,
      type: 'TIMING',
      previous: { preferredTime: '06:00' },
      suggested: { preferredTime: '07:30' },
    });
  });

  test('a second accept is a 409', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    await h.service.accept(actor, rec.id);
    await assert.rejects(() => h.service.accept(actor, rec.id), ConflictException);
    assert.equal(h.activities.applied.length, 1, 'the schedule is not applied twice');
  });

  test('double-click: concurrent accepts apply the schedule once', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    const results = await Promise.allSettled([h.service.accept(actor, rec.id), h.service.accept(actor, rec.id)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(h.activities.applied.length, 1);
  });

  test('on an upstream failure the recommendation stays PENDING and the status is propagated', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);

    h.activities.applyError = new BadGatewayException('activity-service is unavailable');
    await assert.rejects(
      () => h.service.accept(actor, rec.id),
      (err: unknown) => err instanceof HttpException && err.getStatus() === 502,
    );
    h.activities.applyError = new HttpException({ statusCode: 409, message: 'Activity is archived' }, 409);
    await assert.rejects(
      () => h.service.accept(actor, rec.id),
      (err: unknown) => err instanceof HttpException && err.getStatus() === 409,
    );

    const after = await h.service.get(TENANT, USER, rec.id);
    assert.equal(after.status, 'PENDING');
    assert.equal(after.respondedAt, null);
    assert.deepEqual(h.publisher.types(), ['RecommendationGenerated'], 'no RecommendationAccepted');

    // and it can still be accepted once the upstream recovers
    h.activities.applyError = undefined;
    assert.equal((await h.service.accept(actor, rec.id)).recommendation.status, 'ACCEPTED');
  });

  test('other PENDING recommendations of the activity whose current no longer matches are expired', async () => {
    const h = buildHarness();
    // DAILY 06:00, late-morning pattern AND 4 of the last 14 days done -> TIMING + FREQUENCY
    const dow = { 0: [1, 3], 1: [3, 1], 2: [1, 3], 3: [3, 1], 4: [0, 4], 5: [2, 2], 6: [4, 0] } as Record<number, [number, number]>;
    seed(h, makeActivity(), lateMorningStats({ dow, last14Done: 4, last14Missed: 10 }));
    const recs = await h.service.generateFor(TENANT, USER, ACTIVITY);
    assert.deepEqual(recs.map((r) => r.type).sort(), ['FREQUENCY', 'TIMING']);
    const timing = recs.find((r) => r.type === 'TIMING')!;
    const frequency = recs.find((r) => r.type === 'FREQUENCY')!;

    // accepting TIMING changes preferredTime only -> the FREQUENCY suggestion (daysOfWeek) is still valid
    await h.service.accept(actor, timing.id);
    assert.equal((await h.service.get(TENANT, USER, frequency.id)).status, 'PENDING');

    // accepting FREQUENCY afterwards changes the days; nothing else is pending
    const result = await h.service.accept(actor, frequency.id);
    assert.deepEqual(result.activity.schedule.daysOfWeek, [1, 3, 6]);
    assert.equal(result.activity.schedule.frequency, 'WEEKLY');
  });

  test('accepting one recommendation expires a sibling made for the previous schedule', async () => {
    const h = buildHarness();
    seed(h);
    const [timing] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    // a hand-made sibling: a FREQUENCY recommendation computed for DAILY, plus one for the old preferred time
    const stored = h.repo.all()[0];
    const stale = { ...stored, id: '66666666-6666-4666-8666-666666666666', type: 'DAYS' as const, current: { preferredTime: '06:00' }, suggested: { preferredTime: '09:00' }, fingerprint: 'x:DAYS:y' };
    const unaffected = { ...stored, id: '77777777-7777-4777-8777-777777777777', type: 'FREQUENCY' as const, current: { frequency: 'DAILY' as const }, suggested: { frequency: 'WEEKLY' as const, daysOfWeek: [1] }, fingerprint: 'x:FREQUENCY:y' };
    await h.repo.save(stale);
    await h.repo.save(unaffected);

    await h.service.accept(actor, timing.id);
    assert.equal((await h.service.get(TENANT, USER, stale.id)).status, 'EXPIRED', 'its current preferredTime 06:00 is gone');
    assert.equal((await h.service.get(TENANT, USER, unaffected.id)).status, 'PENDING', 'still describes the schedule');
  });

  test('a bus outage does not undo an accepted recommendation', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    h.publisher.fail = true;
    const result = await h.service.accept(actor, rec.id);
    assert.equal(result.recommendation.status, 'ACCEPTED');
  });

  test('unknown ids are 404', async () => {
    const h = buildHarness();
    await assert.rejects(() => h.service.accept(actor, '12345678-1234-4234-8234-123456789012'), NotFoundException);
  });
});

describe('dismiss', () => {
  test('marks the recommendation DISMISSED and publishes RecommendationDismissed', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);

    const dismissed = await h.service.dismiss(TENANT, USER, rec.id, 'I prefer mornings');
    assert.equal(dismissed.status, 'DISMISSED');
    assert.ok(dismissed.respondedAt);
    assert.equal(h.activities.applied.length, 0, 'the schedule is untouched');
    assert.deepEqual(h.publisher.types(), ['RecommendationGenerated', 'RecommendationDismissed']);
    assert.deepEqual(h.publisher.published[1].detail.data, { recommendationId: rec.id, activityId: ACTIVITY, type: 'TIMING', reason: 'I prefer mornings' });
  });

  test('the reason is optional', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    await h.service.dismiss(TENANT, USER, rec.id);
    assert.deepEqual(h.publisher.published[1].detail.data, { recommendationId: rec.id, activityId: ACTIVITY, type: 'TIMING' });
  });

  test('dismissing twice, or accepting after a dismissal, is a 409', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    await h.service.dismiss(TENANT, USER, rec.id);
    await assert.rejects(() => h.service.dismiss(TENANT, USER, rec.id), ConflictException);
    await assert.rejects(() => h.service.accept(actor, rec.id), ConflictException);
    assert.equal(h.activities.applied.length, 0);
  });

  test('an expired recommendation can neither be accepted nor dismissed', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    await h.service.expireStale(TENANT, USER, ACTIVITY);
    await assert.rejects(() => h.service.accept(actor, rec.id), ConflictException);
    await assert.rejects(() => h.service.dismiss(TENANT, USER, rec.id), ConflictException);
  });

  test('closing a recommendation never overwrites a concurrent accept', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    // another process accepts it between our read and our write: flip the stored status right after the list call
    const list = h.repo.list.bind(h.repo);
    h.repo.list = async (...args) => {
      const result = await list(...args);
      const [key, stored] = [...h.repo.items.entries()][0];
      h.repo.items.set(key, { ...stored, status: 'ACCEPTED' });
      return result;
    };
    assert.equal(await h.service.expireStale(TENANT, USER, ACTIVITY), 0, 'the conditional write is refused');
    assert.equal((await h.service.get(TENANT, USER, rec.id)).status, 'ACCEPTED');
  });
});

describe('tenant and user isolation', () => {
  test("another user (same tenant) or tenant sees nothing and cannot act on someone else's recommendation", async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);

    for (const [tenantId, userId] of [[TENANT, OTHER_USER], [OTHER_TENANT, USER], [OTHER_TENANT, OTHER_USER]]) {
      assert.deepEqual(await h.service.list(tenantId, userId, { status: 'all' }), []);
      await assert.rejects(() => h.service.get(tenantId, userId, rec.id), NotFoundException);
      await assert.rejects(() => h.service.dismiss(tenantId, userId, rec.id), NotFoundException);
      await assert.rejects(() => h.service.accept({ tenantId, userId, token: 't' }, rec.id), NotFoundException);
    }
    assert.equal((await h.service.get(TENANT, USER, rec.id)).status, 'PENDING');
    assert.equal(h.activities.applied.length, 0);
  });
});

describe('list', () => {
  async function history(): Promise<Harness> {
    const h = buildHarness();
    // two activities: A -> TIMING (pending), B -> TIMING, then dismissed, C -> accepted
    seed(h);
    const b = makeActivity({ id: OTHER_ACTIVITY, name: 'Evening Read', schedule: { preferredTime: '18:00' } });
    h.activities.put(b);
    h.analytics.put(makeStats({
      activityId: OTHER_ACTIVITY,
      name: 'Evening Read',
      doneMinutes: Array.from({ length: 4 }, () => at('20:00')),
      missedMinutes: [at('18:00'), at('18:00'), at('18:00'), at('18:00'), at('18:00'), at('18:00'), at('18:00'), at('18:00')],
    }));
    await h.service.generateFor(TENANT, USER, ACTIVITY);
    h.clock.advanceDays(1);
    const [recB] = await h.service.generateFor(TENANT, USER, OTHER_ACTIVITY);
    h.clock.advanceDays(1);
    await h.service.dismiss(TENANT, USER, recB.id);
    return h;
  }

  test('defaults to PENDING; status=all returns PENDING first, then history by last change', async () => {
    const h = await history();
    const pending = await h.service.list(TENANT, USER);
    assert.deepEqual(pending.map((r) => r.status), ['PENDING']);
    assert.equal(pending[0].activityId, ACTIVITY);

    const all = await h.service.list(TENANT, USER, { status: 'all' });
    assert.deepEqual(all.map((r) => r.status), ['PENDING', 'DISMISSED']);
    assert.deepEqual((await h.service.list(TENANT, USER, { status: 'DISMISSED' })).map((r) => r.activityName), ['Evening Read']);
    assert.deepEqual(await h.service.list(TENANT, USER, { status: 'ACCEPTED' }), []);
  });

  test('can be filtered by activity', async () => {
    const h = await history();
    const forB = await h.service.list(TENANT, USER, { status: 'all', activityId: OTHER_ACTIVITY });
    assert.deepEqual(forB.map((r) => r.activityId), [OTHER_ACTIVITY]);
  });

  test('PENDING are sorted by confidence (desc), then newest first', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    const stored = h.repo.all()[0];
    const lower = { ...stored, id: '55555555-5555-4555-8555-555555555551', confidence: 0.5, fingerprint: 'a', createdAt: '2026-12-01T00:00:00.000Z' };
    const tieOlder = { ...stored, id: '55555555-5555-4555-8555-555555555552', confidence: 0.5, fingerprint: 'b', createdAt: '2026-11-01T00:00:00.000Z' };
    await h.repo.save(lower);
    await h.repo.save(tieOlder);
    const ids = (await h.service.list(TENANT, USER)).map((r) => r.id);
    assert.deepEqual(ids, [rec.id, lower.id, tieOlder.id]);
  });

  test('unknown id is 404', async () => {
    const h = buildHarness();
    await assert.rejects(() => h.service.get(TENANT, USER, '12345678-1234-4234-8234-123456789012'), NotFoundException);
  });
});

describe('refreshAll', () => {
  test('generates for every ACTIVE activity and returns the PENDING recommendations', async () => {
    const h = buildHarness();
    seed(h);
    h.activities.put(makeActivity({ id: OTHER_ACTIVITY, name: 'Paused one', status: 'PAUSED' }));
    h.analytics.put(lateMorningStats({ activityId: OTHER_ACTIVITY }));

    const recs = await h.service.refreshAll(TENANT, USER);
    assert.deepEqual(recs.map((r) => r.activityId), [ACTIVITY]);
    assert.equal(recs[0].type, 'TIMING');

    // a second refresh is stable
    const again = await h.service.refreshAll(TENANT, USER);
    assert.deepEqual(again.map((r) => r.id), recs.map((r) => r.id));
  });

  test('expires PENDING recommendations of activities that are no longer ACTIVE', async () => {
    const h = buildHarness();
    seed(h);
    const [rec] = await h.service.generateFor(TENANT, USER, ACTIVITY);
    h.activities.put(makeActivity({ status: 'PAUSED' }));
    assert.deepEqual(await h.service.refreshAll(TENANT, USER), []);
    assert.equal((await h.service.get(TENANT, USER, rec.id)).status, 'EXPIRED');
  });

  test('keeps going when one activity cannot be analysed, but surfaces a total outage', async () => {
    const h = buildHarness();
    seed(h);
    h.activities.put(makeActivity({ id: OTHER_ACTIVITY, name: 'Broken' }));
    h.analytics.put(lateMorningStats({ activityId: OTHER_ACTIVITY }));
    h.analytics.failFor.add(OTHER_ACTIVITY);
    const recs = await h.service.refreshAll(TENANT, USER);
    assert.deepEqual(recs.map((r) => r.activityId), [ACTIVITY]);

    h.analytics.failWith = new BadGatewayException('analytics-service is unavailable');
    await assert.rejects(() => h.service.refreshAll(TENANT, USER), BadGatewayException);
  });

  test('propagates an activity-service failure', async () => {
    const h = buildHarness();
    h.activities.listError = new BadGatewayException('activity-service is unavailable');
    await assert.rejects(() => h.service.refreshAll(TENANT, USER), BadGatewayException);
  });

  test('only touches the caller (another user with the same activity id is untouched)', async () => {
    const h = buildHarness();
    seed(h);
    await h.service.generateFor(TENANT, USER, ACTIVITY);
    assert.deepEqual(await h.service.refreshAll(TENANT, OTHER_USER), []);
    assert.equal((await h.service.list(TENANT, USER)).length, 1);
  });
});
