import { isIPv6 } from 'node:net';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { getLogger } from '@habitloop/common';
import { config } from '../config.js';

/** Upper bound of tracked keys per task (each key costs a few bytes). */
export const MAX_TRACKED_KEYS = 10_000;
/** Once the cap is exceeded, evict down to this many keys so the full pass runs rarely. */
const LOW_WATER_KEYS = Math.floor(MAX_TRACKED_KEYS * 0.9);

export const SIGN_IN_THROTTLED = 'Too many failed sign-in attempts. Please wait a few minutes.';
export const JOIN_CODE_THROTTLED = 'Too many invalid join codes. Please wait a few minutes.';

/** Number of 16-bit groups an IPv6 part stands for (an embedded dotted IPv4 counts as two). */
function groupCount(groups: string[]): number {
  return groups.reduce((n, g) => n + (g.includes('.') ? 2 : 1), 0);
}

/**
 * Normalises a client address for throttling. IPv4-mapped IPv6 (`::ffff:203.0.113.7`) becomes plain IPv4, and an IPv6
 * address is reduced to its /64 network prefix: an end user typically controls a whole /64 and could otherwise get a
 * fresh throttle budget with every address.
 */
export function clientKey(ip: string | null | undefined): string {
  if (!ip) return 'unknown';
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return mapped[1];
  const address = ip.split('%')[0]; // drop an IPv6 zone id
  if (!isIPv6(address)) return ip;
  const [head, tail] = address.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const full = tail === undefined ? headGroups : [...headGroups, ...Array<string>(8 - groupCount(headGroups) - groupCount(tailGroups)).fill('0'), ...tailGroups];
  return `${full
    .slice(0, 4)
    .map((g) => Number.parseInt(g, 16).toString(16))
    .join(':')}::/64`;
}

/**
 * Sliding-window limiter for failed attempts: sign-in per client + tenant + e-mail, join codes per client + tenant.
 *
 * An attempt takes its slot synchronously BEFORE the slow checks (`attempt`), so a burst of parallel requests cannot
 * get past the limit while earlier ones are still verifying. A successful attempt gives its slot back (`release`) or
 * clears the key (`reset`); a failed one simply keeps it.
 * In-memory per task: with several tasks the effective limit grows with the task count (an AWS WAF rate-based rule on
 * CloudFront would add a global layer).
 */
@Injectable()
export class LoginRateLimiter {
  private readonly logger = getLogger('LoginRateLimiter');
  private readonly attempts = new Map<string, number[]>();
  private readonly windowMs = config.loginWindowSeconds * 1000;
  private readonly maxAttempts = config.loginMaxAttempts;

  /** Takes an attempt slot for `key`, or throws 429 when the window is already full. */
  attempt(key: string, message: string = SIGN_IN_THROTTLED): void {
    const recent = this.recent(key);
    if (recent.length >= this.maxAttempts) {
      this.logger.event('auth.rate_limited', { key: key.replace(/\|[^|]*$/, '|***') }, 'warn');
      throw new HttpException({ statusCode: 429, error: 'Too Many Requests', message }, HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(Date.now());
    this.attempts.delete(key); // re-insert: Map order = least recently attempted first
    this.attempts.set(key, recent);
    if (this.attempts.size > MAX_TRACKED_KEYS) this.prune();
  }

  /** Gives back one slot taken by `attempt` because the attempt succeeded (e.g. a correct join code). */
  release(key: string): void {
    const recent = this.attempts.get(key);
    if (!recent) return;
    recent.pop();
    if (recent.length === 0) this.attempts.delete(key);
  }

  /** Forgets every attempt of `key` (after a successful sign-in). */
  reset(key: string): void {
    this.attempts.delete(key);
  }

  /** Number of keys currently tracked (bounded by MAX_TRACKED_KEYS). */
  get size(): number {
    return this.attempts.size;
  }

  private recent(key: string): number[] {
    const cutoff = Date.now() - this.windowMs;
    return (this.attempts.get(key) ?? []).filter((t) => t > cutoff);
  }

  /** Drops expired keys, then - if still above the low-water mark - the least recently attempted ones (bounded memory). */
  private prune(): void {
    const cutoff = Date.now() - this.windowMs;
    for (const [key, times] of this.attempts) {
      if ((times.at(-1) ?? 0) <= cutoff) this.attempts.delete(key); // the newest attempt expired, so all did
    }
    for (const key of this.attempts.keys()) {
      if (this.attempts.size <= LOW_WATER_KEYS) break;
      this.attempts.delete(key);
    }
  }
}
