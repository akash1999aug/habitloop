import { redirect } from '@sveltejs/kit';
import {
  ACTIVITY_SERVICE_URL,
  ANALYTICS_SERVICE_URL,
  CHALLENGE_SERVICE_URL,
  INTEGRATION_SERVICE_URL,
  RECOMMENDATION_SERVICE_URL,
  USER_SERVICE_URL,
} from '$app/env/private';
import type {
  ActivityDto,
  ActivityLogDto,
  ActivityStatsDto,
  AnalyticsSummaryDto,
  ApiErrorBody,
  AuthResponseDto,
  ChallengeDetailDto,
  ChallengeDto,
  ChallengeInviteDto,
  CohortRowDto,
  ConnectionDto,
  FeedItemDto,
  LeaderboardEntryDto,
  MetricMapping,
  PartnerEventDto,
  PartnerProvider,
  RecommendationDto,
  TenantDto,
  TrendPointDto,
  UserDto,
  WebhookAckDto,
} from '@habitloop/contracts';

/** Error returned by a downstream microservice (status + uniform HabitLoop error body). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body?: ApiErrorBody,
  ) {
    super(ApiError.describe(status, body));
  }

  static describe(status: number, body?: ApiErrorBody): string {
    const m = body?.message;
    if (Array.isArray(m)) return m.join('; ');
    if (typeof m === 'string' && m) return m;
    return status >= 500 ? 'The service is temporarily unavailable. Please try again.' : `Request failed (${status})`;
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

interface CallOptions {
  body?: unknown;
  query?: Query;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

/** Forwards the browser's address so per-client limits (e.g. login throttling) don't treat every user as the BFF. */
const clientHeaders = (clientIp?: string): Record<string, string> => (clientIp ? { 'x-forwarded-for': clientIp } : {});

async function call<T>(base: string, method: string, path: string, token: string | null, opts: CallOptions = {}): Promise<T> {
  const url = new URL(path, `${base}/`);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  const headers: Record<string, string> = { accept: 'application/json', ...opts.headers };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
  } catch {
    throw new ApiError(503, { statusCode: 503, error: 'Service Unavailable', message: 'A HabitLoop service is unreachable. Please try again shortly.', timestamp: new Date().toISOString() });
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!res.ok) throw new ApiError(res.status, data as ApiErrorBody | undefined);
  return data as T;
}

