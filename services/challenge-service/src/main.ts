import 'reflect-metadata';
import { bootstrapService } from '@habitloop/common';
import { AppModule } from './app.module.js';
import { config } from './config.js';

await bootstrapService({
  module: AppModule,
  config,
  routePrefix: 'challenges',
  swagger: {
    title: 'HabitLoop Challenge Service',
    description:
      'Public and private community challenges, invitations, participation and the challenge feed. Joining a challenge creates ' +
      "the participant's own activity in the Activity Service from the challenge's activity template. Data is tenant-isolated with " +
      'Postgres Row-Level Security; domain events are published through a transactional outbox.',
    tags: ['challenges', 'invites', 'feed', 'health'],
  },
});
