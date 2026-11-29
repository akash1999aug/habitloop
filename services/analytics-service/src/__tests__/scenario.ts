import { randomUUID } from 'node:crypto';
import { addDays, dowOf, minutesToTime, zonedTimeToUtc, type EventBridgeEnvelope } from '@habitloop/contracts';
import {
  activityCreated,
  activityLogged,
  challengeCreated,
  challengeJoined,
  challengeLeft,
  challengeSnapshot,
  dailySchedule,
  snapshot,
  userRegistered,
  weeklySchedule,
  type Actor,
} from './fixtures.js';

export const SCENARIO_TZ = 'Asia/Kolkata';

export interface ScenarioIds {
  tenantId: string;
  challengeId: string;
  ana: Actor;
  ben: Actor;
  cleo: Actor;
  /** Ana: daily run (linked to the challenge). */
  run: string;
  /** Ana: Mon/Wed/Fri reading. */
  read: string;
  /** Ben: walking (linked to the challenge). */
  walk: string;
  /** Cleo: yoga (linked to the challenge, she leaves it). */
  yoga: string;
}

export function newScenarioIds(tenantId: string, anaUserId: string): ScenarioIds {
  return {
    tenantId,
    challengeId: randomUUID(),
    ana: { tenantId, userId: anaUserId },
    ben: { tenantId, userId: randomUUID() },
    cleo: { tenantId, userId: randomUUID() },
    run: randomUUID(),
    read: randomUUID(),
    walk: randomUUID(),
    yoga: randomUUID(),
  };
}

/**
 * A realistic three-week history relative to `today` (a local date in SCENARIO_TZ), as the ordered stream of
 * events the services would have published:
 *
 *  Ana  registers 20 days ago, runs daily (06:30), reads Mon/Wed/Fri (21:00). 20 run logs (offsets -20..-1) with
 *       MISSED at -17 and -12; the log at -2 is first MISSED and later overwritten with DONE. Reading logs on every
 *       scheduled day of that window, the 5th one MISSED.
 *  Ben  registers 12 days ago, joins the challenge, logs DONE at -11..-7 and -5.
 *  Cleo registers 19 days ago, joins, logs DONE at -12..-10 and leaves at -9.
 *  The challenge starts 13 days ago and ends in 14 days.
 *
 * Today (offset 0) is deliberately left without a log.
 */
