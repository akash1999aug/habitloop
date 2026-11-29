import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadGatewayException, HttpException, NotFoundException } from '@nestjs/common';
import type { RequestOptions } from '@habitloop/common';
import { ActivityClient, type HttpClient } from '../clients/activity.client.js';
import { UserDirectory } from '../clients/user-directory.js';
import { makeChallenge } from './fakes.js';

interface Recorded {
  method: string;
  path: string;
  opts?: RequestOptions;
}

function fakeHttp(respond: (call: Recorded) => unknown): { http: HttpClient; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const handle = async (method: string, path: string, opts?: RequestOptions): Promise<never> => {
    const call: Recorded = { method, path, ...(opts ? { opts } : {}) };
    calls.push(call);
    return respond(call) as never;
  };
  const http: HttpClient = {
    get: (path, opts) => handle('GET', path, opts),
    post: (path, opts) => handle('POST', path, opts),
    delete: (path, opts) => handle('DELETE', path, opts),
  };
  return { http, calls };
}

test('ActivityClient.createForChallenge posts the template with the user token, time zone and challenge id', async () => {
  const { http, calls } = fakeHttp(() => ({ id: 'act-1' }));
  const challenge = makeChallenge();
  const activity = await new ActivityClient(http).createForChallenge({ token: 'jwt', timezone: 'Europe/Berlin' }, challenge);

  assert.equal(activity.id, 'act-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, 'POST');
  assert.equal(calls[0]?.path, '/api/activities');
  assert.equal(calls[0]?.opts?.bearer, 'jwt');
  assert.equal(calls[0]?.opts?.internal, undefined);
  assert.deepEqual(calls[0]?.opts?.body, {
    name: '10K Steps',
    category: 'FITNESS',
    schedule: { frequency: 'DAILY', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], preferredTime: '07:00', timezone: 'Europe/Berlin' },
    targetValue: 10000,
    targetUnit: 'steps',
    challengeId: challenge.id,
  });
});

test('ActivityClient.createForChallenge omits absent target fields', async () => {
  const { http, calls } = fakeHttp(() => ({ id: 'act-1' }));
  const challenge = makeChallenge({
    activityTemplate: { name: 'Read', category: 'LEARNING', frequency: 'WEEKLY', daysOfWeek: [1, 3], preferredTime: '21:00', targetValue: null, targetUnit: null },
  });
  await new ActivityClient(http).createForChallenge({ token: 'jwt', timezone: 'UTC' }, challenge);
  const body = calls[0]?.opts?.body as Record<string, unknown>;
  assert.ok(!('targetValue' in body));
  assert.ok(!('targetUnit' in body));
});

test('ActivityClient.createForChallenge rejects a malformed upstream response with 502', async () => {
  const { http } = fakeHttp(() => undefined);
  await assert.rejects(new ActivityClient(http).createForChallenge({ token: 't', timezone: 'UTC' }, makeChallenge()), BadGatewayException);
});

test('ActivityClient.createForChallenge propagates upstream errors (e.g. 409 already has an activity)', async () => {
  const { http } = fakeHttp(() => {
    throw new HttpException('conflict', 409);
  });
  await assert.rejects(new ActivityClient(http).createForChallenge({ token: 't', timezone: 'UTC' }, makeChallenge()), (e: unknown) => e instanceof HttpException && e.getStatus() === 409);
});

test('ActivityClient.archive calls DELETE with the user token and tolerates 404', async () => {
  const ok = fakeHttp(() => undefined);
  await new ActivityClient(ok.http).archive('jwt', 'act-1');
  assert.equal(ok.calls[0]?.method, 'DELETE');
  assert.equal(ok.calls[0]?.path, '/api/activities/act-1');
  assert.equal(ok.calls[0]?.opts?.bearer, 'jwt');

  const missing = fakeHttp(() => {
    throw new NotFoundException();
  });
  await new ActivityClient(missing.http).archive('jwt', 'gone');
  assert.equal(missing.calls.length, 1);
});

test('ActivityClient.archive rethrows anything but 404', async () => {
  const down = fakeHttp(() => {
    throw new BadGatewayException('activity-service is unavailable');
  });
  await assert.rejects(new ActivityClient(down.http).archive('jwt', 'act-1'), BadGatewayException);
  const forbidden = fakeHttp(() => {
    throw new HttpException('nope', 403);
  });
  await assert.rejects(new ActivityClient(forbidden.http).archive('jwt', 'act-1'), (e: unknown) => e instanceof HttpException && e.getStatus() === 403);
});

test('UserDirectory.lookup uses the internal token against the tenant-scoped lookup route', async () => {
  const { http, calls } = fakeHttp(() => [{ id: 'u1', displayName: 'Ben', timezone: 'UTC' }]);
  const users = await new UserDirectory(http).lookup('tenant-1', ['u1', 'u2']);
  assert.deepEqual(users, [{ id: 'u1', displayName: 'Ben', timezone: 'UTC' }]);
  assert.equal(calls[0]?.method, 'POST');
  assert.equal(calls[0]?.path, '/internal/tenants/tenant-1/users/lookup');
  assert.equal(calls[0]?.opts?.internal, true);
  assert.equal(calls[0]?.opts?.bearer, undefined);
  assert.deepEqual(calls[0]?.opts?.body, { ids: ['u1', 'u2'] });
});

test('UserDirectory.lookup skips the call for no ids and tolerates an unexpected body', async () => {
  const { http, calls } = fakeHttp(() => undefined);
  const directory = new UserDirectory(http);
  assert.deepEqual(await directory.lookup('t', []), []);
  assert.equal(calls.length, 0);
  assert.deepEqual(await directory.lookup('t', ['u1']), []);
});
