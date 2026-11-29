import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withCompensation } from '../challenges/compensation.js';

test('withCompensation: success returns the commit result and never compensates', async () => {
  const calls: string[] = [];
  const result = await withCompensation({
    create: async () => {
      calls.push('create');
      return { id: 'a1' };
    },
    commit: async (created) => {
      calls.push(`commit:${created.id}`);
      return 'done';
    },
    compensate: async () => {
      calls.push('compensate');
    },
  });
  assert.equal(result, 'done');
  assert.deepEqual(calls, ['create', 'commit:a1']);
});

test('withCompensation: a failing commit compensates with the created resource and rethrows the commit error', async () => {
  const calls: string[] = [];
  const boom = new Error('db down');
  await assert.rejects(
    withCompensation({
      create: async () => ({ id: 'a1' }),
      commit: async () => {
        calls.push('commit');
        throw boom;
      },
      compensate: async (created) => {
        calls.push(`compensate:${created.id}`);
      },
    }),
    (err: unknown) => err === boom,
  );
  assert.deepEqual(calls, ['commit', 'compensate:a1']);
});

test('withCompensation: a failing create does nothing else', async () => {
  const calls: string[] = [];
  const boom = new Error('activity-service down');
  await assert.rejects(
    withCompensation({
      create: async () => {
        throw boom;
      },
      commit: async () => {
        calls.push('commit');
      },
      compensate: async () => {
        calls.push('compensate');
      },
    }),
    (err: unknown) => err === boom,
  );
  assert.deepEqual(calls, []);
});

test('withCompensation: a failing compensation is reported but the ORIGINAL error still propagates', async () => {
  const original = new Error('commit failed');
  const failures: Array<{ id: string; error: unknown }> = [];
  await assert.rejects(
    withCompensation({
      create: async () => ({ id: 'a1' }),
      commit: async () => {
        throw original;
      },
      compensate: async () => {
        throw new Error('archive failed');
      },
      onCompensationFailed: (created, error) => failures.push({ id: created.id, error }),
    }),
    (err: unknown) => err === original,
  );
  assert.equal(failures.length, 1);
  assert.equal(failures[0]?.id, 'a1');
  assert.equal((failures[0]?.error as Error).message, 'archive failed');
});
