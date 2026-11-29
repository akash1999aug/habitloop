import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, type ArgumentsHost } from '@nestjs/common';
import { AllExceptionsFilter } from '../errors/all-exceptions.filter.js';
import { JsonLogger } from '../logging/logger.js';

function host(): { host: ArgumentsHost; sent: { status?: number; body?: Record<string, unknown> } } {
  const sent: { status?: number; body?: Record<string, unknown> } = {};
  const res = {
    headersSent: false,
    status(code: number) {
      sent.status = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      sent.body = body;
      return this;
    },
  };
  const req = { method: 'GET', originalUrl: '/api/x' };
  const h = {
    getType: () => 'http',
    switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }),
  } as unknown as ArgumentsHost;
  return { host: h, sent };
}

const filter = new AllExceptionsFilter(new JsonLogger('test', 'error'));

test('maps HttpExceptions to their status and the uniform body', () => {
  const { host: h, sent } = host();
  filter.catch(new BadRequestException(['name must be a string']), h);
  assert.equal(sent.status, 400);
  assert.deepEqual(sent.body?.message, ['name must be a string']);
  assert.equal(sent.body?.path, '/api/x');
});

test('recognises HTTP exceptions from another module instance by shape', () => {
  const { host: h, sent } = host();
  // simulates a duplicate @nestjs/common copy: not instanceof HttpException, but same shape
  const foreign = { getStatus: () => 409, getResponse: () => ({ message: 'already accepted', error: 'Conflict' }), message: 'already accepted' };
  filter.catch(foreign, h);
  assert.equal(sent.status, 409);
  assert.equal(sent.body?.message, 'already accepted');
  const { host: h2, sent: s2 } = host();
  filter.catch(new ConflictException('dup'), h2);
  assert.equal(s2.status, 409);
});

test('maps Postgres constraint errors and hides unknown errors', () => {
  const { host: h, sent } = host();
  filter.catch({ code: '23505' }, h);
  assert.equal(sent.status, 409);
  // an impossible date such as 2026-02-31 is the client's mistake, not a server error
  for (const code of ['22007', '22008']) {
    const { host: hd, sent: sd } = host();
    filter.catch({ code }, hd);
    assert.equal(sd.status, 400);
    assert.equal(sd.body?.message, 'Invalid date or time value');
  }
  const { host: h2, sent: s2 } = host();
  filter.catch(new Error('boom: secret details'), h2);
  assert.equal(s2.status, 500);
  assert.equal(s2.body?.message, 'Internal server error');
});
