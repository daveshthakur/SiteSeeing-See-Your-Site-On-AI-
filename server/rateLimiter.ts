import type { NextFunction, Request, Response } from 'express';
import type { VerifiedFirebaseUser } from './firebaseAuth.ts';
import { logSecurityEvent } from './securityLog.ts';

export interface RateLimitTier {
  name: string;
  windowMs: number;
  maxPerIp: number;
  maxPerUser?: number;
}

export interface CooldownPolicy {
  strikeWindowMs: number;
  strikeThreshold: number;
  cooldownDurationMs: number;
}

export interface AbuseGuardOptions {
  now?: () => number;
  maxTrackedKeys?: number;
  cooldown?: Partial<CooldownPolicy>;
  tiers?: Partial<Record<RateLimitTierName, Partial<RateLimitTier>>>;
}

export type RateLimitTierName =
  | 'health'
  | 'linkPreview'
  | 'publicReport'
  | 'lead'
  | 'gemini'
  | 'pageCheck'
  | 'standard';

export const DEFAULT_RATE_LIMIT_TIERS: Record<RateLimitTierName, RateLimitTier> = {
  health: {
    name: 'health',
    windowMs: 60_000,
    maxPerIp: 120,
  },
  linkPreview: {
    name: 'linkPreview',
    windowMs: 60_000,
    maxPerIp: 15,
  },
  publicReport: {
    name: 'publicReport',
    windowMs: 60_000,
    maxPerIp: 20,
  },
  lead: {
    name: 'lead',
    windowMs: 60_000,
    maxPerIp: 5,
  },
  gemini: {
    name: 'gemini',
    windowMs: 60_000,
    maxPerIp: 15,
    maxPerUser: 10,
  },
  pageCheck: {
    name: 'pageCheck',
    windowMs: 60_000,
    maxPerIp: 15,
    maxPerUser: 12,
  },
  standard: {
    name: 'standard',
    windowMs: 60_000,
    maxPerIp: 120,
    maxPerUser: 60,
  },
};

export const DEFAULT_COOLDOWN_POLICY: CooldownPolicy = {
  strikeWindowMs: 10 * 60_000, // 10 minutes
  strikeThreshold: 3, // 3 cap or rate-limit hits trigger cooldown
  cooldownDurationMs: 5 * 60_000, // 5-minute temporary pause
};

/**
 * Extracts the client IP using Express's `req.ip` (which respects `trust proxy = 1`
 * for Cloud Run's load balancer) instead of blindly reading spoofable X-Forwarded-For headers.
 */
export function extractClientIp(req: Request): string {
  const raw = (req.ip || req.socket?.remoteAddress || 'unknown').trim();
  if (raw.startsWith('::ffff:')) {
    return raw.slice(7);
  }
  return raw || 'unknown';
}

function formatFriendlyCooldown(retryAfterSec: number): string {
  if (retryAfterSec < 60) {
    return `You have hit request limits several times in a row. Please pause for ${retryAfterSec} seconds before trying again.`;
  }
  const minutes = Math.ceil(retryAfterSec / 60);
  return `You have hit request limits several times in a row. Please pause for ${minutes} ${
    minutes === 1 ? 'minute' : 'minutes'
  } before trying again.`;
}

function evictOldestIfNeeded<K, V>(map: Map<K, V>, maxEntries: number): void {
  if (map.size < maxEntries) return;
  const oldestKey = map.keys().next().value;
  if (oldestKey !== undefined) {
    map.delete(oldestKey);
  }
}

export class AbuseGuard {
  private readonly nowFn: () => number;
  private readonly maxTrackedKeys: number;
  private readonly cooldown: CooldownPolicy;
  private readonly tiers: Record<RateLimitTierName, RateLimitTier>;

  private readonly rateBuckets = new Map<string, number[]>();
  private readonly strikeBuckets = new Map<string, number[]>();
  private readonly cooldownUntil = new Map<string, number>();

