import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '@habitloop/common';
import { addDays, todayIn, type ChallengeJoinedData } from '@habitloop/contracts';
import { ChallengesService } from '../challenges/challenges.service.js';
import { InvitesService } from '../challenges/invites.service.js';
import { ParticipationService } from '../challenges/participation.service.js';
import type { UserDirectory } from '../clients/user-directory.js';
import type { CreateChallengeDto } from '../dto/challenges.dto.js';
import { ChallengeEntity } from '../entities/challenge.entity.js';
import { FeedItemEntity } from '../entities/feed-item.entity.js';
import { InviteEntity } from '../entities/invite.entity.js';
import { ParticipantEntity } from '../entities/participant.entity.js';
import { FakeActivityClient, FakeOutbox, FakeTenantDb, InMemoryManager, makeChallenge, makeUser } from './fakes.js';

/** The real services running against an in-memory EntityManager (transactions roll back on error). */
function setup() {
  const manager = new InMemoryManager();
  const db = new FakeTenantDb(manager);
  const outbox = new FakeOutbox();
  const activities = new FakeActivityClient();
  const directory = {
    names: new Map<string, string>(),
    async lookup(_tenantId: string, ids: string[]) {
      return ids.filter((id) => this.names.has(id)).map((id) => ({ id, displayName: this.names.get(id) ?? '', timezone: 'UTC' }));
    },
  };
  return {
    manager,
    db,
    outbox,
    activities,
    directory,
    challenges: new ChallengesService(db.asTenantDb(), outbox.asOutbox(), activities.asClient()),
    participation: new ParticipationService(db.asTenantDb(), outbox.asOutbox(), activities.asClient()),
    invites: new InvitesService(db.asTenantDb(), outbox.asOutbox(), directory as unknown as UserDirectory),
  };
}
type Ctx = ReturnType<typeof setup>;

function seedChallenge(ctx: Ctx, overrides: Partial<ChallengeEntity> = {}): ChallengeEntity {
  const challenge = makeChallenge(overrides);
  ctx.manager.table(ChallengeEntity).push(challenge);
  return challenge;
}

function seedParticipant(ctx: Ctx, challenge: ChallengeEntity, user: AuthUser, status: 'ACTIVE' | 'LEFT' = 'ACTIVE'): ParticipantEntity {
  const row = Object.assign(new ParticipantEntity(), {
    challengeId: challenge.id,
    userId: user.userId,
    tenantId: user.tenantId,
    displayName: user.name,
    activityId: randomUUID(),
    status,
    joinedAt: new Date('2026-01-02T00:00:00Z'),
    leftAt: null,
  });
  ctx.manager.table(ParticipantEntity).push(row);
  return row;
}

function seedInvite(ctx: Ctx, challenge: ChallengeEntity, invitee: AuthUser, status: InviteEntity['status'] = 'PENDING'): InviteEntity {
  const row = Object.assign(new InviteEntity(), {
    id: randomUUID(),
    tenantId: invitee.tenantId,
    challengeId: challenge.id,
    inviterId: challenge.ownerId,
    inviterName: 'Owner',
    inviteeId: invitee.userId,
    inviteeName: invitee.name,
    status,
    message: null,
    createdAt: new Date('2026-01-03T00:00:00Z'),
    respondedAt: null,
  });
  ctx.manager.table(InviteEntity).push(row);
  return row;
}

const feedTypes = (ctx: Ctx): string[] => ctx.manager.table(FeedItemEntity).map((f) => f.type);

// ---- join -----------------------------------------------------------------------------------

