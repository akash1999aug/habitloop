import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChallengeStatus, ChallengeVisibility } from '@habitloop/contracts';
import {
  canView,
  compareChallenges,
  deriveStatus,
  durationDays,
  joinBlocker,
  matchesScope,
  normalizeTemplate,
  selectInvitees,
  validateChallengeInput,
  validateDateRange,
  validateTemplate,
  type ChallengeInput,
  type SortableChallenge,
  type TemplateInput,
  type ViewerRelation,
} from '../domain/rules.js';
import { clip, feedMessages } from '../domain/feed-messages.js';

const none: ViewerRelation = { isOwner: false, isParticipant: false, hasPendingInvite: false };
const { PUBLIC, PRIVATE } = ChallengeVisibility;
const { UPCOMING, ACTIVE, ENDED } = ChallengeStatus;

// ---- status ---------------------------------------------------------------------------------

test('deriveStatus: UPCOMING before start, ACTIVE on both boundaries, ENDED after end', () => {
  assert.equal(deriveStatus('2026-12-01', '2026-12-30', '2026-11-30'), UPCOMING);
  assert.equal(deriveStatus('2026-12-01', '2026-12-30', '2026-12-01'), ACTIVE);
  assert.equal(deriveStatus('2026-12-01', '2026-12-30', '2026-12-15'), ACTIVE);
  assert.equal(deriveStatus('2026-12-01', '2026-12-30', '2026-12-30'), ACTIVE);
  assert.equal(deriveStatus('2026-12-01', '2026-12-30', '2026-12-31'), ENDED);
});

test('deriveStatus: one-day challenge and default to today (UTC)', () => {
  assert.equal(deriveStatus('2026-05-05', '2026-05-05', '2026-05-05'), ACTIVE);
  assert.equal(deriveStatus('2000-01-01', '2999-12-31'), ACTIVE);
  assert.equal(deriveStatus('2000-01-01', '2000-01-02'), ENDED);
  assert.equal(deriveStatus('2999-01-01', '2999-01-02'), UPCOMING);
});

// ---- visibility & scopes --------------------------------------------------------------------

test('canView: PUBLIC is visible to everyone, PRIVATE only to owner / participant / invitee', () => {
  assert.equal(canView(PUBLIC, none), true);
  assert.equal(canView(PRIVATE, none), false);
  assert.equal(canView(PRIVATE, { ...none, isOwner: true }), true);
  assert.equal(canView(PRIVATE, { ...none, isParticipant: true }), true);
  assert.equal(canView(PRIVATE, { ...none, hasPendingInvite: true }), true);
});

test('matchesScope: all / joined / invited / discover', () => {
  const pub = { visibility: PUBLIC, status: ACTIVE } as const;
  const priv = { visibility: PRIVATE, status: ACTIVE } as const;
  const joined: ViewerRelation = { ...none, isParticipant: true };
  const invited: ViewerRelation = { ...none, hasPendingInvite: true };

  assert.equal(matchesScope('all', pub, none), true);
  assert.equal(matchesScope('all', priv, none), false);
  assert.equal(matchesScope('all', priv, invited), true);

  assert.equal(matchesScope('joined', pub, joined), true);
  assert.equal(matchesScope('joined', priv, joined), true);
  assert.equal(matchesScope('joined', pub, none), false);
  assert.equal(matchesScope('joined', pub, { ...none, isOwner: true }), false, 'owning is not joining');

  assert.equal(matchesScope('invited', priv, invited), true);
  assert.equal(matchesScope('invited', priv, { ...invited, isParticipant: true }), false, 'already joined');
  assert.equal(matchesScope('invited', pub, none), false);

  assert.equal(matchesScope('discover', pub, none), true);
  assert.equal(matchesScope('discover', pub, joined), false, 'already joined');
  assert.equal(matchesScope('discover', priv, invited), false, 'private ones are never discoverable');
  assert.equal(matchesScope('discover', { visibility: PUBLIC, status: ENDED }, none), false, 'ended challenges cannot be joined');
  assert.equal(matchesScope('discover', { visibility: PUBLIC, status: UPCOMING }, none), true);
});

function sortable(id: string, status: ChallengeStatus, startDate: string, endDate: string, createdAt = '2026-01-01T00:00:00.000Z'): SortableChallenge {
  return { id, status, startDate, endDate, createdAt };
}

