import { sha256Hex } from '@habitloop/common';

/** Column `partner_events.external_event_id` is varchar(120). */
export const MAX_EXTERNAL_EVENT_ID_LENGTH = 120;

/** Field of each provider's native payload that carries its own event id. */
const EVENT_ID_FIELD: Readonly<Record<string, string>> = {
  fitpulse: 'id',
  stridesync: 'eventId',
  zenmind: 'uuid',
  aquatrack: 'event_id',
};

/**
 * The partner's own id for an event (used to deduplicate replays/retries).
 * Falls back to the SHA-256 of the raw body when the provider id is missing, not a string/number or too long,
 * so byte-identical redeliveries are still recognised as duplicates.
 */
export function extractExternalEventId(provider: string, payload: Record<string, unknown>, rawBody: Buffer): string {
  const field = EVENT_ID_FIELD[provider];
  const candidate = field ? payload[field] : undefined;
  if (typeof candidate === 'string' || (typeof candidate === 'number' && Number.isFinite(candidate))) {
    const id = String(candidate).trim();
    if (id.length > 0 && id.length <= MAX_EXTERNAL_EVENT_ID_LENGTH) return id;
  }
  return sha256Hex(rawBody);
}
