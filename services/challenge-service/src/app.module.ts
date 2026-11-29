import { Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthModule, EventsModule, HealthModule, ServiceClient } from '@habitloop/common';
import { DatabaseModule } from '@habitloop/common/typeorm';
import { ChallengesService } from './challenges/challenges.service.js';
import { InvitesService } from './challenges/invites.service.js';
import { ParticipationService } from './challenges/participation.service.js';
import { ActivityClient } from './clients/activity.client.js';
import { UserDirectory } from './clients/user-directory.js';
import { config, SERVICE_NAME } from './config.js';
import { ChallengesController, InvitesController } from './controllers.js';
import { ChallengeEntity } from './entities/challenge.entity.js';
import { FeedItemEntity } from './entities/feed-item.entity.js';
import { InviteEntity } from './entities/invite.entity.js';
import { ParticipantEntity } from './entities/participant.entity.js';
import { ChallengeEventsConsumer } from './events/challenge-events.consumer.js';
import { Init1764500000000 } from './migrations/1764500000000-init.js';

@Module({
  imports: [
    DatabaseModule.forRoot({
      serviceName: SERVICE_NAME,
      entities: [ChallengeEntity, ParticipantEntity, InviteEntity, FeedItemEntity],
      migrations: [Init1764500000000],
    }),
    EventsModule.forRoot(config),
    AuthModule.forRoot(config.auth),
    HealthModule.forRoot(
      { service: SERVICE_NAME, version: config.version },
      { useFactory: (ds: DataSource) => ({ database: () => ds.query('SELECT 1') }), inject: [DataSource] },
    ),
  ],
  // InvitesController first: `/challenges/invites` must be matched before `/challenges/:id`
  controllers: [InvitesController, ChallengesController],
  providers: [
    {
      provide: ActivityClient,
      useFactory: () =>
        new ActivityClient(new ServiceClient({ name: 'activity-service', baseUrl: config.activityServiceUrl, internalToken: config.auth.internalToken })),
    },
    {
      provide: UserDirectory,
      useFactory: () =>
        new UserDirectory(new ServiceClient({ name: 'user-service', baseUrl: config.userServiceUrl, internalToken: config.auth.internalToken })),
    },
    ChallengesService,
    ParticipationService,
    InvitesService,
    ChallengeEventsConsumer,
  ],
})
export class AppModule {}
