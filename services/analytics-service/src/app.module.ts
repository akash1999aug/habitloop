import { Module } from '@nestjs/common';
import { AuthModule, EventsModule, HealthModule } from '@habitloop/common';
import { Aggregator } from './aggregation/aggregator.js';
import { CLOCK, systemClock } from './aggregation/clock.js';
import { AnalyticsController, InternalAnalyticsController } from './api/controllers.js';
import { AnalyticsQueryService } from './api/query.service.js';
import { STREAM_SETTINGS } from './api/stream.js';
import { config, SERVICE_NAME } from './config.js';
import { AnalyticsEventHandlers, CONSUMER_NAME } from './events/handlers.js';
import { DynamoModule } from './store/dynamo.module.js';
import { AnalyticsRepository } from './store/repository.js';

@Module({
  imports: [
    DynamoModule.forRoot({ aws: config.aws, table: config.dynamo.table, createTables: config.dynamo.createTables }),
    EventsModule.forRoot(config),
    AuthModule.forRoot(config.auth),
    HealthModule.forRoot(
      { service: SERVICE_NAME, version: config.version },
      { useFactory: (repo: AnalyticsRepository) => ({ dynamodb: () => repo.ping() }), inject: [AnalyticsRepository] },
    ),
  ],
  controllers: [AnalyticsController, InternalAnalyticsController],
  providers: [
    Aggregator,
    AnalyticsQueryService,
    AnalyticsEventHandlers,
    { provide: CLOCK, useValue: systemClock },
    { provide: CONSUMER_NAME, useValue: SERVICE_NAME },
    { provide: STREAM_SETTINGS, useValue: config.stream },
  ],
})
export class AppModule {}
