import { GEMINI_TIMEOUT_MS, MAX_RETRIES, RETRY_BASE_MS } from '../config/limits.ts';
import {
  classifyGeminiError,
  GeminiError,
  isRetryableGeminiCode,
  type ClassifiedGeminiError,
} from '../server/geminiDiagnostics.ts';

export interface RetryOptions {
  maxRetries?: number;
  /** Maximum retries specifically for TIMEOUT errors (default 1, capped at 1). */
  maxTimeoutRetries?: number;
  baseMs?: number;
  timeoutMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  /** Random generator returning [0, 1) for jitter. Defaults to 0 when custom sleepFn is passed without randomFn. */
  randomFn?: () => number;
  /** Respect server-returned retryAfterSeconds on 429 responses (default true). */
  respectRetryAfter?: boolean;
  /** Optional hook called after each failed attempt before deciding whether to retry. */
  onAttemptFailure?: (info: {
    attempt: number;
    error: unknown;
    classified: ClassifiedGeminiError;
    willRetry: boolean;
    delayMs: number;
  }) => void;
  /** Whether grounding was requested (so grounding billing/quota errors are classified immediately as non-retryable). */
  useGrounding?: boolean;
  /** Optional predicate to abort further retries (e.g. when upstream circuit breaker opens). */
  shouldStopRetrying?: (classified: ClassifiedGeminiError) => boolean;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getErrorStatusCode(error: unknown): number | undefined {
  if (error instanceof GeminiError) {
    return error.httpStatus ?? error.statusCode;
  }
  if (typeof error === 'object' && error !== null) {
    const maybe = error as { status?: unknown; code?: unknown; statusCode?: unknown };
    if (typeof maybe.status === 'number') return maybe.status;
    if (typeof maybe.statusCode === 'number') return maybe.statusCode;
    if (typeof maybe.code === 'number') return maybe.code;
  }
  if (error instanceof Error) {
    const match = /\b(400|401|402|403|404|408|429|500|502|503|504)\b/.exec(error.message);
    if (match) return Number(match[1]);
  }
  return undefined;
}

/**
 * Only retryable upstream codes (GEMINI_RATE_LIMIT_429, GEMINI_SERVER_5XX, TIMEOUT)
 * may be retried. Never retries 400, 403, 404, safety blocks, or quota-exhausted errors.
 */
export function isRetryableError(
  error: unknown,
  context: { useGrounding?: boolean } = {}
): boolean {
  if (error instanceof GeminiError) {
    return error.retryable && !error.coolingDown;
  }
  const classified = classifyGeminiError(error, context);
  return isRetryableGeminiCode(classified.code);
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs = GEMINI_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Upstream model request timed out after ${Math.round(timeoutMs / 1000)}s.`);
      err.name = 'TimeoutError';
      reject(err);
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function withRetry<T>(
  operation: (attemptNumber: number) => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxRetries = Math.max(0, Math.min(2, options.maxRetries ?? MAX_RETRIES));
  const maxTimeoutRetries = Math.max(0, Math.min(1, options.maxTimeoutRetries ?? 1));
  const baseMs = options.baseMs ?? RETRY_BASE_MS;
  const timeoutMs = options.timeoutMs ?? GEMINI_TIMEOUT_MS;
  const sleep = options.sleepFn ?? defaultSleep;
  const respectRetryAfter = options.respectRetryAfter ?? true;
  const jitterFn = options.randomFn ?? (options.sleepFn ? () => 0 : Math.random);

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const attemptNumber = attempt + 1;
    try {
      return await withTimeout(operation(attemptNumber), timeoutMs);
    } catch (error) {
      lastError = error;
      const classified = classifyGeminiError(error, { useGrounding: options.useGrounding });
      const retryable = isRetryableError(error, { useGrounding: options.useGrounding });
      const stopped = options.shouldStopRetrying?.(classified) ?? false;
      const allowedRetriesForCode =
        classified.code === 'TIMEOUT' ? Math.min(maxRetries, maxTimeoutRetries) : maxRetries;
      const willRetry = attempt < allowedRetriesForCode && retryable && !stopped;

      let delayMs = 0;
      if (willRetry) {
        const jitter = Math.floor(Math.max(0, Math.min(0.999, jitterFn())) * 250);
        if (
          respectRetryAfter &&
          classified.code === 'GEMINI_RATE_LIMIT_429' &&
          classified.retryAfterSeconds !== null &&
          classified.retryAfterSeconds > 0
        ) {
          delayMs = classified.retryAfterSeconds * 1000 + jitter;
        } else {
          delayMs = baseMs * Math.pow(2, attempt) + jitter;
        }
      }

      options.onAttemptFailure?.({
        attempt: attemptNumber,
        error,
        classified,
        willRetry,
        delayMs,
      });

      if (!willRetry) {
        throw error;
      }

      await sleep(delayMs);
    }
  }
  throw lastError;
}
