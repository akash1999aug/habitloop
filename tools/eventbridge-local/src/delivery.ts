import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import type { Config } from './config.js';
import type { EventBridgeEnvelope } from './envelope.js';
import type { LocalRuleTarget } from './rules.js';
import { errorMessage, isRecord, sleep } from './util.js';

/** Sends a message body to a named SQS queue. */
export interface QueueSender {
  send(queue: string, body: string): Promise<void>;
}

/** Invokes a Lambda function with a JSON payload; rejects when the invocation fails. */
export interface LambdaInvoker {
  invoke(url: string, payload: unknown): Promise<void>;
}

export interface RetryPolicy {
  /** Total tries, including the first one. */
  attempts: number;
  /** Delay before the second try; doubles for every further try. */
  baseDelayMs: number;
  sleep: (ms: number) => Promise<void>;
}

export const DEFAULT_RETRY: RetryPolicy = { attempts: 3, baseDelayMs: 200, sleep };

export interface DeliveryOutcome {
  ok: boolean;
  attempts: number;
  error?: string;
}

/** A Lambda invocation that returned an unhandled function error (or a non-2xx status). */
export class LambdaInvocationError extends Error {
  constructor(
    message: string,
    readonly errorType?: string,
  ) {
    super(message);
    this.name = 'LambdaInvocationError';
  }
}

/** SQS client for ElasticMQ (or any SQS endpoint); queue URLs are `<endpoint>/<account>/<queue>`. */
export class SqsQueueSender implements QueueSender {
  private readonly client: SQSClient;

  constructor(
    private readonly endpoint: string,
    private readonly accountId: string,
    region: string,
  ) {
    // ElasticMQ ignores credentials but the SDK insists on having some. Retries are handled by the Deliverer.
    this.client = new SQSClient({
      region,
      endpoint,
      credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
      maxAttempts: 1,
    });
  }

  async send(queue: string, body: string): Promise<void> {
    await this.client.send(new SendMessageCommand({ QueueUrl: `${this.endpoint}/${this.accountId}/${queue}`, MessageBody: body }));
  }
}

/**
 * Invokes a function through the Lambda Runtime Interface Emulator's HTTP endpoint.
 *
 * The RIE serves ONE invocation at a time: overlapping requests make it panic ("AlreadyReserved") and the
 * container restarts, so every retry fails and events end up in the DLQ. Invocations are therefore queued per
 * function URL. (Real Lambda scales out instead; the order of invocations is not part of the contract.)
 */
export class HttpLambdaInvoker implements LambdaInvoker {
  /** Last queued invocation per function URL (settled = the function is idle). */
  private readonly tails = new Map<string, Promise<void>>();

  constructor(
    private readonly timeoutMs = 60_000,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  invoke(url: string, payload: unknown): Promise<void> {
    const run = (this.tails.get(url) ?? Promise.resolve()).then(() => this.invokeOnce(url, payload));
    const tail = run.catch(() => undefined);
    this.tails.set(url, tail);
    void tail.then(() => {
      if (this.tails.get(url) === tail) this.tails.delete(url);
    });
    return run;
  }

  private async invokeOnce(url: string, payload: unknown): Promise<void> {
    const response = await this.fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await response.text();
    // The RIE answers 200 with {errorType, errorMessage} when the function threw.
    const functionError = parseFunctionError(text);
    if (functionError) throw new LambdaInvocationError(functionError.errorMessage, functionError.errorType);
    if (!response.ok) throw new LambdaInvocationError(`HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
}

function parseFunctionError(body: string): { errorType?: string; errorMessage: string } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const errorType = typeof parsed.errorType === 'string' ? parsed.errorType : undefined;
  const message = typeof parsed.errorMessage === 'string' ? parsed.errorMessage : undefined;
  if (errorType === undefined && message === undefined) return undefined;
  return { ...(errorType ? { errorType } : {}), errorMessage: message ?? errorType ?? 'unknown function error' };
}

export interface DelivererDeps {
  config: Pick<Config, 'lambdaEndpoint'>;
  queues: QueueSender;
  lambdas: LambdaInvoker;
  retry?: RetryPolicy;
  now?: () => Date;
}

/** Delivers an envelope to one rule target, retrying like EventBridge / async Lambda invocation do. */
export class Deliverer {
  private readonly retry: RetryPolicy;
  private readonly now: () => Date;

  constructor(private readonly deps: DelivererDeps) {
    this.retry = deps.retry ?? DEFAULT_RETRY;
    this.now = deps.now ?? (() => new Date());
  }

  /** Never rejects: failures are reported in the outcome. */
  deliver(target: LocalRuleTarget, envelope: EventBridgeEnvelope): Promise<DeliveryOutcome> {
    switch (target.type) {
      case 'sqs':
        return this.toQueue(target.queue, envelope);
      case 'lambda':
        return this.toLambda(target.function, envelope);
    }
  }

  private async toQueue(queue: string, envelope: EventBridgeEnvelope): Promise<DeliveryOutcome> {
    const outcome = await this.withRetries(() => this.deps.queues.send(queue, JSON.stringify(envelope)));
    return toDeliveryOutcome(outcome);
  }

  /** Async-invocation semantics: retry, then hand the failed invocation to the function's dead-letter queue. */
  private async toLambda(functionName: string, envelope: EventBridgeEnvelope): Promise<DeliveryOutcome> {
    const { url, dlqQueue, urlVariable } = this.deps.config.lambdaEndpoint(functionName);
    const outcome = await this.withRetries(async () => {
      if (!url) throw new Error(`no endpoint configured for Lambda function '${functionName}' (set ${urlVariable})`);
      await this.deps.lambdas.invoke(url, envelope);
    });
    if (outcome.ok) return toDeliveryOutcome(outcome);

    const record = {
      version: '1.0',
      timestamp: this.now().toISOString(),
      requestContext: { condition: 'RetriesExhausted', approximateInvokeCount: outcome.attempts, functionName },
      requestPayload: envelope,
      responsePayload: {
        ...(outcome.lastError instanceof LambdaInvocationError && outcome.lastError.errorType
          ? { errorType: outcome.lastError.errorType }
          : {}),
        errorMessage: errorMessage(outcome.lastError),
      },
    };
    try {
      await this.deps.queues.send(dlqQueue, JSON.stringify(record));
    } catch (err) {
      return {
        ok: false,
        attempts: outcome.attempts,
        error: `${errorMessage(outcome.lastError)}; writing to ${dlqQueue} failed: ${errorMessage(err)}`,
      };
    }
    return { ok: false, attempts: outcome.attempts, error: `${errorMessage(outcome.lastError)}; moved to ${dlqQueue}` };
  }

  private async withRetries(operation: () => Promise<void>): Promise<RetryOutcome> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.retry.attempts; attempt++) {
      try {
        await operation();
        return { ok: true, attempts: attempt };
      } catch (err) {
        lastError = err;
        if (attempt < this.retry.attempts) await this.retry.sleep(this.retry.baseDelayMs * 2 ** (attempt - 1));
      }
    }
    return { ok: false, attempts: this.retry.attempts, lastError };
  }
}

type RetryOutcome = { ok: true; attempts: number } | { ok: false; attempts: number; lastError: unknown };

function toDeliveryOutcome(outcome: RetryOutcome): DeliveryOutcome {
  return outcome.ok
    ? { ok: true, attempts: outcome.attempts }
    : { ok: false, attempts: outcome.attempts, error: errorMessage(outcome.lastError) };
}