test('join: creates the activity in the user time zone, then participant + feed + ChallengeJoined', async () => {
  const ctx = setup();
  const user = makeUser({ timezone: 'Europe/Berlin' });
  const challenge = seedChallenge(ctx);

  const detail = await ctx.participation.join(user, challenge.id);

  assert.deepEqual(ctx.activities.created, [{ challengeId: challenge.id, timezone: 'Europe/Berlin' }]);
  assert.equal(detail.joined, true);
  assert.equal(detail.participantCount, 1);
  assert.equal(detail.status, 'ACTIVE');
  const activityId = detail.myActivityId;
  assert.ok(activityId);
  assert.deepEqual(detail.participants.map((p) => [p.userId, p.activityId, p.status]), [[user.userId, activityId, 'ACTIVE']]);
  assert.deepEqual(feedTypes(ctx), ['JOINED']);
  assert.deepEqual(ctx.outbox.types(), ['ChallengeJoined']);
  const data = ctx.outbox.events[0]?.detail.data as ChallengeJoinedData;
  assert.equal(data.activityId, activityId);
  assert.equal(data.displayName, user.name);
  assert.equal(data.challenge.challengeId, challenge.id);
  assert.deepEqual(ctx.activities.archived, []);
});

test('join: if the local transaction fails the new activity is archived, the error propagates and nothing is persisted', async () => {
  const ctx = setup();
  const user = makeUser();
  const challenge = seedChallenge(ctx);
  const boom = new Error('outbox insert failed');
  ctx.outbox.failWith = boom;

  await assert.rejects(ctx.participation.join(user, challenge.id), (err: unknown) => err === boom);

  assert.equal(ctx.activities.created.length, 1);
  assert.equal(ctx.activities.archived.length, 1, 'compensating archive call');
  assert.equal(ctx.manager.table(ParticipantEntity).length, 0, 'transaction rolled back');
  assert.equal(ctx.manager.table(FeedItemEntity).length, 0);
});

test('join: a failing compensation does not mask the original error', async () => {
  const ctx = setup();
  const challenge = seedChallenge(ctx);
  const boom = new Error('outbox insert failed');
  ctx.outbox.failWith = boom;
  ctx.activities.failArchive = new Error('activity-service down');
  await assert.rejects(ctx.participation.join(makeUser(), challenge.id), (err: unknown) => err === boom);
});

test('join: activity-service failure means no local change', async () => {
  const ctx = setup();
  const challenge = seedChallenge(ctx);
  ctx.activities.failCreate = new Error('activity-service unavailable');
  await assert.rejects(ctx.participation.join(makeUser(), challenge.id), /activity-service unavailable/);
  assert.equal(ctx.manager.table(ParticipantEntity).length, 0);
  assert.deepEqual(ctx.activities.archived, []);
});

test('join: ended, already joined and hidden private challenges never reach the activity-service', async () => {
  const ctx = setup();
  const user = makeUser();
  const ended = seedChallenge(ctx, { startDate: '2020-01-01', endDate: '2020-01-31' });
  const joined = seedChallenge(ctx);
  seedParticipant(ctx, joined, user);
  const hidden = seedChallenge(ctx, { visibility: 'PRIVATE' });

  await assert.rejects(ctx.participation.join(user, ended.id), ConflictException);
  await assert.rejects(ctx.participation.join(user, joined.id), ConflictException);
  await assert.rejects(ctx.participation.join(user, hidden.id), NotFoundException);
  await assert.rejects(ctx.participation.join(user, randomUUID()), NotFoundException);
  assert.equal(ctx.activities.created.length, 0);
});

test('join: a PRIVATE challenge with a pending invite can be joined and the invite is accepted', async () => {
  const ctx = setup();
  const user = makeUser();
  const challenge = seedChallenge(ctx, { visibility: 'PRIVATE' });
  const invite = seedInvite(ctx, challenge, user);

  const detail = await ctx.participation.join(user, challenge.id);

  assert.equal(detail.joined, true);
  assert.equal(detail.pendingInviteId, null);
  assert.equal(invite.status, 'ACCEPTED');
  assert.ok(invite.respondedAt);
  assert.deepEqual(ctx.outbox.types(), ['ChallengeJoined', 'ChallengeInviteResponded']);
});

test('join: the owner can join their own PRIVATE challenge later (autoJoin=false)', async () => {
  const ctx = setup();
  const owner = makeUser();
  const challenge = seedChallenge(ctx, { visibility: 'PRIVATE', ownerId: owner.userId });
  const detail = await ctx.participation.join(owner, challenge.id);
  assert.equal(detail.joined, true);
});

