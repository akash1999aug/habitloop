import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { WEBHOOK_TOLERANCE_SECONDS } from '@habitloop/contracts';
import { computeSignature, signWebhook, verifyWebhookSignature } from '../webhooks/signature.js';

const SECRET = 'whsec_test_secret';
const BODY = JSON.stringify({ id: 'evt-1', metric: 'steps', value: 10432 });
const NOW = 1_795_937_400;

function sign(timestamp: number, body: string = BODY, secret: string = SECRET): string {
  return computeSignature(secret, timestamp, body);
}

test('signature format is sha256=<hex HMAC-SHA256(secret, "<timestamp>.<rawBody>")>', () => {
  const expected = 'sha256=' + createHmac('sha256', SECRET).update(`${NOW}.${BODY}`).digest('hex');
  assert.equal(computeSignature(SECRET, NOW, BODY), expected);
  assert.equal(computeSignature(SECRET, NOW, Buffer.from(BODY)), expected, 'Buffer and string bodies sign identically');
});

test('signWebhook uses the current unix second and verifies', () => {
  const now = new Date(NOW * 1000 + 250);
  const { timestamp, signature } = signWebhook(SECRET, BODY, now);
  assert.equal(timestamp, String(NOW));
  assert.deepEqual(verifyWebhookSignature({ secret: SECRET, rawBody: BODY, timestampHeader: timestamp, signatureHeader: signature, nowSeconds: NOW }), { ok: true });
});

test('valid signature is accepted', () => {
  const res = verifyWebhookSignature({ secret: SECRET, rawBody: Buffer.from(BODY), timestampHeader: String(NOW), signatureHeader: sign(NOW), nowSeconds: NOW });
  assert.deepEqual(res, { ok: true });
});

test('wrong secret is rejected', () => {
  const res = verifyWebhookSignature({ secret: SECRET, rawBody: BODY, timestampHeader: String(NOW), signatureHeader: sign(NOW, BODY, 'other-secret'), nowSeconds: NOW });
  assert.deepEqual(res, { ok: false, reason: 'bad_signature' });
});

test('modified body is rejected (even by a single byte)', () => {
  const res = verifyWebhookSignature({
    secret: SECRET,
    rawBody: BODY.replace('10432', '10433'),
    timestampHeader: String(NOW),
    signatureHeader: sign(NOW),
    nowSeconds: NOW,
  });
  assert.deepEqual(res, { ok: false, reason: 'bad_signature' });
});

test('signature is bound to the timestamp header', () => {
  const res = verifyWebhookSignature({ secret: SECRET, rawBody: BODY, timestampHeader: String(NOW + 1), signatureHeader: sign(NOW), nowSeconds: NOW });
  assert.deepEqual(res, { ok: false, reason: 'bad_signature' });
});

test('timestamp tolerance is enforced in both directions and is inclusive', () => {
  const check = (ts: number) =>
    verifyWebhookSignature({ secret: SECRET, rawBody: BODY, timestampHeader: String(ts), signatureHeader: sign(ts), nowSeconds: NOW });
  assert.equal(WEBHOOK_TOLERANCE_SECONDS, 300);
  assert.deepEqual(check(NOW - WEBHOOK_TOLERANCE_SECONDS), { ok: true });
  assert.deepEqual(check(NOW + WEBHOOK_TOLERANCE_SECONDS), { ok: true });
  assert.deepEqual(check(NOW - WEBHOOK_TOLERANCE_SECONDS - 1), { ok: false, reason: 'stale_timestamp' });
  assert.deepEqual(check(NOW + WEBHOOK_TOLERANCE_SECONDS + 1), { ok: false, reason: 'stale_timestamp' });
});

test('missing headers are rejected', () => {
  const base = { secret: SECRET, rawBody: BODY, nowSeconds: NOW };
  assert.deepEqual(verifyWebhookSignature({ ...base, timestampHeader: undefined, signatureHeader: sign(NOW) }), { ok: false, reason: 'missing_headers' });
  assert.deepEqual(verifyWebhookSignature({ ...base, timestampHeader: String(NOW), signatureHeader: undefined }), { ok: false, reason: 'missing_headers' });
  assert.deepEqual(verifyWebhookSignature({ ...base, timestampHeader: '', signatureHeader: '' }), { ok: false, reason: 'missing_headers' });
});

test('non-numeric timestamps are rejected before any HMAC work', () => {
  for (const ts of ['abc', '12.5', '-5', '1e9', '0x10', '99999999999999']) {
    const res = verifyWebhookSignature({ secret: SECRET, rawBody: BODY, timestampHeader: ts, signatureHeader: sign(NOW), nowSeconds: NOW });
    assert.deepEqual(res, { ok: false, reason: 'invalid_timestamp' }, `timestamp '${ts}'`);
  }
});

test('malformed or differently-sized signatures are rejected without throwing', () => {
  for (const sig of ['sha256=', 'deadbeef', sign(NOW).slice(0, -2), sign(NOW) + '00', 'sha1=' + sign(NOW).slice(7)]) {
    const res = verifyWebhookSignature({ secret: SECRET, rawBody: BODY, timestampHeader: String(NOW), signatureHeader: sig, nowSeconds: NOW });
    assert.deepEqual(res, { ok: false, reason: 'bad_signature' }, `signature '${sig}'`);
  }
});
