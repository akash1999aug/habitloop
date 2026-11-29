import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { UserRole } from '@habitloop/contracts';
import type { AuthUser } from './auth.types.js';

export const IS_PUBLIC_KEY = 'hl:public';
export const ROLES_KEY = 'hl:roles';
export const INTERNAL_KEY = 'hl:internal';

/** Route does not require authentication. */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

/** Route requires one of the given roles. */
export const Roles = (...roles: UserRole[]): MethodDecorator & ClassDecorator => SetMetadata(ROLES_KEY, roles);

/** Service-to-service route: requires the shared `x-internal-token` header instead of a user JWT. */
export const InternalOnly = (): MethodDecorator & ClassDecorator => SetMetadata(INTERNAL_KEY, true);

/** Injects the authenticated user (or one of its properties). */
export const CurrentUser = createParamDecorator((field: keyof AuthUser | undefined, ctx: ExecutionContext) => {
  const user = ctx.switchToHttp().getRequest<{ user?: AuthUser }>().user;
  return field ? user?.[field] : user;
});
