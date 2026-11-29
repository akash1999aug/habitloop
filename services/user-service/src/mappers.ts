import type { TenantDto, UserDto } from '@habitloop/contracts';
import type { TenantEntity } from './entities/tenant.entity.js';
import type { UserEntity } from './entities/user.entity.js';

export function toUserDto(u: UserEntity): UserDto {
  return {
    id: u.id,
    tenantId: u.tenantId,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    timezone: u.timezone,
    createdAt: new Date(u.createdAt).toISOString(),
    lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt).toISOString() : null,
  };
}

export function toTenantDto(t: TenantEntity, includeJoinCode: boolean, memberCount?: number): TenantDto {
  const dto: TenantDto = { id: t.id, slug: t.slug, name: t.name, createdAt: new Date(t.createdAt).toISOString() };
  if (includeJoinCode) dto.joinCode = t.joinCode;
  if (memberCount !== undefined) dto.memberCount = memberCount;
  return dto;
}
