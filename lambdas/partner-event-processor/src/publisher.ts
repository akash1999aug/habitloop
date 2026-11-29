import { PutEventsCommand, type PutEventsCommandOutput } from '@aws-sdk/client-eventbridge';
import { stripUndefined, type DomainEvent } from '@habitloop/contracts';

/** Destination for the events this Lambda produces. */
export interface EventPublisher {
  /** Resolves when the event is accepted by the bus; rejects otherwise. */
  publish(event: DomainEvent): Promise<void>;
}

/** The slice of `EventBridgeClient` the publisher needs (lets tests inject a fake). */
export interface PutEventsClient {
  send(command: PutEventsCommand): Promise<PutEventsCommandOutput>;
}

/** Publishes to an EventBridge custom bus (real AWS, or the local emulator via an endpoint override). */
export class EventBridgePublisher implements EventPublisher {
  constructor(
    private readonly client: PutEventsClient,
    private readonly busName: string,
  ) {}

  async publish(event: DomainEvent): Promise<void> {
    const output = await this.client.send(
      new PutEventsCommand({
        Entries: [
          {
            EventBusName: this.busName,
            Source: event.source,
            DetailType: event.detailType,
            Detail: JSON.stringify(stripUndefined(event.detail)),
            Time: new Date(event.detail.occurredAt),
          },
        ],
      }),
    );
    if ((output.FailedEntryCount ?? 0) > 0) {
      const failure = output.Entries?.find((entry) => entry.ErrorCode);
      throw new Error(
        `EventBridge rejected ${event.detailType} ${event.detail.eventId}: ${failure?.ErrorCode ?? 'unknown error'} ${failure?.ErrorMessage ?? ''}`.trim(),
      );
    }
  }
}
