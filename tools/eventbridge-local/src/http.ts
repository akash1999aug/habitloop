import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { EventBus } from './bus.js';
import { HISTORY_SIZE } from './bus.js';
import { isRecord } from './util.js';

export interface HttpAppInfo {
  /** Rules routed locally. */
  rules: number;
  /** Rules skipped because they only exist on AWS. */
  awsOnlyRules: number;
}

/** AWS allows at most 10 entries per PutEvents call. */
const MAX_ENTRIES = 10;
const MAX_BODY_BYTES = 1024 * 1024;
const AWS_JSON = 'application/x-amz-json-1.1';

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * HTTP surface of the emulator:
 *   POST /         AWS JSON 1.1 `AWSEvents.PutEvents` (what `@aws-sdk/client-eventbridge` sends)
 *   GET  /health   liveness + rule counts
 *   GET  /events   recent events with matched rules and delivery status (`?limit=`, default 50, max 200)
 */
export function createHttpServer(bus: EventBus, info: HttpAppInfo): Server {
  return createServer((req, res) => {
    handle(req, res, bus, info).catch((err: unknown) => {
      if (err instanceof HttpError) respondError(res, err.status, err.type, err.message);
      else respondError(res, 500, 'InternalFailure', 'Internal server error');
    });
  });
}

async function handle(req: IncomingMessage, res: ServerResponse, bus: EventBus, info: HttpAppInfo): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (req.method === 'POST' && url.pathname === '/') return putEvents(req, res, bus);
  if (req.method === 'GET' && url.pathname === '/health') {
    return respond(res, 200, 'application/json', { status: 'ok', rules: info.rules, awsOnlyRules: info.awsOnlyRules });
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    const requested = Number(url.searchParams.get('limit') ?? 50);
    const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, HISTORY_SIZE) : 50;
    return respond(res, 200, 'application/json', bus.recent(limit));
  }
  throw new HttpError(404, 'NotFound', `No route for ${req.method} ${url.pathname}`);
}

async function putEvents(req: IncomingMessage, res: ServerResponse, bus: EventBus): Promise<void> {
  const target = req.headers['x-amz-target'];
  if (target !== 'AWSEvents.PutEvents') {
    throw new HttpError(400, 'UnknownOperationException', `Unsupported operation: ${String(target ?? 'no X-Amz-Target header')}`);
  }
  let body: unknown;
  try {
    body = JSON.parse(await readBody(req));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'SerializationException', 'Request body is not valid JSON');
  }
  const entries = isRecord(body) ? body.Entries : undefined;
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_ENTRIES) {
    throw new HttpError(400, 'ValidationException', `Entries must be an array of 1 to ${MAX_ENTRIES} items`);
  }
  respond(res, 200, AWS_JSON, bus.publish(entries));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'ValidationException', 'Request body too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function respond(res: ServerResponse, status: number, contentType: string, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': contentType,
    'content-length': Buffer.byteLength(payload),
    'x-amzn-requestid': randomUUID(),
  });
  res.end(payload);
}

function respondError(res: ServerResponse, status: number, type: string, message: string): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  respond(res, status, AWS_JSON, { __type: type, message });
}
