import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { SqsConsumer } from '@habitloop/common';
import type { TenantDb } from '@habitloop/common/typeorm';
import {
  DetailTypes,
  EventSources,
  type ActivityLoggedData,
  type ChallengeJoinedData,
  type EventBridgeEnvelope,
  type UserProfileUpdatedData,
} from '@habitloop/contracts';
import { ChallengeEventsConsumer } from '../events/challenge-events.consumer.js';
import { challengeCreatedEvent, challengeJoinedEvent, challengeLeftEvent, inviteRespondedEvent, inviteSentEvent } from '../events/challenge-events.js';
import { FeedItemEntity } from '../entities/feed-item.entity.js';
import { InviteEntity } from '../entities/invite.entity.js';
import { ParticipantEntity } from '../entities/participant.entity.js';
import { dateOnly, iso, toChallengeDto } from '../mappers.js';
import { FakeTenantDb, InMemoryManager, makeChallenge, makeUser } from './fakes.js';

// ---- event builders -------------------------------------------------------------------------

test('event builders produce challenge events with source, tenant, actor and snapshot', () => {
  const user = makeUser();
  const challenge = makeChallenge({ ownerId: user.userId });
  const activityId = randomUUID();
  const at = new Date('2026-11-29T10:00:00.000Z');

  const created = challengeCreatedEvent(user, challenge);
  assert.equal(created.source, EventSources.CHALLENGE);
  assert.equal(created.detailType, DetailTypes.ChallengeCreated);
  assert.equal(created.detail.tenantId, user.tenantId);
  assert.equal(created.detail.userId, user.userId);
  assert.equal(created.detail.producer, 'challenge-service');
  assert.deepEqual(created.detail.data.challenge, {
    challengeId: challenge.id,
    title: challenge.title,
    visibility: 'PUBLIC',
    ownerId: user.userId,
    startDate: challenge.startDate,
    endDate: challenge.endDate,
    goalCount: challenge.goalCount,
  });

  const joined = challengeJoinedEvent(user, challenge, activityId, at);
  const data: ChallengeJoinedData = joined.detail.data;
  assert.equal(joined.detailType, DetailTypes.ChallengeJoined);
  assert.equal(joined.detail.occurredAt, at.toISOString());
  assert.deepEqual([data.challengeId, data.userId, data.displayName, data.activityId, data.joinedAt], [challenge.id, user.userId, user.name, activityId, at.toISOString()]);

  const left = challengeLeftEvent(user, challenge.id, at);
  assert.equal(left.detailType, DetailTypes.ChallengeLeft);
  assert.deepEqual(left.detail.data, { challengeId: challenge.id, userId: user.userId, leftAt: at.toISOString() });

  assert.notEqual(created.detail.eventId, joined.detail.eventId, 'every event has its own id');
});

test('invite event builders', () => {
  const user = makeUser();
  const invite = Object.assign(new InviteEntity(), { id: randomUUID(), challengeId: randomUUID(), inviterId: user.userId, inviteeId: randomUUID() });
  const sent = inviteSentEvent(user, invite, '30 Day Steps');
  assert.equal(sent.detailType, DetailTypes.ChallengeInviteSent);
  assert.deepEqual(sent.detail.data, {
    inviteId: invite.id,
    challengeId: invite.challengeId,
    challengeTitle: '30 Day Steps',
    inviterId: user.userId,
    inviteeId: invite.inviteeId,
  });
  const responded = inviteRespondedEvent({ userId: invite.inviteeId, tenantId: user.tenantId }, invite, 'DECLINED');
  assert.equal(responded.detail.userId, invite.inviteeId);
  assert.deepEqual(responded.detail.data, { inviteId: invite.id, challengeId: invite.challengeId, inviteeId: invite.inviteeId, status: 'DECLINED' });
});

// ---- mappers --------------------------------------------------------------------------------

test('dateOnly normalises strings and driver Date objects (local midnight) to YYYY-MM-DD', () => {
  assert.equal(dateOnly('2026-12-01'), '2026-12-01');
  assert.equal(dateOnly('2026-12-01T00:00:00.000Z'), '2026-12-01');
  assert.equal(dateOnly(new Date(2026, 11, 1)), '2026-12-01');
  assert.equal(iso('2026-12-01T00:00:00Z'), '2026-12-01T00:00:00.000Z');
});

