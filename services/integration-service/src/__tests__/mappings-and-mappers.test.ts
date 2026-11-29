import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException } from '@nestjs/common';
import { ConnectionStatus, PartnerEventStatus } from '@habitloop/contracts';
import { normalizeMappings } from '../connections/mappings.js';
import { newExternalAccountId } from '../connections/connections.service.js';
import type { ConnectionEntity } from '../entities/connection.entity.js';
import type { PartnerEventEntity } from '../entities/partner-event.entity.js';
import { toConnectionDto, toPartnerEventDto, webhookPathFor } from '../mappers.js';

const ACTIVITY = '4f6c2c52-1d0e-4a47-8b0c-0b1f4d8c9a11';
const ACTIVITY_2 = '9a1c2c52-1d0e-4a47-8b0c-0b1f4d8c9a22';

test('normalizeMappings accepts valid mappings and drops undefined thresholds', () => {
  const out = normalizeMappings('fitpulse', [
    { metric: 'steps', activityId: ACTIVITY, threshold: undefined },
    { metric: 'sleep_hours', activityId: ACTIVITY_2, threshold: 7.5 },
  ]);
  assert.deepEqual(out, [
    { metric: 'steps', activityId: ACTIVITY },
    { metric: 'sleep_hours', activityId: ACTIVITY_2, threshold: 7.5 },
  ]);
  assert.ok(!('threshold' in out[0]!), 'no threshold key at all (jsonb/event payload stay clean)');
});

test('normalizeMappings rejects an unknown provider, a metric of another provider and duplicates', () => {
  assert.throws(() => normalizeMappings('nope', [{ metric: 'steps', activityId: ACTIVITY }]), BadRequestException);
  assert.throws(() => normalizeMappings('zenmind', [{ metric: 'steps', activityId: ACTIVITY }]), /no metric 'steps'/);
  assert.throws(
    () =>
      normalizeMappings('fitpulse', [
        { metric: 'steps', activityId: ACTIVITY },
        { metric: 'steps', activityId: ACTIVITY_2 },
      ]),
    /more than once/,
  );
});

test('external account id is <provider>-<8 lowercase alphanumerics>', () => {
  const ids = new Set(Array.from({ length: 50 }, () => newExternalAccountId('stridesync')));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^stridesync-[a-z0-9]{8}$/);
});

function connection(over: Partial<ConnectionEntity> = {}): ConnectionEntity {
  return {
    id: '5f0c1d9e-6c0a-4c4e-9a0b-0f6b9f3b2a11',
    tenantId: 't',
    userId: 'u',
    provider: 'fitpulse',
    status: ConnectionStatus.CONNECTED,
    externalAccountId: 'fitpulse-abc12345',
    webhookSecretEnc: 'v1:SECRET-CIPHERTEXT',
    mappings: [{ metric: 'steps', activityId: ACTIVITY }],
    timezone: 'Asia/Kolkata',
    lastEventAt: null,
    eventCount: 0,
    createdAt: new Date('2026-11-29T07:00:00Z'),
    updatedAt: new Date('2026-11-29T07:00:00Z'),
    disconnectedAt: null,
    ...over,
  };
}

test('toConnectionDto never exposes the stored secret and only echoes webhookSecret when given', () => {
  const plain = toConnectionDto(connection(), '');
  assert.equal(plain.webhookSecret, undefined);
  assert.ok(!JSON.stringify(plain).includes('SECRET-CIPHERTEXT'));
  assert.equal(plain.providerName, 'FitPulse Band');
  assert.equal(plain.webhookPath, '/api/integrations/webhooks/fitpulse/5f0c1d9e-6c0a-4c4e-9a0b-0f6b9f3b2a11');
  assert.equal(plain.createdAt, '2026-11-29T07:00:00.000Z');
  assert.equal(plain.lastEventAt, null);

  const once = toConnectionDto(connection({ lastEventAt: new Date('2026-11-29T08:00:00Z'), eventCount: 3 }), 'https://hl.example.com', 'plaintext-secret');
  assert.equal(once.webhookSecret, 'plaintext-secret');
  assert.equal(once.webhookPath, 'https://hl.example.com/api/integrations/webhooks/fitpulse/5f0c1d9e-6c0a-4c4e-9a0b-0f6b9f3b2a11');
  assert.equal(once.lastEventAt, '2026-11-29T08:00:00.000Z');
  assert.equal(once.eventCount, 3);
});

test('toConnectionDto falls back to the provider id for unknown providers', () => {
  assert.equal(toConnectionDto(connection({ provider: 'legacy' }), '').providerName, 'legacy');
  assert.equal(webhookPathFor('', 'legacy', 'x'), '/api/integrations/webhooks/legacy/x');
});

test('toPartnerEventDto maps dates and omits the raw payload', () => {
  const dto = toPartnerEventDto({
    id: 'e1',
    tenantId: 't',
    userId: 'u',
    connectionId: 'c1',
    provider: 'fitpulse',
    externalEventId: 'ext',
    payload: { secretish: 'raw device data' },
    status: PartnerEventStatus.NORMALIZED,
    reasons: null,
    summary: 'steps 10 (not mapped)',
    receivedAt: new Date('2026-11-29T07:00:00Z'),
    processedAt: new Date('2026-11-29T07:00:01Z'),
  } satisfies PartnerEventEntity);
  assert.deepEqual(dto, {
    id: 'e1',
    connectionId: 'c1',
    provider: 'fitpulse',
    externalEventId: 'ext',
    status: 'NORMALIZED',
    reasons: null,
    summary: 'steps 10 (not mapped)',
    receivedAt: '2026-11-29T07:00:00.000Z',
    processedAt: '2026-11-29T07:00:01.000Z',
  });
});
