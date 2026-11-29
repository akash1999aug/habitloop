import { EventBridgeClient, PutEventsCommand, type PutEventsRequestEntry } from '@aws-sdk/client-eventbridge';
import { stripUndefined, type DomainEvent } from '@habitloop/contracts';
import { getLogger } from '../logging/logger.js';
import { chunk, sleep } from '../util/index.js';

export interface EventPublisherOptions {
  busName: string;
  region: string;
  endpoint?: string;
  enabled: boolean;
}

/**
 * Publishes domain events to the Amazon EventBridge custom bus (or the local emulator).
 * PutEvents accepts up to 10 entries; partially failed entries are retried with backoff.
 */
export class EventPublisher {
  private readonly client: EventBridgeClient;
  private readonly logger = getLogger('EventPublisher');

  constructor(private readonly options: EventPublisherOptions) {
    this.client = new EventBridgeClient({
      region: options.region,
      ...(options.endpoint ? { endpoint: options.endpoint } : {}),
      maxAttempts: 3,
    });
  }

  async publish(events: DomainEvent[]): Promise<void> {
    if (events.length === 0) return;
    if (!this.options.enabled) {
      for (const e of events) this.logger.debug(`events disabled - skipping ${e.detailType} ${e.detail.eventId}`);
      return;
    }
    for (const batch of chunk(events, 10)) {
      let pending = batch;
      for (let attempt = 1; pending.length > 0; attempt++) {
        const entries: PutEventsRequestEntry[] = pending.map((e) => ({
          EventBusName: this.options.busName,
          Source: e.source,
          DetailType: e.detailType,
          Detail: JSON.stringify(stripUndefined(e.detail)),
          Time: new Date(e.detail.occurredAt),
        }));
        const res = await this.client.send(new PutEventsCommand({ Entries: entries }));
        const failed: DomainEvent[] = [];
        (res.Entries ?? []).forEach((entry, i) => {
          if (entry.ErrorCode) failed.push(pending[i]);
        });
        for (const e of pending) {
          if (!failed.includes(e)) {
            this.logger.event('event.published', {
              eventId: e.detail.eventId,
              detailType: e.detailType,
              source: e.source,
              tenantId: e.detail.tenantId,
            });
          }
        }
        if (failed.length === 0) break;
        if (attempt >= 3) {
          throw new Error(`EventBridge rejected ${failed.length} event(s): ${failed.map((f) => f.detailType).join(', ')}`);
        }
        pending = failed;
        await sleep(100 * 2 ** attempt);
      }
    }
  }
}
