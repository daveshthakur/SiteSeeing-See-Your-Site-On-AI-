import crypto from 'node:crypto';
import { CACHE_HOURS } from '../config/limits.ts';
import type { AnswerMode, CacheEntry } from '../analysis/types.ts';
import { normalizePromptKey } from '../analysis/normalize.ts';

export function buildCacheKey(params: {
  promptText: string;
  mode: AnswerMode;
  modelId: string;
  sampleIndex: number;
}): string {
  const canonical = JSON.stringify({
    p: normalizePromptKey(params.promptText),
    m: params.mode,
    id: params.modelId,
    s: params.sampleIndex,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function isCacheValid(entry: CacheEntry | undefined, now = new Date()): entry is CacheEntry {
  if (!entry) return false;
  return new Date(entry.expiresAt).getTime() > now.getTime();
}

export function createCacheEntry(
  key: string,
  answer: CacheEntry['answer'],
  now = new Date()
): CacheEntry {
  const expiresAt = new Date(now.getTime() + CACHE_HOURS * 60 * 60 * 1000).toISOString();
  return {
    key,
    answer,
    cachedAt: now.toISOString(),
    expiresAt,
  };
}

export function pruneExpiredCache(
  cache: Record<string, CacheEntry>,
  now = new Date()
): Record<string, CacheEntry> {
  const next: Record<string, CacheEntry> = {};
  for (const [k, entry] of Object.entries(cache)) {
    if (isCacheValid(entry, now)) {
      next[k] = entry;
    }
  }
  return next;
}
