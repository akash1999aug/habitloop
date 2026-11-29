import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../auth/password.js';

test('hashPassword produces a salted scrypt hash that verifies', async () => {
  const a = await hashPassword('Sup3r-secret!');
  const b = await hashPassword('Sup3r-secret!');
  assert.match(a, /^scrypt\$16384\$8\$1\$/);
  assert.notEqual(a, b, 'salt must differ');
  assert.equal(await verifyPassword('Sup3r-secret!', a), true);
  assert.equal(await verifyPassword('wrong', a), false);
});

test('verifyPassword rejects malformed hashes', async () => {
  assert.equal(await verifyPassword('x', 'bcrypt$whatever'), false);
  assert.equal(await verifyPassword('x', ''), false);
});
