import { Injectable, NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import { requestContext, type AuthUser } from '@habitloop/common';
import { OutboxService, TenantDb } from '@habitloop/common/typeorm';
import { DetailTypes, EventSources, newEvent, type TenantDto, type UserDto } from '@habitloop/contracts';
import { SERVICE_NAME } from '../config.js';
import { TenantEntity } from '../entities/tenant.entity.js';
import { UserEntity } from '../entities/user.entity.js';
import { toTenantDto, toUserDto } from '../mappers.js';
import type { MemberResponse, UpdateProfileDto, UserNameResponse } from '../dto/users.dto.js';

@Injectable()
export class UsersService {
  constructor(
    private readonly db: TenantDb,
    private readonly outbox: OutboxService,
  ) {}

  async me(user: AuthUser): Promise<UserDto> {
    const entity = await this.db.run(user.tenantId, (m) => m.getRepository(UserEntity).findOneBy({ id: user.userId }));
    if (!entity) throw new NotFoundException('User not found');
    return toUserDto(entity);
  }

  async updateProfile(user: AuthUser, dto: UpdateProfileDto): Promise<UserDto> {
    const updated = await this.db.run(user.tenantId, async (m) => {
      const repo = m.getRepository(UserEntity);
      const entity = await repo.findOneBy({ id: user.userId });
      if (!entity) throw new NotFoundException('User not found');
      if (dto.displayName !== undefined) entity.displayName = dto.displayName.trim();
      if (dto.timezone !== undefined) entity.timezone = dto.timezone;
      const saved = await repo.save(entity);
      await this.outbox.add(m, [
        newEvent({
          source: EventSources.USER,
          detailType: DetailTypes.UserProfileUpdated,
          tenantId: user.tenantId,
          userId: user.userId,
          producer: SERVICE_NAME,
          correlationId: requestContext.get()?.requestId,
          data: { userId: saved.id, displayName: saved.displayName, timezone: saved.timezone },
        }),
      ]);
      return saved;
    });
    return toUserDto(updated);
  }

  async members(user: AuthUser, q?: string): Promise<MemberResponse[]> {
    const rows = await this.db.run(user.tenantId, (m) => {
      const qb = m.getRepository(UserEntity).createQueryBuilder('u').orderBy('u.display_name', 'ASC').limit(100);
      // display name only: matching on email would let members probe other members' (hidden) email addresses
      if (q?.trim()) qb.where('u.display_name ILIKE :q', { q: `%${q.trim().replace(/[%_\\]/g, '')}%` });
      return qb.getMany();
    });
    return rows.map((u) => ({ id: u.id, displayName: u.displayName, role: u.role, createdAt: new Date(u.createdAt).toISOString() }));
  }

  async currentTenant(user: AuthUser): Promise<TenantDto> {
    return this.db.run(user.tenantId, async (m) => {
      const tenant = await m.getRepository(TenantEntity).findOneBy({ id: user.tenantId });
      if (!tenant) throw new NotFoundException('Tenant not found');
      const memberCount = await m.getRepository(UserEntity).count();
      return toTenantDto(tenant, user.role === 'ADMIN', memberCount);
    });
  }

  async lookupTenant(slug: string): Promise<{ slug: string; name: string }> {
    const tenant = await this.db.system((m) => m.getRepository(TenantEntity).findOneBy({ slug: slug.toLowerCase() }));
    if (!tenant) throw new NotFoundException(`Tenant '${slug}' was not found`);
    return { slug: tenant.slug, name: tenant.name };
  }

  // ---- internal (service-to-service) ----

  async internalGet(tenantId: string, userId: string): Promise<UserDto> {
    const entity = await this.db.run(tenantId, (m) => m.getRepository(UserEntity).findOneBy({ id: userId }));
    if (!entity) throw new NotFoundException('User not found');
    return toUserDto(entity);
  }

  async internalLookup(tenantId: string, ids: string[]): Promise<UserNameResponse[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.run(tenantId, (m) => m.getRepository(UserEntity).findBy({ id: In(ids) }));
    return rows.map((u) => ({ id: u.id, displayName: u.displayName, timezone: u.timezone }));
  }
}
