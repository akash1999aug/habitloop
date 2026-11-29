import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { ValidationPipe, type ExecutionContext, type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AllExceptionsFilter, getLogger, type AuthUser } from '@habitloop/common';
import type { AddressInfo } from 'node:net';
import { RecommendationsController } from '../controllers.js';
import { RecommendationsService } from '../recommendations/recommendations.service.js';
import { ACTIVITY, TENANT, USER, lateMorningStats, makeActivity } from './fixtures.js';
import { buildHarness, type Harness } from './support.js';

/** Test stand-in for the JWT AuthGuard: the Authorization header selects the user (`Bearer <userId>`). */
const fakeAuthGuard = {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ headers: Record<string, string>; user?: AuthUser }>();
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return false; // -> 403 in this stub; the real guard answers 401
    const [tenantId, userId] = token.split('/');
    req.user = { userId, tenantId, tenantSlug: 't', role: 'MEMBER', email: 'a@example.com', name: 'Ana', timezone: 'Asia/Kolkata', token };
    return true;
  },
};

describe('HTTP API', () => {
  let app: INestApplication;
  let h: Harness;
  let base: string;
  const mine = `Bearer ${TENANT}/${USER}`;
  const stranger = `Bearer ${TENANT}/99999999-9999-4999-8999-999999999999`;

  before(async () => {
    h = buildHarness();
    h.activities.put(makeActivity());
    h.analytics.put(lateMorningStats());
    const moduleRef = await Test.createTestingModule({
      controllers: [RecommendationsController],
      providers: [
        { provide: RecommendationsService, useValue: h.service },
        { provide: APP_GUARD, useValue: fakeAuthGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter(getLogger()));
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/recommendations`;
  });

  after(async () => {
    await app.close();
  });

  async function call(method: string, path: string, opts: { auth?: string; body?: unknown } = {}): Promise<{ status: number; body: any }> {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { ...(opts.auth ? { authorization: opts.auth } : {}), ...(opts.body ? { 'content-type': 'application/json' } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  }

  test('POST /refresh generates recommendations; GET lists and reads them', async () => {
    assert.deepEqual((await call('GET', '', { auth: mine })).body, [], 'nothing yet');

    const refreshed = await call('POST', '/refresh', { auth: mine });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.body.length, 1);
    const rec = refreshed.body[0];
    assert.equal(rec.type, 'TIMING');
    assert.equal(rec.title, 'Move "Morning Run" to 07:30');
    assert.deepEqual(rec.suggested, { preferredTime: '07:30' });
    assert.equal(rec.fingerprint, undefined);
    assert.equal(rec.tenantId, undefined);

    const list = await call('GET', '', { auth: mine });
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.map((r: { id: string }) => r.id), [rec.id]);
    assert.equal((await call('GET', '?status=all', { auth: mine })).body.length, 1);
    assert.equal((await call('GET', '?status=ACCEPTED', { auth: mine })).body.length, 0);
    assert.equal((await call('GET', `?activityId=${ACTIVITY}`, { auth: mine })).body.length, 1);

    const one = await call('GET', `/${rec.id}`, { auth: mine });
    assert.equal(one.status, 200);
    assert.equal(one.body.id, rec.id);
  });

  test('validation: bad status, bad uuid and unknown fields are 400 with the uniform error body', async () => {
    const badStatus = await call('GET', '?status=bogus', { auth: mine });
    assert.equal(badStatus.status, 400);
    assert.equal(badStatus.body.statusCode, 400);
    assert.ok(badStatus.body.timestamp && badStatus.body.path);
    assert.equal((await call('GET', '?activityId=nope', { auth: mine })).status, 400);
    assert.equal((await call('GET', '/not-a-uuid', { auth: mine })).status, 400);
    assert.equal((await call('POST', '/not-a-uuid/accept', { auth: mine })).status, 400);
    const { body: [rec] } = await call('GET', '', { auth: mine });
    assert.equal((await call('POST', `/${rec.id}/dismiss`, { auth: mine, body: { reason: 'x'.repeat(281) } })).status, 400);
    assert.equal((await call('POST', `/${rec.id}/dismiss`, { auth: mine, body: { bogus: true } })).status, 400);
  });

  test("tenant isolation: another user gets 404 and an empty list for someone else's recommendation", async () => {
    const { body: [rec] } = await call('GET', '', { auth: mine });
    assert.equal((await call('GET', `/${rec.id}`, { auth: stranger })).status, 404);
    assert.equal((await call('POST', `/${rec.id}/accept`, { auth: stranger })).status, 404);
    assert.equal((await call('POST', `/${rec.id}/dismiss`, { auth: stranger })).status, 404);
    assert.deepEqual((await call('GET', '?status=all', { auth: stranger })).body, []);
    assert.equal(h.activities.applied.length, 0);
  });

  test('POST /:id/accept applies the schedule with the caller token; the second accept is 409', async () => {
    const { body: [rec] } = await call('GET', '', { auth: mine });
    const accepted = await call('POST', `/${rec.id}/accept`, { auth: mine });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.recommendation.status, 'ACCEPTED');
    assert.equal(accepted.body.activity.schedule.preferredTime, '07:30');
    assert.deepEqual(h.activities.applied.map((a) => [a.token, a.body.reason, a.body.preferredTime]), [[`${TENANT}/${USER}`, 'RECOMMENDATION', '07:30']]);

    const again = await call('POST', `/${rec.id}/accept`, { auth: mine });
    assert.equal(again.status, 409);
    assert.equal(again.body.statusCode, 409);
  });

  test('POST /:id/dismiss (with and without a reason) and 409 afterwards', async () => {
    h.activities.put(makeActivity({ schedule: { frequency: 'DAILY', preferredTime: '06:00' } })); // back to 06:00 -> TIMING again
    const refreshed = await call('POST', '/refresh', { auth: mine });
    assert.equal(refreshed.body.length, 1);
    const id = refreshed.body[0].id;

    const dismissed = await call('POST', `/${id}/dismiss`, { auth: mine, body: { reason: 'later' } });
    assert.equal(dismissed.status, 200);
    assert.equal(dismissed.body.status, 'DISMISSED');
    assert.equal((await call('POST', `/${id}/dismiss`, { auth: mine })).status, 409);
    assert.equal((await call('POST', `/${id}/accept`, { auth: mine })).status, 409);
    assert.deepEqual((await call('GET', '', { auth: mine })).body, [], 'no longer pending');
    assert.deepEqual((await call('GET', '?status=all', { auth: mine })).body.map((r: { status: string }) => r.status).sort(), ['ACCEPTED', 'DISMISSED']);
  });

  test('requests without credentials are rejected', async () => {
    assert.ok([401, 403].includes((await call('GET', '')).status));
  });
});
