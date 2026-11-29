import 'reflect-metadata';
import { bootstrapService } from '@habitloop/common';
import { AppModule } from './app.module.js';
import { config } from './config.js';

await bootstrapService({
  module: AppModule,
  config,
  routePrefix: 'users',
  swagger: {
    title: 'HabitLoop User Service',
    description:
      'Authentication and tenant-aware profiles. Issues RS256 access tokens (verified by every other service through ' +
      '`/.well-known/jwks.json`) and rotating refresh tokens. Tenants isolate communities; data is protected with Postgres Row-Level Security.',
    tags: ['auth', 'users', 'tenants', 'jwks', 'internal', 'health'],
  },
});
