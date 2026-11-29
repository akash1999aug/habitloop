import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { UserRole } from '@habitloop/contracts';
import { getLogger } from '../logging/logger.js';
import { requestContext } from '../logging/request-context.js';
import { errorMessage, timingSafeEqualStr } from '../util/index.js';
import { AUTH_OPTIONS, type AuthModuleOptions, type AuthUser } from './auth.types.js';
import { INTERNAL_KEY, IS_PUBLIC_KEY, ROLES_KEY } from './decorators.js';
import { JwtVerifier } from './jwt-verifier.js';

type AuthedRequest = Request & { user?: AuthUser; internal?: boolean };

/**
 * Global guard - every route is protected unless marked @Public().
 *  - @InternalOnly() routes require the shared internal token (service-to-service calls).
 *  - all other routes require a valid user JWT; @Roles() narrows further.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = getLogger('AuthGuard');

  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: JwtVerifier,
    @Inject(AUTH_OPTIONS) private readonly options: AuthModuleOptions,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    const req = context.switchToHttp().getRequest<AuthedRequest>();

    if (this.reflector.getAllAndOverride<boolean>(INTERNAL_KEY, targets)) {
      const header = req.headers['x-internal-token'];
      const token = Array.isArray(header) ? header[0] : header;
      if (!token || !timingSafeEqualStr(token, this.options.internalToken)) {
        this.logger.event('auth.internal_token_rejected', { path: req.originalUrl }, 'warn');
        throw new UnauthorizedException('Invalid internal service token');
      }
      req.internal = true;
      return true;
    }

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      this.logger.event('auth.missing_token', { path: req.originalUrl }, 'warn');
      throw new UnauthorizedException('Missing bearer token');
    }
    try {
      req.user = await this.verifier.verify(header.slice(7).trim());
    } catch (err) {
      this.logger.event('auth.invalid_token', { path: req.originalUrl, reason: errorMessage(err) }, 'warn');
      throw new UnauthorizedException('Invalid or expired token');
    }
    requestContext.set({ tenantId: req.user.tenantId, userId: req.user.userId });

    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, targets);
    if (roles?.length && !roles.includes(req.user.role)) {
      throw new ForbiddenException(`Requires role: ${roles.join(' or ')}`);
    }
    return true;
  }
}
