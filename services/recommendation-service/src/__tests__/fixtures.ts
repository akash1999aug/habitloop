import type { ActivityDto, ActivitySchedule, ActivityStatsDto } from '@habitloop/contracts';

export const TENANT = '11111111-1111-4111-8111-111111111111';
export const USER = '22222222-2222-4222-8222-222222222222';
export const ACTIVITY = '33333333-3333-4333-8333-333333333333';
export const OTHER_ACTIVITY = '44444444-4444-4444-8444-444444444444';

/** `HH:mm` -> minute of day. */
export const at = (time: string): number => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

export function makeSchedule(overrides: Partial<ActivitySchedule> = {}): ActivitySchedule {
  const frequency = overrides.frequency ?? 'DAILY';
  return {
    frequency,
    daysOfWeek: frequency === 'DAILY' ? [0, 1, 2, 3, 4, 5, 6] : [1, 3, 5],
    preferredTime: '06:00',
    timezone: 'Asia/Kolkata',
    ...overrides,
  };
}

export function makeActivity(overrides: Partial<Omit<ActivityDto, 'schedule'>> & { schedule?: Partial<ActivitySchedule> } = {}): ActivityDto {
  const { schedule, ...rest } = overrides;
  return {
    id: ACTIVITY,
    tenantId: TENANT,
    userId: USER,
    name: 'Morning Run',
    description: null,
    category: 'FITNESS',
    schedule: makeSchedule(schedule),
    targetValue: null,
    targetUnit: null,
    status: 'ACTIVE',
    challengeId: null,
    color: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    completedAt: null,
    ...rest,
  };
}

export interface StatsInput {
  activityId?: string;
  name?: string;
  /** Minute-of-day of every DONE log (newest first); also feeds `hourDone` and `doneCount`. */
  doneMinutes?: number[];
  /** Minute-of-day of every MISSED log; feeds `hourMissed` and `missedCount` (unless `missedCount` is given). */
  missedMinutes?: number[];
  doneCount?: number;
  missedCount?: number;
  /** Weekday -> [done, missed]; feeds dowDone / dowMissed. */
  dow?: Record<number, [number, number]>;
  last14Done?: number;
  last14Missed?: number;
  schedule?: ActivitySchedule | null;
}

/** Builds an `ActivityStatsDto` the way analytics-service would: histograms derived from the raw samples. */
export function makeStats(input: StatsInput = {}): ActivityStatsDto {
  const doneMinutes = input.doneMinutes ?? [];
  const missedMinutes = input.missedMinutes ?? [];
  const hourDone = Array<number>(24).fill(0);
  const hourMissed = Array<number>(24).fill(0);
  for (const m of doneMinutes) hourDone[Math.floor(m / 60)]++;
  for (const m of missedMinutes) hourMissed[Math.floor(m / 60)]++;
  const dowDone = Array<number>(7).fill(0);
  const dowMissed = Array<number>(7).fill(0);
  for (const [day, [d, m]] of Object.entries(input.dow ?? {})) {
    dowDone[Number(day)] = d;
    dowMissed[Number(day)] = m;
  }
  const dowDoneTotal = dowDone.reduce((a, b) => a + b, 0);
  const dowMissedTotal = dowMissed.reduce((a, b) => a + b, 0);
  const doneCount = input.doneCount ?? (doneMinutes.length || dowDoneTotal);
  const missedCount = input.missedCount ?? (missedMinutes.length || dowMissedTotal);
  const logs = doneCount + missedCount;
  return {
    activityId: input.activityId ?? ACTIVITY,
    name: input.name ?? 'Morning Run',
    category: 'FITNESS',
    status: 'ACTIVE',
    schedule: input.schedule === undefined ? makeSchedule() : input.schedule,
    challengeId: null,
    doneCount,
    missedCount,
    completionRate: logs > 0 ? doneCount / logs : null,
    currentStreak: 0,
    longestStreak: 0,
    lastDoneDate: null,
    hourDone,
    hourMissed,
    dowDone,
    dowMissed,
    recentDoneMinutes: doneMinutes.slice(0, 60),
    recentDays: [],
    last14Done: input.last14Done ?? 0,
    last14Missed: input.last14Missed ?? 0,
    updatedAt: '2026-11-29T06:00:00.000Z',
  };
}

/** The "late-morning runner": scheduled 06:00 but 10 of 12 completions between 07:15 and 07:45, misses at 06:00. */
export const LATE_MORNING_DONE_MINUTES = [
  at('07:30'), at('07:15'), at('07:45'), at('07:20'), at('07:30'), at('07:40'),
  at('07:35'), at('07:15'), at('07:25'), at('07:30'),
  at('06:10'), at('10:00'),
];

export function lateMorningStats(overrides: StatsInput = {}): ActivityStatsDto {
  return makeStats({
    doneMinutes: LATE_MORNING_DONE_MINUTES,
    missedMinutes: [at('06:00'), at('06:00'), at('06:00'), at('06:00')],
    ...overrides,
  });
}