test('toChallengeDto derives status and the viewer fields', () => {
  const challenge = makeChallenge({ startDate: '2026-12-01', endDate: '2026-12-30' });
  const participant = Object.assign(new ParticipantEntity(), { status: 'ACTIVE', activityId: 'act-1' });
  const left = Object.assign(new ParticipantEntity(), { status: 'LEFT', activityId: 'act-0' });

  const joined = toChallengeDto(challenge, { participantCount: 3, participant, pendingInviteId: undefined }, '2026-12-10');
  assert.deepEqual([joined.status, joined.joined, joined.myActivityId, joined.pendingInviteId, joined.participantCount], ['ACTIVE', true, 'act-1', null, 3]);

  const invited = toChallengeDto(challenge, { participantCount: 0, participant: left, pendingInviteId: 'inv-1' }, '2026-11-01');
  assert.deepEqual([invited.status, invited.joined, invited.myActivityId, invited.pendingInviteId], ['UPCOMING', false, null, 'inv-1']);
  assert.equal(toChallengeDto(challenge, { participantCount: 0 }, '2027-01-01').status, 'ENDED');
});

// ---- SQS consumer ---------------------------------------------------------------------------

function consumerSetup() {
  const manager = new InMemoryManager();
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const processed = new Set<string>();
  // markProcessed() issues an INSERT .. ON CONFLICT DO NOTHING RETURNING; the profile handler issues UPDATEs
  const baseQuery = manager.query.bind(manager);
  manager.query = async (sql: string, params: unknown[] = []): Promise<unknown> => {
    if (sql.includes('INSERT INTO processed_events')) {
      const key = `${String(params[1])}:${String(params[0])}`;
      if (processed.has(key)) return [];
      processed.add(key);
      return [{ event_id: params[0] }];
    }
    if (sql.startsWith('UPDATE')) {
      queries.push({ sql, params });
      return [[], 0];
    }
    return baseQuery(sql, params);
  };
  const db = new FakeTenantDb(manager);
  const registered: string[] = [];
  const sqs = {
    on(detailType: string): unknown {
      registered.push(detailType);
      return this;
    },
  };
  const consumer = new ChallengeEventsConsumer(sqs as unknown as SqsConsumer, db.asTenantDb() as TenantDb);
  return { manager, db, queries, consumer, registered };
}

function envelope<T>(detailType: string, data: T, overrides: { eventId?: string; userId?: string | undefined; tenantId?: string } = {}): EventBridgeEnvelope<T> {
  const userId = 'userId' in overrides ? overrides.userId : randomUUID();
  return {
    version: '0',
    id: randomUUID(),
    'detail-type': detailType,
    source: 'habitloop.test',
    account: '000000000000',
    time: new Date().toISOString(),
    region: 'us-east-1',
    resources: [],
    detail: {
      eventId: overrides.eventId ?? randomUUID(),
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      tenantId: overrides.tenantId ?? '11111111-1111-4111-8111-111111111111',
      ...(userId ? { userId } : {}),
      producer: 'test',
      data,
    },
  };
}

/** Activity created when the seeded participant joined (check-ins must come from this activity). */
const PARTICIPANT_ACTIVITY_ID = 'aaaaaaaa-0000-4000-8000-000000000001';

const logged = (overrides: Partial<ActivityLoggedData> = {}): ActivityLoggedData => ({
  logId: randomUUID(),
  activityId: PARTICIPANT_ACTIVITY_ID,
  activityName: '10K Steps',
  category: 'FITNESS',
  status: 'DONE',
  occurredAt: new Date().toISOString(),
  localDate: '2026-11-29',
  localMinute: 420,
  dow: 0,
  source: 'MANUAL',
  schedule: { frequency: 'DAILY', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], preferredTime: '07:00', timezone: 'UTC' },
  ...overrides,
});

function seedParticipant(manager: InMemoryManager, challengeId: string, userId: string, status: 'ACTIVE' | 'LEFT' = 'ACTIVE'): void {
  manager.table(ParticipantEntity).push(
    Object.assign(new ParticipantEntity(), { challengeId, userId, tenantId: 't', displayName: 'Mei', activityId: PARTICIPANT_ACTIVITY_ID, status, joinedAt: new Date(), leftAt: null }),
  );
}

test('consumer registers handlers for ActivityLogged and UserProfileUpdated', () => {
  const { consumer, registered } = consumerSetup();
  consumer.onModuleInit();
  assert.deepEqual(registered, [DetailTypes.ActivityLogged, DetailTypes.UserProfileUpdated]);
});

