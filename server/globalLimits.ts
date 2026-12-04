import { GEMINI_GLOBAL_DAILY_CEILING } from '../config/limits.ts';

/**
 * Formats a Date into YYYY-MM-DD in America/Los_Angeles (US Pacific)
 * so the global Gemini ceiling resets at midnight US Pacific.
 */
export function getPacificDateKey(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

export interface GlobalCeilingSnapshot {
  datePacific: string;
  used: number;
  ceiling: number;
  remaining: number;
  reached: boolean;
}

/**
 * Atomic server-side daily ceiling tracker keyed by US Pacific calendar date.
 */
export class GlobalDailyCeilingTracker {
  private readonly ceiling: number;
  private dateKey: string;
  private used = 0;

  constructor(ceiling = GEMINI_GLOBAL_DAILY_CEILING, now: Date = new Date()) {
    this.ceiling = ceiling;
    this.dateKey = getPacificDateKey(now);
  }

  private rollIfNeeded(now: Date): void {
    const currentKey = getPacificDateKey(now);
    if (currentKey !== this.dateKey) {
      this.dateKey = currentKey;
      this.used = 0;
    }
  }

  getSnapshot(now: Date = new Date()): GlobalCeilingSnapshot {
    this.rollIfNeeded(now);
    const remaining = Math.max(0, this.ceiling - this.used);
    return {
      datePacific: this.dateKey,
      used: this.used,
      ceiling: this.ceiling,
      remaining,
      reached: this.used >= this.ceiling,
    };
  }

  /**
   * Attempts to reserve 1 call against the global US-Pacific ceiling.
   * Returns true if allowed, false if ceiling is already reached.
   */
  tryConsume(now: Date = new Date()): boolean {
    this.rollIfNeeded(now);
    if (this.used >= this.ceiling) {
      return false;
    }
    this.used += 1;
    return true;
  }

  /**
   * Releases 1 reserved slot if an upstream call failed before returning usable output.
   */
  refund(now: Date = new Date()): void {
    this.rollIfNeeded(now);
    if (this.used > 0) {
      this.used -= 1;
    }
  }
}

/**
 * Simple in-memory per-user sliding-window rate limiter.
 */
export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(maxRequests = 12, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  checkAndRecord(key: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = nowMs - this.windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((t) => t > cutoff);
    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.buckets.set(key, timestamps);
      return { allowed: false, retryAfterSec };
    }
    timestamps.push(nowMs);
    this.buckets.set(key, timestamps);
    return { allowed: true, retryAfterSec: 0 };
  }
}

/**
 * Bounded in-memory TTL cache (used for 24-hour Advisor and PageSpeed Insights caching).
 */
export class TtlCache<T> {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly map = new Map<string, { value: T; expiresAtMs: number }>();

  constructor(ttlHours = 24, maxEntries = 300) {
    this.ttlMs = ttlHours * 60 * 60 * 1000;
    this.maxEntries = maxEntries;
  }

  get(key: string, nowMs: number = Date.now()): T | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (nowMs >= entry.expiresAtMs) {
      this.map.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key: string, value: T, nowMs: number = Date.now()): void {
    if (this.map.size >= this.maxEntries && !this.map.has(key)) {
      const firstKey = this.map.keys().next().value;
      if (firstKey !== undefined) {
        this.map.delete(firstKey);
      }
    }
    this.map.set(key, { value, expiresAtMs: nowMs + this.ttlMs });
  }
}