export function buildScenario(ids: ScenarioIds, today: string): EventBridgeEnvelope[] {
  const day = (offset: number): string => addDays(today, offset);
  const at = (offset: number, minute: number): string => zonedTimeToUtc(day(offset), minutesToTime(minute), SCENARIO_TZ).toISOString();
  const events: EventBridgeEnvelope[] = [];

  const runSchedule = dailySchedule(SCENARIO_TZ, '06:30');
  const readSchedule = weeklySchedule(SCENARIO_TZ, [1, 3, 5], '21:00');
  const walkSchedule = dailySchedule(SCENARIO_TZ, '07:30');
  const yogaSchedule = dailySchedule(SCENARIO_TZ, '18:00');
  const challenge = challengeSnapshot({
    challengeId: ids.challengeId,
    title: 'Run Club',
    ownerId: ids.ana.userId,
    startDate: day(-13),
    endDate: day(14),
    goalCount: 20,
  });

  // --- people --------------------------------------------------------------------------------
  events.push(userRegistered(ids.ana, { displayName: 'Ana', timezone: SCENARIO_TZ, registeredAt: at(-20, 510) }));
  events.push(userRegistered(ids.cleo, { displayName: 'Cleo', timezone: SCENARIO_TZ, registeredAt: at(-19, 510), email: 'c@example.com' }));
  events.push(userRegistered(ids.ben, { displayName: 'Ben', timezone: SCENARIO_TZ, registeredAt: at(-12, 510), email: 'b@example.com' }));

  // --- activities ----------------------------------------------------------------------------
  events.push(activityCreated(ids.ana, snapshot(ids.ana, { activityId: ids.run, name: 'Morning run', schedule: runSchedule, challengeId: ids.challengeId }), at(-20, 520)));
  events.push(activityCreated(ids.ana, snapshot(ids.ana, { activityId: ids.read, name: 'Evening reading', category: 'LEARNING', schedule: readSchedule }), at(-20, 521)));
  events.push(activityCreated(ids.ben, snapshot(ids.ben, { activityId: ids.walk, name: 'Walk', schedule: walkSchedule, challengeId: ids.challengeId }), at(-12, 520)));
  events.push(activityCreated(ids.cleo, snapshot(ids.cleo, { activityId: ids.yoga, name: 'Yoga', category: 'MINDFULNESS', schedule: yogaSchedule, challengeId: ids.challengeId }), at(-12, 520)));

  // --- challenge -----------------------------------------------------------------------------
  events.push(challengeCreated(ids.ana, challenge, at(-14, 540)));
  events.push(challengeJoined(ids.ana, { challenge, displayName: 'Ana', activityId: ids.run, at: at(-13, 541) }));
  events.push(challengeJoined(ids.ben, { challenge, displayName: 'Ben', activityId: ids.walk, at: at(-12, 541) }));
  events.push(challengeJoined(ids.cleo, { challenge, displayName: 'Cleo', activityId: ids.yoga, at: at(-12, 542) }));
  events.push(challengeLeft(ids.cleo, { challengeId: ids.challengeId, at: at(-9, 600) }));

  // --- Ana: run --------------------------------------------------------------------------------
  const runLink = { challengeId: ids.challengeId };
  for (let offset = -20; offset <= -1; offset++) {
    const missed = offset === -17 || offset === -12;
    const base = { activityId: ids.run, name: 'Morning run', schedule: runSchedule, date: day(offset), ...runLink };
    if (offset === -2) {
      // logged as MISSED first, corrected to DONE the next morning
      events.push(activityLogged(ids.ana, { ...base, status: 'MISSED', minute: 1200, at: at(offset, 1200) }));
      events.push(activityLogged(ids.ana, { ...base, status: 'DONE', previousStatus: 'MISSED', minute: 395, at: at(offset + 1, 120) }));
    } else if (missed) {
      events.push(activityLogged(ids.ana, { ...base, status: 'MISSED', minute: offset === -17 ? 1100 : 1200, at: at(offset, offset === -17 ? 1100 : 1200) }));
    } else {
      const minute = 385 + ((offset * 7) % 25 + 25) % 25;
      events.push(activityLogged(ids.ana, { ...base, status: 'DONE', minute, at: at(offset, minute) }));
    }
  }

  // --- Ana: reading (Mon/Wed/Fri) -------------------------------------------------------------
  let scheduledIndex = 0;
  for (let offset = -20; offset <= -1; offset++) {
    if (![1, 3, 5].includes(dowOf(day(offset)))) continue;
    const minute = 1260 + scheduledIndex;
    events.push(
      activityLogged(ids.ana, {
        activityId: ids.read,
        name: 'Evening reading',
        category: 'LEARNING',
        schedule: readSchedule,
        date: day(offset),
        minute,
        status: scheduledIndex === 4 ? 'MISSED' : 'DONE',
        at: at(offset, minute),
      }),
    );
    scheduledIndex += 1;
  }

  // --- Ben and Cleo --------------------------------------------------------------------------
  for (const offset of [-11, -10, -9, -8, -7, -5]) {
    events.push(
      activityLogged(ids.ben, { activityId: ids.walk, name: 'Walk', schedule: walkSchedule, date: day(offset), minute: 450, status: 'DONE', at: at(offset, 450), ...runLink }),
    );
  }
  for (const offset of [-12, -11, -10]) {
    events.push(
      activityLogged(ids.cleo, { activityId: ids.yoga, name: 'Yoga', category: 'MINDFULNESS', schedule: yogaSchedule, date: day(offset), minute: 1080, status: 'DONE', at: at(offset, 1080), ...runLink }),
    );
  }

  return events.sort((a, b) => a.detail.occurredAt.localeCompare(b.detail.occurredAt));
}

/** Dispatches an envelope to the matching handler method (what the SQS consumer registration does). */
export function dispatchTo(
  handlers: {
    handleUserRegistered(e: never): Promise<void>;
    handleUserProfileUpdated(e: never): Promise<void>;
    handleActivityCreated(e: never): Promise<void>;
    handleActivityUpdated(e: never): Promise<void>;
    handleActivityScheduleChanged(e: never): Promise<void>;
    handleActivityCompleted(e: never): Promise<void>;
    handleActivityArchived(e: never): Promise<void>;
    handleActivityLogged(e: never): Promise<void>;
    handleChallengeCreated(e: never): Promise<void>;
    handleChallengeJoined(e: never): Promise<void>;
    handleChallengeLeft(e: never): Promise<void>;
  },
  envelope: EventBridgeEnvelope,
): Promise<void> {
  const e = envelope as never;
  switch (envelope['detail-type']) {
    case 'UserRegistered':
      return handlers.handleUserRegistered(e);
    case 'UserProfileUpdated':
      return handlers.handleUserProfileUpdated(e);
    case 'ActivityCreated':
      return handlers.handleActivityCreated(e);
    case 'ActivityUpdated':
      return handlers.handleActivityUpdated(e);
    case 'ActivityScheduleChanged':
      return handlers.handleActivityScheduleChanged(e);
    case 'ActivityCompleted':
      return handlers.handleActivityCompleted(e);
    case 'ActivityArchived':
      return handlers.handleActivityArchived(e);
    case 'ActivityLogged':
      return handlers.handleActivityLogged(e);
    case 'ChallengeCreated':
      return handlers.handleChallengeCreated(e);
    case 'ChallengeJoined':
      return handlers.handleChallengeJoined(e);
    case 'ChallengeLeft':
      return handlers.handleChallengeLeft(e);
    default:
      throw new Error(`no handler for ${envelope['detail-type']}`);
  }
}
