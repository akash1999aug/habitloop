import { HttpException, HttpStatus, type MessageEvent as SseMessage } from '@nestjs/common';
import { Observable } from 'rxjs';
import type { AnalyticsStreamEventDto } from '@habitloop/contracts';
import type { SummaryHead } from '../store/items.js';

/** Default of `STREAM_MAX_PER_USER`: a browser tab needs one stream; a few tabs are fine, hundreds per user are not. */
export const DEFAULT_MAX_STREAMS_PER_USER = 5;

export interface StreamSettings {
  /** How often the caller's summary version is polled while a connection is open. */
  pollMs: number;
  /** Interval of `heartbeat` messages that keep idle connections open through proxies and load balancers. */
  heartbeatMs: number;
  /** Open streams allowed per caller in this process (`STREAM_MAX_PER_USER`, default 5). */
  maxPerUser?: number;
}

export const STREAM_SETTINGS = Symbol('HL_ANALYTICS_STREAM_SETTINGS');

/** Completion callbacks of all open streams, so a graceful shutdown can end them (an open SSE response would block `server.close()`). */
const openStreams = new Set<() => void>();

/** Completes every open stream; called when the application shuts down. */
export function closeAllStreams(): void {
  for (const close of [...openStreams]) close();
}

export function openStreamCount(): number {
  return openStreams.size;
}

/**
 * Open streams per caller (tenant:user) in THIS process, to bound the DynamoDB polling a single user can cause.
 * In-memory: with several service instances the fleet-wide limit is the per-instance limit times the instance count.
 */
const streamsPerKey = new Map<string, number>();

export function openStreamsFor(key: string): number {
  return streamsPerKey.get(key) ?? 0;
}

export function tooManyStreams(): HttpException {
  return new HttpException({ statusCode: 429, error: 'Too Many Requests', message: 'Too many open live-update streams' }, HttpStatus.TOO_MANY_REQUESTS);
}

/**
 * Counts the subscriptions of `source` under `key` for as long as they are open, at most `max` at a time.
 * The limit is checked and the slot taken in the same synchronous step, so a burst of parallel requests cannot
 * overshoot it; a rejected subscription errors with a 429 before any SSE header has been written.
 */
export function trackStream(key: string, source: Observable<SseMessage>, max = DEFAULT_MAX_STREAMS_PER_USER): Observable<SseMessage> {
  return new Observable<SseMessage>((subscriber) => {
    if (openStreamsFor(key) >= max) {
      subscriber.error(tooManyStreams());
      return undefined;
    }
    streamsPerKey.set(key, openStreamsFor(key) + 1);
    const subscription = source.subscribe(subscriber);
    return () => {
      subscription.unsubscribe();
      const left = openStreamsFor(key) - 1;
      if (left <= 0) streamsPerKey.delete(key);
      else streamsPerKey.set(key, left);
    };
  });
}

export interface StreamDeps extends Pick<StreamSettings, 'pollMs' | 'heartbeatMs'> {
  /** Reads the caller's current summary version (and last event). */
  readHead(): Promise<SummaryHead>;
  now(): Date;
  /** Called when a poll fails; the stream stays open and retries on the next tick. */
  onPollError?(err: unknown): void;
}

/**
 * Builds the SSE message stream of one connection.
 *
 * The initial version is read before the stream is returned, so a storage failure surfaces as a normal HTTP
 * error instead of a half-open stream. Once subscribed the stream emits:
 *  - `connected` immediately (current version),
 *  - `analytics.updated` whenever the polled version has increased (carrying the last event's details),
 *  - `heartbeat` every `heartbeatMs`.
 * Polling is by version, not by push, so it works unchanged across many ECS tasks. Both timers are cleared
 * when the client disconnects (Observable teardown), and polls never overlap. `closeAllStreams()` completes
 * every open stream for a graceful shutdown.
 */
export async function openAnalyticsStream(deps: StreamDeps): Promise<Observable<SseMessage>> {
  const initial = await deps.readHead();
  return new Observable<SseMessage>((subscriber) => {
    let lastVersion = initial.version;
    let polling = false;
    let closed = false;

    const emit = (type: string, data: object): void => {
      if (!closed) subscriber.next({ type, data });
    };

    const connected: AnalyticsStreamEventDto = { type: 'connected', version: lastVersion, at: deps.now().toISOString() };
    emit('connected', connected);

    const poll = setInterval(() => {
      if (polling || closed) return;
      polling = true;
      deps
        .readHead()
        .then((head) => {
          if (closed) return;
          if (head.version > lastVersion) {
            const last = head.lastEvent;
            const event: AnalyticsStreamEventDto = {
              type: 'analytics.updated',
              version: head.version,
              ...(last ? { reason: last.reason, activityId: last.activityId, activityName: last.activityName, status: last.status, source: last.source } : {}),
              at: last?.at ?? deps.now().toISOString(),
            };
            emit('analytics.updated', event);
          }
          lastVersion = head.version;
        })
        .catch((err: unknown) => deps.onPollError?.(err))
        .finally(() => {
          polling = false;
        });
    }, deps.pollMs);

    const heartbeat = setInterval(() => emit('heartbeat', { at: deps.now().toISOString() }), deps.heartbeatMs);

    const close = (): void => subscriber.complete();
    openStreams.add(close);

    return () => {
      closed = true;
      openStreams.delete(close);
      clearInterval(poll);
      clearInterval(heartbeat);
    };
  });
}
