import assert from 'node:assert/strict';
import { describe, mock, test } from 'node:test';
import type { HttpException, MessageEvent } from '@nestjs/common';
import { Observable } from 'rxjs';
import type { AnalyticsStreamEventDto } from '@habitloop/contracts';
import { closeAllStreams, openAnalyticsStream, openStreamCount, openStreamsFor, trackStream } from '../api/stream.js';
import type { SummaryHead } from '../store/items.js';

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function harness(initial: SummaryHead) {
  let head = initial;
  let reads = 0;
  let failNext = false;
  const errors: unknown[] = [];
  return {
    set head(h: SummaryHead) {
      head = h;
    },
    get reads() {
      return reads;
    },
    failNext() {
      failNext = true;
    },
    errors,
    deps: {
      pollMs: 2000,
      heartbeatMs: 15_000,
      readHead: async (): Promise<SummaryHead> => {
        reads += 1;
        if (failNext) {
          failNext = false;
          throw new Error('dynamodb unavailable');
        }
        return head;
      },
      now: () => new Date('2026-11-29T10:00:00.000Z'),
      onPollError: (err: unknown) => errors.push(err),
    },
  };
}

describe('openAnalyticsStream', () => {
  test('emits `connected` immediately, then `analytics.updated` only when the version increases', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const h = harness({ version: 4 });
    const events: MessageEvent[] = [];
    const sub = (await openAnalyticsStream(h.deps)).subscribe((e) => events.push(e));

    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'connected');
    assert.deepEqual(events[0].data, { type: 'connected', version: 4, at: '2026-11-29T10:00:00.000Z' } satisfies AnalyticsStreamEventDto);

    t.mock.timers.tick(2000); // poll: same version -> nothing
    await flush();
    assert.equal(events.length, 1);

    h.head = {
      version: 5,
      lastEvent: { reason: 'ACTIVITY_LOGGED', activityId: 'a1', activityName: 'Run', status: 'DONE', source: 'MANUAL', at: '2026-11-29T09:59:00.000Z' },
    };
    t.mock.timers.tick(2000);
    await flush();
    assert.equal(events.length, 2);
    assert.equal(events[1].type, 'analytics.updated');
    assert.deepEqual(events[1].data, {
      type: 'analytics.updated',
      version: 5,
      reason: 'ACTIVITY_LOGGED',
      activityId: 'a1',
      activityName: 'Run',
      status: 'DONE',
      source: 'MANUAL',
      at: '2026-11-29T09:59:00.000Z',
    } satisfies AnalyticsStreamEventDto);

    t.mock.timers.tick(2000); // unchanged again
    await flush();
    assert.equal(events.length, 2);
    sub.unsubscribe();
  });

  test('sends a heartbeat every heartbeatMs', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const h = harness({ version: 0 });
    const events: MessageEvent[] = [];
    const sub = (await openAnalyticsStream(h.deps)).subscribe((e) => events.push(e));
    t.mock.timers.tick(15_000);
    await flush();
    const heartbeats = events.filter((e) => e.type === 'heartbeat');
    assert.equal(heartbeats.length, 1);
    assert.deepEqual(heartbeats[0].data, { at: '2026-11-29T10:00:00.000Z' });
    sub.unsubscribe();
  });

  test('clears its timers when the client disconnects', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const h = harness({ version: 1 });
    const events: MessageEvent[] = [];
    const sub = (await openAnalyticsStream(h.deps)).subscribe((e) => events.push(e));
    t.mock.timers.tick(2000);
    await flush();
    const readsWhileOpen = h.reads;
    assert.ok(readsWhileOpen >= 2);
    sub.unsubscribe();
    h.head = { version: 99 };
    t.mock.timers.tick(60_000);
    await flush();
    assert.equal(h.reads, readsWhileOpen, 'no polling after unsubscribe');
    assert.equal(events.length, 1, 'no events after unsubscribe');
  });

  test('a failing poll does not close the stream and is retried', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const h = harness({ version: 1 });
    const events: MessageEvent[] = [];
    const sub = (await openAnalyticsStream(h.deps)).subscribe((e) => events.push(e));
    h.failNext();
    t.mock.timers.tick(2000);
    await flush();
    assert.equal(h.errors.length, 1);
    h.head = { version: 2 };
    t.mock.timers.tick(2000);
    await flush();
    assert.equal(events.at(-1)?.type, 'analytics.updated');
    sub.unsubscribe();
  });

  test('polls never overlap', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    let release: (() => void) | undefined;
    let inFlight = 0;
    let maxInFlight = 0;
    let first = true;
    const deps = {
      pollMs: 2000,
      heartbeatMs: 15_000,
      readHead: async (): Promise<SummaryHead> => {
        if (first) {
          first = false;
          return { version: 1 };
        }
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise<void>((resolve) => (release = resolve));
        inFlight -= 1;
        return { version: 1 };
      },
      now: () => new Date(),
    };
    const sub = (await openAnalyticsStream(deps)).subscribe(() => undefined);
    t.mock.timers.tick(2000);
    t.mock.timers.tick(2000);
    t.mock.timers.tick(2000);
    await flush();
    assert.equal(maxInFlight, 1);
    release?.();
    await flush();
    sub.unsubscribe();
  });

  test('a failing initial read rejects before any stream exists', async () => {
    const h = harness({ version: 0 });
    h.failNext();
    await assert.rejects(() => openAnalyticsStream(h.deps), /dynamodb unavailable/);
  });
});

