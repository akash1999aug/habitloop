/**
 * HabitLoop demo seeder.
 *
 * Builds a small community through the PUBLIC APIs (exactly like a real client would), so every
 * event flows through EventBridge -> SQS -> analytics -> recommendations:
 *   - tenant `habitloop-demo` (join code DEMO2026) with 5 members in different time zones
 *   - 3 weeks of realistic habit history per member (patterns chosen to trigger each recommendation type)
 *   - public + private challenges, joins, an invite, challenge check-ins (leaderboards + feed)
 *   - a connected FitPulse wearable that sends device events
 *
 * Idempotent: re-running logs in instead of registering and skips existing activities/challenges.
 *   API_BASE_URL=http://localhost:8080 node tools/seed/dist/seed.js
 */
import { addDays, dowOf, todayIn, type ActivityCategory, type ActivityDto, type AuthResponseDto, type ChallengeDetailDto, type ChallengeDto, type ConnectionDto } from '@habitloop/contracts';

const API = (process.env.API_BASE_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const PASSWORD = process.env.SEED_PASSWORD ?? 'HabitLoop!2026';
const TENANT = { slug: process.env.SEED_TENANT ?? 'habitloop-demo', name: 'HabitLoop Demo Community', joinCode: 'DEMO2026' };
const HISTORY_DAYS = Number(process.env.SEED_HISTORY_DAYS ?? 21);

// ---------------------------------------------------------------------------------------------
// tiny HTTP client
// ---------------------------------------------------------------------------------------------

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    method: string,
    path: string,
  ) {
    super(`${method} ${path} -> ${status} ${JSON.stringify(body)}`);
  }
}

