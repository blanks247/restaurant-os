import { HttpException, HttpStatus, Injectable } from "@nestjs/common";

interface RateBucket {
  timestamps: number[];
  lockedUntil?: number;
}

/**
 * Sliding-window rate limiter with optional lockout cooldown for sensitive auth endpoints
 * (login, PIN switching, refresh). Backed by in-memory store with a clean interface
 * ready for Redis-backed distributed storage in multi-instance production.
 */
@Injectable()
export class RateLimiterService {
  private readonly buckets = new Map<string, RateBucket>();

  checkLimit(params: {
    key: string;
    maxAttempts: number;
    windowMs: number;
    lockoutMs?: number;
    now?: number;
  }): void {
    const now = params.now ?? Date.now();
    const bucket = this.buckets.get(params.key) ?? { timestamps: [] };

    if (bucket.lockedUntil && now < bucket.lockedUntil) {
      const retryAfterSec = Math.ceil((bucket.lockedUntil - now) / 1000);
      throw new HttpException(
        {
          code: "RATE_LIMIT_LOCKED",
          message: `Too many attempts. Try again in ${retryAfterSec} seconds.`,
          retryAfterSec,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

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

  recordFailure(params: {
    key: string;
    maxFailures: number;
    windowMs: number;
    lockoutMs: number;
    now?: number;
  }): void {
    const now = params.now ?? Date.now();
    const bucket = this.buckets.get(params.key) ?? { timestamps: [] };
    const windowStart = now - params.windowMs;
    bucket.timestamps = bucket.timestamps.filter((t) => t > windowStart);
    bucket.timestamps.push(now);

    if (bucket.timestamps.length >= params.maxFailures) {
      bucket.lockedUntil = now + params.lockoutMs;
    }
    this.buckets.set(params.key, bucket);
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}
