import type { UserRole } from '@habitloop/contracts';

/** The authenticated principal attached to `request.user` by the AuthGuard. */
export interface AuthUser {
  userId: string;
  tenantId: string;
  tenantSlug: string;
  role: UserRole;
  email: string;
  name: string;
  timezone: string;
  /** Raw bearer token - forwarded when calling other services on the user's behalf. */
  token: string;
}

export interface AuthModuleOptions {
  jwksUrl: string;
  issuer: string;
  audience: string;
  internalToken: string;
}

export const AUTH_OPTIONS = Symbol('HL_AUTH_OPTIONS');

/**
 * Optional provider: a function resolving the verification key locally instead of fetching the
 * remote JWKS (used by the User Service, which owns the signing key).
 */
export const AUTH_KEY_RESOLVER = Symbol('HL_AUTH_KEY_RESOLVER');