test('join after leaving reactivates the participant row with a NEW activity', async () => {
  const ctx = setup();
  const user = makeUser();
  const challenge = seedChallenge(ctx);
  const first = await ctx.participation.join(user, challenge.id);
  await ctx.participation.leave(user, challenge.id);
  const second = await ctx.participation.join(user, challenge.id);

  assert.equal(ctx.manager.table(ParticipantEntity).length, 1, 'one row per (challenge, user)');
  assert.notEqual(second.myActivityId, first.myActivityId);
  assert.equal(second.participantCount, 1);
  assert.deepEqual(feedTypes(ctx), ['JOINED', 'LEFT', 'JOINED']);
  assert.deepEqual(ctx.outbox.types(), ['ChallengeJoined', 'ChallengeLeft', 'ChallengeJoined']);
});

// ---- accept invite --------------------------------------------------------------------------

test('acceptInvite: joins, marks the invite ACCEPTED and emits ChallengeJoined + ChallengeInviteResponded', async () => {
  const ctx = setup();
  const user = makeUser();
  const challenge = seedChallenge(ctx, { visibility: 'PRIVATE' });
  const invite = seedInvite(ctx, challenge, user);

  const detail = await ctx.participation.acceptInvite(user, invite.id);

  assert.equal(detail.id, challenge.id);
  assert.equal(detail.joined, true);
  assert.equal(invite.status, 'ACCEPTED');
  assert.deepEqual(ctx.outbox.types(), ['ChallengeJoined', 'ChallengeInviteResponded']);
});

test('acceptInvite: foreign, answered and ended invites are rejected without calling the activity-service', async () => {
  const ctx = setup();
  const user = makeUser();
  const stranger = makeUser();
  const challenge = seedChallenge(ctx, { visibility: 'PRIVATE' });
  const foreign = seedInvite(ctx, challenge, stranger);
  const answered = seedInvite(ctx, seedChallenge(ctx, { visibility: 'PRIVATE' }), user, 'DECLINED');
  const endedChallenge = seedChallenge(ctx, { visibility: 'PRIVATE', startDate: '2020-01-01', endDate: '2020-02-01' });
  const ended = seedInvite(ctx, endedChallenge, user);

  await assert.rejects(ctx.participation.acceptInvite(user, foreign.id), NotFoundException);
  await assert.rejects(ctx.participation.acceptInvite(user, randomUUID()), NotFoundException);
  await assert.rejects(ctx.participation.acceptInvite(user, answered.id), ConflictException);
  await assert.rejects(ctx.participation.acceptInvite(user, ended.id), ConflictException);
  assert.equal(ctx.activities.created.length, 0);
  assert.equal(foreign.status, 'PENDING');
});

test('acceptInvite: a failing transaction compensates and leaves the invite pending', async () => {
  const ctx = setup();
  const user = makeUser();
  const challenge = seedChallenge(ctx, { visibility: 'PRIVATE' });
  const invite = seedInvite(ctx, challenge, user);
  ctx.outbox.failWith = new Error('db down');

  await assert.rejects(ctx.participation.acceptInvite(user, invite.id), /db down/);

  assert.equal(ctx.activities.archived.length, 1);
  assert.equal(ctx.manager.table(ParticipantEntity).length, 0);
  assert.equal(ctx.manager.table(InviteEntity)[0]?.status, 'PENDING', 'rolled back');
});

// ---- leave ----------------------------------------------------------------------------------

test('leave: archives the participant activity, marks LEFT and emits ChallengeLeft', async () => {
  const ctx = setup();
  const user = makeUser();
  const challenge = seedChallenge(ctx);
  const joined = await ctx.participation.join(user, challenge.id);

  await ctx.participation.leave(user, challenge.id);

  assert.deepEqual(ctx.activities.archived, [joined.myActivityId]);
  const row = ctx.manager.table(ParticipantEntity)[0];
  assert.equal(row?.status, 'LEFT');
  assert.ok(row?.leftAt);
  assert.deepEqual(feedTypes(ctx), ['JOINED', 'LEFT']);
  assert.equal(ctx.outbox.types().at(-1), 'ChallengeLeft');
});

