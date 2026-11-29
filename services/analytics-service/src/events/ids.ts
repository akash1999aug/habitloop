import { createHash } from 'node:crypto';

/**
 * Deterministic UUID (v5-style, SHA-256 based) derived from a seed. Used for the ids of the events this
 * service publishes: when a source event is redelivered and re-processed, the republished event keeps the
 * same id, so downstream consumers deduplicate it.
 */
export function deriveEventId(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex');
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

/** A malformed event that can never be processed (retries end in the DLQ for inspection). */
export class InvalidEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidEventError';
  }
}
