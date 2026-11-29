import { Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthModule, EventsModule, HealthModule } from '@habitloop/common';
import { DatabaseModule } from '@habitloop/common/typeorm';
import { ActivitiesService } from './activities/activities.service.js';
import { PartnerEventsConsumer } from './activities/partner-events.consumer.js';
import { config, SERVICE_NAME } from './config.js';
import { ActivitiesController, InternalActivitiesController } from './controllers.js';
import { ActivityLogEntity } from './entities/activity-log.entity.js';
import { ActivityEntity } from './entities/activity.entity.js';
import { Init1764400100000 } from './migrations/1764400100000-init.js';

@Module({
  imports: [
    DatabaseModule.forRoot({ serviceName: SERVICE_NAME, entities: [ActivityEntity, ActivityLogEntity], migrations: [Init1764400100000] }),
    EventsModule.forRoot(config),
    AuthModule.forRoot(config.auth),
    HealthModule.forRoot(
      { service: SERVICE_NAME, version: config.version },
      { useFactory: (ds: DataSource) => ({ database: () => ds.query('SELECT 1') }), inject: [DataSource] },
    ),
  ],
  controllers: [ActivitiesController, InternalActivitiesController],
  providers: [ActivitiesService, PartnerEventsConsumer],
})
export class AppModule {}
