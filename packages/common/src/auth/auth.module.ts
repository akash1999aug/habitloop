import { type DynamicModule, Global, Module, type Provider } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthGuard } from './auth.guard.js';
import { AUTH_OPTIONS, type AuthModuleOptions } from './auth.types.js';
import { JwtVerifier } from './jwt-verifier.js';

@Global()
@Module({})
export class AuthModule {
  /**
   * Registers the global AuthGuard. `extraProviders` lets a service supply e.g. AUTH_KEY_RESOLVER.
   */
  static forRoot(options: AuthModuleOptions, extraProviders: Provider[] = []): DynamicModule {
    return {
      module: AuthModule,
      providers: [{ provide: AUTH_OPTIONS, useValue: options }, ...extraProviders, JwtVerifier, { provide: APP_GUARD, useClass: AuthGuard }],
      exports: [AUTH_OPTIONS, JwtVerifier],
    };
  }
}
