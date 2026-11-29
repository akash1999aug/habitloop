import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from '../config.js';
import { Deliverer, HttpLambdaInvoker, LambdaInvocationError, type LambdaInvoker, type QueueSender } from '../delivery.js';
import type { EventBridgeEnvelope } from '../envelope.js';

const envelope: EventBridgeEnvelope = {
  version: '0',
  id: 'e-1',
  'detail-type': 'PartnerEventReceived',
  source: 'habitloop.integration',
  account: '000000000000',
  time: '2026-11-27T12:00:00Z',
  region: 'us-east-1',
  resources: [],
  detail: { eventId: 'evt-1' },
};

const sqsTarget = { id: 'activity-service-queue', type: 'sqs', queue: 'activity-service-queue' } as const;
const lambdaTarget = { id: 'partner-event-processor', type: 'lambda', function: 'partner-event-processor' } as const;
const LAMBDA_URL = 'http://lambda:8080/2015-03-31/functions/function/invocations';

function setup(options: { env?: Record<string, string>; sendFailures?: number; invoke?: LambdaInvoker['invoke'] } = {}) {
  const sent: { queue: string; body: string }[] = [];
  const sleeps: number[] = [];
  let sendCalls = 0;
  const queues: QueueSender = {
    send: async (queue, body) => {
      sendCalls++;
      if (sendCalls <= (options.sendFailures ?? 0)) throw new Error(`queue unavailable (${sendCalls})`);
      sent.push({ queue, body });
    },
  };
  const invocations: unknown[] = [];
  const lambdas: LambdaInvoker = {
    invoke:
      options.invoke ??
      (async (_url, payload) => {
        invocations.push(payload);
      }),
  };
  const config = loadConfig({ LAMBDA_PARTNER_EVENT_PROCESSOR_URL: LAMBDA_URL, ...options.env });
  const deliverer = new Deliverer({
    config,
    queues,
    lambdas,
    retry: { attempts: 3, baseDelayMs: 10, sleep: async (ms) => void sleeps.push(ms) },
    now: () => new Date('2026-11-27T12:00:00Z'),
  });
  return { deliverer, sent, sleeps, invocations };
}

describe('SQS delivery', () => {
  it('sends the full envelope as the message body', async () => {
    const { deliverer, sent } = setup();
    const outcome = await deliverer.deliver(sqsTarget, envelope);
    assert.deepEqual(outcome, { ok: true, attempts: 1 });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].queue, 'activity-service-queue');
    assert.deepEqual(JSON.parse(sent[0].body), envelope);
  });

  it('retries with exponential backoff and succeeds on the third attempt', async () => {
    const { deliverer, sent, sleeps } = setup({ sendFailures: 2 });
    const outcome = await deliverer.deliver(sqsTarget, envelope);
    assert.deepEqual(outcome, { ok: true, attempts: 3 });
    assert.deepEqual(sleeps, [10, 20]);
    assert.equal(sent.length, 1);
  });

  it('reports failure after three attempts', async () => {
    const { deliverer, sent } = setup({ sendFailures: 99 });
    const outcome = await deliverer.deliver(sqsTarget, envelope);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.attempts, 3);
    assert.match(outcome.error ?? '', /queue unavailable \(3\)/);
    assert.equal(sent.length, 0);
  });
});

describe('Lambda delivery', () => {
  it('invokes the configured URL with the envelope', async () => {
    const urls: string[] = [];
    const { deliverer, invocations, sent } = setup({
      invoke: async (url) => {
        urls.push(url);
      },
    });
    const outcome = await deliverer.deliver(lambdaTarget, envelope);
    assert.deepEqual(outcome, { ok: true, attempts: 1 });
    assert.deepEqual(urls, [LAMBDA_URL]);
    assert.equal(invocations.length, 0);
    assert.equal(sent.length, 0);
  });

  it('retries failed invocations, then writes a RetriesExhausted record to the function DLQ', async () => {
    let calls = 0;
    const { deliverer, sent, sleeps } = setup({
      invoke: async () => {
        calls++;
        throw new LambdaInvocationError('publish failed', 'Error');
      },
    });

    const outcome = await deliverer.deliver(lambdaTarget, envelope);

    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [10, 20]);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.attempts, 3);
    assert.match(outcome.error ?? '', /publish failed; moved to partner-event-processor-dlq/);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].queue, 'partner-event-processor-dlq');
    const record = JSON.parse(sent[0].body);
    assert.equal(record.requestContext.condition, 'RetriesExhausted');
    assert.equal(record.requestContext.approximateInvokeCount, 3);
    assert.equal(record.requestContext.functionName, 'partner-event-processor');
    assert.deepEqual(record.requestPayload, envelope);
    assert.deepEqual(record.responsePayload, { errorType: 'Error', errorMessage: 'publish failed' });
  });

  it('uses the DLQ configured through LAMBDA_DLQ_<FUNCTION>', async () => {
    const { deliverer, sent } = setup({
      env: { LAMBDA_DLQ_PARTNER_EVENT_PROCESSOR: 'custom-dlq' },
      invoke: async () => {
        throw new Error('boom');
      },
    });
    await deliverer.deliver(lambdaTarget, envelope);
    assert.equal(sent[0].queue, 'custom-dlq');
  });

  it('dead-letters when no endpoint is configured', async () => {
    const { deliverer, sent } = setup({ env: { LAMBDA_PARTNER_EVENT_PROCESSOR_URL: '' } });
    const outcome = await deliverer.deliver(lambdaTarget, envelope);
    assert.equal(outcome.ok, false);
    assert.match(outcome.error ?? '', /set LAMBDA_PARTNER_EVENT_PROCESSOR_URL/);
    assert.equal(sent[0].queue, 'partner-event-processor-dlq');
  });

  it('reports a failed dead-letter write', async () => {
    const { deliverer } = setup({
      sendFailures: 99,
      invoke: async () => {
        throw new Error('boom');
      },
    });
    const outcome = await deliverer.deliver(lambdaTarget, envelope);
    assert.equal(outcome.ok, false);
    assert.match(outcome.error ?? '', /boom; writing to partner-event-processor-dlq failed: queue unavailable/);
  });
});

