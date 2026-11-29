import {
  type BeforeApplicationShutdown,
  type DynamicModule,
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { BaseConfig } from '../config.js';
import { EventPublisher } from './event-publisher.js';
import { SqsConsumer } from './sqs-consumer.js';

/** Starts the SQS consumer after all modules registered their handlers (onModuleInit) and stops it first on shutdown. */
@Injectable()
class SqsConsumerLifecycle implements OnApplicationBootstrap, BeforeApplicationShutdown {
  constructor(@Inject(SqsConsumer) private readonly consumer: SqsConsumer) {}
  onApplicationBootstrap(): void {
    this.consumer.start();
  }
  async beforeApplicationShutdown(): Promise<void> {
    await this.consumer.stop();
  }
}

@Global()
@Module({})
export class EventsModule {
  static forRoot(config: BaseConfig): DynamicModule {
    const publisher = new EventPublisher({
      busName: config.events.busName,
      region: config.aws.region,
      endpoint: config.aws.eventBridgeEndpoint,
      enabled: config.events.enabled,
    });
    const consumer = new SqsConsumer({
      consumerName: config.serviceName,
      queueUrl: config.sqs.queueUrl,
      region: config.aws.region,
      endpoint: config.aws.sqsEndpoint,
      waitTimeSeconds: config.sqs.waitTimeSeconds,
      maxMessages: config.sqs.maxMessages,
      enabled: config.events.enabled,
    });
    return {
      module: EventsModule,
      providers: [{ provide: EventPublisher, useValue: publisher }, { provide: SqsConsumer, useValue: consumer }, SqsConsumerLifecycle],
      exports: [EventPublisher, SqsConsumer],
    };
  }
}
