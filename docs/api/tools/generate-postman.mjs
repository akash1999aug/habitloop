#!/usr/bin/env node
/**
 * Generates the HabitLoop Postman collection + local environment (docs/api/*.json).
 *   node docs/api/tools/generate-postman.mjs
 * The collection is a self-contained, assertion-backed walkthrough of every microservice
 * (it creates its own tenant), runnable in Postman or with Newman:
 *   npx newman run docs/api/HabitLoop.postman_collection.json -e docs/api/HabitLoop.local.postman_environment.json
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = (o) => JSON.stringify(o, null, 2);
const lines = (s) => s.trim().split('\n').map((l) => l.replace(/^ {4}/, ''));

/** Builds one Postman request item. */
function req(name, method, path, { body, rawBody, test, pre, auth = true, headers = [], description } = {}) {
  const event = [];
  if (pre) event.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: lines(pre) } });
  if (test) event.push({ listen: 'test', script: { type: 'text/javascript', exec: lines(test) } });
  const header = [...headers];
  if (body !== undefined || rawBody !== undefined) header.push({ key: 'Content-Type', value: 'application/json' });
  const request = { method, header, url: `{{baseUrl}}${path}` };
  if (body !== undefined) request.body = { mode: 'raw', raw: json(body), options: { raw: { language: 'json' } } };
  if (rawBody !== undefined) request.body = { mode: 'raw', raw: rawBody, options: { raw: { language: 'json' } } };
  if (!auth) request.auth = { type: 'noauth' };
  if (description) request.description = description;
  return { name, event, request };
}
const folder = (name, description, item) => ({ name, description, item });
const expectStatus = (code) => `pm.test('status ${code}', () => pm.response.to.have.status(${code}));`;

