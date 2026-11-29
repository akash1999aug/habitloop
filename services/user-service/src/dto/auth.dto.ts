import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { IsIanaTimeZone } from '@habitloop/common';
import { USER_ROLES, type AuthResponseDto, type TenantDto, type UserDto, type UserRole } from '@habitloop/contracts';

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;

export class RegisterDto {
  @ApiProperty({ enum: ['CREATE', 'JOIN'], example: 'JOIN', description: 'CREATE a new tenant (you become ADMIN) or JOIN an existing one' })
  @IsIn(['CREATE', 'JOIN'])
  tenantMode!: 'CREATE' | 'JOIN';

  @ApiProperty({ example: 'habitloop-demo', description: 'Tenant slug (lowercase letters, digits, dashes)' })
  @Matches(SLUG_RE, { message: 'tenantSlug must be lowercase letters, digits and dashes (max 50)' })
  tenantSlug!: string;

  @ApiPropertyOptional({ example: 'HabitLoop Demo Community', description: 'Required when tenantMode = CREATE' })
  @ValidateIf((o: RegisterDto) => o.tenantMode === 'CREATE')
  @IsString()
  @Length(2, 120)
  tenantName?: string;

  @ApiPropertyOptional({ example: 'DEMO2026', description: 'Required when tenantMode = JOIN; optional custom code when creating' })
  @ValidateIf((o: RegisterDto) => o.tenantMode === 'JOIN' || o.joinCode !== undefined)
  @IsString()
  @Length(4, 40)
  joinCode?: string;

  @ApiProperty({ example: 'alex@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'Sup3r-secret!', minLength: 8 })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @ApiProperty({ example: 'Alex Rivera' })
  @IsString()
  @Length(2, 80)
  displayName!: string;

  @ApiPropertyOptional({ example: 'Asia/Kolkata', default: 'UTC' })
  @IsOptional()
  @IsIanaTimeZone()
  timezone?: string;
}

export class LoginDto {
  @ApiProperty({ example: 'habitloop-demo' })
  @Matches(SLUG_RE, { message: 'tenantSlug is invalid' })
  tenantSlug!: string;

  @ApiProperty({ example: 'alex@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'Sup3r-secret!' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class RefreshDto {
  @ApiProperty({ description: 'Refresh token returned by login/register/refresh' })
  @IsString()
  @MinLength(20)
  @MaxLength(300)
  refreshToken!: string;
}

export class TenantResponse implements TenantDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'habitloop-demo' }) slug!: string;
  @ApiProperty({ example: 'HabitLoop Demo Community' }) name!: string;
  @ApiProperty() createdAt!: string;
  @ApiPropertyOptional({ description: 'Only visible to tenant admins', example: 'DEMO2026' }) joinCode?: string;
  @ApiPropertyOptional({ example: 12 }) memberCount?: number;
}

export class UserResponse implements UserDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) tenantId!: string;
  @ApiProperty({ example: 'alex@example.com' }) email!: string;
  @ApiProperty({ example: 'Alex Rivera' }) displayName!: string;
  @ApiProperty({ enum: USER_ROLES }) role!: UserRole;
  @ApiProperty({ example: 'Asia/Kolkata' }) timezone!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ nullable: true, type: String }) lastLoginAt!: string | null;
}

export class AuthResponse implements AuthResponseDto {
  @ApiProperty({ enum: ['Bearer'] }) tokenType!: 'Bearer';
  @ApiProperty({ description: 'RS256 JWT access token' }) accessToken!: string;
  @ApiProperty({ example: 900 }) expiresIn!: number;
  @ApiProperty({ description: 'Opaque rotating refresh token' }) refreshToken!: string;
  @ApiProperty({ example: 604800 }) refreshExpiresIn!: number;
  @ApiProperty({ type: UserResponse }) user!: UserResponse;
  @ApiProperty({ type: TenantResponse }) tenant!: TenantResponse;
}
