import { hmacSha256Hex, timingSafeEqualStr } from '@habitloop/common';
import { WEBHOOK_TOLERANCE_SECONDS } from '@habitloop/contracts';

export const SIGNATURE_PREFIX = 'sha256=';

/** `sha256=<hex HMAC-SHA256(secret, "<timestamp>.<rawBody>")>` - computed over the exact bytes received. */
export function computeSignature(secret: string, timestamp: string | number, rawBody: Buffer | string): string {
  const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), body]);
  return SIGNATURE_PREFIX + hmacSha256Hex(secret, signedPayload);
}

export interface SignedWebhookHeaders {
  /** Value for `x-habitloop-timestamp` (unix seconds). */
  timestamp: string;
  /** Value for `x-habitloop-signature`. */
  signature: string;
}

/** Signs a webhook body the way a partner must (used by the device simulator and tests). */
export function signWebhook(secret: string, rawBody: Buffer | string, now: Date = new Date()): SignedWebhookHeaders {
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return { timestamp, signature: computeSignature(secret, timestamp, rawBody) };
}

export type SignatureFailureReason = 'missing_headers' | 'invalid_timestamp' | 'stale_timestamp' | 'bad_signature';

export type SignatureVerification = { ok: true } | { ok: false; reason: SignatureFailureReason };

export interface VerifySignatureInput {
  secret: string;
  rawBody: Buffer | string;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  /** Current time in unix seconds (injectable for tests). */
  nowSeconds?: number;
  toleranceSeconds?: number;
}

const TIMESTAMP_RE = /^\d{1,12}$/;

/**
 * Verifies a webhook signature: both headers present, timestamp within the tolerance window
 * (replay protection, in both directions) and a constant-time match of the HMAC.
 */
export function verifyWebhookSignature(input: VerifySignatureInput): SignatureVerification {
  const { secret, rawBody, timestampHeader, signatureHeader } = input;
  if (!timestampHeader || !signatureHeader) return { ok: false, reason: 'missing_headers' };
  if (!TIMESTAMP_RE.test(timestampHeader)) return { ok: false, reason: 'invalid_timestamp' };

  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = input.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  if (Math.abs(nowSeconds - Number(timestampHeader)) > tolerance) return { ok: false, reason: 'stale_timestamp' };

  const expected = computeSignature(secret, timestampHeader, rawBody);
  return timingSafeEqualStr(signatureHeader.trim(), expected) ? { ok: true } : { ok: false, reason: 'bad_signature' };
}