test('leave: not a participant -> 409, unknown challenge -> 404, activity-service failure keeps the participation', async () => {
  const ctx = setup();
  const user = makeUser();
  const challenge = seedChallenge(ctx);
  await assert.rejects(ctx.participation.leave(user, challenge.id), ConflictException);
  await assert.rejects(ctx.participation.leave(user, randomUUID()), NotFoundException);

  seedParticipant(ctx, challenge, user);
  ctx.activities.failArchive = new Error('activity-service down');
  await assert.rejects(ctx.participation.leave(user, challenge.id), /activity-service down/);
  assert.equal(ctx.manager.table(ParticipantEntity)[0]?.status, 'ACTIVE');

  const left = seedChallenge(ctx);
  seedParticipant(ctx, left, user, 'LEFT');
  await assert.rejects(ctx.participation.leave(user, left.id), ConflictException, 'leaving twice');
});

// ---- create ---------------------------------------------------------------------------------

const today = todayIn('UTC');
/** A currently running challenge (started yesterday, 30 days long). */
const createDto = (overrides: Partial<CreateChallengeDto> = {}): CreateChallengeDto => ({
  title: '  30 Day Steps ',
  description: '   ',
  visibility: 'PUBLIC',
  startDate: addDays(today, -1),
  endDate: addDays(today, 29),
  goalCount: 25,
  activityTemplate: { name: '10K Steps', category: 'FITNESS', frequency: 'DAILY', preferredTime: '07:00', targetValue: 10000, targetUnit: 'steps' },
  ...overrides,
});