describe('shutdown', () => {
  test('closeAllStreams completes every open stream and removes it from the registry', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const h = harness({ version: 1 });
    let completed = 0;
    const subs = [await openAnalyticsStream(h.deps), await openAnalyticsStream(h.deps)].map((s) => s.subscribe({ complete: () => void completed++ }));
    assert.equal(openStreamCount(), 2);
    closeAllStreams();
    assert.equal(completed, 2);
    assert.equal(openStreamCount(), 0);
    const readsAtClose = h.reads;
    t.mock.timers.tick(60_000);
    await flush();
    assert.equal(h.reads, readsAtClose, 'timers are cleared on completion too');
    subs.forEach((s) => s.unsubscribe());
  });

  test('an unsubscribed stream leaves the registry', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const h = harness({ version: 1 });
    const before = openStreamCount();
    const sub = (await openAnalyticsStream(h.deps)).subscribe(() => undefined);
    assert.equal(openStreamCount(), before + 1);
    sub.unsubscribe();
    assert.equal(openStreamCount(), before);
  });
});

describe('trackStream (per-caller cap)', () => {
  test('takes a slot atomically on subscription and rejects subscriptions beyond the limit with 429', () => {
    const key = 't-cap:u-cap';
    const source = new Observable<MessageEvent>(() => undefined); // stays open, like an SSE stream
    const errors: unknown[] = [];
    const subs = Array.from({ length: 5 }, () => trackStream(key, source, 3).subscribe({ error: (e: unknown) => errors.push(e) }));
    assert.equal(openStreamsFor(key), 3);
    assert.equal(errors.length, 2);
    for (const e of errors) assert.equal((e as HttpException).getStatus(), 429);
    subs[0].unsubscribe();
    assert.equal(openStreamsFor(key), 2);
    const again = trackStream(key, source, 3).subscribe({ error: (e: unknown) => errors.push(e) });
    assert.equal(errors.length, 2, 'a freed slot can be reused');
    assert.equal(openStreamsFor(key), 3);
    [...subs, again].forEach((sub) => sub.unsubscribe());
    assert.equal(openStreamsFor(key), 0, 'rejected subscriptions never held a slot');
  });
});

test('mock timers are restored between tests', () => {
  mock.timers.reset();
  assert.equal(typeof setInterval, 'function');
});
