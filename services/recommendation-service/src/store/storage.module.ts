import { Global, Module } from '@nestjs/common';
import { config } from '../config.js';
import { DynamoRecommendationRepository } from './dynamo-recommendation.repository.js';
import { RecommendationRepository } from './recommendation.repository.js';

/** Global so that the health check (registered by the shared HealthModule) can reach the repository too. */
@Global()
@Module({
  providers: [
    {
      provide: RecommendationRepository,
      useFactory: () =>
        new DynamoRecommendationRepository({
          table: config.dynamodb.table,
          region: config.aws.region,
          endpoint: config.aws.dynamoDbEndpoint,
          createTables: config.dynamodb.createTables,
        }),
    },
  ],
  exports: [RecommendationRepository],
})
export class StorageModule {}
