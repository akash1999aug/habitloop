import 'reflect-metadata';
import { bootstrapService } from '@habitloop/common';
import { AppModule } from './app.module.js';
import { config } from './config.js';

await bootstrapService({
  module: AppModule,
  config,
  routePrefix: 'activities',
  swagger: {
    title: 'HabitLoop Activity Service',
    description:
      'Habit setup and schedule rules, plus the occurrence log (DONE / MISSED, one outcome per local day). ' +
      'Publishes ActivityCreated/Updated/ScheduleChanged/Completed/Archived/Logged through a transactional outbox and turns ' +
      'normalized wearable/partner events (PartnerEventNormalized) into DONE occurrences.',
    tags: ['activities', 'internal', 'health'],
  },
});
