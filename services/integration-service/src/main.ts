import 'reflect-metadata';
import { bootstrapService } from '@habitloop/common';
import { AppModule } from './app.module.js';
import { config } from './config.js';

await bootstrapService({
  module: AppModule,
  config,
  routePrefix: 'integrations',
  // webhook signatures are verified over the exact bytes received
  rawBody: true,
  swagger: {
    title: 'HabitLoop Integration Service',
    description:
      'Partner / wearable connections and signed webhook ingestion. Users connect a partner (simulated OAuth) and map its metrics to ' +
      'their activities; partners then call the public webhook, signed with a per-connection HMAC secret. Accepted events are staged ' +
      'in the transactional outbox as `PartnerEventReceived`; the partner-event-processor Lambda normalises them and the outcome is ' +
      'written back to the event log. A built-in device simulator exercises the same public webhook end to end.',
    tags: ['providers', 'connections', 'webhooks', 'events', 'health'],
  },
});