async function api<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new ApiError(res.status, data, method, path);
  return data as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForApi(): Promise<void> {
  const deadline = Date.now() + 5 * 60_000;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${API}/api/tenants/lookup/${TENANT.slug}`);
      if (res.status === 200 || res.status === 404) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`API at ${API} did not become ready`);
    if (attempt % 5 === 1) console.log(`waiting for ${API} ...`);
    await sleep(3000);
  }
}

// ---------------------------------------------------------------------------------------------
// deterministic randomness + habit patterns
// ---------------------------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

interface DayContext {
  date: string;
  dow: number;
  daysAgo: number;
  rand: () => number;
}

type Outcome = { status: 'DONE' | 'MISSED'; time?: string; value?: number } | null;
type Pattern = (ctx: DayContext, preferredTime: string) => Outcome;

const patterns = {
  /** Usually done ~45 min after the scheduled time; misses happen at the scheduled slot -> TIMING recommendation. */
  lateStarter(shiftMinutes: number, missRate: number): Pattern {
    return ({ rand }, pref) => {
      if (rand() < missRate) return { status: 'MISSED' };
      const jitter = Math.round((rand() - 0.5) * 30);
      return { status: 'DONE', time: hhmm(toMin(pref) + shiftMinutes + jitter) };
    };
  },
  /** Done close to the scheduled time with the given adherence. */
  consistent(doneRate: number, value?: (rand: () => number) => number): Pattern {
    return ({ rand }, pref) =>
      rand() < doneRate ? { status: 'DONE', time: hhmm(toMin(pref) + Math.round((rand() - 0.3) * 20)), value: value?.(rand) } : { status: 'MISSED' };
  },
  /** Reliable except on one weekday that is (almost) always missed -> DAYS recommendation. */
  weekdayBlindSpot(badDow: number): Pattern {
    return ({ dow, rand }, pref) =>
      dow === badDow || rand() < 0.05 ? { status: 'MISSED' } : { status: 'DONE', time: hhmm(toMin(pref) + Math.round(rand() * 15)) };
  },
};

// ---------------------------------------------------------------------------------------------
// personas
// ---------------------------------------------------------------------------------------------

interface ActivitySeed {
  name: string;
  category: ActivityCategory;
  frequency: 'DAILY' | 'WEEKLY';
  daysOfWeek?: number[];
  preferredTime: string;
  targetValue?: number;
  targetUnit?: string;
  color: string;
  pattern: Pattern;
}

interface Persona {
  key: string;
  displayName: string;
  email: string;
  timezone: string;
  admin?: boolean;
  activities: ActivitySeed[];
}

const PERSONAS: Persona[] = [
  {
    key: 'priya',
    displayName: 'Priya Sharma',
    email: 'priya@habitloop.demo',
    timezone: 'Asia/Kolkata',
    admin: true,
    activities: [
      { name: 'Morning Yoga', category: 'MINDFULNESS', frequency: 'DAILY', preferredTime: '06:30', color: '#8b5cf6', pattern: patterns.lateStarter(50, 0.25) },
      { name: 'Read 20 pages', category: 'LEARNING', frequency: 'WEEKLY', daysOfWeek: [1, 3, 5], preferredTime: '21:30', color: '#0ea5e9', pattern: patterns.consistent(0.95) },
    ],
  },
  {
    key: 'arjun',
    displayName: 'Arjun Mehta',
    email: 'arjun@habitloop.demo',
    timezone: 'Asia/Kolkata',
    activities: [
      { name: 'Gym session', category: 'FITNESS', frequency: 'WEEKLY', daysOfWeek: [1, 3, 5], preferredTime: '18:00', color: '#ef4444', pattern: patterns.weekdayBlindSpot(5) },
      { name: '10K Steps', category: 'HEALTH', frequency: 'DAILY', preferredTime: '19:00', targetValue: 10000, targetUnit: 'steps', color: '#16a34a', pattern: patterns.consistent(0.8, (r) => 10_000 + Math.round(r() * 3000)) },
    ],
  },
  {
    key: 'mei',
    displayName: 'Mei Tanaka',
    email: 'mei@habitloop.demo',
    timezone: 'Asia/Tokyo',
    activities: [
      { name: 'Japanese practice', category: 'LEARNING', frequency: 'DAILY', preferredTime: '20:00', color: '#f97316', pattern: patterns.consistent(0.3) },
      { name: 'Evening stretch', category: 'HEALTH', frequency: 'DAILY', preferredTime: '22:00', color: '#14b8a6', pattern: patterns.consistent(0.9) },
    ],
  },
  {
    key: 'lucas',
    displayName: 'Lucas Silva',
    email: 'lucas@habitloop.demo',
    timezone: 'America/Sao_Paulo',
    activities: [
      { name: 'Evening Run', category: 'FITNESS', frequency: 'WEEKLY', daysOfWeek: [2, 4, 6], preferredTime: '18:30', targetValue: 5, targetUnit: 'km', color: '#e11d48', pattern: patterns.consistent(0.85, (r) => 5 + Math.round(r() * 20) / 10) },
      { name: 'Drink 2L water', category: 'HEALTH', frequency: 'DAILY', preferredTime: '09:00', targetValue: 2000, targetUnit: 'ml', color: '#0284c7', pattern: patterns.lateStarter(90, 0.15) },
    ],
  },
  {
    key: 'sara',
    displayName: 'Sara Ahmed',
    email: 'sara@habitloop.demo',
    timezone: 'Europe/London',
    activities: [
      { name: 'Journal', category: 'MINDFULNESS', frequency: 'DAILY', preferredTime: '22:00', color: '#a855f7', pattern: patterns.consistent(0.75) },
      { name: 'Learn guitar', category: 'LEARNING', frequency: 'WEEKLY', daysOfWeek: [0, 2, 4], preferredTime: '19:00', color: '#ca8a04', pattern: patterns.weekdayBlindSpot(4) },
    ],
  },
];

interface Session {
  persona: Persona;
  token: string;
  auth: AuthResponseDto;
}

async function ensureSession(p: Persona): Promise<Session> {
  const base = { email: p.email, password: PASSWORD, displayName: p.displayName, timezone: p.timezone, tenantSlug: TENANT.slug };
  try {
    const auth = await api<AuthResponseDto>(
      'POST',
      '/api/auth/register',
      p.admin ? { ...base, tenantMode: 'CREATE', tenantName: TENANT.name, joinCode: TENANT.joinCode } : { ...base, tenantMode: 'JOIN', joinCode: TENANT.joinCode },
    );
    console.log(`  + registered ${p.displayName}`);
    return { persona: p, token: auth.accessToken, auth };
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 409) throw err;
    const auth = await api<AuthResponseDto>('POST', '/api/auth/login', { tenantSlug: TENANT.slug, email: p.email, password: PASSWORD });
    console.log(`  = ${p.displayName} already exists - signed in`);
    return { persona: p, token: auth.accessToken, auth };
  }
}

function history(seedKey: string, timezone: string, schedule: { frequency: string; daysOfWeek?: number[]; preferredTime: string }, pattern: Pattern, days: number) {
  const rand = mulberry32(hashSeed(seedKey));
  const today = todayIn(timezone);
  const logs: { status: 'DONE' | 'MISSED'; localDate: string; time?: string; value?: number }[] = [];
  for (let daysAgo = days; daysAgo >= 1; daysAgo--) {
    const date = addDays(today, -daysAgo);
    const dow = dowOf(date);
    if (schedule.frequency === 'WEEKLY' && !(schedule.daysOfWeek ?? []).includes(dow)) continue;
    const outcome = pattern({ date, dow, daysAgo, rand }, schedule.preferredTime);
    if (!outcome) continue;
    const entry: { status: 'DONE' | 'MISSED'; localDate: string; time?: string; value?: number } = { status: outcome.status, localDate: date };
    if (outcome.time) entry.time = outcome.time;
    if (outcome.value !== undefined) entry.value = Math.round(outcome.value * 100) / 100;
    logs.push(entry);
  }
  return logs;
}

async function seedActivities(s: Session): Promise<Map<string, ActivityDto>> {
  const existing = await api<ActivityDto[]>('GET', '/api/activities?status=all', undefined, s.token);
  const byName = new Map(existing.map((a) => [a.name, a]));
  for (const seed of s.persona.activities) {
    if (byName.has(seed.name)) continue;
    const activity = await api<ActivityDto>(
      'POST',
      '/api/activities',
      {
        name: seed.name,
        category: seed.category,
        schedule: { frequency: seed.frequency, daysOfWeek: seed.daysOfWeek, preferredTime: seed.preferredTime, timezone: s.persona.timezone },
        targetValue: seed.targetValue,
        targetUnit: seed.targetUnit,
        color: seed.color,
      },
      s.token,
    );
    const logs = history(`${s.persona.key}:${seed.name}`, s.persona.timezone, seed, seed.pattern, HISTORY_DAYS);
    if (logs.length) await api('POST', `/api/activities/${activity.id}/logs/batch`, { logs }, s.token);
    byName.set(seed.name, activity);
    console.log(`  + ${s.persona.displayName}: "${seed.name}" with ${logs.length} days of history`);
  }
  return byName;
}

// ---------------------------------------------------------------------------------------------
// challenges
// ---------------------------------------------------------------------------------------------

interface ChallengeSeed {
  title: string;
  description: string;
  visibility: 'PUBLIC' | 'PRIVATE';
  days: number;
  goalCount: number;
  coverColor: string;
  template: { name: string; category: ActivityCategory; frequency: 'DAILY' | 'WEEKLY'; daysOfWeek?: number[]; preferredTime: string; targetValue?: number; targetUnit?: string };
  joiners: { key: string; doneRate: number }[];
  invite?: string[];
}

const CHALLENGES: ChallengeSeed[] = [
  {
    title: '30-Day Mindful Minutes',
    description: 'Ten quiet minutes a day. Breathe, notice, reset - together for a month.',
    visibility: 'PUBLIC',
    days: 30,
    goalCount: 30,
    coverColor: '#8b5cf6',
    template: { name: 'Mindful minutes', category: 'MINDFULNESS', frequency: 'DAILY', preferredTime: '07:00', targetValue: 10, targetUnit: 'min' },
    joiners: [
      { key: 'priya', doneRate: 0.9 },
      { key: 'mei', doneRate: 0.85 },
      { key: 'sara', doneRate: 0.7 },
      { key: 'lucas', doneRate: 0.55 },
    ],
  },
  {
    title: '10K Steps Sprint',
    description: 'Hit 10,000 steps every day. Wearables welcome - FitPulse syncs automatically.',
    visibility: 'PUBLIC',
    days: 21,
    goalCount: 21,
    coverColor: '#16a34a',
    template: { name: 'Sprint steps', category: 'HEALTH', frequency: 'DAILY', preferredTime: '19:30', targetValue: 10000, targetUnit: 'steps' },
    joiners: [
      { key: 'arjun', doneRate: 0.95 },
      { key: 'lucas', doneRate: 0.8 },
      { key: 'priya', doneRate: 0.6 },
    ],
  },
  {
    title: 'Book Club Sprint',
    description: 'Private: finish "Atomic Habits" by month end - one chapter per session.',
    visibility: 'PRIVATE',
    days: 28,
    goalCount: 12,
    coverColor: '#0ea5e9',
    template: { name: 'Book club chapter', category: 'LEARNING', frequency: 'WEEKLY', daysOfWeek: [2, 4, 6], preferredTime: '21:00' },
    joiners: [{ key: 'priya', doneRate: 0.9 }],
    invite: ['sara', 'mei'],
  },
];

async function seedChallenges(sessions: Map<string, Session>): Promise<void> {
  const owner = sessions.get('priya')!;
  const existing = await api<ChallengeDto[]>('GET', '/api/challenges?scope=all', undefined, owner.token);
  const today = todayIn(owner.persona.timezone);
  for (const c of CHALLENGES) {
    let challenge = existing.find((e) => e.title === c.title);
    if (!challenge) {
      challenge = await api<ChallengeDetailDto>(
        'POST',
        '/api/challenges',
        {
          title: c.title,
          description: c.description,
          visibility: c.visibility,
          startDate: addDays(today, -10),
          endDate: addDays(today, c.days - 10),
          goalCount: c.goalCount,
          coverColor: c.coverColor,
          activityTemplate: c.template,
          autoJoin: false,
        },
        owner.token,
      );
      console.log(`  + challenge "${c.title}" (${c.visibility})`);
    }
    for (const joiner of c.joiners) {
      const s = sessions.get(joiner.key)!;
      let detail: ChallengeDetailDto;
      try {
        detail = await api<ChallengeDetailDto>('POST', `/api/challenges/${challenge.id}/join`, undefined, s.token);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) continue; // already joined
        throw err;
      }
      if (detail.myActivityId) {
        const logs = history(`${s.persona.key}:${c.title}`, s.persona.timezone, c.template, patterns.consistent(joiner.doneRate), 10);
        if (logs.length) await api('POST', `/api/activities/${detail.myActivityId}/logs/batch`, { logs }, s.token);
      }
      console.log(`    ${s.persona.displayName} joined "${c.title}"`);
    }
    if (c.invite?.length) {
      const inviteeIds = c.invite.map((k) => sessions.get(k)!.auth.user.id);
      try {
        await api('POST', `/api/challenges/${challenge.id}/invites`, { inviteeIds, message: 'Join our book club!' }, owner.token);
        console.log(`    invited ${c.invite.join(', ')} to "${c.title}"`);
      } catch (err) {
        console.warn(`    invite skipped: ${(err as Error).message}`);
      }
      // Sara accepts, Mei keeps a pending invite to show the invites inbox
      const sara = sessions.get('sara')!;
      const invites = await api<{ id: string; challengeId: string }[]>('GET', '/api/challenges/invites?status=PENDING', undefined, sara.token);
      const mine = invites.find((i) => i.challengeId === challenge!.id);
      if (mine) {
        await api('POST', `/api/challenges/invites/${mine.id}/accept`, undefined, sara.token);
        console.log('    Sara accepted the invite');
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// wearable
// ---------------------------------------------------------------------------------------------

async function seedWearable(arjun: Session, activities: Map<string, ActivityDto>): Promise<void> {
  const steps = activities.get('10K Steps');
  if (!steps) return;
  const connections = await api<ConnectionDto[]>('GET', '/api/integrations/connections', undefined, arjun.token);
  let fitpulse = connections.find((c) => c.provider === 'fitpulse');
  if (!fitpulse) {
    fitpulse = await api<ConnectionDto>(
      'POST',
      '/api/integrations/connections',
      { provider: 'fitpulse', mappings: [{ metric: 'steps', activityId: steps.id, threshold: 10000 }, { metric: 'active_minutes', activityId: steps.id, threshold: 45 }] },
      arjun.token,
    );
    console.log('  + Arjun connected FitPulse Band (steps -> "10K Steps")');
  }
  for (const value of [6450, 10870]) {
    await api('POST', `/api/integrations/connections/${fitpulse.id}/simulate`, { metric: 'steps', value }, arjun.token);
  }
  console.log('  + FitPulse sent 2 step-count events (6,450 below target, 10,870 meets target)');
}

// ---------------------------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log(`Seeding HabitLoop demo data via ${API}`);
  await waitForApi();
  const sessions = new Map<string, Session>();
  console.log('Users');
  for (const p of PERSONAS) sessions.set(p.key, await ensureSession(p));
  console.log('Activities & history');
  const activitiesByUser = new Map<string, Map<string, ActivityDto>>();
  for (const s of sessions.values()) activitiesByUser.set(s.persona.key, await seedActivities(s));
  console.log('Challenges');
  await seedChallenges(sessions);
  console.log('Wearable');
  await seedWearable(sessions.get('arjun')!, activitiesByUser.get('arjun')!);

  console.log('\nDone. Sign in at the web app with any of these accounts:');
  console.log(`  tenant: ${TENANT.slug}   join code for new members: ${TENANT.joinCode}   password: ${PASSWORD}`);
  for (const p of PERSONAS) console.log(`  ${p.email.padEnd(24)} ${p.displayName}${p.admin ? ' (admin)' : ''}  [${p.timezone}]`);
  console.log('Recommendations appear a few seconds after the history is processed (analytics -> recommendation events).');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
