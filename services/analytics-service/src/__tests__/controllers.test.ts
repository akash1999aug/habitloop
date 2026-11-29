import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import type { AuthUser } from '@habitloop/common';
import type { ActivityStatsDto } from '@habitloop/contracts';
import { CLOCK } from '../aggregation/clock.js';
import { AnalyticsController, InternalAnalyticsController } from '../api/controllers.js';
import { AnalyticsQueryService } from '../api/query.service.js';
import { openStreamsFor, STREAM_SETTINGS } from '../api/stream.js';
import type { SummaryHead } from '../store/items.js';

/**
 * The controllers over real HTTP (Nest 12 + Express) with a fake query service: routing, validation, the SSE wire
 * format and the SSE teardown when the client disconnects. The global auth guard is replaced by a middleware that
 * sets `request.user`.
 */
const USER: AuthUser = { userId: 'u-1', tenantId: 't-1', tenantSlug: 'acme', role: 'MEMBER', email: 'a@example.com', name: 'Ana', timezone: 'UTC', token: 'x' };
const UUID = '5f0c1d9e-6c0a-4c4e-9a0b-0f6b9f3b2a11';

describe('controllers over HTTP', () => {
  let app: INestApplication;
  let base: string;
  let head: SummaryHead = { version: 7 };
  let headReads = 0;
  let headDelayMs = 0;
  const calls: string[] = [];

  const fake = {
    summary: async (u: AuthUser) => (calls.push(`summary:${u.userId}`), { userId: u.userId }),
    trends: async (u: AuthUser, days: number) => (calls.push(`trends:${days}`), []),
    activity: async (t: string, u: string, a: string) => (calls.push(`activity:${t}/${u}/${a}`), { activityId: a } as ActivityStatsDto),
    activities: async (t: string, u: string) => (calls.push(`activities:${t}/${u}`), []),
    leaderboard: async (_u: AuthUser, c: string) => (calls.push(`leaderboard:${c}`), []),
    cohorts: async (_u: AuthUser, weeks: number) => (calls.push(`cohorts:${weeks}`), []),
    streamHead: async () => {
      headReads += 1;
      if (headDelayMs) await new Promise((r) => setTimeout(r, headDelayMs));
      return head;
    },
  };

  before(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AnalyticsController, InternalAnalyticsController],
      providers: [
        { provide: AnalyticsQueryService, useValue: fake },
        { provide: STREAM_SETTINGS, useValue: { pollMs: 40, heartbeatMs: 120 } },
        { provide: CLOCK, useValue: { now: () => new Date() } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: Request & { user?: AuthUser }, _res: Response, next: NextFunction) => {
      req.user = USER;
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  });

  after(async () => {
    await app.close();
  });

  const get = (path: string) => fetch(`${base}${path}`);

  test('trends: defaults to 30 days and validates the 7..180 range', async () => {
    assert.equal((await get('/analytics/me/trends')).status, 200);
    assert.equal((await get('/analytics/me/trends?days=7')).status, 200);
    assert.equal((await get('/analytics/me/trends?days=180')).status, 200);
    assert.deepEqual(calls.filter((c) => c.startsWith('trends:')), ['trends:30', 'trends:7', 'trends:180']);
    for (const bad of ['6', '181', 'abc', '1.5', '']) assert.equal((await get(`/analytics/me/trends?days=${bad}`)).status, 400, `days=${bad}`);
    assert.equal((await get('/analytics/me/trends?unknown=1')).status, 400);
  });

  test('cohorts: defaults to 8 weeks and validates the 1..26 range', async () => {
    assert.equal((await get('/analytics/cohorts')).status, 200);
    assert.equal((await get('/analytics/cohorts?weeks=26')).status, 200);
    assert.deepEqual(calls.filter((c) => c.startsWith('cohorts:')), ['cohorts:8', 'cohorts:26']);
    for (const bad of ['0', '27', 'x']) assert.equal((await get(`/analytics/cohorts?weeks=${bad}`)).status, 400, `weeks=${bad}`);
  });

  test('ids must be UUIDs (public and internal routes)', async () => {
    assert.equal((await get('/analytics/activities/not-a-uuid')).status, 400);
    assert.equal((await get('/analytics/challenges/nope/leaderboard')).status, 400);
    assert.equal((await get(`/analytics/activities/${UUID}`)).status, 200);
    assert.equal((await get(`/analytics/challenges/${UUID}/leaderboard`)).status, 200);
    assert.equal((await get(`/internal/tenants/x/users/${UUID}/activities`)).status, 400);
    assert.equal((await get(`/internal/tenants/${UUID}/users/${UUID}/activities`)).status, 200);
    assert.equal((await get(`/internal/tenants/${UUID}/users/${UUID}/activities/${UUID}/stats`)).status, 200);
    assert.ok(calls.includes(`activity:${UUID}/${UUID}/${UUID}`));
  });

  test('the caller identity comes from the authenticated user, never from the URL', async () => {
    await get('/analytics/me/summary');
    await get(`/analytics/activities/${UUID}`);
    assert.ok(calls.includes('summary:u-1'));
    assert.ok(calls.includes(`activity:t-1/u-1/${UUID}`));
  });

  test('SSE: wire format, version-driven updates, heartbeat and teardown on disconnect', async () => {
    head = { version: 7 };
    headReads = 0;
    const ctrl = new AbortController();
    const res = await fetch(`${base}/analytics/stream`, { signal: ctrl.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    assert.equal(res.headers.get('x-accel-buffering'), 'no');

    const reader = res.body?.getReader();
    assert.ok(reader);
    const decoder = new TextDecoder();
    let buffer = '';
    const frames: Array<{ event?: string; data?: unknown }> = [];
    const readUntil = async (predicate: () => boolean, timeoutMs = 3000): Promise<void> => {
      const deadline = Date.now() + timeoutMs;
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error(`timed out; frames so far: ${JSON.stringify(frames)}`);
        const chunk = await Promise.race([reader.read(), new Promise<null>((r) => setTimeout(() => r(null), 200))]);
        if (chunk === null) continue;
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let i: number;
        while ((i = buffer.indexOf('\n\n')) >= 0) {
          const raw = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const frame: { event?: string; data?: unknown } = {};
          for (const line of raw.split('\n')) {
            if (line.startsWith('event: ')) frame.event = line.slice(7);
            if (line.startsWith('data: ')) frame.data = JSON.parse(line.slice(6));
          }
          if (frame.event) frames.push(frame);
        }
      }
    };

    await readUntil(() => frames.length >= 1);
    assert.equal(frames[0].event, 'connected');
    assert.equal((frames[0].data as { version: number }).version, 7);

    head = {
      version: 8,
      lastEvent: { reason: 'ACTIVITY_LOGGED', activityId: 'a1', activityName: 'Run', status: 'DONE', source: 'MANUAL', at: '2026-11-29T10:00:00.000Z' },
    };
    await readUntil(() => frames.some((f) => f.event === 'analytics.updated'));
    const update = frames.find((f) => f.event === 'analytics.updated');
    assert.deepEqual(update?.data, {
      type: 'analytics.updated',
      version: 8,
      reason: 'ACTIVITY_LOGGED',
      activityId: 'a1',
      activityName: 'Run',
      status: 'DONE',
      source: 'MANUAL',
      at: '2026-11-29T10:00:00.000Z',
    });

    await readUntil(() => frames.some((f) => f.event === 'heartbeat'));
    assert.equal(frames.filter((f) => f.event === 'analytics.updated').length, 1, 'one update per version change');

    // disconnect: polling must stop
    ctrl.abort();
    await reader.cancel().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 150));
    const readsAfterDisconnect = headReads;
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(headReads, readsAfterDisconnect, 'the poll timer is cleared when the client disconnects');
  });

  test('SSE: a burst of parallel connections cannot exceed the per-caller limit (default 5)', async () => {
    const waitForSlots = async (n: number): Promise<void> => {
      const deadline = Date.now() + 3000;
      while (openStreamsFor('t-1:u-1') !== n && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      assert.equal(openStreamsFor('t-1:u-1'), n);
    };
    await waitForSlots(0);
    headDelayMs = 50; // every request passes the fast-path check before the first stream is subscribed
    const ctrls = Array.from({ length: 9 }, () => new AbortController());
    try {
      const responses = await Promise.all(ctrls.map((c) => fetch(`${base}/analytics/stream`, { signal: c.signal })));
      const statuses = responses.map((r) => r.status);
      assert.equal(statuses.filter((st) => st === 200).length, 5, `statuses ${statuses.join(',')}`);
      assert.equal(statuses.filter((st) => st === 429).length, 4, `statuses ${statuses.join(',')}`);
      const rejected = responses.find((r) => r.status === 429);
      assert.equal(((await rejected?.json()) as { statusCode: number }).statusCode, 429);
      await waitForSlots(5);
    } finally {
      ctrls.forEach((c) => c.abort());
      headDelayMs = 0;
    }
    await waitForSlots(0); // disconnected clients release their slots
  });
});
