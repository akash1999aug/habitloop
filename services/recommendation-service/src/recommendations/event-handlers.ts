import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { SqsConsumer, getLogger } from '@habitloop/common';
import {
  DetailTypes,
  type ActivityArchivedData,
  type ActivityCompletedData,
  type ActivityScheduleChangedData,
  type AnalyticsUpdatedData,
  type EventBridgeEnvelope,
} from '@habitloop/contracts';
import { RecommendationRepository } from '../store/recommendation.repository.js';
import { RECOMMENDATION_OPTIONS, RecommendationsService, type RecommendationOptions } from './recommendations.service.js';

/** Processed-event markers are kept for 30 days (DynamoDB TTL); SQS redelivery happens within minutes. */
const PROCESSED_EVENT_TTL_SECONDS = 30 * 86_400;

/**
 * SQS consumer of the `recommendation-service-queue`:
 *
 *   AnalyticsUpdated (with activityId)  -> regenerate that activity's recommendations
 *   ActivityScheduleChanged             -> expire PENDING recommendations made for the previous schedule
 *   ActivityCompleted / ActivityArchived -> expire all PENDING recommendations of the activity
 *
 * Handlers are idempotent twice over: the work itself is "recompute / expire" (running it again changes nothing) and
 * processed event ids (`EVT#recommendation-service#<eventId>`) are recorded to skip duplicates cheaply. A failing
 * handler throws, so SQS redelivers the message (and finally moves it to the DLQ).
 */
@Injectable()
export class RecommendationEventHandlers implements OnModuleInit {
  private readonly logger = getLogger('RecommendationEventHandlers');

  constructor(
    @Inject(SqsConsumer) private readonly consumer: SqsConsumer,
    @Inject(RecommendationsService) private readonly service: RecommendationsService,
    @Inject(RecommendationRepository) private readonly repo: RecommendationRepository,
    @Inject(RECOMMENDATION_OPTIONS) private readonly options: RecommendationOptions,
  ) {}

  onModuleInit(): void {
    this.consumer
      .on<AnalyticsUpdatedData>(DetailTypes.AnalyticsUpdated, (e) => this.onAnalyticsUpdated(e))
      .on<ActivityScheduleChangedData>(DetailTypes.ActivityScheduleChanged, (e) => this.onActivityScheduleChanged(e))
      .on<ActivityCompletedData>(DetailTypes.ActivityCompleted, (e) => this.onActivityCompleted(e))
      .on<ActivityArchivedData>(DetailTypes.ActivityArchived, (e) => this.onActivityArchived(e));
  }

  async onAnalyticsUpdated(event: EventBridgeEnvelope<AnalyticsUpdatedData>): Promise<void> {
    const { data } = event.detail;
    if (!data.activityId) return; // summary-level update (e.g. a challenge changed): nothing to recompute
    const activityId = data.activityId;
    await this.once(
      event,
      async (tenantId, userId) => {
        await this.service.generateFor(tenantId, userId, activityId);
      },
      data.userId,
    );
  }

  async onActivityScheduleChanged(event: EventBridgeEnvelope<ActivityScheduleChangedData>): Promise<void> {
    const { data } = event.detail;
    await this.once(event, async (tenantId, userId) => {
      await this.service.expireStale(tenantId, userId, data.activityId, data.current);
    }, data.activity?.userId);
  }

  async onActivityCompleted(event: EventBridgeEnvelope<ActivityCompletedData>): Promise<void> {
    const { data } = event.detail;
    await this.once(event, async (tenantId, userId) => {
      await this.service.expireStale(tenantId, userId, data.activityId);
    }, data.activity?.userId);
  }

  async onActivityArchived(event: EventBridgeEnvelope<ActivityArchivedData>): Promise<void> {
    const { data } = event.detail;
    await this.once(event, async (tenantId, userId) => {
      await this.service.expireStale(tenantId, userId, data.activityId);
    }, data.activity?.userId);
  }

  /** Skips duplicates, runs the handler, then records the event id (so a failed run is retried). */
  private async once(
    event: EventBridgeEnvelope,
    work: (tenantId: string, userId: string) => Promise<void>,
    fallbackUserId?: string,
  ): Promise<void> {
    const { eventId, tenantId } = event.detail;
    const userId = event.detail.userId ?? fallbackUserId;
    if (!tenantId || !userId) {
      this.logger.event('event.ignored', { detailType: event['detail-type'], eventId, reason: 'missing tenantId/userId' }, 'warn');
      return;
    }
    if (await this.repo.isEventProcessed(this.options.producer, eventId)) {
      this.logger.debug(`Skipping duplicate event ${eventId}`);
      return;
    }
    await work(tenantId, userId);
    await this.repo.markEventProcessed(this.options.producer, eventId, Math.floor(Date.now() / 1000) + PROCESSED_EVENT_TTL_SECONDS);
  }
}
