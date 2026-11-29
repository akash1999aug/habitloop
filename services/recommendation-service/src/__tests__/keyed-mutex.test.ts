import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { KeyedMutex } from '../util/keyed-mutex.js';

test('runs work for one key strictly one after the other', async () => {
  const mutex = new KeyedMutex();
  const log: string[] = [];
  const job = (name: string, ms: number) =>
    mutex.run('k', async () => {
      log.push(`${name}:start`);
      await sleep(ms);
      log.push(`${name}:end`);
    });
  await Promise.all([job('a', 20), job('b', 5), job('c', 1)]);
  assert.deepEqual(log, ['a:start', 'a:end', 'b:start', 'b:end', 'c:start', 'c:end']);
});

test('different keys do not block each other', async () => {
  const mutex = new KeyedMutex();
  const log: string[] = [];
  await Promise.all([
    mutex.run('x', async () => {
      await sleep(20);
      log.push('x');
    }),
    mutex.run('y', async () => {
      log.push('y');
    }),
  ]);
  assert.deepEqual(log, ['y', 'x']);
});

test('a failing job releases the lock and rejects only its own caller', async () => {
  const mutex = new KeyedMutex();
  const failing = mutex.run('k', async () => {
    throw new Error('boom');
  });
  const next = mutex.run('k', async () => 'ok');
  await assert.rejects(failing, /boom/);
  assert.equal(await next, 'ok');
  assert.equal(await mutex.run('k', async () => 'again'), 'again');
});