/** Typed BFF client for every HabitLoop microservice. `token` is the user's access token (null for public calls). */
export function api(token: string | null) {
  const us = <T>(m: string, p: string, o?: CallOptions) => call<T>(USER_SERVICE_URL, m, p, token, o);
  const at = <T>(m: string, p: string, o?: CallOptions) => call<T>(ACTIVITY_SERVICE_URL, m, p, token, o);
  const ch = <T>(m: string, p: string, o?: CallOptions) => call<T>(CHALLENGE_SERVICE_URL, m, p, token, o);
  const ig = <T>(m: string, p: string, o?: CallOptions) => call<T>(INTEGRATION_SERVICE_URL, m, p, token, o);
  const an = <T>(m: string, p: string, o?: CallOptions) => call<T>(ANALYTICS_SERVICE_URL, m, p, token, o);
  const rc = <T>(m: string, p: string, o?: CallOptions) => call<T>(RECOMMENDATION_SERVICE_URL, m, p, token, o);
  return {
    auth: {
      register: (body: Record<string, unknown>, clientIp?: string) =>
        call<AuthResponseDto>(USER_SERVICE_URL, 'POST', '/api/auth/register', null, { body, headers: clientHeaders(clientIp) }),
      login: (body: { tenantSlug: string; email: string; password: string }, clientIp?: string) =>
        call<AuthResponseDto>(USER_SERVICE_URL, 'POST', '/api/auth/login', null, { body, headers: clientHeaders(clientIp) }),
      refresh: (refreshToken: string) => call<AuthResponseDto>(USER_SERVICE_URL, 'POST', '/api/auth/refresh', null, { body: { refreshToken } }),
      logout: (refreshToken: string) => call<void>(USER_SERVICE_URL, 'POST', '/api/auth/logout', null, { body: { refreshToken } }),
    },
    users: {
      me: () => us<UserDto>('GET', '/api/users/me'),
      update: (body: { displayName?: string; timezone?: string }) => us<UserDto>('PATCH', '/api/users/me', { body }),
      members: (q?: string) => us<{ id: string; displayName: string; role: string }[]>('GET', '/api/users', { query: { q } }),
      currentTenant: () => us<TenantDto>('GET', '/api/tenants/current'),
      lookupTenant: (slug: string) => us<{ slug: string; name: string }>('GET', `/api/tenants/lookup/${encodeURIComponent(slug)}`),
    },
    activities: {
      list: (status?: string) => at<ActivityDto[]>('GET', '/api/activities', { query: { status } }),
      today: () => at<ActivityDto[]>('GET', '/api/activities/today'),
      recentLogs: (limit = 10) => at<ActivityLogDto[]>('GET', '/api/activities/logs/recent', { query: { limit } }),
      get: (id: string) => at<ActivityDto>('GET', `/api/activities/${id}`),
      create: (body: Record<string, unknown>) => at<ActivityDto>('POST', '/api/activities', { body }),
      update: (id: string, body: Record<string, unknown>) => at<ActivityDto>('PATCH', `/api/activities/${id}`, { body }),
      updateSchedule: (id: string, body: Record<string, unknown>) => at<ActivityDto>('PUT', `/api/activities/${id}/schedule`, { body }),
      complete: (id: string) => at<ActivityDto>('POST', `/api/activities/${id}/complete`),
      archive: (id: string) => at<void>('DELETE', `/api/activities/${id}`),
      log: (id: string, body: Record<string, unknown>) => at<ActivityLogDto>('POST', `/api/activities/${id}/logs`, { body }),
      logBatch: (id: string, logs: Record<string, unknown>[]) => at<{ imported: number }>('POST', `/api/activities/${id}/logs/batch`, { body: { logs } }),
      logs: (id: string, limit = 60) => at<ActivityLogDto[]>('GET', `/api/activities/${id}/logs`, { query: { limit } }),
    },
    challenges: {
      list: (scope = 'all') => ch<ChallengeDto[]>('GET', '/api/challenges', { query: { scope } }),
      get: (id: string) => ch<ChallengeDetailDto>('GET', `/api/challenges/${id}`),
      create: (body: Record<string, unknown>) => ch<ChallengeDetailDto>('POST', '/api/challenges', { body }),
      join: (id: string) => ch<ChallengeDetailDto>('POST', `/api/challenges/${id}/join`),
      leave: (id: string) => ch<void>('POST', `/api/challenges/${id}/leave`),
      invite: (id: string, inviteeIds: string[], message?: string) => ch<ChallengeInviteDto[]>('POST', `/api/challenges/${id}/invites`, { body: { inviteeIds, message } }),
      invites: () => ch<ChallengeInviteDto[]>('GET', '/api/challenges/invites', { query: { status: 'PENDING' } }),
      acceptInvite: (inviteId: string) => ch<ChallengeDetailDto>('POST', `/api/challenges/invites/${inviteId}/accept`),
      declineInvite: (inviteId: string) => ch<ChallengeInviteDto>('POST', `/api/challenges/invites/${inviteId}/decline`),
      feed: (limit = 20) => ch<FeedItemDto[]>('GET', '/api/challenges/feed', { query: { limit } }),
      challengeFeed: (id: string, limit = 20) => ch<FeedItemDto[]>('GET', `/api/challenges/${id}/feed`, { query: { limit } }),
    },
    integrations: {
      providers: () => ig<PartnerProvider[]>('GET', '/api/integrations/providers'),
      connections: () => ig<ConnectionDto[]>('GET', '/api/integrations/connections'),
      connect: (provider: string, mappings: MetricMapping[]) => ig<ConnectionDto>('POST', '/api/integrations/connections', { body: { provider, mappings } }),
      updateMappings: (id: string, mappings: MetricMapping[]) => ig<ConnectionDto>('PATCH', `/api/integrations/connections/${id}`, { body: { mappings } }),
      disconnect: (id: string) => ig<void>('DELETE', `/api/integrations/connections/${id}`),
      simulate: (id: string, metric: string, value: number) =>
        ig<{ ack: WebhookAckDto; payload: Record<string, unknown> }>('POST', `/api/integrations/connections/${id}/simulate`, { body: { metric, value } }),
      events: (limit = 15) => ig<PartnerEventDto[]>('GET', '/api/integrations/events', { query: { limit } }),
    },
    analytics: {
      summary: () => an<AnalyticsSummaryDto>('GET', '/api/analytics/me/summary'),
      trends: (days = 30) => an<TrendPointDto[]>('GET', '/api/analytics/me/trends', { query: { days } }),
      activity: (id: string) => an<ActivityStatsDto>('GET', `/api/analytics/activities/${id}`),
      leaderboard: (challengeId: string) => an<LeaderboardEntryDto[]>('GET', `/api/analytics/challenges/${challengeId}/leaderboard`),
      cohorts: (weeks = 8) => an<CohortRowDto[]>('GET', '/api/analytics/cohorts', { query: { weeks } }),
      streamUrl: () => `${ANALYTICS_SERVICE_URL}/api/analytics/stream`,
    },
    recommendations: {
      list: (status = 'PENDING') => rc<RecommendationDto[]>('GET', '/api/recommendations', { query: { status } }),
      refresh: () => rc<RecommendationDto[]>('POST', '/api/recommendations/refresh', { timeoutMs: 30_000 }),
      accept: (id: string) => rc<{ recommendation: RecommendationDto; activity: ActivityDto }>('POST', `/api/recommendations/${id}/accept`),
      dismiss: (id: string, reason?: string) => rc<RecommendationDto>('POST', `/api/recommendations/${id}/dismiss`, { body: { reason } }),
    },
  };
}

export type Api = ReturnType<typeof api>;

/**
 * Await a promise but fall back to `fallback` when the service fails, so one unavailable service only
 * blanks its own page section (graceful degradation). An expired session sends the user to sign in.
 */
export async function soft<T>(promise: Promise<T>, fallback: T): Promise<T> {
  try {
    return await promise;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect(303, '/onboarding');
    return fallback;
  }
}
