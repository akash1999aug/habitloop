import { BadGatewayException, HttpException } from '@nestjs/common';
import { getLogger } from '../logging/logger.js';
import { requestContext } from '../logging/request-context.js';
import { errorMessage, sleep } from '../util/index.js';

export interface ServiceClientOptions {
  /** Logical name of the target service (used in logs and errors). */
  name: string;
  baseUrl: string;
  internalToken?: string;
  timeoutMs?: number;
}

export interface RequestOptions {
  body?: unknown;
  /** Forward the end user's JWT (calls made on behalf of a user). */
  bearer?: string;
  /** Authenticate with the shared internal service token. */
  internal?: boolean;
  query?: Record<string, string | number | boolean | undefined | null>;
  timeoutMs?: number;
}

/**
 * Minimal synchronous service-to-service HTTP client (fetch based).
 * - propagates `x-request-id` for end-to-end tracing
 * - retries idempotent GETs on network errors / 5xx
 * - maps upstream 4xx to the same status, upstream failures to 502
 * Inside AWS the base URLs resolve through ECS Service Connect (e.g. http://activity-service:3002).
 */
export class ServiceClient {
  private readonly logger = getLogger('ServiceClient');

  constructor(private readonly options: ServiceClientOptions) {}

  get<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>('GET', path, opts);
  }
  post<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>('POST', path, opts);
  }
  put<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>('PUT', path, opts);
  }
  patch<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>('PATCH', path, opts);
  }
  delete<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>('DELETE', path, opts);
  }

  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const url = new URL(path.replace(/^\//, ''), this.options.baseUrl.endsWith('/') ? this.options.baseUrl : `${this.options.baseUrl}/`);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { accept: 'application/json' };
    const ctx = requestContext.get();
    if (ctx?.requestId) headers['x-request-id'] = ctx.requestId;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
    if (opts.internal) {
      if (!this.options.internalToken) throw new Error(`ServiceClient(${this.options.name}) has no internal token configured`);
      headers['x-internal-token'] = this.options.internalToken;
    }
    const retries = method === 'GET' ? 2 : 0;
    for (let attempt = 0; ; attempt++) {
      let res: globalThis.Response;
      try {
        res = await fetch(url, {
          method,
          headers,
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
          signal: AbortSignal.timeout(opts.timeoutMs ?? this.options.timeoutMs ?? 5_000),
        });
      } catch (err) {
        if (attempt < retries) {
          await sleep(150 * (attempt + 1));
          continue;
        }
        this.logger.event('upstream.unavailable', { target: this.options.name, method, path: url.pathname, error: errorMessage(err) }, 'error');
        throw new BadGatewayException(`${this.options.name} is unavailable`);
      }
      const text = await res.text();
      let data: unknown = undefined;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
      if (res.ok) return data as T;
      if (res.status >= 500 && attempt < retries) {
        await sleep(150 * (attempt + 1));
        continue;
      }
      if (res.status >= 500) {
        this.logger.event('upstream.error', { target: this.options.name, method, path: url.pathname, status: res.status }, 'error');
        throw new BadGatewayException(`${this.options.name} failed (${res.status})`);
      }
      const message =
        data && typeof data === 'object' && 'message' in data ? (data as { message: string | string[] }).message : `${this.options.name} returned ${res.status}`;
      throw new HttpException({ statusCode: res.status, message, error: `Upstream ${this.options.name}` }, res.status);
    }
  }
}
