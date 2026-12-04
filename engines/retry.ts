import { MAX_RETRIES, REQUEST_TIMEOUT_MS, RETRY_BASE_MS } from '../config/limits.ts';

export interface RetryOptions {
  maxRetries?: number;
  baseMs?: number;
  timeoutMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getErrorStatusCode(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null) {
    const maybe = error as { status?: unknown; code?: unknown; statusCode?: unknown };
    if (typeof maybe.status === 'number') return maybe.status;
    if (typeof maybe.statusCode === 'number') return maybe.statusCode;
    if (typeof maybe.code === 'number') return maybe.code;
  }
  if (error instanceof Error) {
    const match = /\b(429|500|502|503|504)\b/.exec(error.message);
    if (match) return Number(match[1]);
  }
  return undefined;
}

export function isRetryableError(error: unknown): boolean {
  const status = getErrorStatusCode(error);
  if (status === 429 || status === 503 || status === 500 || status === 502 || status === 504) {
    return true;
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return (
      msg.includes('429') ||
      msg.includes('503') ||
      msg.includes('resource_exhausted') ||
      msg.includes('rate limit') ||
      msg.includes('service unavailable') ||
      msg.includes('temporarily unavailable') ||
      msg.includes('overloaded') ||
      msg.includes('timeout') ||
      msg.includes('timed out') ||
      msg.includes('econnreset') ||
      msg.includes('fetch failed')
    );
  }
  return false;
}

export async function withTimeout<T>(promise: Promise<T>, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Upstream model request timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? MAX_RETRIES;
  const baseMs = options.baseMs ?? RETRY_BASE_MS;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const sleep = options.sleepFn ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await withTimeout(operation(), timeoutMs);
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || !isRetryableError(error)) {
        throw error;
      }
      const jitter = options.sleepFn ? 0 : Math.floor(Math.random() * 150);
      await sleep(baseMs * Math.pow(2, attempt) + jitter);
    }
  }
  throw lastError;
}
