import { Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AUTH_KEY_RESOLVER, AuthModule, EventsModule, HealthModule } from '@habitloop/common';
import { DatabaseModule } from '@habitloop/common/typeorm';
import { AuthService } from './auth/auth.service.js';
import { LoginRateLimiter } from './auth/login-rate-limiter.js';
import { config, SERVICE_NAME } from './config.js';
import { AuthController, InternalUsersController, JwksController, TenantsController, UsersController } from './controllers.js';
import { RefreshTokenEntity } from './entities/refresh-token.entity.js';
import { SigningKeyEntity } from './entities/signing-key.entity.js';
import { TenantEntity } from './entities/tenant.entity.js';
import { UserEntity } from './entities/user.entity.js';
import { KeysModule, SigningKeyService } from './keys/signing-key.service.js';
import { Init1764400000000 } from './migrations/1764400000000-init.js';
import { UsersService } from './users/users.service.js';

@Module({
  imports: [
    DatabaseModule.forRoot({
      serviceName: SERVICE_NAME,
      entities: [TenantEntity, UserEntity, RefreshTokenEntity, SigningKeyEntity],
      migrations: [Init1764400000000],
    }),
    EventsModule.forRoot(config),
    KeysModule,
    AuthModule.forRoot(config.auth, [
      { provide: AUTH_KEY_RESOLVER, useFactory: (keys: SigningKeyService) => keys.resolver(), inject: [SigningKeyService] },
    ]),
    HealthModule.forRoot(
      { service: SERVICE_NAME, version: config.version },
      { useFactory: (ds: DataSource) => ({ database: () => ds.query('SELECT 1') }), inject: [DataSource] },
    ),
  ],
  controllers: [AuthController, UsersController, TenantsController, JwksController, InternalUsersController],
  providers: [AuthService, UsersService, LoginRateLimiter],
})
export class AppModule {}