  constructor(options: AbuseGuardOptions = {}) {
    this.nowFn = options.now ?? (() => Date.now());
    this.maxTrackedKeys = options.maxTrackedKeys ?? 5000;
    this.cooldown = {
      ...DEFAULT_COOLDOWN_POLICY,
      ...(options.cooldown ?? {}),
    };
    this.tiers = {
      health: { ...DEFAULT_RATE_LIMIT_TIERS.health, ...(options.tiers?.health ?? {}) },
      linkPreview: { ...DEFAULT_RATE_LIMIT_TIERS.linkPreview, ...(options.tiers?.linkPreview ?? {}) },
      publicReport: { ...DEFAULT_RATE_LIMIT_TIERS.publicReport, ...(options.tiers?.publicReport ?? {}) },
      lead: { ...DEFAULT_RATE_LIMIT_TIERS.lead, ...(options.tiers?.lead ?? {}) },
      gemini: { ...DEFAULT_RATE_LIMIT_TIERS.gemini, ...(options.tiers?.gemini ?? {}) },
      pageCheck: { ...DEFAULT_RATE_LIMIT_TIERS.pageCheck, ...(options.tiers?.pageCheck ?? {}) },
      standard: { ...DEFAULT_RATE_LIMIT_TIERS.standard, ...(options.tiers?.standard ?? {}) },
    };
  }

  getTier(name: RateLimitTierName): RateLimitTier {
    return this.tiers[name];
  }

  checkCooldown(identityKey: string, nowMs = this.nowFn()): { blocked: boolean; retryAfterSec: number } {
    const until = this.cooldownUntil.get(identityKey);
    if (!until) return { blocked: false, retryAfterSec: 0 };
    if (nowMs >= until) {
      this.cooldownUntil.delete(identityKey);
      return { blocked: false, retryAfterSec: 0 };
    }
    const retryAfterSec = Math.max(1, Math.ceil((until - nowMs) / 1000));
    return { blocked: true, retryAfterSec };
  }

  recordCapStrike(identityKey: string, nowMs = this.nowFn()): {
    strikes: number;
    cooldownTriggered: boolean;
    retryAfterSec: number;
  } {
    const cutoff = nowMs - this.cooldown.strikeWindowMs;
    const recent = (this.strikeBuckets.get(identityKey) ?? []).filter((ts) => ts > cutoff);
    recent.push(nowMs);

    if (!this.strikeBuckets.has(identityKey)) {
      evictOldestIfNeeded(this.strikeBuckets, this.maxTrackedKeys);
    }
    this.strikeBuckets.set(identityKey, recent);

    if (recent.length >= this.cooldown.strikeThreshold) {
      const until = nowMs + this.cooldown.cooldownDurationMs;
      if (!this.cooldownUntil.has(identityKey)) {
        evictOldestIfNeeded(this.cooldownUntil, this.maxTrackedKeys);
      }
      this.cooldownUntil.set(identityKey, until);
      this.strikeBuckets.delete(identityKey);
      return {
        strikes: recent.length,
        cooldownTriggered: true,
        retryAfterSec: Math.max(1, Math.ceil(this.cooldown.cooldownDurationMs / 1000)),
      };
    }

    return { strikes: recent.length, cooldownTriggered: false, retryAfterSec: 0 };
  }

