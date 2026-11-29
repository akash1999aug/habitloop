import type { LoggerService } from '@nestjs/common';
import { requestContext } from './request-context.js';

type Level = 'debug' | 'info' | 'warn' | 'error';
const LEVEL_ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * Structured JSON logger (one JSON object per line) - ideal for CloudWatch Logs Insights and
 * CloudWatch metric filters (e.g. `{ $.event = "auth.login_failed" }`).
 * Implements Nest's LoggerService so framework logs use the same format.
 */
export class JsonLogger implements LoggerService {
  private readonly levelName: Level;
  private readonly minLevel: number;

  constructor(
    private readonly service: string,
    level: string = process.env.LOG_LEVEL ?? 'info',
    private readonly baseContext?: string,
  ) {
    this.levelName = level in LEVEL_ORDER ? (level as Level) : 'info';
    this.minLevel = LEVEL_ORDER[this.levelName];
  }

  /** Child logger with a fixed context name. */
  child(context: string): JsonLogger {
    return new JsonLogger(this.service, this.levelName, context);
  }

  // --- Nest LoggerService -------------------------------------------------------------------
  log(message: unknown, ...optional: unknown[]): void {
    this.nest('info', message, optional);
  }
  error(message: unknown, ...optional: unknown[]): void {
    this.nest('error', message, optional);
  }
  warn(message: unknown, ...optional: unknown[]): void {
    this.nest('warn', message, optional);
  }
  debug(message: unknown, ...optional: unknown[]): void {
    this.nest('debug', message, optional);
  }
  verbose(message: unknown, ...optional: unknown[]): void {
    this.nest('debug', message, optional);
  }
  fatal(message: unknown, ...optional: unknown[]): void {
    this.nest('error', message, optional);
  }

  // --- structured API -----------------------------------------------------------------------
  info(msg: string, fields?: Record<string, unknown>): void {
    this.write('info', msg, fields);
  }
  warning(msg: string, fields?: Record<string, unknown>): void {
    this.write('warn', msg, fields);
  }
  failure(msg: string, err?: unknown, fields?: Record<string, unknown>): void {
    const e = err instanceof Error ? err : undefined;
    this.write('error', msg, { ...fields, error: e?.message ?? (err === undefined ? undefined : String(err)), stack: e?.stack });
  }
  /** Business / operational event with a machine-readable name (used by CloudWatch metric filters). */
  event(event: string, fields?: Record<string, unknown>, level: Level = 'info'): void {
    this.write(level, event, { event, ...fields });
  }

  private nest(level: Level, message: unknown, optional: unknown[]): void {
    let context = this.baseContext;
    let stack: string | undefined;
    const rest = [...optional];
    if (rest.length && typeof rest[rest.length - 1] === 'string') context = rest.pop() as string;
    if (level === 'error' && rest.length && typeof rest[0] === 'string') stack = rest.shift() as string;
    if (message instanceof Error) {
      stack = message.stack;
      message = message.message;
    }
    const fields: Record<string, unknown> = {};
    if (stack) fields.stack = stack;
    if (rest.length) fields.extra = rest;
    this.write(level, typeof message === 'string' ? message : JSON.stringify(message), fields, context);
  }

  private write(level: Level, msg: string, fields?: Record<string, unknown>, context = this.baseContext): void {
    if (LEVEL_ORDER[level] < this.minLevel) return;
    const ctx = requestContext.get();
    const line: Record<string, unknown> = {
      level,
      time: new Date().toISOString(),
      service: this.service,
      msg,
    };
    if (context) line.context = context;
    if (ctx?.requestId) line.requestId = ctx.requestId;
    if (ctx?.tenantId) line.tenantId = ctx.tenantId;
    if (ctx?.userId) line.userId = ctx.userId;
    if (fields) {
      for (const [k, v] of Object.entries(fields)) if (v !== undefined) line[k] = v;
    }
    const out = JSON.stringify(line);
    if (level === 'error') process.stderr.write(out + '\n');
    else process.stdout.write(out + '\n');
  }
}

let rootLogger: JsonLogger | undefined;

/** Process-wide logger (created on first use with SERVICE_NAME). */
export function getLogger(context?: string): JsonLogger {
  rootLogger ??= new JsonLogger(process.env.SERVICE_NAME ?? 'habitloop');
  return context ? rootLogger.child(context) : rootLogger;
}

export function initLogger(service: string, level?: string): JsonLogger {
  process.env.SERVICE_NAME ??= service;
  rootLogger = new JsonLogger(service, level);
  return rootLogger;
}
