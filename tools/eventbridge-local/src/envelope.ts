import { randomUUID } from 'node:crypto';
import { errorMessage, isRecord } from './util.js';

/** The JSON document EventBridge delivers to targets (SQS message body / Lambda payload). */
export interface EventBridgeEnvelope {
  version: string;
  id: string;
  'detail-type': string;
  source: string;
  account: string;
  time: string;
  region: string;
  resources: string[];
  detail: Record<string, unknown>;
}

export interface EnvelopeContext {
  busName: string;
  accountId: string;
  region: string;
  now: Date;
}

/** Per-entry failure reported in the PutEvents response (`ErrorCode` / `ErrorMessage`). */
export interface EntryError {
  ErrorCode: string;
  ErrorMessage: string;
}

export type EnvelopeResult = { envelope: EventBridgeEnvelope } | { error: EntryError };

/**
 * Validates one `PutEvents` request entry and wraps it in the envelope targets receive.
 * `Time` may be epoch seconds (what the AWS JS SDK sends) or an ISO-8601 string.
 */
export function buildEnvelope(entry: unknown, context: EnvelopeContext): EnvelopeResult {
  if (!isRecord(entry)) return failure('InvalidArgument', 'Each entry must be an object.');
  if (typeof entry.Source !== 'string' || entry.Source === '') {
    return failure('InvalidArgument', 'Parameter Source is not valid. Reason: Source is a required argument.');
  }
  if (typeof entry.DetailType !== 'string' || entry.DetailType === '') {
    return failure('InvalidArgument', 'Parameter DetailType is not valid. Reason: DetailType is a required argument.');
  }
  if (typeof entry.EventBusName === 'string' && !refersToBus(entry.EventBusName, context.busName)) {
    return failure('ResourceNotFoundException', `Event bus ${entry.EventBusName} does not exist.`);
  }

  const detail = parseDetail(entry.Detail);
  if (!detail.ok) return failure('MalformedDetail', detail.message);
  const time = parseTime(entry.Time, context.now);
  if (!time) return failure('InvalidArgument', 'Parameter Time is not valid.');

  const resources = Array.isArray(entry.Resources) ? entry.Resources.filter((r): r is string => typeof r === 'string') : [];
  return {
    envelope: {
      version: '0',
      id: randomUUID(),
      'detail-type': entry.DetailType,
      source: entry.Source,
      account: context.accountId,
      time: time.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      region: context.region,
      resources,
      detail: detail.value,
    },
  };
}

function failure(ErrorCode: string, ErrorMessage: string): { error: EntryError } {
  return { error: { ErrorCode, ErrorMessage } };
}

/** `habitloop-events` or an event-bus ARN ending in `/habitloop-events`. */
function refersToBus(requested: string, busName: string): boolean {
  return requested === busName || requested.endsWith(`/${busName}`);
}

function parseDetail(raw: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; message: string } {
  if (raw === undefined || raw === '') return { ok: true, value: {} };
  if (typeof raw !== 'string') return { ok: false, message: 'Detail is malformed: it must be a JSON string.' };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) return { ok: true, value: parsed };
    return { ok: false, message: 'Detail is malformed: it must be a JSON object.' };
  } catch (err) {
    return { ok: false, message: `Detail is malformed: ${errorMessage(err)}` };
  }
}

function parseTime(raw: unknown, now: Date): Date | undefined {
  if (raw === undefined || raw === null) return now;
  const date = typeof raw === 'number' ? new Date(raw * 1000) : typeof raw === 'string' ? new Date(raw) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
}
