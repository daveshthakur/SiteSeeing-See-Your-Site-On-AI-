import { Router } from 'express';
import { extractClientIp } from '../rateLimiter.ts';
import {
  parseSafeLinkMetadata,
  safeFetchHtml,
  UrlGuardError,
  type SafeFetchDeps,
  type SafeLinkPreviewData,
} from '../urlGuard.ts';

const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX_REQUESTS = 15; // 15 requests/minute per IP
const MAX_RATE_BUCKETS = 2000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CACHE_ENTRIES = 500;
const MAX_URL_LENGTH = 2048;

interface CacheEntry {
  data: SafeLinkPreviewData;
  fetchedAt: string;
  expiresAt: number;
}

export interface LinkPreviewRouterOptions extends SafeFetchDeps {
  now?: () => number;
}

export function createLinkPreviewRouter(options: LinkPreviewRouterOptions = {}) {
  const router = Router();
  const nowFn = options.now ?? (() => Date.now());
  const rateBuckets = new Map<string, number[]>();
  const cache = new Map<string, CacheEntry>();

  const checkRateLimit = (ip: string): { allowed: boolean; retryAfterSec: number } => {
    const now = nowFn();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const timestamps = (rateBuckets.get(ip) ?? []).filter((ts) => ts > cutoff);
    if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
      rateBuckets.set(ip, timestamps);
      const oldest = timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
      return { allowed: false, retryAfterSec };
    }
    timestamps.push(now);
    if (!rateBuckets.has(ip) && rateBuckets.size >= MAX_RATE_BUCKETS) {
      const oldestIp = rateBuckets.keys().next().value;
      if (oldestIp !== undefined) rateBuckets.delete(oldestIp);
    }
    rateBuckets.set(ip, timestamps);
    return { allowed: true, retryAfterSec: 0 };
  };

  router.get('/link-preview', async (req, res, next) => {
    try {
      const ip = extractClientIp(req);
      const rate = checkRateLimit(ip);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        res.status(429).json({
          error: 'Too many link preview requests. Please wait a minute and try again.',
          code: 'RATE_LIMITED',
        });
        return;
      }

      if (typeof req.query.url !== 'string') {
        throw new UrlGuardError('Missing or invalid url query parameter.', 'INVALID_URL', 400);
      }
      const rawUrl = req.query.url.trim();
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

      if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) {
        throw new UrlGuardError(
          'Provide a valid http:// or https:// url query parameter (max 2048 characters).',
          'INVALID_URL',
          400
        );
      }

      const cacheKey = rawUrl.toLowerCase();
      const now = nowFn();
      if (!forceRefresh) {
        const hit = cache.get(cacheKey);
        if (hit && hit.expiresAt > now) {
          res.json({
            ...hit.data,
            cached: true,
            fetchedAt: hit.fetchedAt,
          });
          return;
        }
      }

      const { finalUrl, html } = await safeFetchHtml(rawUrl, options);
      const metadata = parseSafeLinkMetadata(html, finalUrl);
      const fetchedAt = new Date(now).toISOString();

      if (cache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey) cache.delete(oldestKey);
      }
      cache.set(cacheKey, {
        data: metadata,
        fetchedAt,
        expiresAt: now + CACHE_TTL_MS,
      });

      res.json({
        ...metadata,
        cached: false,
        fetchedAt,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
