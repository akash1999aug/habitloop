import { randomBytes, randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { getLogger, isUuid, randomToken, requestContext, sha256Hex, timingSafeEqualStr } from '@habitloop/common';
import { OutboxService, TenantDb } from '@habitloop/common/typeorm';
import { DetailTypes, EventSources, newEvent, type AuthResponseDto, type UserRole, type UserRegisteredData } from '@habitloop/contracts';
import { config, SERVICE_NAME } from '../config.js';
import { RefreshTokenEntity } from '../entities/refresh-token.entity.js';
import { TenantEntity } from '../entities/tenant.entity.js';
import { UserEntity } from '../entities/user.entity.js';
import { SigningKeyService } from '../keys/signing-key.service.js';
import { toTenantDto, toUserDto } from '../mappers.js';
import type { LoginDto, RegisterDto } from '../dto/auth.dto.js';
import { clientKey, JOIN_CODE_THROTTLED, LoginRateLimiter } from './login-rate-limiter.js';
import { dummyPasswordHash, hashPassword, verifyPassword } from './password.js';

/** Rotated tokens may be replayed for a short grace period (parallel requests racing to refresh). */
const REFRESH_REUSE_GRACE_MS = 30_000;

function generateJoinCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(6);
  return 'HL-' + [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

/** Refresh tokens embed the tenant id so the lookup can run under Row-Level Security. */
function parseRefreshToken(token: string): { tenantId: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'rt' || !isUuid(parts[1]) || parts[2].length < 20) return null;
  return { tenantId: parts[1] };
}

@Injectable()
export class AuthService {
  private readonly logger = getLogger('AuthService');

  constructor(
    private readonly db: TenantDb,
    private readonly outbox: OutboxService,
    private readonly keys: SigningKeyService,
    private readonly limiter: LoginRateLimiter,
  ) {}

  async register(dto: RegisterDto, clientIp: string): Promise<AuthResponseDto> {
    const slug = dto.tenantSlug.toLowerCase();
    const email = dto.email.trim().toLowerCase();

    // cheap checks first: an unknown tenant or a wrong join code must not cost a (deliberately slow) scrypt hash
    let tenantId: string;
    let role: UserRole;
    if (dto.tenantMode === 'CREATE') {
      const exists = await this.db.system((m) => m.getRepository(TenantEntity).existsBy({ slug }));
      if (exists) throw new ConflictException(`Tenant '${slug}' already exists - choose another slug or join it`);
      tenantId = randomUUID();
      role = 'ADMIN';
    } else {
      // join codes are throttled per client + tenant so they cannot be brute-forced; the slot is taken before the
      // lookup so parallel guesses cannot overshoot the limit, and a correct code gives it back
      const client = clientKey(clientIp);
      const limiterKey = `join|${client}|${slug}`;
      this.limiter.attempt(limiterKey, JOIN_CODE_THROTTLED);
      const tenant = await this.db.system((m) => m.getRepository(TenantEntity).findOneBy({ slug }));
      if (!tenant) throw new NotFoundException(`Tenant '${slug}' was not found`);
      const code = (dto.joinCode ?? '').trim().toUpperCase();
      if (!timingSafeEqualStr(code, tenant.joinCode.toUpperCase())) {
        this.logger.event('auth.join_code_rejected', { tenantSlug: slug, client }, 'warn');
        throw new ForbiddenException('Invalid join code for this tenant');
      }
      this.limiter.release(limiterKey);
      tenantId = tenant.id;
      role = 'MEMBER';
    }
    const passwordHash = await hashPassword(dto.password);

    const { tenant, user, refresh } = await this.db.run(tenantId, async (m) => {
      const tenants = m.getRepository(TenantEntity);
      let tenant: TenantEntity | null;
      if (dto.tenantMode === 'CREATE') {
        tenant = await tenants.save(
          tenants.create({ id: tenantId, slug, name: dto.tenantName!.trim(), joinCode: (dto.joinCode ?? generateJoinCode()).trim().toUpperCase() }),
        );
      } else {
        tenant = await tenants.findOneBy({ id: tenantId });
      }
      const users = m.getRepository(UserEntity);
      const duplicate = await users.createQueryBuilder('u').where('lower(u.email) = :email', { email }).getExists();
      if (duplicate) throw new ConflictException('An account with this email already exists in this tenant');
      const user = await users.save(
        users.create({
          tenantId,
          email,
          passwordHash,
          displayName: dto.displayName.trim(),
          role,
          timezone: dto.timezone ?? 'UTC',
          lastLoginAt: new Date(),
        }),
      );
      const refresh = await this.issueRefreshToken(m, user, randomUUID());
      const data: UserRegisteredData = {
        userId: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        timezone: user.timezone,
        tenantSlug: slug,
        registeredAt: new Date(user.createdAt).toISOString(),
      };
      await this.outbox.add(m, [
        newEvent({
          source: EventSources.USER,
          detailType: DetailTypes.UserRegistered,
          tenantId,
          userId: user.id,
          producer: SERVICE_NAME,
          correlationId: requestContext.get()?.requestId,
          data,
        }),
      ]);
      return { tenant: tenant!, user, refresh };
    });
    this.logger.event('auth.registered', { tenantId, userId: user.id, mode: dto.tenantMode });
    return this.buildResponse(tenant, user, refresh.token);
  }

  async login(dto: LoginDto, clientIp: string): Promise<AuthResponseDto> {
    const slug = dto.tenantSlug.toLowerCase();
    const email = dto.email.trim().toLowerCase();
    const client = clientKey(clientIp);
    const limiterKey = `${client}|${slug}|${email}`;
    // the slot is taken before the (slow) password check, so parallel guesses cannot overshoot the limit
    this.limiter.attempt(limiterKey);

    const tenant = await this.db.system((m) => m.getRepository(TenantEntity).findOneBy({ slug }));
    const user = tenant
      ? await this.db.run(tenant.id, (m) =>
          m.getRepository(UserEntity).createQueryBuilder('u').where('lower(u.email) = :email', { email }).getOne(),
        )
      : null;
    const passwordOk = await verifyPassword(dto.password, user?.passwordHash ?? (await dummyPasswordHash()));
    if (!tenant || !user || !passwordOk) {
      let reason = 'bad_password';
      if (!tenant) reason = 'unknown_tenant';
      else if (!user) reason = 'unknown_user';
      this.logger.event('auth.login_failed', { tenantSlug: slug, client, reason }, 'warn');
      throw new UnauthorizedException('Invalid tenant, email or password');
    }
    this.limiter.reset(limiterKey);
    const now = new Date();
    const refresh = await this.db.run(tenant.id, async (m) => {
      await m.getRepository(UserEntity).update({ id: user.id }, { lastLoginAt: now });
      return this.issueRefreshToken(m, user, randomUUID());
    });
    user.lastLoginAt = now;
    this.logger.event('auth.login_succeeded', { tenantId: tenant.id, userId: user.id });
    return this.buildResponse(tenant, user, refresh.token);
  }

  async refresh(token: string): Promise<AuthResponseDto> {
    const parsed = parseRefreshToken(token);
    if (!parsed) throw new UnauthorizedException('Invalid refresh token');
    const tokenHash = sha256Hex(token);
    const outcome = await this.db.run(parsed.tenantId, async (m) => {
      const tokens = m.getRepository(RefreshTokenEntity);
      const row = await tokens.findOneBy({ tokenHash });
      if (!row) return { error: 'Invalid refresh token' } as const;
      if (row.expiresAt.getTime() < Date.now()) return { error: 'Refresh token expired' } as const;
      if (row.revokedAt) {
        // Grace only covers parallel requests racing on the same token: it requires the successor token to be
        // still live. After logout or reuse detection (successor revoked) an old token can never resurrect the session.
        const successor = row.replacedBy ? await tokens.findOneBy({ id: row.replacedBy }) : null;
        const withinGrace =
          successor !== null && successor.revokedAt === null && Date.now() - row.revokedAt.getTime() < REFRESH_REUSE_GRACE_MS;
        if (!withinGrace) {
          await tokens
            .createQueryBuilder()
            .update()
            .set({ revokedAt: () => 'now()' })
            .where('family_id = :familyId AND revoked_at IS NULL', { familyId: row.familyId })
            .execute();
          this.logger.event('auth.refresh_token_reuse', { userId: row.userId, familyId: row.familyId }, 'warn');
          return { error: 'Refresh token was already used - please sign in again' } as const;
        }
      }
      const user = await m.getRepository(UserEntity).findOneBy({ id: row.userId });
      const tenant = await m.getRepository(TenantEntity).findOneBy({ id: row.tenantId });
      if (!user || !tenant) return { error: 'Account no longer exists' } as const;
      const next = await this.issueRefreshToken(m, user, row.familyId);
      if (!row.revokedAt) await tokens.update({ id: row.id }, { revokedAt: new Date(), replacedBy: next.id });
      return { tenant, user, next } as const;
    });
    if ('error' in outcome) {
      this.logger.event('auth.refresh_failed', { reason: outcome.error }, 'warn');
      throw new UnauthorizedException(outcome.error);
    }
    return this.buildResponse(outcome.tenant, outcome.user, outcome.next.token);
  }

  async logout(token: string): Promise<void> {
    const parsed = parseRefreshToken(token);
    if (!parsed) return;
    const tokenHash = sha256Hex(token);
    await this.db.run(parsed.tenantId, async (m) => {
      const tokens = m.getRepository(RefreshTokenEntity);
      const row = await tokens.findOneBy({ tokenHash });
      if (!row) return;
      await tokens
        .createQueryBuilder()
        .update()
        .set({ revokedAt: () => 'now()' })
        .where('family_id = :familyId AND revoked_at IS NULL', { familyId: row.familyId })
        .execute();
    });
  }

  private async issueRefreshToken(m: EntityManager, user: UserEntity, familyId: string): Promise<{ id: string; token: string }> {
    const token = `rt.${user.tenantId}.${randomToken(32)}`;
    const repo = m.getRepository(RefreshTokenEntity);
    const row = await repo.save(
      repo.create({
        tenantId: user.tenantId,
        userId: user.id,
        tokenHash: sha256Hex(token),
        familyId,
        expiresAt: new Date(Date.now() + config.refreshTokenTtlSeconds * 1000),
        revokedAt: null,
        replacedBy: null,
      }),
    );
    return { id: row.id, token };
  }

  private async buildResponse(tenant: TenantEntity, user: UserEntity, refreshToken: string): Promise<AuthResponseDto> {
    const accessToken = await this.keys.sign(
      { tid: tenant.id, tslug: tenant.slug, role: user.role, email: user.email, name: user.displayName, tz: user.timezone },
      user.id,
      config.accessTokenTtlSeconds,
    );
    return {
      tokenType: 'Bearer',
      accessToken,
      expiresIn: config.accessTokenTtlSeconds,
      refreshToken,
      refreshExpiresIn: config.refreshTokenTtlSeconds,
      user: toUserDto(user),
      tenant: toTenantDto(tenant, user.role === 'ADMIN'),
    };
  }
}
