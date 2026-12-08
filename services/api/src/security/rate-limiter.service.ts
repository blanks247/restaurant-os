import { HttpException, HttpStatus, Injectable } from "@nestjs/common";

interface RateBucket {
  timestamps: number[];
  lockedUntil?: number;
}

/**
 * Sliding-window rate limiter with separated lockout checking and failure recording.
 * Each failed login/PIN attempt is counted exactly once.
 */
@Injectable()
export class RateLimiterService {
  private readonly buckets = new Map<string, RateBucket>();

  /**
   * Checks whether `key` is currently locked out without mutating attempt counts.
   * Use this at the start of login/PIN verification, paired with `recordFailure()`
   * on authentication failure and `reset()` on success.
   */
  assertNotLocked(key: string, now: number = Date.now()): void {
    const bucket = this.buckets.get(key);
    if (!bucket?.lockedUntil) return;

    if (now < bucket.lockedUntil) {
      const retryAfterSec = Math.ceil((bucket.lockedUntil - now) / 1000);
      throw new HttpException(
        {
          code: "RATE_LIMIT_LOCKED",
          message: `Too many failed attempts. Try again in ${retryAfterSec} seconds.`,
          retryAfterSec,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Lockout window elapsed — recover cleanly
    bucket.lockedUntil = undefined;
    bucket.timestamps = [];
    this.buckets.set(key, bucket);
  }

  /**
   * Records a single failed attempt. Locks out once failures within `windowMs`
   * reach `maxFailures`.
   */
  recordFailure(params: {
    key: string;
    maxFailures: number;
    windowMs: number;
    lockoutMs: number;
    now?: number;
  }): { failureCount: number; locked: boolean } {
    const now = params.now ?? Date.now();
    const bucket = this.buckets.get(params.key) ?? { timestamps: [] };
    const windowStart = now - params.windowMs;
    bucket.timestamps = bucket.timestamps.filter((t) => t > windowStart);
    bucket.timestamps.push(now);

    let locked = false;
    if (bucket.timestamps.length >= params.maxFailures) {
      bucket.lockedUntil = now + params.lockoutMs;
      locked = true;
    }
    this.buckets.set(params.key, bucket);
    return { failureCount: bucket.timestamps.length, locked };
  }

  /**
   * General per-request sliding-window rate limiter (e.g., registration endpoint).
   */
  checkLimit(params: {
    key: string;
    maxAttempts: number;
    windowMs: number;
    lockoutMs?: number;
    now?: number;
  }): void {
    const now = params.now ?? Date.now();
    this.assertNotLocked(params.key, now);

    const bucket = this.buckets.get(params.key) ?? { timestamps: [] };
    const windowStart = now - params.windowMs;
    bucket.timestamps = bucket.timestamps.filter((t) => t > windowStart);

    if (bucket.timestamps.length >= params.maxAttempts) {
      if (params.lockoutMs) {
        bucket.lockedUntil = now + params.lockoutMs;
      }
      this.buckets.set(params.key, bucket);
      throw new HttpException(
        {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many requests. Please slow down and try again.",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    bucket.timestamps.push(now);
    this.buckets.set(params.key, bucket);
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}