test('create (autoJoin default): challenge + creator participant, feed lines and events in one go', async () => {
  const ctx = setup();
  const user = makeUser();

  const detail = await ctx.challenges.create(user, createDto());

  assert.equal(detail.title, '30 Day Steps', 'trimmed');
  assert.equal(detail.description, null, 'blank description becomes null');
  assert.equal(detail.ownerId, user.userId);
  assert.equal(detail.ownerName, user.name);
  assert.equal(detail.status, 'ACTIVE');
  assert.equal(detail.joined, true);
  assert.equal(detail.participantCount, 1);
  assert.equal(detail.category, 'FITNESS');
  assert.deepEqual(detail.activityTemplate.daysOfWeek, [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(ctx.activities.created, [{ challengeId: detail.id, timezone: user.timezone }], 'activity references the pre-assigned challenge id');
  assert.deepEqual(feedTypes(ctx), ['CHALLENGE_CREATED', 'JOINED']);
  assert.deepEqual(ctx.outbox.types(), ['ChallengeCreated', 'ChallengeJoined']);
});

test('create (autoJoin=false): no activity is created and nobody joins', async () => {
  const ctx = setup();
  const detail = await ctx.challenges.create(makeUser(), createDto({ autoJoin: false }));
  assert.equal(detail.joined, false);
  assert.equal(detail.participantCount, 0);
  assert.equal(ctx.activities.created.length, 0);
  assert.deepEqual(ctx.outbox.types(), ['ChallengeCreated']);
});

test('create: an already ended challenge is stored but the creator is not auto-joined', async () => {
  const ctx = setup();
  const detail = await ctx.challenges.create(makeUser(), createDto({ startDate: '2020-01-01', endDate: '2020-02-01' }));
  assert.equal(detail.status, 'ENDED');
  assert.equal(detail.joined, false);
  assert.equal(ctx.activities.created.length, 0);
});

test('create: validation errors -> 400 before anything is called', async () => {
  const ctx = setup();
  const user = makeUser();
  await assert.rejects(ctx.challenges.create(user, createDto({ endDate: '1999-01-01' })), BadRequestException);
  await assert.rejects(ctx.challenges.create(user, createDto({ startDate: '2026-01-01', endDate: '2028-01-01' })), BadRequestException);
  await assert.rejects(
    ctx.challenges.create(user, createDto({ activityTemplate: { name: 'x', category: 'FITNESS', frequency: 'WEEKLY', preferredTime: '07:00' } })),
    BadRequestException,
  );
  assert.equal(ctx.activities.created.length, 0);
  assert.equal(ctx.manager.table(ChallengeEntity).length, 0);
});

test('create: a failing transaction archives the creator activity and stores nothing', async () => {
  const ctx = setup();
  ctx.outbox.failWith = new Error('db down');
  await assert.rejects(ctx.challenges.create(makeUser(), createDto()), /db down/);
  assert.equal(ctx.activities.archived.length, 1);
  assert.equal(ctx.manager.table(ChallengeEntity).length, 0);
  assert.equal(ctx.manager.table(FeedItemEntity).length, 0);
});

// ---- read side ------------------------------------------------------------------------------

test('get / list / feed visibility: a PRIVATE challenge is hidden from outsiders and shown to its invitee', async () => {
  const ctx = setup();
  const owner = makeUser();
  const invitee = makeUser();
  const outsider = makeUser();
  const secret = seedChallenge(ctx, { visibility: 'PRIVATE', ownerId: owner.userId });
  const open = seedChallenge(ctx, { visibility: 'PUBLIC', ownerId: owner.userId });
  seedInvite(ctx, secret, invitee);

  assert.equal((await ctx.challenges.get(owner, secret.id)).id, secret.id);
  assert.equal((await ctx.challenges.get(invitee, secret.id)).pendingInviteId !== null, true);
  await assert.rejects(ctx.challenges.get(outsider, secret.id), NotFoundException);
  await assert.rejects(ctx.challenges.challengeFeed(outsider, secret.id, 10), NotFoundException);

  assert.deepEqual((await ctx.challenges.list(outsider)).map((c) => c.id), [open.id]);
  assert.deepEqual(new Set((await ctx.challenges.list(invitee)).map((c) => c.id)), new Set([open.id, secret.id]));
  assert.deepEqual((await ctx.challenges.list(invitee, 'invited')).map((c) => c.id), [secret.id]);
  assert.deepEqual((await ctx.challenges.list(invitee, 'discover')).map((c) => c.id), [open.id]);
  assert.deepEqual((await ctx.challenges.list(invitee, 'joined')).map((c) => c.id), []);
});

test('list: joined scope includes finished challenges, discover excludes ended and joined ones', async () => {
  const ctx = setup();
  const user = makeUser();
  const running = seedChallenge(ctx);
  const ended = seedChallenge(ctx, { startDate: '2020-01-01', endDate: '2020-02-01' });
  const other = seedChallenge(ctx);
  seedParticipant(ctx, running, user);
  seedParticipant(ctx, ended, user);

  assert.deepEqual(new Set((await ctx.challenges.list(user, 'joined')).map((c) => c.id)), new Set([running.id, ended.id]));
  assert.deepEqual((await ctx.challenges.list(user, 'discover')).map((c) => c.id), [other.id]);
  const all = await ctx.challenges.list(user, 'all');
  assert.equal(all.at(-1)?.id, ended.id, 'ended challenges sort last');
  assert.equal(all.find((c) => c.id === running.id)?.myActivityId !== null, true);
});

// ---- invites --------------------------------------------------------------------------------

test('invites.send: creates invites with resolved names, feed lines and ChallengeInviteSent events', async () => {
  const ctx = setup();
  const owner = makeUser({ name: 'Mei' });
  const challenge = seedChallenge(ctx, { ownerId: owner.userId });
  const [ben, cara] = [randomUUID(), randomUUID()];
  ctx.directory.names.set(ben, 'Ben');
  ctx.directory.names.set(cara, 'Cara');

  const created = await ctx.invites.send(owner, challenge.id, { inviteeIds: [ben, cara], message: ' Join me! ' });

  assert.deepEqual(created.map((i) => [i.inviteeId, i.inviteeName, i.inviterName, i.status, i.message, i.challengeTitle]), [
    [ben, 'Ben', 'Mei', 'PENDING', 'Join me!', challenge.title],
    [cara, 'Cara', 'Mei', 'PENDING', 'Join me!', challenge.title],
  ]);
  assert.deepEqual(feedTypes(ctx), ['INVITED', 'INVITED']);
  assert.deepEqual(ctx.outbox.types(), ['ChallengeInviteSent', 'ChallengeInviteSent']);
});

test('invites.send: skips active participants and members with a pending invite; returns only new invites', async () => {
  const ctx = setup();
  const owner = makeUser();
  const challenge = seedChallenge(ctx, { ownerId: owner.userId });
  const member = makeUser({ name: 'Member' });
  const pending = makeUser({ name: 'Pending' });
  const fresh = makeUser({ name: 'Fresh' });
  const leaver = makeUser({ name: 'Leaver' });
  seedParticipant(ctx, challenge, member);
  seedParticipant(ctx, challenge, leaver, 'LEFT');
  seedInvite(ctx, challenge, pending);
  for (const u of [member, pending, fresh, leaver]) ctx.directory.names.set(u.userId, u.name);

  const created = await ctx.invites.send(owner, challenge.id, { inviteeIds: [member.userId, pending.userId, fresh.userId, leaver.userId] });

  assert.deepEqual(new Set(created.map((i) => i.inviteeId)), new Set([fresh.userId, leaver.userId]), 'a user who left can be re-invited');
  assert.equal(ctx.manager.table(InviteEntity).filter((i) => i.status === 'PENDING').length, 3);
  assert.deepEqual(await ctx.invites.send(owner, challenge.id, { inviteeIds: [fresh.userId] }), [], 'second attempt is a no-op');
});

test('invites.send: participants may invite, outsiders (403), self (400), unknown ids (404, nothing created), ended (409), hidden (404)', async () => {
  const ctx = setup();
  const owner = makeUser();
  const participant = makeUser();
  const outsider = makeUser();
  const target = randomUUID();
  ctx.directory.names.set(target, 'Target');
  const challenge = seedChallenge(ctx, { ownerId: owner.userId });
  seedParticipant(ctx, challenge, participant);

  assert.equal((await ctx.invites.send(participant, challenge.id, { inviteeIds: [target] })).length, 1);
  await assert.rejects(ctx.invites.send(outsider, challenge.id, { inviteeIds: [randomUUID()] }), ForbiddenException);
  await assert.rejects(ctx.invites.send(owner, challenge.id, { inviteeIds: [owner.userId] }), BadRequestException);
  const before = ctx.manager.table(InviteEntity).length;
  await assert.rejects(ctx.invites.send(owner, challenge.id, { inviteeIds: [randomUUID(), target] }), NotFoundException);
  assert.equal(ctx.manager.table(InviteEntity).length, before, 'unknown ids reject the whole request');

  const ended = seedChallenge(ctx, { ownerId: owner.userId, startDate: '2020-01-01', endDate: '2020-02-01' });
  await assert.rejects(ctx.invites.send(owner, ended.id, { inviteeIds: [target] }), ConflictException);
  const hidden = seedChallenge(ctx, { visibility: 'PRIVATE' });
  await assert.rejects(ctx.invites.send(outsider, hidden.id, { inviteeIds: [target] }), NotFoundException);
});

test('invites.list defaults to PENDING and decline answers the invite once', async () => {
  const ctx = setup();
  const user = makeUser();
  const challenge = seedChallenge(ctx, { visibility: 'PRIVATE' });
  const invite = seedInvite(ctx, challenge, user);
  seedInvite(ctx, seedChallenge(ctx, { visibility: 'PRIVATE' }), user, 'ACCEPTED');

  assert.deepEqual((await ctx.invites.list(user)).map((i) => i.id), [invite.id]);
  assert.equal((await ctx.invites.list(user, 'all')).length, 2);
  assert.equal((await ctx.invites.list(user, 'ACCEPTED')).length, 1);
  assert.equal((await ctx.invites.list(makeUser())).length, 0, 'invites are private to the invitee');

  const declined = await ctx.invites.decline(user, invite.id);
  assert.equal(declined.status, 'DECLINED');
  assert.ok(declined.respondedAt);
  assert.equal(declined.challengeTitle, challenge.title);
  assert.deepEqual(ctx.outbox.types(), ['ChallengeInviteResponded']);
  await assert.rejects(ctx.invites.decline(user, invite.id), ConflictException);
  await assert.rejects(ctx.invites.decline(makeUser(), invite.id), NotFoundException);
  assert.equal((await ctx.invites.list(user)).length, 0);
});
