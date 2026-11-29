import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';
import { buildProviderPayload, DetailTypes, EventSources, type PartnerEventReceivedData } from '@habitloop/contracts';
import { SecretCipher } from '../crypto/secret-cipher.js';
import { MAX_WEBHOOK_BODY_BYTES } from '../config.js';
import { computeSignature, signWebhook } from '../webhooks/signature.js';
import { WebhooksService, type WebhookRequest } from '../webhooks/webhooks.service.js';
import { FakeOutbox, FakeTenantDb } from './fakes.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const CONNECTION = '33333333-3333-4333-8333-333333333333';
const ACTIVITY = '44444444-4444-4444-8444-444444444444';
const SECRET = 'plaintext-webhook-secret';

const cipher = new SecretCipher(randomBytes(32));
const MAPPINGS = [{ metric: 'steps', activityId: ACTIVITY, threshold: 8000 }];

interface Scenario {
  route?: { tenant_id: string; provider: string } | undefined;
  status?: 'CONNECTED' | 'DISCONNECTED';
  /** rows returned by the INSERT ... ON CONFLICT DO NOTHING RETURNING */
  inserted?: Array<{ id: string }>;
  existing?: { id: string; status: string };
}

function setup(scenario: Scenario = {}) {
  const route = 'route' in scenario ? scenario.route : { tenant_id: TENANT, provider: 'fitpulse' };
  const db = new FakeTenantDb((sql) => {
    if (sql.includes('FROM webhook_routes')) return route ? [route] : [];
    if (sql.includes('FROM integration_connections')) {
      return [
        {
          id: CONNECTION,
          user_id: USER,
          provider: 'fitpulse',
          status: scenario.status ?? 'CONNECTED',
          webhook_secret_enc: cipher.encrypt(SECRET),
          mappings: MAPPINGS,
          timezone: 'Asia/Kolkata',
        },
      ];
    }
    if (sql.includes('INSERT INTO partner_events')) return scenario.inserted ?? [{ id: 'ignored' }];
    if (sql.includes('FROM partner_events')) return scenario.existing ? [scenario.existing] : [];
    return [[], 1]; // UPDATE
  });
  const outbox = new FakeOutbox();
  const service = new WebhooksService(db.asTenantDb(), outbox.asOutbox(), cipher);
  return { db, outbox, service };
}

function signedRequest(over: Partial<WebhookRequest> & { payload?: Record<string, unknown> } = {}): WebhookRequest {
  const payload = over.payload ?? buildProviderPayload('fitpulse', { metric: 'steps', value: 10432, occurredAt: new Date(), eventId: 'evt-100' });
  const rawBody = Buffer.from(JSON.stringify(payload));
  const { timestamp, signature } = signWebhook(SECRET, rawBody);
  return {
    provider: 'fitpulse',
    connectionId: CONNECTION,
    rawBody,
    body: payload,
    timestampHeader: timestamp,
    signatureHeader: signature,
    ...over,
  };
}

const wrote = (db: FakeTenantDb): number => db.statements('INSERT').length + db.statements('UPDATE').length;

test('accepts a correctly signed event: stores it RECEIVED, bumps the counters and stages PartnerEventReceived', async () => {
  const { service, db, outbox } = setup();
  const req = signedRequest();
  const { ack, duplicate } = await service.ingest(req);

  assert.equal(duplicate, false);
  assert.equal(ack.duplicate, false);
  assert.equal(ack.status, 'RECEIVED');

  // tenant is resolved from webhook_routes WITHOUT tenant context, everything else runs inside the tenant
  assert.equal(db.statements('SELECT tenant_id, provider FROM webhook_routes')[0]?.tenantId, undefined);
  assert.deepEqual(db.tenantsSeen, [TENANT]);

  const insert = db.statements('INSERT INTO partner_events')[0]!;
  assert.match(insert.sql, /ON CONFLICT \(connection_id, external_event_id\) DO NOTHING/);
  assert.equal(insert.params[0], ack.eventId, 'ack id is the stored raw event id');
  assert.deepEqual(insert.params.slice(1, 6), [TENANT, USER, CONNECTION, 'fitpulse', 'evt-100']);
  assert.equal(db.statements('UPDATE integration_connections').length, 1);

  assert.equal(outbox.events.length, 1);
  const event = outbox.events[0]!;
  assert.equal(event.source, EventSources.INTEGRATION);
  assert.equal(event.detailType, DetailTypes.PartnerEventReceived);
  assert.equal(event.detail.tenantId, TENANT);
  assert.equal(event.detail.userId, USER);
  assert.equal(event.detail.producer, 'integration-service');
  const data = event.detail.data as PartnerEventReceivedData;
  assert.equal(data.rawEventId, ack.eventId);
  assert.equal(data.connectionId, CONNECTION);
  assert.equal(data.provider, 'fitpulse');
  assert.equal(data.externalEventId, 'evt-100');
  assert.deepEqual(data.payload, req.body);
  assert.deepEqual(data.context, { userId: USER, timezone: 'Asia/Kolkata', mappings: MAPPINGS });
  assert.ok(!Number.isNaN(Date.parse(data.receivedAt)));
});

