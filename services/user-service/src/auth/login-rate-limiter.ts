import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { getLogger } from '@habitloop/common';
import { config } from '../config.js';

/**
 * Sliding-window limiter for failed logins (per client IP + tenant + email).
 * In-memory per task - in AWS an AWS WAF rate-based rule on the ALB/CloudFront complements it.
 */
@Injectable()
export class LoginRateLimiter {
  private readonly logger = getLogger('LoginRateLimiter');
  private readonly failures = new Map<string, number[]>();
  private readonly windowMs = config.loginWindowSeconds * 1000;

  assertAllowed(key: string): void {
    const recent = this.recent(key);
    if (recent.length >= config.loginMaxAttempts) {
      this.logger.event('auth.rate_limited', { key: key.replace(/\|[^|]*$/, '|***') }, 'warn');
      throw new HttpException(
        { statusCode: 429, error: 'Too Many Requests', message: 'Too many failed sign-in attempts. Please wait a few minutes.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  recordFailure(key: string): void {
    const recent = this.recent(key);
    recent.push(Date.now());
    this.failures.set(key, recent);
    if (this.failures.size > 10_000) this.prune();
  }

  reset(key: string): void {
    this.failures.delete(key);
  }

  private recent(key: string): number[] {
    const now = Date.now();
    return (this.failures.get(key) ?? []).filter((t) => now - t < this.windowMs);
  }

  private prune(): void {
    for (const key of this.failures.keys()) {
      if (this.recent(key).length === 0) this.failures.delete(key);
    }
  }
}
