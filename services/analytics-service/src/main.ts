import 'reflect-metadata';
import { bootstrapService } from '@habitloop/common';
import { AppModule } from './app.module.js';
import { config } from './config.js';

await bootstrapService({
  module: AppModule,
  config,
  routePrefix: 'analytics',
  swagger: {
    title: 'HabitLoop Analytics Service',
    description:
      'Consistency analytics built from the HabitLoop event stream and stored in DynamoDB: per-activity stats (streaks, hour / weekday histograms), ' +
      "the user's summary and daily trends, challenge leaderboards, signup-cohort retention and a live Server-Sent-Events stream. " +
      'All aggregates are recomputed from per-day items, so processing is idempotent; every key is prefixed with the tenant.',
    tags: ['analytics', 'internal', 'health'],
  },
});
