import { Module } from '@nestjs/common';
import { AuthModule, EventsModule, HealthModule, ServiceClient } from '@habitloop/common';
import { ActivityGateway, AnalyticsGateway, HttpActivityGateway, HttpAnalyticsGateway } from './clients/gateways.js';
import { config, SERVICE_NAME } from './config.js';
import { RecommendationsController } from './controllers.js';
import { RecommendationEventHandlers } from './recommendations/event-handlers.js';
import {
  RECOMMENDATION_OPTIONS,
  RecommendationsService,
  type RecommendationOptions,
} from './recommendations/recommendations.service.js';
import { RecommendationRepository } from './store/recommendation.repository.js';
import { StorageModule } from './store/storage.module.js';

const recommendationOptions: RecommendationOptions = {
  dismissCooldownDays: config.dismissCooldownDays,
  historyRetentionDays: config.historyRetentionDays,
  producer: SERVICE_NAME,
};

const upstream = (name: string, baseUrl: string): ServiceClient =>
  new ServiceClient({ name, baseUrl, internalToken: config.auth.internalToken, timeoutMs: config.upstream.timeoutMs });

@Module({
  imports: [
    StorageModule,
    EventsModule.forRoot(config),
    AuthModule.forRoot(config.auth),
    HealthModule.forRoot(
      { service: SERVICE_NAME, version: config.version },
      { useFactory: (repo: RecommendationRepository) => ({ dynamodb: () => repo.ping() }), inject: [RecommendationRepository] },
    ),
  ],
  controllers: [RecommendationsController],
  providers: [
    { provide: ActivityGateway, useFactory: () => new HttpActivityGateway(upstream('activity-service', config.upstream.activityServiceUrl)) },
    { provide: AnalyticsGateway, useFactory: () => new HttpAnalyticsGateway(upstream('analytics-service', config.upstream.analyticsServiceUrl)) },
    { provide: RECOMMENDATION_OPTIONS, useValue: recommendationOptions },
    RecommendationsService,
    RecommendationEventHandlers,
  ],
})
export class AppModule {}
