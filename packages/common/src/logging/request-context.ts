import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/** Per-request (or per-consumed-event) context that is attached to every log line. */
export interface RequestContextStore {
  requestId: string;
  tenantId?: string;
  userId?: string;
}

const storage = new AsyncLocalStorage<RequestContextStore>();

export const requestContext = {
  run<T>(store: RequestContextStore, fn: () => T): T {
    return storage.run(store, fn);
  },
  get(): RequestContextStore | undefined {
    return storage.getStore();
  },
  set(patch: Partial<RequestContextStore>): void {
    const store = storage.getStore();
    if (store) Object.assign(store, patch);
  },
};

const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

/** Express middleware: accepts/creates an `x-request-id` and runs the request inside a context. */
export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  const requestId = candidate && REQUEST_ID_RE.test(candidate) ? candidate : randomUUID();
  res.setHeader('x-request-id', requestId);
  storage.run({ requestId }, () => next());
}
