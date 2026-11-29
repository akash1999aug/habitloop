import 'reflect-metadata';
import { bootstrapService } from '@habitloop/common';
import { AppModule } from './app.module.js';
import { config } from './config.js';

await bootstrapService({
  module: AppModule,
  config,
  routePrefix: 'recommendations',
  swagger: {
    title: 'HabitLoop Recommendation Service',
    description:
      'Personalised schedule recommendations. A pure engine turns the behaviour statistics of analytics-service (completion times, ' +
      'weekday success, recent rates) into TIMING, FREQUENCY and DAYS suggestions; accepting one applies it to the activity through the ' +
      'activity-service as the user. Data lives in DynamoDB (`habitloop-recommendations`, keys prefixed `T#<tenant>#U#<user>`).',
    tags: ['recommendations', 'health'],
  },
});