test('ActivityLogged (DONE, challenge activity) -> CHECKED_IN feed item with the participant display name', async () => {
  const { consumer, manager, db } = consumerSetup();
  const challengeId = randomUUID();
  const userId = randomUUID();
  seedParticipant(manager, challengeId, userId);

  await consumer.onActivityLogged(envelope(DetailTypes.ActivityLogged, logged({ challengeId }), { userId, tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }));

  const feed = manager.table(FeedItemEntity);
  assert.equal(feed.length, 1);
  assert.deepEqual([feed[0]?.type, feed[0]?.message, feed[0]?.displayName, feed[0]?.challengeId, feed[0]?.userId], ['CHECKED_IN', 'Mei checked in: 10K Steps', 'Mei', challengeId, userId]);
  assert.equal(feed[0]?.tenantId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'tenant comes from the event');
  assert.deepEqual(db.tenants, ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']);
});

test('ActivityLogged is idempotent per eventId', async () => {
  const { consumer, manager } = consumerSetup();
  const challengeId = randomUUID();
  const userId = randomUUID();
  seedParticipant(manager, challengeId, userId);
  const event = envelope(DetailTypes.ActivityLogged, logged({ challengeId }), { userId });

  await consumer.onActivityLogged(event);
  await consumer.onActivityLogged(event);
  await consumer.onActivityLogged(structuredClone(event));

  assert.equal(manager.table(FeedItemEntity).length, 1);
});

test('ActivityLogged is ignored for MISSED logs, non-challenge activities, re-saved DONE days, unknown / departed participants', async () => {
  const { consumer, manager } = consumerSetup();
  const challengeId = randomUUID();
  const userId = randomUUID();
  seedParticipant(manager, challengeId, userId);
  const leaverId = randomUUID();
  seedParticipant(manager, challengeId, leaverId, 'LEFT');

  await consumer.onActivityLogged(envelope(DetailTypes.ActivityLogged, logged({ challengeId, status: 'MISSED' }), { userId }));
  await consumer.onActivityLogged(envelope(DetailTypes.ActivityLogged, logged(), { userId }));
  await consumer.onActivityLogged(envelope(DetailTypes.ActivityLogged, logged({ challengeId, previousStatus: 'DONE' }), { userId }));
  await consumer.onActivityLogged(envelope(DetailTypes.ActivityLogged, logged({ challengeId }), { userId: randomUUID() }));
  await consumer.onActivityLogged(envelope(DetailTypes.ActivityLogged, logged({ challengeId }), { userId: leaverId }));
  await consumer.onActivityLogged(envelope(DetailTypes.ActivityLogged, logged({ challengeId }), { userId: undefined }));
  assert.equal(manager.table(FeedItemEntity).length, 0);

  // a MISSED -> DONE correction IS a new check-in
  await consumer.onActivityLogged(envelope(DetailTypes.ActivityLogged, logged({ challengeId, previousStatus: 'MISSED' }), { userId }));
  assert.equal(manager.table(FeedItemEntity).length, 1);
});

test('UserProfileUpdated refreshes participant, owner and pending-invite names, once per event', async () => {
  const { consumer, queries } = consumerSetup();
  const userId = randomUUID();
  const event = envelope<UserProfileUpdatedData>(DetailTypes.UserProfileUpdated, { userId, displayName: 'Mei T.', timezone: 'Asia/Tokyo' }, { userId });

  await consumer.onUserProfileUpdated(event);

  assert.equal(queries.length, 4);
  assert.ok(queries.every((q) => q.params[0] === userId && q.params[1] === 'Mei T.'));
  assert.ok(queries[0]?.sql.includes('challenge_participants SET display_name'));
  assert.ok(queries[1]?.sql.includes('challenges SET owner_name'));
  assert.ok(queries[2]?.sql.includes('inviter_name') && queries[2].sql.includes(`status = 'PENDING'`));
  assert.ok(queries[3]?.sql.includes('invitee_name') && queries[3].sql.includes(`status = 'PENDING'`));

  await consumer.onUserProfileUpdated(event);
  assert.equal(queries.length, 4, 'a redelivered event is not applied twice');
});

test('UserProfileUpdated without a display name does nothing', async () => {
  const { consumer, queries } = consumerSetup();
  await consumer.onUserProfileUpdated(envelope<UserProfileUpdatedData>(DetailTypes.UserProfileUpdated, { userId: randomUUID(), displayName: '', timezone: 'UTC' }));
  assert.equal(queries.length, 0);
});

test("ActivityLogged from an activity that is not the participant's challenge activity is ignored (no forged check-ins)", async () => {
  const { consumer, manager } = consumerSetup();
  const challengeId = randomUUID();
  const userId = randomUUID();
  seedParticipant(manager, challengeId, userId);
  await consumer.onActivityLogged(envelope(DetailTypes.ActivityLogged, logged({ challengeId, activityId: randomUUID(), activityName: "SPAM" }), { userId }));
  assert.equal(manager.table(FeedItemEntity).length, 0);
});
