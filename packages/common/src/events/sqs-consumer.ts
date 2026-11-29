import { DeleteMessageCommand, ReceiveMessageCommand, SQSClient, type Message } from '@aws-sdk/client-sqs';
import type { EventBridgeEnvelope } from '@habitloop/contracts';
import { getLogger } from '../logging/logger.js';
import { requestContext } from '../logging/request-context.js';
import { errorMessage, sleep } from '../util/index.js';

export type EventHandler<T = any> = (event: EventBridgeEnvelope<T>) => Promise<void>;

export interface SqsConsumerOptions {
  consumerName: string;
  queueUrl?: string;
  region: string;
  endpoint?: string;
  waitTimeSeconds: number;
  maxMessages: number;
  enabled: boolean;
}

/**
 * Long-polls the service's SQS queue (an EventBridge rule target) and dispatches each EventBridge
 * envelope to the handler registered for its `detail-type`.
 *
 * Retry semantics: a message is deleted only after its handler succeeds. On failure it becomes visible
 * again after the queue's visibility timeout and, after `maxReceiveCount` attempts, the SQS redrive
 * policy moves it to the dead-letter queue. Handlers must therefore be idempotent.
 */
export class SqsConsumer {
  private readonly client: SQSClient;
  private readonly handlers = new Map<string, EventHandler>();
  private readonly logger = getLogger('SqsConsumer');
  private running = false;
  private loop?: Promise<void>;
  private abort = new AbortController();

  constructor(private readonly options: SqsConsumerOptions) {
    this.client = new SQSClient({ region: options.region, ...(options.endpoint ? { endpoint: options.endpoint } : {}) });
  }

  on<T = any>(detailType: string, handler: EventHandler<T>): this {
    this.handlers.set(detailType, handler as EventHandler);
    return this;
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    if (!this.options.enabled || !this.options.queueUrl) {
      this.logger.warning('SQS consumer disabled (no SQS_QUEUE_URL configured)');
      return;
    }
    this.running = true;
    this.abort = new AbortController();
    this.logger.info(`Consuming ${this.options.queueUrl} for [${[...this.handlers.keys()].join(', ')}]`);
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    this.abort.abort();
    await this.loop?.catch(() => undefined);
    this.logger.info('SQS consumer stopped');
  }

  private async run(): Promise<void> {
    let backoff = 1000;
    while (this.running) {
      try {
        const res = await this.client.send(
          new ReceiveMessageCommand({
            QueueUrl: this.options.queueUrl,
            MaxNumberOfMessages: this.options.maxMessages,
            WaitTimeSeconds: this.options.waitTimeSeconds,
            MessageSystemAttributeNames: ['ApproximateReceiveCount'],
          }),
          { abortSignal: this.abort.signal },
        );
        backoff = 1000;
        for (const message of res.Messages ?? []) {
          if (!this.running) break;
          await this.handle(message);
        }
      } catch (err) {
        if (!this.running) break;
        this.logger.failure('SQS receive failed', err, { backoffMs: backoff });
        await sleep(backoff, this.abort.signal);
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
  }

  private async handle(message: Message): Promise<void> {
    let envelope: EventBridgeEnvelope;
    try {
      envelope = JSON.parse(message.Body ?? '') as EventBridgeEnvelope;
      if (!envelope || typeof envelope !== 'object' || !envelope['detail-type'] || !envelope.detail) throw new Error('not an EventBridge envelope');
    } catch (err) {
      this.logger.event('event.poison_message', { messageId: message.MessageId, reason: errorMessage(err) }, 'error');
      await this.delete(message);
      return;
    }
    const detailType = envelope['detail-type'];
    const handler = this.handlers.get(detailType);
    if (!handler) {
      this.logger.debug(`No handler for ${detailType} - acknowledging`);
      await this.delete(message);
      return;
    }
    const started = Date.now();
    const receiveCount = Number(message.Attributes?.ApproximateReceiveCount ?? 1);
    const ctx = {
      requestId: envelope.detail.correlationId ?? envelope.id,
      tenantId: envelope.detail.tenantId,
      userId: envelope.detail.userId,
    };
    await requestContext.run(ctx, async () => {
      try {
        await handler(envelope);
        await this.delete(message);
        this.logger.event('event.processed', {
          consumer: this.options.consumerName,
          detailType,
          eventId: envelope.detail.eventId,
          durationMs: Date.now() - started,
          receiveCount,
        });
      } catch (err) {
        this.logger.event(
          'event.processing_failed',
          {
            consumer: this.options.consumerName,
            detailType,
            eventId: envelope.detail.eventId,
            receiveCount,
            error: errorMessage(err),
            stack: err instanceof Error ? err.stack : undefined,
          },
          'error',
        );
        // leave the message on the queue -> retried after visibility timeout, then DLQ
      }
    });
  }

  private async delete(message: Message): Promise<void> {
    if (!message.ReceiptHandle) return;
    await this.client.send(new DeleteMessageCommand({ QueueUrl: this.options.queueUrl, ReceiptHandle: message.ReceiptHandle }));
  }
}
