import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { HttpException } from '@nestjs/common';
import { clientKey, JOIN_CODE_THROTTLED, LoginRateLimiter, MAX_TRACKED_KEYS, SIGN_IN_THROTTLED } from '../auth/login-rate-limiter.js';

/** Calls `fn`, returning the HttpException it throws (or undefined). */
function thrown(fn: () => void): HttpException | undefined {
  try {
    fn();
    return undefined;
  } catch (err) {
    return err as HttpException;
  }
}

describe('clientKey', () => {
  test('keeps IPv4 and unwraps IPv4-mapped IPv6', () => {
    assert.equal(clientKey('203.0.113.7'), '203.0.113.7');
    assert.equal(clientKey('::ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(clientKey('::FFFF:198.51.100.1'), '198.51.100.1');
  });

  test('reduces IPv6 to its /64 network so one user cannot rotate addresses inside it', () => {
    const net = '2001:db8:1:2::/64';
    assert.equal(clientKey('2001:db8:1:2::1'), net);
    assert.equal(clientKey('2001:db8:1:2:abcd::9'), net);
    assert.equal(clientKey('2001:0db8:0001:0002:ffff:eeee:dddd:cccc'), net);
    assert.equal(clientKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
    assert.equal(clientKey('::1'), '0:0:0:0::/64');
    assert.notEqual(clientKey('2001:db8:1:3::1'), net, 'another /64 is another client');
  });

  test('passes anything else through', () => {
    assert.equal(clientKey(undefined), 'unknown');
    assert.equal(clientKey(''), 'unknown');
    assert.equal(clientKey('not-an-ip'), 'not-an-ip');
  });
});

describe('LoginRateLimiter', () => {
  test('takes the slot before the slow check: the 11th attempt is refused even if none has finished yet', () => {
    const limiter = new LoginRateLimiter();
    const key = '203.0.113.7|acme|ana@example.com';
    // a burst of parallel requests calls attempt() back to back before any of them reaches its password check
    for (let i = 0; i < 10; i++) assert.equal(thrown(() => limiter.attempt(key)), undefined);
    const err = thrown(() => limiter.attempt(key));
    assert.equal(err?.getStatus(), 429);
    assert.equal((err?.getResponse() as { message: string }).message, SIGN_IN_THROTTLED);
    assert.equal(thrown(() => limiter.attempt('203.0.113.8|acme|ana@example.com')), undefined, 'other clients are unaffected');
  });

  test('a successful attempt gives its slot back (release) or clears the key (reset)', () => {
    const limiter = new LoginRateLimiter();
    const join = 'join|203.0.113.7|acme';
    // a classroom behind one NAT address: many correct join codes in a row must never be throttled
    for (let i = 0; i < 25; i++) {
      limiter.attempt(join, JOIN_CODE_THROTTLED);
      limiter.release(join);
    }
    assert.equal(limiter.size, 0);
    for (let i = 0; i < 10; i++) limiter.attempt(join, JOIN_CODE_THROTTLED);
    const err = thrown(() => limiter.attempt(join, JOIN_CODE_THROTTLED));
    assert.equal((err?.getResponse() as { message: string }).message, JOIN_CODE_THROTTLED);
    limiter.reset(join);
    assert.equal(thrown(() => limiter.attempt(join)), undefined);
  });

  test('memory stays bounded and a full map is pruned in batches, not on every attempt', () => {
    const limiter = new LoginRateLimiter();
    for (let i = 0; i <= MAX_TRACKED_KEYS; i++) limiter.attempt(`10.0.${Math.floor(i / 256)}.${i % 256}|acme|x@example.com`);
    assert.ok(limiter.size <= MAX_TRACKED_KEYS * 0.9, `pruned down to the low-water mark (size ${limiter.size})`);
    const afterPrune = limiter.size;
    for (let i = 0; i < 100; i++) limiter.attempt(`192.0.2.${i}|acme|y@example.com`);
    assert.equal(limiter.size, afterPrune + 100, 'no further pass until the cap is exceeded again');
  });
});