  checkWindow(
    bucketKey: string,
    maxRequests: number,
    windowMs: number,
    nowMs = this.nowFn()
  ): { allowed: boolean; remaining: number; retryAfterSec: number; resetEpochSec: number } {
    const cutoff = nowMs - windowMs;
    const timestamps = (this.rateBuckets.get(bucketKey) ?? []).filter((ts) => ts > cutoff);

    if (timestamps.length >= maxRequests) {
      this.rateBuckets.set(bucketKey, timestamps);
      const oldest = timestamps[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec,
        resetEpochSec: Math.ceil((oldest + windowMs) / 1000),
      };
    }

    timestamps.push(nowMs);
    if (!this.rateBuckets.has(bucketKey)) {
      evictOldestIfNeeded(this.rateBuckets, this.maxTrackedKeys);
    }
    this.rateBuckets.set(bucketKey, timestamps);

    const oldest = timestamps[0] ?? nowMs;
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - timestamps.length),
      retryAfterSec: 0,
      resetEpochSec: Math.ceil((oldest + windowMs) / 1000),
    };
  }

  /**
   * Express middleware enforcing per-IP (and, when signed in, per-user) sliding-window
   * rate limits plus temporary cooldown blocks on repeated cap hits.
   */
  middleware(tierName: RateLimitTierName) {
    return (req: Request, res: Response, next: NextFunction): void => {
      const tier = this.tiers[tierName];
      const nowMs = this.nowFn();
      const ip = extractClientIp(req);
      const authUser = res.locals?.authUser as VerifiedFirebaseUser | undefined;
      const uid = authUser?.uid;

      const ipIdentity = `ip:${ip}`;
      const userIdentity = uid ? `uid:${uid}` : null;

      // 1. Check active temporary cooldown first (user takes precedence, then IP)
      if (userIdentity) {
        const userCd = this.checkCooldown(userIdentity, nowMs);
        if (userCd.blocked) {
          res.setHeader('Retry-After', String(userCd.retryAfterSec));
          res.status(429).json({
            error: formatFriendlyCooldown(userCd.retryAfterSec),
            code: 'TEMP_COOLDOWN',
            retryAfterSec: userCd.retryAfterSec,
          });
          return;
        }
      }
      const ipCd = this.checkCooldown(ipIdentity, nowMs);
      if (ipCd.blocked) {
        res.setHeader('Retry-After', String(ipCd.retryAfterSec));
        res.status(429).json({
          error: formatFriendlyCooldown(ipCd.retryAfterSec),
          code: 'TEMP_COOLDOWN',
          retryAfterSec: ipCd.retryAfterSec,
        });
        return;
      }

      // 2. Enforce per-IP sliding-window limit
      const ipCheck = this.checkWindow(`${tier.name}:ip:${ip}`, tier.maxPerIp, tier.windowMs, nowMs);
      res.setHeader('X-RateLimit-Limit', String(tier.maxPerIp));
      res.setHeader('X-RateLimit-Remaining', String(ipCheck.remaining));
      res.setHeader('X-RateLimit-Reset', String(ipCheck.resetEpochSec));

      if (!ipCheck.allowed) {
        const strike = this.recordCapStrike(userIdentity ?? ipIdentity, nowMs);
        const retryAfterSec = strike.cooldownTriggered ? strike.retryAfterSec : ipCheck.retryAfterSec;
        logSecurityEvent(strike.cooldownTriggered ? 'cooldown_triggered' : 'rate_limit_hit', {
          code: strike.cooldownTriggered ? 'TEMP_COOLDOWN' : 'RATE_LIMITED_IP',
          status: 429,
          tier: tier.name,
          uid,
          route: req.path,
        });
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error: strike.cooldownTriggered
            ? formatFriendlyCooldown(retryAfterSec)
            : `Too many requests from your connection. Please wait ${retryAfterSec} seconds and try again.`,
          code: strike.cooldownTriggered ? 'TEMP_COOLDOWN' : 'RATE_LIMITED',
          retryAfterSec,
        });
        return;
      }

      // 3. Enforce per-user sliding-window limit when authenticated and configured
      if (uid && typeof tier.maxPerUser === 'number') {
        const userCheck = this.checkWindow(
          `${tier.name}:uid:${uid}`,
          tier.maxPerUser,
          tier.windowMs,
          nowMs
        );
        res.setHeader('X-RateLimit-Limit', String(tier.maxPerUser));
        res.setHeader('X-RateLimit-Remaining', String(userCheck.remaining));
        res.setHeader('X-RateLimit-Reset', String(userCheck.resetEpochSec));

        if (!userCheck.allowed) {
          const strike = this.recordCapStrike(userIdentity!, nowMs);
          const retryAfterSec = strike.cooldownTriggered
            ? strike.retryAfterSec
            : userCheck.retryAfterSec;
          logSecurityEvent(strike.cooldownTriggered ? 'cooldown_triggered' : 'rate_limit_hit', {
            code: strike.cooldownTriggered ? 'TEMP_COOLDOWN' : 'RATE_LIMITED_USER',
            status: 429,
            tier: tier.name,
            uid,
            route: req.path,
          });
          res.setHeader('Retry-After', String(retryAfterSec));
          res.status(429).json({
            error: strike.cooldownTriggered
              ? formatFriendlyCooldown(retryAfterSec)
              : `You are sending requests too quickly. Please wait ${retryAfterSec} seconds and try again.`,
            code: strike.cooldownTriggered ? 'TEMP_COOLDOWN' : 'RATE_LIMITED',
            retryAfterSec,
          });
          return;
        }
      }

      // 4. Observe downstream daily-cap hits once per response so repeated cap hammering triggers cooldown
      if (!res.locals._abuseStrikeHookAttached) {
        res.locals._abuseStrikeHookAttached = true;
        res.once('finish', () => {
          if (res.locals?.capLimitHit === true) {
            const finalUid = (res.locals?.authUser as VerifiedFirebaseUser | undefined)?.uid;
            const targetKey = finalUid ? `uid:${finalUid}` : ipIdentity;
            const strike = this.recordCapStrike(targetKey, this.nowFn());
            logSecurityEvent(strike.cooldownTriggered ? 'cooldown_triggered' : 'cap_limit_hit', {
              code: strike.cooldownTriggered ? 'TEMP_COOLDOWN' : 'DAILY_CAP_HIT',
              status: 429,
              tier: tier.name,
              uid: finalUid,
              route: req.path,
            });
          }
        });
      }

      next();
    };
  }
}