test('compareChallenges: ACTIVE (ending soonest) < UPCOMING (starting soonest) < ENDED (latest ended first)', () => {
  const list = [
    sortable('ended-old', ENDED, '2026-01-01', '2026-01-31'),
    sortable('upcoming-late', UPCOMING, '2027-02-01', '2027-02-28'),
    sortable('active-late', ACTIVE, '2026-11-01', '2026-12-31'),
    sortable('ended-new', ENDED, '2026-10-01', '2026-10-31'),
    sortable('upcoming-soon', UPCOMING, '2026-12-05', '2026-12-31'),
    sortable('active-soon', ACTIVE, '2026-11-20', '2026-12-01'),
  ];
  assert.deepEqual(
    list.sort(compareChallenges).map((c) => c.id),
    ['active-soon', 'active-late', 'upcoming-soon', 'upcoming-late', 'ended-new', 'ended-old'],
  );
});

test('compareChallenges: ties fall back to newest creation, then id (deterministic)', () => {
  const a = sortable('a', ACTIVE, '2026-11-01', '2026-12-01', '2026-01-02T00:00:00.000Z');
  const b = sortable('b', ACTIVE, '2026-11-01', '2026-12-01', '2026-01-01T00:00:00.000Z');
  const c = sortable('c', ACTIVE, '2026-11-01', '2026-12-01', '2026-01-01T00:00:00.000Z');
  assert.deepEqual([c, b, a].sort(compareChallenges).map((x) => x.id), ['a', 'b', 'c']);
  assert.equal(compareChallenges(a, a), 0);
});

// ---- joining --------------------------------------------------------------------------------

test('joinBlocker: only PUBLIC, or PRIVATE with owner / invite, and not ended / already joined', () => {
  const open = { visibility: PUBLIC, status: ACTIVE } as const;
  assert.equal(joinBlocker(open, none), null);
  assert.equal(joinBlocker({ visibility: PUBLIC, status: UPCOMING }, none), null);
  assert.equal(joinBlocker(open, { ...none, isParticipant: true }), 'ALREADY_JOINED');
  assert.equal(joinBlocker({ visibility: PUBLIC, status: ENDED }, none), 'ENDED');
  assert.equal(joinBlocker({ visibility: PRIVATE, status: ACTIVE }, none), 'INVITE_REQUIRED');
  assert.equal(joinBlocker({ visibility: PRIVATE, status: ACTIVE }, { ...none, hasPendingInvite: true }), null);
  assert.equal(joinBlocker({ visibility: PRIVATE, status: ACTIVE }, { ...none, isOwner: true }), null);
  assert.equal(joinBlocker({ visibility: PRIVATE, status: ENDED }, { ...none, hasPendingInvite: true }), 'ENDED');
});

// ---- invites --------------------------------------------------------------------------------

test('selectInvitees: splits unknown / participating / already invited / new and de-duplicates', () => {
  const sel = selectInvitees(['u1', 'u2', 'u3', 'u4', 'u5', 'u1', 'ghost'], {
    knownUserIds: new Set(['u1', 'u2', 'u3', 'u4', 'u5']),
    activeParticipantIds: new Set(['u2']),
    pendingInviteeIds: new Set(['u3']),
  });
  assert.deepEqual(sel, { toInvite: ['u1', 'u4', 'u5'], unknown: ['ghost'], alreadyParticipating: ['u2'], alreadyInvited: ['u3'] });
});

// ---- validation -----------------------------------------------------------------------------

const template: TemplateInput = { name: '10K Steps', category: 'FITNESS', frequency: 'DAILY', preferredTime: '07:00', targetValue: 10000, targetUnit: 'steps' };
const input: ChallengeInput = { title: '30 Day Steps', startDate: '2026-12-01', endDate: '2026-12-30', goalCount: 25, activityTemplate: template };

test('validateDateRange: format, ordering and the 366 day limit', () => {
  assert.deepEqual(validateDateRange('2026-12-01', '2026-12-30'), []);
  assert.deepEqual(validateDateRange('2026-12-01', '2026-12-01'), [], 'a one-day challenge is fine');
  assert.equal(durationDays('2026-01-01', '2026-12-31'), 365);
  assert.deepEqual(validateDateRange('2028-01-01', '2028-12-31'), [], '366 days (leap year) is allowed');
  assert.match(validateDateRange('2026-01-01', '2027-01-02')[0] ?? '', /at most 366 days/);
  assert.match(validateDateRange('2026-12-30', '2026-12-01')[0] ?? '', /on or after startDate/);
  assert.match(validateDateRange('2026-02-30', '2026-03-01')[0] ?? '', /startDate must be a valid date/);
  assert.match(validateDateRange('2026-12-01', '12/30/2026')[0] ?? '', /endDate must be a valid date/);
  assert.equal(validateDateRange('nope', 'nope').length, 2);
});