describe('HttpLambdaInvoker', () => {
  const invokerFor = (response: Response) => new HttpLambdaInvoker(1000, async () => response);

  it('accepts a 2xx response with a normal payload', async () => {
    await assert.doesNotReject(invokerFor(Response.json({ status: 'normalized' })).invoke(LAMBDA_URL, envelope));
    await assert.doesNotReject(invokerFor(new Response('null', { status: 200 })).invoke(LAMBDA_URL, envelope));
    await assert.doesNotReject(invokerFor(new Response('', { status: 202 })).invoke(LAMBDA_URL, envelope));
  });

  it('treats a 200 response carrying errorType / errorMessage as a failed invocation', async () => {
    const invoker = invokerFor(Response.json({ errorType: 'Error', errorMessage: 'bus unavailable' }));
    await assert.rejects(invoker.invoke(LAMBDA_URL, envelope), (err: unknown) => {
      assert.ok(err instanceof LambdaInvocationError);
      assert.equal(err.message, 'bus unavailable');
      assert.equal(err.errorType, 'Error');
      return true;
    });
  });

  it('treats non-2xx responses as failures', async () => {
    await assert.rejects(invokerFor(new Response('Bad Gateway', { status: 502 })).invoke(LAMBDA_URL, envelope), /HTTP 502: Bad Gateway/);
  });

  it('posts the envelope as JSON', async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    const invoker = new HttpLambdaInvoker(1000, async (url, init) => {
      seen = { url: String(url), init };
      return Response.json({});
    });
    await invoker.invoke(LAMBDA_URL, envelope);
    assert.equal(seen?.url, LAMBDA_URL);
    assert.equal(seen?.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(seen?.init?.body)), envelope);
  });

  it('never overlaps invocations of the same function (the RIE serves one at a time)', async () => {
    const active = new Map<string, number>();
    const peak = new Map<string, number>();
    const order: number[] = [];
    const invoker = new HttpLambdaInvoker(1000, async (url, init) => {
      const key = String(url);
      active.set(key, (active.get(key) ?? 0) + 1);
      peak.set(key, Math.max(peak.get(key) ?? 0, active.get(key) ?? 0));
      await new Promise((r) => setTimeout(r, 5));
      active.set(key, (active.get(key) ?? 1) - 1);
      const n = (JSON.parse(String(init?.body)) as { n: number }).n;
      order.push(n);
      return n === 2 ? new Response('Bad Gateway', { status: 502 }) : Response.json({ status: 'ok' });
    });
    const OTHER_URL = 'http://other-lambda:8080/2015-03-31/functions/function/invocations';
    const results = await Promise.allSettled([
      ...[0, 1, 2, 3, 4].map((n) => invoker.invoke(LAMBDA_URL, { n })),
      invoker.invoke(OTHER_URL, { n: 99 }),
    ]);
    assert.equal(peak.get(LAMBDA_URL), 1, 'one invocation at a time per function');
    assert.deepEqual(order.filter((n) => n !== 99), [0, 1, 2, 3, 4], 'FIFO per function');
    // a failed invocation rejects only its own caller and does not block the queue
    assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
    // different functions are independent: the other URL did not wait for the whole queue
    assert.ok(order.indexOf(99) < 4, `other function ran concurrently (order ${order.join(',')})`);
  });
});

describe('loadConfig', () => {
  it('applies the documented defaults', () => {
    const config = loadConfig({});
    assert.equal(config.port, 4010);
    assert.equal(config.sqsEndpoint, 'http://localhost:9324');
    assert.equal(config.accountId, '000000000000');
    assert.equal(config.region, 'us-east-1');
    assert.equal(config.busName, undefined);
    assert.match(config.rulesFile.replaceAll('\\', '/'), /infra\/events\/rules\.json$/);
    assert.deepEqual(config.lambdaEndpoint('partner-event-processor'), {
      url: undefined,
      dlqQueue: 'partner-event-processor-dlq',
      urlVariable: 'LAMBDA_PARTNER_EVENT_PROCESSOR_URL',
    });
  });

  it('reads overrides and strips a trailing slash from the SQS endpoint', () => {
    const config = loadConfig({ PORT: '5000', SQS_ENDPOINT: 'http://elasticmq:9324/', RULES_FILE: '/config/rules.json', EVENT_BUS_NAME: 'bus' });
    assert.equal(config.port, 5000);
    assert.equal(config.sqsEndpoint, 'http://elasticmq:9324');
    assert.equal(config.rulesFile, '/config/rules.json');
    assert.equal(config.busName, 'bus');
    assert.throws(() => loadConfig({ PORT: 'abc' }), /Invalid PORT/);
  });
});
