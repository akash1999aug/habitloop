import { Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthModule, EventsModule, getLogger, HealthModule } from '@habitloop/common';
import { DatabaseModule } from '@habitloop/common/typeorm';
import { ActivityClient } from './clients/activity-client.js';
import { config, SERVICE_NAME } from './config.js';
import { ConnectionsService } from './connections/connections.service.js';
import { ConnectionsController, EventsController, ProvidersController, WebhooksController } from './controllers.js';
import { SecretCipher } from './crypto/secret-cipher.js';
import { ConnectionEntity } from './entities/connection.entity.js';
import { PartnerEventEntity } from './entities/partner-event.entity.js';
import { WebhookRouteEntity } from './entities/webhook-route.entity.js';
import { EventsService } from './events/events.service.js';
import { OutcomeConsumer } from './events/outcome-consumer.js';
import { Init1764500000000 } from './migrations/1764500000000-init.js';
import { WebhooksService } from './webhooks/webhooks.service.js';

@Module({
  imports: [
    DatabaseModule.forRoot({
      serviceName: SERVICE_NAME,
      entities: [ConnectionEntity, WebhookRouteEntity, PartnerEventEntity],
      migrations: [Init1764500000000],
    }),
    EventsModule.forRoot(config),
    AuthModule.forRoot(config.auth),
    HealthModule.forRoot(
      { service: SERVICE_NAME, version: config.version },
      { useFactory: (ds: DataSource) => ({ database: () => ds.query('SELECT 1') }), inject: [DataSource] },
    ),
  ],
  controllers: [ProvidersController, ConnectionsController, WebhooksController, EventsController],
  providers: [
    {
      provide: SecretCipher,
      useFactory: () => {
        if (config.encryptionKeyDerived) {
          getLogger('SecretCipher').warning(
            'INTEGRATION_ENCRYPTION_KEY is not set - using a derived development key. Webhook secrets are NOT safely encrypted; set it (base64, 32 bytes) outside local development.',
          );
        }
        return new SecretCipher(config.encryptionKey);
      },
    },
    ActivityClient,
    ConnectionsService,
    WebhooksService,
    EventsService,
    OutcomeConsumer,
  ],
})
export class AppModule {}
