import type { NextFunction, Request, Response } from 'express';

export interface IpRateLimiterOptions {
  windowMs: number;
  max: number;
  maxKeys?: number;
  errorCode?: string;
  message?: string;
}

export interface AttemptLimiter {
  isBlocked(key: string): { blocked: boolean; retryAfterSeconds: number };
  recordFailure(key: string): void;
  reset(key: string): void;
}

export function extractClientIp(req: Request): string {
  const ip = req.ip?.trim() || req.socket?.remoteAddress?.trim() || 'unknown';
  return ip.slice(0, 128);
}

/**
 * Bounded sliding-window counter keyed by string (typically client IP).
 * Caps tracked keys at `maxKeys` (LRU eviction) to prevent unbounded memory growth under IP-spray attacks.
 */
export class BoundedSlidingWindow {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly max: number;
  private readonly maxKeys: number;

  constructor(windowMs: number, max: number, maxKeys: number = 10_000) {
    this.windowMs = windowMs;
    this.max = max;
    this.maxKeys = Math.max(1, maxKeys);
  }

  private getRecent(key: string, now: number): number[] {
    const existing = this.hits.get(key);
    if (!existing) return [];
    const recent = existing.filter((ts) => now - ts < this.windowMs);
    if (recent.length === 0) {
      this.hits.delete(key);
    }
    return recent;
  }

  private setBounded(key: string, timestamps: number[]): void {
    if (this.hits.has(key)) {
      this.hits.delete(key);
    } else if (this.hits.size >= this.maxKeys) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey !== undefined) {
        this.hits.delete(oldestKey);
      }
    }
    this.hits.set(key, timestamps);
  }

  consume(key: string, now: number = Date.now()): { limited: boolean; retryAfterSeconds: number } {
    const recent = this.getRecent(key, now);
    if (recent.length >= this.max) {
      this.setBounded(key, recent);
      const oldestHit = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestHit + this.windowMs - now) / 1000));
      return { limited: true, retryAfterSeconds };
    }
    recent.push(now);
    this.setBounded(key, recent);
    return { limited: false, retryAfterSeconds: 0 };
  }

  check(key: string, now: number = Date.now()): { blocked: boolean; retryAfterSeconds: number } {
    const recent = this.getRecent(key, now);
    if (recent.length >= this.max) {
      const oldestHit = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestHit + this.windowMs - now) / 1000));
      return { blocked: true, retryAfterSeconds };
    }
    return { blocked: false, retryAfterSeconds: 0 };
  }

  record(key: string, now: number = Date.now()): void {
    const recent = this.getRecent(key, now);
    recent.push(now);
    this.setBounded(key, recent);
  }

  clear(key: string): void {
    this.hits.delete(key);
  }
}

export function createIpRateLimiter(options: IpRateLimiterOptions) {
  const window = new BoundedSlidingWindow(options.windowMs, options.max, options.maxKeys ?? 10_000);
  const errorCode = options.errorCode ?? 'rate_limited';
  const message = options.message ?? 'Too many requests. Please wait a moment and try again.';

  return function ipRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
    const ip = extractClientIp(req);
    const result = window.consume(ip);
    if (result.limited) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        error: errorCode,
        message,
      });
      return;
    }
    next();
  };
}

export function createAttemptLimiter(options: { windowMs: number; max: number; maxKeys?: number }): AttemptLimiter {
  const window = new BoundedSlidingWindow(options.windowMs, options.max, options.maxKeys ?? 10_000);
  return {
    isBlocked: (key: string) => window.check(key),
    recordFailure: (key: string) => window.record(key),
    reset: (key: string) => window.clear(key),
  };
}
