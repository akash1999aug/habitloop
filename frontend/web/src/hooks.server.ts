import type { Handle, HandleServerError } from '@sveltejs/kit/hooks';
import { api, ApiError } from '#lib/server/api.ts';
import { ACCESS_COOKIE, REFRESH_COOKIE, clearSessionCookies, setSessionCookies, verifyAccessToken } from '#lib/server/session.ts';

/**
 * Session handling for the BFF:
 *  1. verify the access-token cookie (RS256, JWKS of the User Service)
 *  2. when it is missing/expired but a refresh token exists, rotate the pair transparently
 *  3. expose `locals.user` / `locals.accessToken` to load functions and form actions
 */
export const handle: Handle = async ({ event, resolve }) => {
  event.locals.user = null;
  event.locals.accessToken = null;

  const access = event.cookies.get(ACCESS_COOKIE);
  if (access) {
    const user = await verifyAccessToken(access);
    if (user) {
      event.locals.user = user;
      event.locals.accessToken = access;
    }
  }

  if (!event.locals.user) {
    const refresh = event.cookies.get(REFRESH_COOKIE);
    if (refresh) {
      try {
        const auth = await api(null).auth.refresh(refresh);
        setSessionCookies(event.cookies, auth);
        event.locals.accessToken = auth.accessToken;
        event.locals.user = await verifyAccessToken(auth.accessToken);
      } catch (err) {
        // only a rejected refresh token ends the session; a transient outage of the User Service must not log everyone out
        if (err instanceof ApiError && (err.status === 400 || err.status === 401)) clearSessionCookies(event.cookies);
      }
    }
  }

  const response = await resolve(event);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Frame-Options', 'DENY');
  return response;
};

/** SvelteKit 3: every error passes through here; only unexpected ones are logged (framework 404s etc. keep their defaults). */
export const handleError: HandleServerError = ({ kind, error, event }) => {
  if (kind !== 'unknown') return;
  console.error(
    JSON.stringify({
      level: 'error',
      time: new Date().toISOString(),
      service: 'web',
      msg: 'unhandled error',
      path: event.url.pathname,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    }),
  );
  return { message: 'Something went wrong on our side. Please try again.' };
};
