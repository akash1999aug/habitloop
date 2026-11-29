import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiSecurity,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { ApiStandardErrors, CurrentUser, InternalOnly, Public, type AuthUser } from '@habitloop/common';
import type { AuthResponseDto, TenantDto, UserDto } from '@habitloop/contracts';
import { AuthService } from './auth/auth.service.js';
import { AuthResponse, LoginDto, RefreshDto, RegisterDto, SLUG_RE, TenantResponse, UserResponse } from './dto/auth.dto.js';
import { MemberResponse, UpdateProfileDto, UserLookupDto, UserNameResponse } from './dto/users.dto.js';
import { SigningKeyService } from './keys/signing-key.service.js';
import { UsersService } from './users/users.service.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  @ApiOperation({ summary: 'Register a user - creating a new tenant (ADMIN) or joining one with its join code (MEMBER)' })
  @ApiCreatedResponse({ type: AuthResponse })
  @ApiTooManyRequestsResponse({ description: 'Too many invalid join codes from this client' })
  @ApiStandardErrors(409)
  register(@Body() dto: RegisterDto, @Req() req: Request): Promise<AuthResponseDto> {
    return this.auth.register(dto, req.ip ?? 'unknown');
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in with tenant slug, email and password' })
  @ApiOkResponse({ type: AuthResponse })
  @ApiTooManyRequestsResponse({ description: 'Too many failed attempts' })
  @ApiStandardErrors()
  login(@Body() dto: LoginDto, @Req() req: Request): Promise<AuthResponseDto> {
    return this.auth.login(dto, req.ip ?? 'unknown');
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Exchange a refresh token for a new access + refresh token pair (rotation)' })
  @ApiOkResponse({ type: AuthResponse })
  @ApiStandardErrors()
  refresh(@Body() dto: RefreshDto): Promise<AuthResponseDto> {
    return this.auth.refresh(dto.refreshToken);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke a refresh token (and its rotation family)' })
  async logout(@Body() dto: RefreshDto): Promise<void> {
    await this.auth.logout(dto.refreshToken);
  }
}

@ApiTags('users')
@ApiBearerAuth('bearer')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Current user profile' })
  @ApiOkResponse({ type: UserResponse })
  @ApiStandardErrors()
  me(@CurrentUser() user: AuthUser): Promise<UserDto> {
    return this.users.me(user);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Update display name / time zone (emits UserProfileUpdated)' })
  @ApiOkResponse({ type: UserResponse })
  @ApiStandardErrors()
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto): Promise<UserDto> {
    return this.users.updateProfile(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Members of the current tenant (used to invite people to challenges)' })
  @ApiQuery({ name: 'q', required: false, description: 'Filter by display name' })
  @ApiOkResponse({ type: [MemberResponse] })
  @ApiStandardErrors()
  members(@CurrentUser() user: AuthUser, @Query('q') q?: string): Promise<MemberResponse[]> {
    return this.users.members(user, q);
  }
}

@ApiTags('tenants')
@Controller('tenants')
export class TenantsController {
  constructor(private readonly users: UsersService) {}

  @Get('current')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Current tenant (join code only visible to admins)' })
  @ApiOkResponse({ type: TenantResponse })
  @ApiStandardErrors()
  current(@CurrentUser() user: AuthUser): Promise<TenantDto> {
    return this.users.currentTenant(user);
  }

  @Public()
  @Get('lookup/:slug')
  @ApiOperation({ summary: 'Check that a tenant exists (used by the registration form)' })
  @ApiOkResponse({ schema: { properties: { slug: { type: 'string' }, name: { type: 'string' } } } })
  @ApiStandardErrors()
  lookup(@Param('slug') slug: string): Promise<{ slug: string; name: string }> {
    if (!SLUG_RE.test(slug.toLowerCase())) throw new BadRequestException('Invalid tenant slug');
    return this.users.lookupTenant(slug);
  }
}

@ApiTags('jwks')
@Controller('.well-known')
export class JwksController {
  constructor(private readonly keys: SigningKeyService) {}

  @Public()
  @Get('jwks.json')
  @ApiOperation({ summary: 'Public keys used to verify HabitLoop access tokens (RFC 7517)' })
  jwks(): Promise<unknown> {
    return this.keys.jwks();
  }
}

@ApiTags('internal')
@ApiSecurity('internal')
@InternalOnly()
@Controller('internal/tenants/:tenantId/users')
export class InternalUsersController {
  constructor(private readonly users: UsersService) {}

  @Get(':userId')
  @ApiOperation({ summary: '[internal] Get a user profile' })
  @ApiOkResponse({ type: UserResponse })
  get(@Param('tenantId', new ParseUUIDPipe()) tenantId: string, @Param('userId', new ParseUUIDPipe()) userId: string): Promise<UserDto> {
    return this.users.internalGet(tenantId, userId);
  }

  @Post('lookup')
  @HttpCode(200)
  @ApiOperation({ summary: '[internal] Resolve display names for a list of user ids' })
  @ApiOkResponse({ type: [UserNameResponse] })
  lookup(@Param('tenantId', new ParseUUIDPipe()) tenantId: string, @Body() dto: UserLookupDto): Promise<UserNameResponse[]> {
    return this.users.internalLookup(tenantId, dto.ids);
  }
}