test('validateTemplate: accepts valid templates', () => {
  assert.deepEqual(validateTemplate(template), []);
  assert.deepEqual(validateTemplate({ ...template, frequency: 'WEEKLY', daysOfWeek: [1, 3, 5], targetValue: null, targetUnit: null }), []);
});

test('validateTemplate: reports every problem with an activityTemplate prefix', () => {
  const errors = validateTemplate({ name: '  ', category: 'NOPE', frequency: 'WEEKLY', daysOfWeek: [], preferredTime: '7am', targetValue: -1, targetUnit: 'x'.repeat(21) });
  assert.equal(errors.length, 6, errors.join(' | '));
  assert.ok(errors.every((e) => e.startsWith('activityTemplate.')), errors.join(' | '));
  assert.ok(errors.some((e) => /daysOfWeek must contain at least one day/.test(e)));
  assert.ok(errors.some((e) => /preferredTime must be HH:mm/.test(e)));
  assert.match(validateTemplate({ ...template, frequency: 'WEEKLY', daysOfWeek: [7] })[0] ?? '', /integers 0 \(Sun\) \.\. 6 \(Sat\)/);
  assert.match(validateTemplate({ ...template, frequency: 'HOURLY' })[0] ?? '', /frequency must be DAILY or WEEKLY/);
  assert.match(validateTemplate({ ...template, preferredTime: '24:00' })[0] ?? '', /preferredTime/);
  assert.match(validateTemplate({ ...template, name: 'x'.repeat(81) })[0] ?? '', /name must be 1-80/);
});

test('validateChallengeInput: goalCount bounds, cover colour and delegation to date / template rules', () => {
  assert.deepEqual(validateChallengeInput(input), []);
  assert.deepEqual(validateChallengeInput({ ...input, goalCount: 1, coverColor: '#3B82F6' }), []);
  assert.deepEqual(validateChallengeInput({ ...input, goalCount: 366 }), []);
  assert.match(validateChallengeInput({ ...input, goalCount: 0 })[0] ?? '', /goalCount/);
  assert.match(validateChallengeInput({ ...input, goalCount: 367 })[0] ?? '', /goalCount/);
  assert.match(validateChallengeInput({ ...input, goalCount: 2.5 })[0] ?? '', /goalCount/);
  assert.match(validateChallengeInput({ ...input, coverColor: 'blue' })[0] ?? '', /coverColor/);
  assert.match(validateChallengeInput({ ...input, coverColor: '#12345' })[0] ?? '', /coverColor/);
  assert.match(validateChallengeInput({ ...input, title: '   ' })[0] ?? '', /title/);
  assert.match(validateChallengeInput({ ...input, endDate: '2026-11-01' })[0] ?? '', /on or after startDate/);
  assert.match(validateChallengeInput({ ...input, activityTemplate: { ...template, preferredTime: '99:99' } })[0] ?? '', /preferredTime/);
});

test('normalizeTemplate: DAILY implies all days, WEEKLY days are sorted / unique, blanks become null', () => {
  assert.deepEqual(normalizeTemplate({ ...template, daysOfWeek: [2] }), {
    name: '10K Steps',
    category: 'FITNESS',
    frequency: 'DAILY',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    preferredTime: '07:00',
    targetValue: 10000,
    targetUnit: 'steps',
  });
  assert.deepEqual(normalizeTemplate({ name: ' Read ', category: 'LEARNING', frequency: 'WEEKLY', daysOfWeek: [5, 1, 3, 1], preferredTime: '21:30', targetUnit: '  ' }), {
    name: 'Read',
    category: 'LEARNING',
    frequency: 'WEEKLY',
    daysOfWeek: [1, 3, 5],
    preferredTime: '21:30',
    targetValue: null,
    targetUnit: null,
  });
  assert.equal(normalizeTemplate({ ...template, frequency: 'WEEKLY', daysOfWeek: [0, 1, 2, 3, 4, 5, 6] }).frequency, 'DAILY', 'seven days is daily');
});

// ---- feed messages --------------------------------------------------------------------------

test('feedMessages and clip', () => {
  assert.equal(feedMessages.checkedIn('Mei', '10K Steps'), 'Mei checked in: 10K Steps');
  assert.equal(feedMessages.joined('Mei'), 'Mei joined the challenge');
  assert.equal(feedMessages.left('Mei'), 'Mei left the challenge');
  assert.equal(feedMessages.invited('Mei', 'Ben'), 'Mei invited Ben');
  assert.equal(feedMessages.created('Mei', '30 Day Steps'), 'Mei created the challenge "30 Day Steps"');
  const clipped = feedMessages.checkedIn('Mei', 'x'.repeat(400));
  assert.equal(clipped.length, 280);
  assert.ok(clipped.endsWith('…'));
  assert.equal(clip('short'), 'short');
});
