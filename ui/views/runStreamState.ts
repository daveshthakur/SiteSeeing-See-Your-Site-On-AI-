export interface StructuredErrorInfo {
  code: string;
  retryable: boolean;
  retryAfterSeconds: number | null;
  userMessage: string;
}

export interface CircuitBreakerInfo {
  open: boolean;
  cooldownRemainingSeconds: number;
  consecutiveFailures: number;
  lastTriggerCode?: string | null;
}

export interface RunItemResult {
  promptId: string;
  promptText: string;
  sampleNumber: number;
  status: 'queued' | 'running' | 'succeeded' | 'reused' | 'failed' | 'blocked_quota';
  mode?: 'live_web' | 'model_memory';
  model?: string;
  answerId?: string;
  reusedFromAnswerId?: string;
  urls?: string[];
  fallbackReason?: string;
  error?: string;
  errorCode?: string;
  structuredError?: StructuredErrorInfo;
  stoppedEarly?: boolean;
}

export type RunStreamEvent =
  | {
      type: 'start';
      batchId: string;
      total: number;
      items: Array<{ promptId: string; promptText: string; sampleNumber: number }>;
    }
  | {
      type: 'item_start';
      index: number;
      promptId: string;
      sampleNumber: number;
    }
  | {
      type: 'item';
      index: number;
      completed: number;
      total: number;
      item: RunItemResult;
    }
  | {
      type: 'done';
      result: {
        batchId: string;
        items: RunItemResult[];
        summary: {
          total: number;
          succeeded: number;
          reused: number;
          failed: number;
          fallbackCount: number;
          primaryFailureCode?: string | null;
          stoppedEarly?: boolean;
        };
      };
    };

export function slotKey(promptId: string, sampleNumber: number): string {
  return `${promptId}::${sampleNumber}`;
}

/**
 * Formats a user-facing error message with its diagnostic code suffix,
 * e.g. "Gemini free-tier rate limit reached. Try again in 40 seconds. [GEMINI_RATE_LIMIT_429]".
 */
export function formatErrorWithCode(input: {
  userMessage?: string;
  error?: string;
  code?: string;
  errorCode?: string;
  structuredError?: StructuredErrorInfo;
}): string {
  const code = input.structuredError?.code ?? input.errorCode ?? input.code;
  const message =
    input.structuredError?.userMessage ??
    input.userMessage ??
    input.error ??
    'Unable to complete the live Gemini call right now.';

  if (!code) return message;
  const suffix = `[${code}]`;
  if (message.includes(suffix)) return message;
  return `${message} ${suffix}`;
}

/**
 * Formats the visible label for a single batch item row.
 * Waiting items always show "queued" and only switch to "running…" once started.
 */
export function getRunItemStatusLabel(status: RunItemResult['status']): string {
  switch (status) {
    case 'queued':
      return 'queued';
    case 'running':
      return 'running…';
    case 'succeeded':
      return 'saved';
    case 'reused':
      return 'reused';
    case 'blocked_quota':
      return 'blocked';
    case 'failed':
      return 'failed';
  }
}

/**
 * Applies an NDJSON stream event to the current list of RunItemResult rows.
 * Used for both fresh batches (matchByIndex = true) and targeted "Retry failed only" runs.
 */
export function applyRunStreamEvent(
  prevItems: RunItemResult[],
  event: RunStreamEvent,
  options: { matchBySlot?: boolean } = {}
): RunItemResult[] {
  if (event.type === 'start') {
    if (options.matchBySlot) {
      return prevItems;
    }
    return event.items.map((item) => ({
      promptId: item.promptId,
      promptText: item.promptText,
      sampleNumber: item.sampleNumber,
      status: 'queued',
    }));
  }

  if (event.type === 'item_start') {
    if (options.matchBySlot) {
      const targetKey = slotKey(event.promptId, event.sampleNumber);
      return prevItems.map((existing) =>
        slotKey(existing.promptId, existing.sampleNumber) === targetKey
          ? { ...existing, status: 'running' }
          : existing
      );
    }
    if (event.index < 0 || event.index >= prevItems.length) {
      return prevItems;
    }
    const next = [...prevItems];
    next[event.index] = { ...next[event.index], status: 'running' };
    return next;
  }

  if (event.type === 'item') {
    if (options.matchBySlot) {
      const targetKey = slotKey(event.item.promptId, event.item.sampleNumber);
      return prevItems.map((existing) =>
        slotKey(existing.promptId, existing.sampleNumber) === targetKey ? event.item : existing
      );
    }
    const next = [...prevItems];
    if (event.index >= 0 && event.index < next.length) {
      next[event.index] = event.item;
    } else {
      next.push(event.item);
    }
    return next;
  }

  if (event.type === 'done') {
    if (options.matchBySlot) {
      const byKey = new Map(
        event.result.items.map((item) => [slotKey(item.promptId, item.sampleNumber), item])
      );
      return prevItems.map(
        (existing) => byKey.get(slotKey(existing.promptId, existing.sampleNumber)) ?? existing
      );
    }
    return event.result.items;
  }

  return prevItems;
}

/**
 * Builds a concise run completion summary like:
 * "2 saved, 2 failed (GEMINI_RATE_LIMIT_429)" or "4 saved" or "2 saved, 2 reused".
 */
export function formatBatchCompletionSummary(items: RunItemResult[]): string {
  const saved = items.filter((i) => i.status === 'succeeded').length;
  const reused = items.filter((i) => i.status === 'reused').length;
  const failedItems = items.filter((i) => i.status === 'failed');
  const failed = failedItems.length;

  const parts: string[] = [`${saved} saved`];
  if (reused > 0) {
    parts.push(`${reused} reused`);
  }
  if (failed > 0) {
    const codes = Array.from(
      new Set(
        failedItems
          .map((i) => i.structuredError?.code ?? i.errorCode)
          .filter((c): c is string => Boolean(c))
      )
    );
    const reasonSuffix = codes.length > 0 ? ` (${codes.join(', ')})` : '';
    parts.push(`${failed} failed${reasonSuffix}`);
  }
  return parts.join(', ');
}
