import { api } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/**
 * Server-Sent Events proxy: the browser's EventSource cannot send the bearer token, so the BFF opens the
 * Analytics Service stream with the session's access token and pipes it through unchanged.
 */
export const GET: RequestHandler = async ({ locals, request }) => {
  if (!locals.accessToken) return new Response('Unauthorized', { status: 401 });
  const upstreamAbort = new AbortController();
  request.signal.addEventListener('abort', () => upstreamAbort.abort());
  let upstream: Response;
  try {
    upstream = await fetch(api(locals.accessToken).analytics.streamUrl(), {
      headers: { authorization: `Bearer ${locals.accessToken}`, accept: 'text/event-stream' },
      signal: upstreamAbort.signal,
    });
  } catch {
    return new Response('Analytics stream unavailable', { status: 502 });
  }
  if (!upstream.ok || !upstream.body) return new Response('Analytics stream unavailable', { status: upstream.status === 401 ? 401 : 502 });
  return new Response(upstream.body, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
};
