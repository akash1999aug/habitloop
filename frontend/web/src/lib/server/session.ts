import type { Cookies } from '@sveltejs/kit';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { COOKIE_SECURE, JWT_AUDIENCE, JWT_ISSUER, USER_SERVICE_URL } from '$app/env/private';
import type { AuthResponseDto, UserRole } from '@habitloop/contracts';

export const ACCESS_COOKIE = 'hl_at';
export const REFRESH_COOKIE = 'hl_rt';

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;
function keySet() {
  jwks ??= createRemoteJWKSet(new URL(`${USER_SERVICE_URL}/.well-known/jwks.json`), { cooldownDuration: 30_000, cacheMaxAge: 10 * 60_000 });
  return jwks;
}

/** Verifies the access token with the User Service public key (JWKS) and maps the claims to the session user. */
export async function verifyAccessToken(token: string): Promise<App.SessionUser | null> {
  try {
    const { payload } = await jwtVerify(token, keySet(), { issuer: JWT_ISSUER, audience: JWT_AUDIENCE, algorithms: ['RS256'], clockTolerance: 5 });
    return toSessionUser(payload);
  } catch {
    return null;
  }
}

function toSessionUser(p: JWTPayload): App.SessionUser | null {
  const s = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : '');
  if (!p.sub || !s('tid')) return null;
  return {
    id: p.sub,
    tenantId: s('tid'),
    tenantSlug: s('tslug'),
    role: (s('role') || 'MEMBER') as UserRole,
    email: s('email'),
    name: s('name'),
    timezone: s('tz') || 'UTC',
  };
}

/** Stores the token pair in httpOnly cookies (never readable by browser JavaScript). */
export function setSessionCookies(cookies: Cookies, auth: Pick<AuthResponseDto, 'accessToken' | 'expiresIn' | 'refreshToken' | 'refreshExpiresIn'>): void {
  const base = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: COOKIE_SECURE };
  cookies.set(ACCESS_COOKIE, auth.accessToken, { ...base, maxAge: auth.expiresIn });
  cookies.set(REFRESH_COOKIE, auth.refreshToken, { ...base, maxAge: auth.refreshExpiresIn });
}

export function clearSessionCookies(cookies: Cookies): void {
  cookies.delete(ACCESS_COOKIE, { path: '/' });
  cookies.delete(REFRESH_COOKIE, { path: '/' });
}