test('a replay (same connection + external event id) answers duplicate with the existing status and emits nothing', async () => {
  const { service, db, outbox } = setup({ inserted: [], existing: { id: 'existing-raw-id', status: 'NORMALIZED' } });
  const { ack, duplicate } = await service.ingest(signedRequest());
  assert.equal(duplicate, true);
  assert.deepEqual(ack, { eventId: 'existing-raw-id', status: 'NORMALIZED', duplicate: true });
  assert.equal(outbox.events.length, 0, 'no new PartnerEventReceived');
  assert.equal(db.statements('UPDATE').length, 0, 'counters are not bumped for replays');
});

test('bad signature -> 401 and nothing is written or emitted', async () => {
  const { service, db, outbox } = setup();
  const req = signedRequest({ signatureHeader: computeSignature('wrong-secret', Math.floor(Date.now() / 1000), 'x') });
  await assert.rejects(service.ingest(req), UnauthorizedException);
  assert.equal(wrote(db), 0);
  assert.equal(outbox.events.length, 0);
});

test('modified body -> 401', async () => {
  const { service, outbox } = setup();
  const req = signedRequest();
  const tampered = Buffer.from(req.rawBody!.toString().replace('10432', '99999'));
  await assert.rejects(service.ingest({ ...req, rawBody: tampered, body: JSON.parse(tampered.toString()) }), UnauthorizedException);
  assert.equal(outbox.events.length, 0);
});

test('missing signature headers -> 401', async () => {
  const { service } = setup();
  await assert.rejects(service.ingest(signedRequest({ signatureHeader: undefined })), UnauthorizedException);
  await assert.rejects(service.ingest(signedRequest({ timestampHeader: undefined })), UnauthorizedException);
});

test('stale and future timestamps -> 401 even with a valid HMAC for that timestamp', async () => {
  const { service, outbox } = setup();
  const payload = buildProviderPayload('fitpulse', { metric: 'steps', value: 1, occurredAt: new Date(), eventId: 'evt-old' });
  const rawBody = Buffer.from(JSON.stringify(payload));
  for (const offset of [-301, 301, -86_400]) {
    const ts = String(Math.floor(Date.now() / 1000) + offset);
    const req = signedRequest({ payload, rawBody, timestampHeader: ts, signatureHeader: computeSignature(SECRET, ts, rawBody) });
    await assert.rejects(service.ingest(req), UnauthorizedException, `offset ${offset}s`);
  }
  assert.equal(outbox.events.length, 0);
});

test('unknown connection and provider mismatch -> 404; unknown provider -> 404', async () => {
  await assert.rejects(setup({ route: undefined }).service.ingest(signedRequest()), NotFoundException);
  await assert.rejects(setup({ route: { tenant_id: TENANT, provider: 'zenmind' } }).service.ingest(signedRequest()), NotFoundException);
  const { service, db } = setup();
  await assert.rejects(service.ingest(signedRequest({ provider: 'garmin' })), NotFoundException);
  assert.equal(db.queries.length, 0, 'unknown providers are rejected before any query');
});

test('disconnected connection -> 409 (only after the signature checked out) and nothing is stored', async () => {
  const { service, db, outbox } = setup({ status: 'DISCONNECTED' });
  await assert.rejects(service.ingest(signedRequest()), ConflictException);
  await assert.rejects(service.ingest(signedRequest({ signatureHeader: 'sha256=00' })), UnauthorizedException, 'unauthenticated callers learn nothing about the state');
  assert.equal(wrote(db), 0);
  assert.equal(outbox.events.length, 0);
});

test('body larger than 64 KB -> 413 before any database access', async () => {
  const { service, db } = setup();
  const big = Buffer.alloc(MAX_WEBHOOK_BODY_BYTES + 1, 0x20);
  await assert.rejects(service.ingest(signedRequest({ rawBody: big })), PayloadTooLargeException);
  assert.equal(db.queries.length, 0);
  // exactly 64 KB is still accepted for processing (fails later on the signature, not on size)
  await assert.rejects(service.ingest(signedRequest({ rawBody: Buffer.alloc(MAX_WEBHOOK_BODY_BYTES, 0x20) })), UnauthorizedException);
});

test('missing raw body (non-JSON content type) -> 400', async () => {
  const { service } = setup();
  await assert.rejects(service.ingest(signedRequest({ rawBody: undefined })), BadRequestException);
});

test('a signed body that is not a JSON object (array / scalar) -> 400', async () => {
  const { service, outbox } = setup();
  for (const raw of ['[1,2,3]', '"just a string"', '42', 'null']) {
    const rawBody = Buffer.from(raw);
    const { timestamp, signature } = signWebhook(SECRET, rawBody);
    const req = signedRequest({ rawBody, body: JSON.parse(raw), timestampHeader: timestamp, signatureHeader: signature });
    await assert.rejects(service.ingest(req), BadRequestException, raw);
  }
  assert.equal(outbox.events.length, 0);
});

test('payload without a partner event id falls back to the body hash, so identical redeliveries dedupe', async () => {
  const { service, db } = setup();
  const payload = { kind: 'activity.summary', metric: 'steps', value: 5 };
  await service.ingest(signedRequest({ payload }));
  const externalEventId = db.statements('INSERT INTO partner_events')[0]!.params[5];
  assert.match(String(externalEventId), /^[0-9a-f]{64}$/);
});

test('the signing secret is never written to the log-visible parameters of any statement', async () => {
  const { service, db } = setup();
  await service.ingest(signedRequest());
  assert.ok(!JSON.stringify(db.queries.flatMap((q) => q.params).filter((p) => typeof p === 'string' && !p.startsWith('v1:'))).includes(SECRET));
});
