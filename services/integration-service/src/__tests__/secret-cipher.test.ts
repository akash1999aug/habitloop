import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { resolveEncryptionKey, SecretCipher } from '../crypto/secret-cipher.js';

const key = randomBytes(32);

test('encrypt/decrypt round trip (including unicode and empty strings)', () => {
  const cipher = new SecretCipher(key);
  for (const plaintext of ['s3cr3t-token_ABC', 'zażółć gęślą jaźń 🔐', '']) {
    assert.equal(cipher.decrypt(cipher.encrypt(plaintext)), plaintext);
  }
});

test('stored format is v1:<iv>:<tag>:<ciphertext> with a fresh IV per message', () => {
  const cipher = new SecretCipher(key);
  const a = cipher.encrypt('same');
  const b = cipher.encrypt('same');
  assert.notEqual(a, b, 'random IV => different ciphertext');
  const parts = a.split(':');
  assert.equal(parts.length, 4);
  assert.equal(parts[0], 'v1');
  assert.equal(Buffer.from(parts[1]!, 'base64').length, 12, 'IV is 96 bit');
  assert.equal(Buffer.from(parts[2]!, 'base64').length, 16, 'GCM tag is 128 bit');
  assert.ok(!a.includes('same'));
});

test('tampering with ciphertext, tag or IV is detected', () => {
  const cipher = new SecretCipher(key);
  const [v, iv, tag, ct] = cipher.encrypt('top secret value').split(':') as [string, string, string, string];
  const flip = (b64: string): string => {
    const buf = Buffer.from(b64, 'base64');
    buf[0] = buf[0]! ^ 0x01;
    return buf.toString('base64');
  };
  assert.throws(() => cipher.decrypt([v, iv, tag, flip(ct)].join(':')));
  assert.throws(() => cipher.decrypt([v, iv, flip(tag), ct].join(':')));
  assert.throws(() => cipher.decrypt([v, flip(iv), tag, ct].join(':')));
});

test('a different key cannot decrypt', () => {
  const token = new SecretCipher(key).encrypt('hello');
  assert.throws(() => new SecretCipher(randomBytes(32)).decrypt(token));
});

test('malformed or unsupported values are rejected', () => {
  const cipher = new SecretCipher(key);
  assert.throws(() => cipher.decrypt('plaintext'), /Unsupported/);
  assert.throws(() => cipher.decrypt('v2:a:b:c'), /Unsupported/);
  assert.throws(() => cipher.decrypt('v1:AAAA:BBBB:CCCC'), /Malformed/);
});

test('SecretCipher requires a 32-byte key', () => {
  assert.throws(() => new SecretCipher(randomBytes(16)), /32-byte/);
});

test('resolveEncryptionKey: base64 key is used as is', () => {
  const resolved = resolveEncryptionKey(key.toString('base64'), 'production');
  assert.deepEqual(resolved.key, key);
  assert.equal(resolved.derived, false);
});

test('resolveEncryptionKey: wrong length is rejected', () => {
  assert.throws(() => resolveEncryptionKey(randomBytes(16).toString('base64'), 'development'), /exactly 32 bytes/);
});

test('resolveEncryptionKey: missing key is derived (stable) outside production and fails fast in production', () => {
  const a = resolveEncryptionKey(undefined, 'development');
  const b = resolveEncryptionKey(undefined, 'test');
  assert.equal(a.derived, true);
  assert.equal(a.key.length, 32);
  assert.deepEqual(a.key, b.key);
  assert.throws(() => resolveEncryptionKey(undefined, 'production'), /required in production/);
});
