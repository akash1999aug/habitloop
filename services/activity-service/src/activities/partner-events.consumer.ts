import { Injectable, type OnModuleInit } from '@nestjs/common';
import { SqsConsumer } from '@habitloop/common';
import { DetailTypes, type PartnerEventNormalizedData } from '@habitloop/contracts';
import { ActivitiesService } from './activities.service.js';

/** Subscribes the Activity Service to normalized partner/wearable events (via its SQS queue). */
@Injectable()
export class PartnerEventsConsumer implements OnModuleInit {
  constructor(
    private readonly consumer: SqsConsumer,
    private readonly activities: ActivitiesService,
  ) {}

  onModuleInit(): void {
    this.consumer.on<PartnerEventNormalizedData>(DetailTypes.PartnerEventNormalized, async (envelope) => {
      await this.activities.applyPartnerEvent(envelope);
    });
  }
}