const collection = {
  info: {
    name: 'HabitLoop API - end-to-end walkthrough',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    description: [
      'Executable walkthrough of the six HabitLoop microservices through the gateway (local nginx / AWS CloudFront + ALB):',
      'User -> Activity -> Analytics -> Recommendation -> Challenge -> Integration (+ EventBridge/Lambda processing).',
      '',
      'It registers its own tenant, so it can run against an empty or seeded environment. Requests capture tokens and ids',
      'into collection variables; asynchronous steps (analytics, recommendations, wearable processing) poll until ready.',
      '',
      'Run: npx newman run docs/api/HabitLoop.postman_collection.json -e docs/api/HabitLoop.local.postman_environment.json',
      'OpenAPI specs: docs/api/openapi/*.json (Swagger UI at /api/<service>/docs).',
    ].join('\n'),
  },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] },
  variable: [
    { key: 'baseUrl', value: 'http://localhost:8080' },
    { key: 'password', value: 'Sup3r-secret!' },
    { key: 'timezone', value: 'Asia/Kolkata' },
    ...['runId', 'accessToken', 'refreshToken', 'userId', 'tenantId', 'activityId', 'secondActivityId', 'yesterday', 'historyBody', 'recommendationId', 'suggestedTime', 'challengeId', 'connectionId', 'webhookSecret', 'webhookPath', 'webhookBody', 'webhookTimestamp', 'webhookSignature', 'pollCount'].map((key) => ({ key, value: '' })),
  ],
  event: [
    {
      listen: 'prerequest',
      script: {
        type: 'text/javascript',
        exec: lines(`
    // local calendar helpers for the activity time zone (Asia/Kolkata = UTC+05:30)
    if (!pm.collectionVariables.get('runId')) pm.collectionVariables.set('runId', Date.now().toString(36));
        `),
      },
    },
  ],
  item: [
    folder('1. User Service - register & authenticate', 'Tenant-aware authentication: RS256 access tokens (JWKS) + rotating refresh tokens.', [
      req('Register (create a tenant)', 'POST', '/api/auth/register', {
        auth: false,
        body: { tenantMode: 'CREATE', tenantSlug: 'postman-{{runId}}', tenantName: 'Postman Walkthrough {{runId}}', joinCode: 'PM-{{runId}}', email: 'alex.{{runId}}@example.com', password: '{{password}}', displayName: 'Alex Rivera', timezone: '{{timezone}}' },
        test: `
    ${expectStatus(201)}
    const b = pm.response.json();
    pm.test('creator is tenant ADMIN', () => pm.expect(b.user.role).to.eql('ADMIN'));
    pm.test('tokens issued', () => { pm.expect(b.accessToken).to.be.a('string'); pm.expect(b.refreshToken).to.match(/^rt\\./); });
    pm.collectionVariables.set('accessToken', b.accessToken);
    pm.collectionVariables.set('refreshToken', b.refreshToken);
    pm.collectionVariables.set('userId', b.user.id);
    pm.collectionVariables.set('tenantId', b.tenant.id);`,
        description: 'Creates a new tenant (community) and its first user (ADMIN). Use tenantMode JOIN + joinCode to join an existing one (e.g. habitloop-demo / DEMO2026).',
      }),
      req('Login', 'POST', '/api/auth/login', {
        auth: false,
        body: { tenantSlug: 'postman-{{runId}}', email: 'alex.{{runId}}@example.com', password: '{{password}}' },
        test: `
    ${expectStatus(200)}
    pm.collectionVariables.set('accessToken', pm.response.json().accessToken);
    pm.collectionVariables.set('refreshToken', pm.response.json().refreshToken);`,
      }),
      req('Refresh tokens (rotation)', 'POST', '/api/auth/refresh', {
        auth: false,
        body: { refreshToken: '{{refreshToken}}' },
        test: `
    ${expectStatus(200)}
    const b = pm.response.json();
    pm.test('refresh token rotated', () => pm.expect(b.refreshToken).to.not.eql(pm.collectionVariables.get('refreshToken')));
    pm.collectionVariables.set('accessToken', b.accessToken);
    pm.collectionVariables.set('refreshToken', b.refreshToken);`,
      }),
      req('My profile', 'GET', '/api/users/me', {
        test: `
    ${expectStatus(200)}
    pm.test('time zone from registration', () => pm.expect(pm.response.json().timezone).to.eql(pm.collectionVariables.get('timezone')));`,
      }),
      req('Current tenant (admin sees join code)', 'GET', '/api/tenants/current', {
        test: `
    ${expectStatus(200)}
    pm.test('join code visible to admin', () => pm.expect(pm.response.json().joinCode).to.be.a('string'));`,
      }),
      req('Unauthenticated request is rejected', 'GET', '/api/users/me', { auth: false, test: expectStatus(401) }),
    ]),

    folder('2. Activity Service - create activity, log DONE / MISSED, complete', 'Habits with schedule rules and one outcome per local day. Every change is published to EventBridge through a transactional outbox.', [
      req('Create activity "Morning Run" (daily 06:00)', 'POST', '/api/activities', {
        body: { name: 'Morning Run', category: 'FITNESS', schedule: { frequency: 'DAILY', preferredTime: '06:00' }, targetValue: 5, targetUnit: 'km' },
        test: `
    ${expectStatus(201)}
    const a = pm.response.json();
    pm.test('schedule defaults to the user time zone', () => pm.expect(a.schedule.timezone).to.eql('Asia/Kolkata'));
    pm.collectionVariables.set('activityId', a.id);`,
      }),
      req('Create activity "Read 20 pages" (daily 21:00)', 'POST', '/api/activities', {
        body: { name: 'Read 20 pages', category: 'LEARNING', schedule: { frequency: 'DAILY', preferredTime: '21:00' }, targetValue: 20, targetUnit: 'pages' },
        test: `
    ${expectStatus(201)}
    pm.collectionVariables.set('secondActivityId', pm.response.json().id);`,
      }),
      req('List my activities', 'GET', '/api/activities', {
        test: `
    ${expectStatus(200)}
    pm.test('both activities listed with today status', () => { const l = pm.response.json(); pm.expect(l.length).to.be.at.least(2); pm.expect(l[0].today).to.have.property('scheduled'); });`,
      }),
      req('Import 14 days of history (batch backfill)', 'POST', '/api/activities/{{activityId}}/logs/batch', {
        pre: `
    // "late starter" pattern: usually done ~75 min after 06:00, sometimes missed at the scheduled slot
    const ist = new Date(Date.now() + 5.5 * 3600e3);
    const day = (n) => new Date(ist.getTime() - n * 86400e3).toISOString().slice(0, 10);
    const logs = [];
    for (let d = 14; d >= 2; d--) logs.push(d % 5 === 0 ? { status: 'MISSED', localDate: day(d) } : { status: 'DONE', localDate: day(d), time: '07:' + String(5 + ((d * 7) % 21)).padStart(2, '0'), value: 5 });
    pm.collectionVariables.set('historyBody', JSON.stringify({ logs }));
    pm.collectionVariables.set('yesterday', day(1));`,
        rawBody: '{{historyBody}}',
        test: `
    ${expectStatus(201)}
    pm.test('history imported', () => pm.expect(pm.response.json().imported).to.be.at.least(10));`,
      }),
      req('Mark yesterday MISSED', 'POST', '/api/activities/{{activityId}}/logs', {
        body: { status: 'MISSED', localDate: '{{yesterday}}' },
        test: `
    ${expectStatus(201)}
    pm.test('MISSED recorded at the scheduled time', () => pm.expect(pm.response.json().status).to.eql('MISSED'));`,
      }),
      req('Mark today DONE', 'POST', '/api/activities/{{activityId}}/logs', {
        body: { status: 'DONE', value: 5.2, note: 'Felt great' },
        test: `
    ${expectStatus(201)}
    pm.test('DONE recorded', () => pm.expect(pm.response.json().status).to.eql('DONE'));`,
      }),
      req("Today's agenda", 'GET', '/api/activities/today', {
        test: `
    ${expectStatus(200)}
    pm.test('Morning Run done today', () => pm.expect(pm.response.json().find((a) => a.name === 'Morning Run').today.status).to.eql('DONE'));`,
      }),
      req('Occurrence history', 'GET', '/api/activities/{{activityId}}/logs?limit=30', {
        test: `
    ${expectStatus(200)}
    pm.test('history contains the imported days', () => pm.expect(pm.response.json().length).to.be.at.least(12));`,
      }),
      req('Mark "Read 20 pages" COMPLETED (goal achieved)', 'POST', '/api/activities/{{secondActivityId}}/complete', {
        test: `
    ${expectStatus(200)}
    pm.test('activity COMPLETED', () => pm.expect(pm.response.json().status).to.eql('COMPLETED'));`,
      }),
    ]),

    folder('3. Analytics Service - trends, streaks, cohorts', 'Aggregates built asynchronously from EventBridge -> SQS events into DynamoDB.', [
      req('My summary (waits for the event pipeline)', 'GET', '/api/analytics/me/summary', {
        pre: `
    setTimeout(() => {}, 1500);`,
        test: `
    ${expectStatus(200)}
    const s = pm.response.json();
    const n = Number(pm.collectionVariables.get('pollCount') || 0);
    // events are processed asynchronously and not in order: wait until ALL 15 logs (12 DONE incl. today, 3 MISSED) are aggregated
    const ready = s.totalDone >= 12 && s.totalMissed >= 3 && s.doneToday >= 1;
    if (!ready && n < 40) { pm.collectionVariables.set('pollCount', n + 1); postman.setNextRequest(pm.info.requestName); }
    else {
      pm.collectionVariables.set('pollCount', 0);
      pm.test('logs aggregated', () => { pm.expect(s.totalDone).to.be.at.least(12); pm.expect(s.totalMissed).to.be.at.least(3); });
      pm.test("today's DONE counted", () => pm.expect(s.doneToday).to.be.at.least(1));
      pm.test('streak computed', () => pm.expect(s.currentStreak).to.be.at.least(1));
    }`,
      }),
      req('Daily trends (30 days)', 'GET', '/api/analytics/me/trends?days=30', {
        test: `
    ${expectStatus(200)}
    pm.test('30 data points', () => pm.expect(pm.response.json()).to.have.length(30));`,
      }),
      req('Activity statistics (Morning Run)', 'GET', '/api/analytics/activities/{{activityId}}', {
        test: `
    ${expectStatus(200)}
    const s = pm.response.json();
    pm.test('completions cluster around 07:00', () => pm.expect(s.hourDone.indexOf(Math.max(...s.hourDone))).to.eql(7));`,
      }),
      req('Cohort retention', 'GET', '/api/analytics/cohorts?weeks=8', { test: `${expectStatus(200)}\npm.test('array', () => pm.expect(pm.response.json()).to.be.an('array'));` }),
    ]),

    folder('4. Recommendation Service - personalised timing, accept', 'Timing/frequency suggestions generated from analytics; accepting applies the schedule through the Activity Service.', [
      req('Pending recommendations (waits for the TIMING suggestion)', 'GET', '/api/recommendations?status=PENDING', {
        pre: `
    setTimeout(() => {}, 1500);`,
        test: `
    ${expectStatus(200)}
    const rec = pm.response.json().find((r) => r.type === 'TIMING' && r.activityId === pm.collectionVariables.get('activityId'));
    const n = Number(pm.collectionVariables.get('pollCount') || 0);
    if (!rec && n < 25) { pm.collectionVariables.set('pollCount', n + 1); postman.setNextRequest(pm.info.requestName); }
    else {
      pm.collectionVariables.set('pollCount', 0);
      pm.test('TIMING recommendation for Morning Run', () => pm.expect(rec).to.be.an('object'));
      pm.test('suggests a later time with evidence', () => { pm.expect(rec.suggested.preferredTime > rec.current.preferredTime).to.be.true; pm.expect(rec.confidence).to.be.above(0.5); });
      pm.collectionVariables.set('recommendationId', rec.id);
      pm.collectionVariables.set('suggestedTime', rec.suggested.preferredTime);
    }`,
      }),
      req('Get recommendation', 'GET', '/api/recommendations/{{recommendationId}}', { test: expectStatus(200) }),
      req('Accept recommendation (updates the schedule)', 'POST', '/api/recommendations/{{recommendationId}}/accept', {
        test: `
    ${expectStatus(200)}
    const b = pm.response.json();
    pm.test('recommendation ACCEPTED', () => pm.expect(b.recommendation.status).to.eql('ACCEPTED'));
    pm.test('activity rescheduled', () => pm.expect(b.activity.schedule.preferredTime).to.eql(pm.collectionVariables.get('suggestedTime')));`,
      }),
      req('Accepting twice is rejected', 'POST', '/api/recommendations/{{recommendationId}}/accept', { test: expectStatus(409) }),
      req('Recommendation history', 'GET', '/api/recommendations?status=all', {
        test: `
    ${expectStatus(200)}
    pm.test('accepted one in history', () => pm.expect(pm.response.json().some((r) => r.id === pm.collectionVariables.get('recommendationId') && r.status === 'ACCEPTED')).to.be.true);`,
      }),
      req('Refresh recommendations', 'POST', '/api/recommendations/refresh', { test: expectStatus(200) }),
    ]),

    folder('5. Challenge Service - community challenges', 'Public/private challenges, invites, participation, leaderboard and feed.', [
      req('Create a public challenge (auto-join)', 'POST', '/api/challenges', {
        pre: `
    const ist = new Date(Date.now() + 5.5 * 3600e3);
    pm.variables.set('startDate', new Date(ist.getTime() - 2 * 86400e3).toISOString().slice(0, 10));
    pm.variables.set('endDate', new Date(ist.getTime() + 27 * 86400e3).toISOString().slice(0, 10));`,
        body: { title: '30-Day Mindful Minutes', description: 'Ten quiet minutes a day.', visibility: 'PUBLIC', startDate: '{{startDate}}', endDate: '{{endDate}}', goalCount: 30, activityTemplate: { name: 'Mindful minutes', category: 'MINDFULNESS', frequency: 'DAILY', preferredTime: '07:00', targetValue: 10, targetUnit: 'min' }, autoJoin: true },
        test: `
    ${expectStatus(201)}
    const c = pm.response.json();
    pm.test('creator joined; activity created for them', () => { pm.expect(c.joined).to.be.true; pm.expect(c.myActivityId).to.be.a('string'); });
    pm.collectionVariables.set('challengeId', c.id);`,
      }),
      req('Challenge feed list', 'GET', '/api/challenges?scope=all', { test: `${expectStatus(200)}\npm.test('listed', () => pm.expect(pm.response.json().length).to.be.at.least(1));` }),
      req('Challenge details', 'GET', '/api/challenges/{{challengeId}}', {
        test: `
    ${expectStatus(200)}
    pm.test('I am a participant', () => pm.expect(pm.response.json().participants.map((p) => p.userId)).to.include(pm.collectionVariables.get('userId')));`,
      }),
      req('Leaderboard (Analytics Service)', 'GET', '/api/analytics/challenges/{{challengeId}}/leaderboard', { test: expectStatus(200) }),
      req('Community feed', 'GET', '/api/challenges/feed?limit=10', { test: expectStatus(200) }),
      req('My pending invites', 'GET', '/api/challenges/invites?status=PENDING', { test: expectStatus(200) }),
    ]),

    folder('6. Integration Service - wearable events (EventBridge + Lambda)', 'Connect a (simulated) FitPulse wearable; signed webhooks are stored in RDS, normalised by the partner-event-processor Lambda and become DONE occurrences.', [
      req('Partner catalogue', 'GET', '/api/integrations/providers', { test: `${expectStatus(200)}\npm.test('4 providers', () => pm.expect(pm.response.json()).to.have.length(4));` }),
      req('Connect FitPulse (steps -> Morning Run)', 'POST', '/api/integrations/connections', {
        body: { provider: 'fitpulse', mappings: [{ metric: 'steps', activityId: '{{activityId}}', threshold: 8000 }] },
        test: `
    ${expectStatus(201)}
    const c = pm.response.json();
    pm.test('webhook secret returned once', () => pm.expect(c.webhookSecret).to.be.a('string'));
    pm.collectionVariables.set('connectionId', c.id);
    pm.collectionVariables.set('webhookSecret', c.webhookSecret);
    pm.collectionVariables.set('webhookPath', c.webhookPath);`,
      }),
      req('Simulate a device event', 'POST', '/api/integrations/connections/{{connectionId}}/simulate', {
        body: { metric: 'steps', value: 10432 },
        test: `
    ${expectStatus(200)}
    pm.test('webhook accepted', () => pm.expect(pm.response.json().ack.status).to.eql('RECEIVED'));`,
      }),
      req('Partner webhook (HMAC-signed, as a partner would call it)', 'POST', '/api/integrations/webhooks/fitpulse/{{connectionId}}', {
        auth: false,
        pre: `
    const ts = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify({ id: 'pm-' + pm.collectionVariables.get('runId'), kind: 'activity.summary', metric: 'steps', value: 9100, unit: 'count', recorded_at: new Date(Date.now() - 60000).toISOString(), device: { model: 'FitPulse 3' } });
    const sig = CryptoJS.HmacSHA256(ts + '.' + body, pm.collectionVariables.get('webhookSecret')).toString(CryptoJS.enc.Hex);
    pm.collectionVariables.set('webhookBody', body);
    pm.collectionVariables.set('webhookTimestamp', ts);
    pm.collectionVariables.set('webhookSignature', 'sha256=' + sig);`,
        headers: [
          { key: 'x-habitloop-timestamp', value: '{{webhookTimestamp}}' },
          { key: 'x-habitloop-signature', value: '{{webhookSignature}}' },
        ],
        rawBody: '{{webhookBody}}',
        test: `
    ${expectStatus(202)}
    pm.test('stored as RECEIVED', () => pm.expect(pm.response.json().status).to.eql('RECEIVED'));`,
      }),
      req('Replayed webhook is idempotent', 'POST', '/api/integrations/webhooks/fitpulse/{{connectionId}}', {
        auth: false,
        headers: [
          { key: 'x-habitloop-timestamp', value: '{{webhookTimestamp}}' },
          { key: 'x-habitloop-signature', value: '{{webhookSignature}}' },
        ],
        rawBody: '{{webhookBody}}',
        test: `
    ${expectStatus(200)}
    pm.test('duplicate detected', () => pm.expect(pm.response.json().duplicate).to.be.true);`,
      }),
      req('Tampered signature is rejected', 'POST', '/api/integrations/webhooks/fitpulse/{{connectionId}}', {
        auth: false,
        headers: [
          { key: 'x-habitloop-timestamp', value: '{{webhookTimestamp}}' },
          { key: 'x-habitloop-signature', value: 'sha256=0000000000000000000000000000000000000000000000000000000000000000' },
        ],
        rawBody: '{{webhookBody}}',
        test: expectStatus(401),
      }),
      req('Partner event log (processed by the Lambda)', 'GET', '/api/integrations/events?limit=10', {
        pre: `
    setTimeout(() => {}, 1500);`,
        test: `
    ${expectStatus(200)}
    const events = pm.response.json();
    const n = Number(pm.collectionVariables.get('pollCount') || 0);
    if (events.some((e) => e.status === 'RECEIVED') && n < 15) { pm.collectionVariables.set('pollCount', n + 1); postman.setNextRequest(pm.info.requestName); }
    else {
      pm.collectionVariables.set('pollCount', 0);
      pm.test('events NORMALIZED', () => pm.expect(events.filter((e) => e.status === 'NORMALIZED').length).to.be.at.least(2));
    }`,
      }),
      req('Disconnect FitPulse', 'DELETE', '/api/integrations/connections/{{connectionId}}', { test: expectStatus(204) }),
    ]),

    folder('7. Sign out', 'Revokes the refresh-token family.', [
      req('Logout', 'POST', '/api/auth/logout', { auth: false, body: { refreshToken: '{{refreshToken}}' }, test: expectStatus(204) }),
      req('Refresh after logout is rejected', 'POST', '/api/auth/refresh', { auth: false, body: { refreshToken: '{{refreshToken}}' }, test: expectStatus(401) }),
    ]),
  ],
};

const environment = {
  name: 'HabitLoop - local (docker compose)',
  values: [{ key: 'baseUrl', value: 'http://localhost:8080', type: 'default', enabled: true }],
  _postman_variable_scope: 'environment',
};
const awsEnvironment = {
  name: 'HabitLoop - AWS (CloudFront)',
  values: [{ key: 'baseUrl', value: 'https://<your-cloudfront-domain>', type: 'default', enabled: true }],
  _postman_variable_scope: 'environment',
};

writeFileSync(join(out, 'HabitLoop.postman_collection.json'), json(collection) + '\n');
writeFileSync(join(out, 'HabitLoop.local.postman_environment.json'), json(environment) + '\n');
writeFileSync(join(out, 'HabitLoop.aws.postman_environment.json'), json(awsEnvironment) + '\n');
const count = collection.item.reduce((n, f) => n + f.item.length, 0);
console.log(`wrote collection with ${collection.item.length} folders / ${count} requests`);
