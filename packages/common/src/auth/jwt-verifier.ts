import { Inject, Injectable, Optional } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { USER_ROLES, type UserRole } from '@habitloop/contracts';
import { AUTH_KEY_RESOLVER, AUTH_OPTIONS, type AuthModuleOptions, type AuthUser } from './auth.types.js';

/**
 * Verifies RS256 access tokens issued by the User Service.
 * Keys are fetched from the User Service JWKS endpoint and cached (rotation friendly: unknown `kid`
 * triggers a refetch). Only the User Service holds the private key - least privilege.
 */
@Injectable()
export class JwtVerifier {
  private remote?: JWTVerifyGetKey;

  constructor(
    @Inject(AUTH_OPTIONS) private readonly options: AuthModuleOptions,
    @Optional() @Inject(AUTH_KEY_RESOLVER) private readonly localResolver?: JWTVerifyGetKey,
  ) {}

  private keyResolver(): JWTVerifyGetKey {
    if (this.localResolver) return this.localResolver;
    this.remote ??= createRemoteJWKSet(new URL(this.options.jwksUrl), {
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
      timeoutDuration: 5_000,
    });
    return this.remote;
  }

  async verify(token: string): Promise<AuthUser> {
    const { payload } = await jwtVerify(token, this.keyResolver(), {
      issuer: this.options.issuer,
      audience: this.options.audience,
      algorithms: ['RS256'],
      clockTolerance: 5,
    });
    return toAuthUser(payload, token);
  }
}

function str(payload: JWTPayload, key: string): string {
  const v = payload[key];
  if (typeof v !== 'string' || v.length === 0) throw new Error(`Token claim '${key}' missing`);
  return v;
}

export function toAuthUser(payload: JWTPayload, token: string): AuthUser {
  const role = str(payload, 'role') as UserRole;
  if (!USER_ROLES.includes(role)) throw new Error('Token claim role invalid');
  return {
    userId: str(payload, 'sub'),
    tenantId: str(payload, 'tid'),
    tenantSlug: str(payload, 'tslug'),
    role,
    email: str(payload, 'email'),
    name: str(payload, 'name'),
    timezone: typeof payload.tz === 'string' && payload.tz ? payload.tz : 'UTC',
    token,
  };
}
