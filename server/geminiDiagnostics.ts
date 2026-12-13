import { loadGeminiRuntimeConfig } from './geminiConfig.ts';
import {
  GlobalCircuitBreakerError,
  serverGlobalCircuitBreaker,
} from './globalCircuitBreaker.ts';

export type GeminiErrorCode =
  | 'KILL_SWITCH_ON'
  | 'GLOBAL_CAP_REACHED'
  | 'USER_CAP_REACHED'
  | 'CONFIG_MISSING_KEY'
  | 'GEMINI_AUTH_403'
  | 'GEMINI_MODEL_NOT_FOUND_404'
  | 'GEMINI_RATE_LIMIT_429'
  | 'GEMINI_QUOTA_EXHAUSTED'
  | 'GEMINI_SAFETY_BLOCK'
  | 'GEMINI_BAD_REQUEST_400'
  | 'GEMINI_SERVER_5XX'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'GROUNDING_NOT_AVAILABLE'
  | 'HEALTHCHECK_RATE_LIMITED'
  | 'UNKNOWN';

export interface ClassifiedGeminiError {
  code: GeminiErrorCode;
  httpStatus: number | null;
  googleStatus: string | null;
  retryAfterSeconds: number | null;
  redactedMessage: string;
}

export interface StructuredGeminiError {
  code: GeminiErrorCode;
  retryable: boolean;
  retryAfterSeconds: number | null;
  userMessage: string;
}

export interface GeminiFailureLogEntry {
  code: GeminiErrorCode;
  httpStatus: number | null;
  googleStatus: string | null;
  retryAfterSeconds: number | null;
  redactedMessage: string;
  model: string;
  useGrounding: boolean;
  attempt: number;
  durationMs: number;
}

export interface GeminiConfigReport {
  GEMINI_API_KEY: 'present' | 'missing';
  AI_KILL_SWITCH: {
    rawType: string;
    parsedValue: boolean;
  };
  GLOBAL_DAILY_GEMINI_CAP: number;
  globalCountUsedToday: number;
  USE_GROUNDING: boolean;
  model: string;
  fallbackModel: string;
  thinking: string;
  timeoutMs: number;
  concurrency: number;
  minIntervalMs: number;
}

const MAX_REDACTED_MESSAGE_LEN = 260;

const RETRYABLE_ERROR_CODES = new Set<GeminiErrorCode>([
  'GEMINI_RATE_LIMIT_429',
  'GEMINI_SERVER_5XX',
  'TIMEOUT',
]);

export function isRetryableGeminiCode(code: GeminiErrorCode): boolean {
  return RETRYABLE_ERROR_CODES.has(code);
}

/**
 * Redacts API keys, bearer tokens, URL query secrets, credentials, and emails
 * from error messages before logging. Never logs prompt text or user data.
 */
export function redactSensitiveErrorText(raw: string): string {
  if (!raw) return 'No error message provided.';

  let text = raw.replace(/\s+/g, ' ').trim();

  // Redact active runtime secrets if present verbatim
  const runtimeSecrets = [process.env.GEMINI_API_KEY, process.env.PAGESPEED_API_KEY];
  for (const secret of runtimeSecrets) {
    const trimmed = secret?.trim();
    if (trimmed && trimmed.length >= 6) {
      text = text.split(trimmed).join('[REDACTED_KEY]');
    }
  }

  // Redact common secret patterns
  text = text
    .replace(/\bAIza[0-9A-Za-z\-_]{12,}\b/g, '[REDACTED_KEY]')
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*\b/gi, 'Bearer [REDACTED]')
    .replace(/([?&](?:key|api_key|apikey|token|access_token|secret)=)[^&\s"'<>]+/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1[REDACTED]:[REDACTED]@')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]');

  if (text.length > MAX_REDACTED_MESSAGE_LEN) {
    text = `${text.slice(0, MAX_REDACTED_MESSAGE_LEN - 1)}…`;
  }

  return text;
}

interface ParsedGoogleErrorEnvelope {
  httpStatus: number | null;
  googleStatus: string | null;
  message: string;
  reasons: string[];
  retryAfterSeconds: number | null;
  quotaMetricText: string;
  errorCodeString: string | null;
  networkCauseCode: string | null;
}

function parseSecondsFromDuration(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.ceil(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const secMatch = /^([0-9]+(?:\.[0-9]+)?)s?$/i.exec(trimmed);
    if (secMatch) {
      const n = Number(secMatch[1]);
      if (Number.isFinite(n) && n >= 0) return Math.ceil(n);
    }
    const minSecMatch = /^(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i.exec(trimmed);
    if (minSecMatch && (minSecMatch[1] || minSecMatch[2])) {
      const mins = minSecMatch[1] ? Number(minSecMatch[1]) : 0;
      const secs = minSecMatch[2] ? Number(minSecMatch[2]) : 0;
      return Math.ceil(mins * 60 + secs);
    }
  }
  return null;
}

function parseRetryDelayFromMessage(message: string): number | null {
  const patterns = [
    /retry\s+in\s+([0-9]+(?:\.[0-9]+)?)\s*s(?:ec(?:ond)?s?)?/i,
    /retry\s+after\s+([0-9]+(?:\.[0-9]+)?)\s*s(?:ec(?:ond)?s?)?/i,
    /retryDelay["']?\s*[:=]\s*["']?([0-9]+(?:\.[0-9]+)?)s?/i,
  ];
  for (const re of patterns) {
    const m = re.exec(message);
    if (m) {
      const parsed = Number(m[1]);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.ceil(parsed);
      }
    }
  }
  return null;
}

function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore non-JSON error messages
  }
  return null;
}

function extractDetailsMetadata(details: unknown): {
  reasons: string[];
  retryAfterSeconds: number | null;
  quotaMetricText: string;
} {
  const reasons: string[] = [];
  let retryAfterSeconds: number | null = null;
  const quotaParts: string[] = [];

  if (!Array.isArray(details)) {
    return { reasons, retryAfterSeconds, quotaMetricText: '' };
  }

  for (const item of details) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.reason === 'string' && rec.reason.trim()) {
      reasons.push(rec.reason.trim());
    }
    if (rec.retryDelay !== undefined && retryAfterSeconds === null) {
      retryAfterSeconds = parseSecondsFromDuration(rec.retryDelay);
    }
    if (Array.isArray(rec.violations)) {
      for (const v of rec.violations) {
        if (!v || typeof v !== 'object') continue;
        const vRec = v as Record<string, unknown>;
        if (typeof vRec.quotaMetric === 'string') quotaParts.push(vRec.quotaMetric);
        if (typeof vRec.quotaId === 'string') quotaParts.push(vRec.quotaId);
        if (typeof vRec.description === 'string') quotaParts.push(vRec.description);
        if (typeof vRec.quotaValue === 'string' || typeof vRec.quotaValue === 'number') {
          quotaParts.push(`quotaValue:${String(vRec.quotaValue)}`);
        }
      }
    }
  }

  return {
    reasons,
    retryAfterSeconds,
    quotaMetricText: quotaParts.join(' '),
  };
}

function extractGoogleErrorEnvelope(error: unknown): ParsedGoogleErrorEnvelope {
  let httpStatus: number | null = null;
  let googleStatus: string | null = null;
  let message = error instanceof Error ? error.message : String(error ?? '');
  let reasons: string[] = [];
  let retryAfterSeconds: number | null = null;
  let quotaMetricText = '';
  let errorCodeString: string | null = null;
  let networkCauseCode: string | null = null;

  const inspectObject = (obj: Record<string, unknown>) => {
    for (const key of ['status', 'statusCode', 'httpStatus', 'code'] as const) {
      const val = obj[key];
      if (typeof val === 'number' && val >= 100 && val <= 599 && httpStatus === null) {
        httpStatus = val;
      }
    }

    if (typeof obj.status === 'string' && /^[A-Z_]{3,40}$/.test(obj.status.trim()) && !googleStatus) {
      googleStatus = obj.status.trim();
    }
    if (typeof obj.code === 'string' && obj.code.trim() && !errorCodeString) {
      errorCodeString = obj.code.trim();
    }

    const headers = obj.headers as Record<string, unknown> | undefined;
    if (headers && typeof headers === 'object' && retryAfterSeconds === null) {
      const ra = headers['retry-after'] ?? headers['Retry-After'];
      if (ra !== undefined) {
        retryAfterSeconds = parseSecondsFromDuration(ra);
      }
    }

    if (obj.retryAfterSeconds !== undefined && retryAfterSeconds === null) {
      retryAfterSeconds = parseSecondsFromDuration(obj.retryAfterSeconds);
    }

    if (Array.isArray(obj.details)) {
      const extracted = extractDetailsMetadata(obj.details);
      reasons = [...reasons, ...extracted.reasons];
      if (retryAfterSeconds === null && extracted.retryAfterSeconds !== null) {
        retryAfterSeconds = extracted.retryAfterSeconds;
      }
      if (extracted.quotaMetricText) {
        quotaMetricText = `${quotaMetricText} ${extracted.quotaMetricText}`.trim();
      }
    }

    if (typeof obj.message === 'string' && obj.message.trim()) {
      const innerJson = tryParseJsonObject(obj.message);
      if (innerJson) {
        inspectObject(innerJson);
        const innerErr = innerJson.error as Record<string, unknown> | undefined;
        if (innerErr && typeof innerErr === 'object') {
          inspectObject(innerErr);
          if (typeof innerErr.message === 'string' && innerErr.message.trim()) {
            message = innerErr.message.trim();
          }
        } else if (typeof innerJson.message === 'string' && innerJson.message.trim()) {
          message = innerJson.message.trim();
        }
      } else {
        message = obj.message.trim();
      }
    }

    if (obj.error && typeof obj.error === 'object' && !Array.isArray(obj.error)) {
      inspectObject(obj.error as Record<string, unknown>);
    }

    if (obj.cause && typeof obj.cause === 'object' && !Array.isArray(obj.cause)) {
      const causeRec = obj.cause as Record<string, unknown>;
      if (typeof causeRec.code === 'string' && !networkCauseCode) {
        networkCauseCode = causeRec.code;
      }
      if (causeRec.cause && typeof causeRec.cause === 'object') {
        const deepCause = causeRec.cause as Record<string, unknown>;
        if (typeof deepCause.code === 'string' && !networkCauseCode) {
          networkCauseCode = deepCause.code;
        }
      }
    }
  };

  if (typeof error === 'object' && error !== null) {
    inspectObject(error as Record<string, unknown>);
  } else if (typeof error === 'string') {
    const parsed = tryParseJsonObject(error);
    if (parsed) inspectObject(parsed);
  }

  if (httpStatus === null) {
    const statusMatch = /\b(400|401|402|403|404|408|429|500|502|503|504)\b/.exec(message);
    if (statusMatch) httpStatus = Number(statusMatch[1]);
  }
  if (!googleStatus) {
    const gMatch =
      /\b(INVALID_ARGUMENT|PERMISSION_DENIED|UNAUTHENTICATED|NOT_FOUND|RESOURCE_EXHAUSTED|FAILED_PRECONDITION|INTERNAL|UNAVAILABLE|DEADLINE_EXCEEDED)\b/.exec(
        `${message} ${error instanceof Error ? error.message : ''}`
      );
    if (gMatch) googleStatus = gMatch[1];
  }
  if (retryAfterSeconds === null) {
    retryAfterSeconds = parseRetryDelayFromMessage(
      `${message} ${error instanceof Error ? error.message : ''}`
    );
  }

  return {
    httpStatus,
    googleStatus,
    message,
    reasons,
    retryAfterSeconds,
    quotaMetricText,
    errorCodeString,
    networkCauseCode,
  };
}

export function isSafetyBlockResponse(response: unknown): { blocked: boolean; reason: string | null } {
  if (!response || typeof response !== 'object') return { blocked: false, reason: null };
  const rec = response as {
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{ finishReason?: string }>;
  };

  const blockReason = rec.promptFeedback?.blockReason?.trim();
  if (blockReason && blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
    return { blocked: true, reason: blockReason };
  }

  const finishReason = rec.candidates?.[0]?.finishReason?.trim();
  if (
    finishReason &&
    ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'IMAGE_SAFETY'].includes(
      finishReason
    )
  ) {
    return { blocked: true, reason: finishReason };
  }

  return { blocked: false, reason: null };
}

/**
 * Classifies any Gemini / live-run failure into one safe, stable error code
 * plus HTTP status, Google status string, retry delay, and redacted message.
 */
export function classifyGeminiError(
  error: unknown,
  context: { useGrounding?: boolean; response?: unknown } = {}
): ClassifiedGeminiError {
  // 0. Preserve already-classified GeminiError directly
  if (error instanceof GeminiError) {
    return {
      code: error.code,
      httpStatus: error.httpStatus,
      googleStatus: error.googleStatus,
      retryAfterSeconds: error.retryAfterSeconds,
      redactedMessage: redactSensitiveErrorText(error.userMessage),
    };
  }

  // 0b. Check response-level safety block if provided
  const safetyResp = isSafetyBlockResponse(context.response);
  if (safetyResp.blocked) {
    return {
      code: 'GEMINI_SAFETY_BLOCK',
      httpStatus: null,
      googleStatus: safetyResp.reason ?? 'SAFETY',
      retryAfterSeconds: null,
      redactedMessage: redactSensitiveErrorText(
        `Gemini blocked the response due to safety filters (${safetyResp.reason ?? 'SAFETY'}).`
      ),
    };
  }

  // 1. Server-side kill switch & global cap errors
  if (error instanceof GlobalCircuitBreakerError) {
    if (error.code === 'AI_KILL_SWITCH_ACTIVE') {
      return {
        code: 'KILL_SWITCH_ON',
        httpStatus: error.statusCode,
        googleStatus: null,
        retryAfterSeconds: null,
        redactedMessage: redactSensitiveErrorText(error.message),
      };
    }
    return {
      code: 'GLOBAL_CAP_REACHED',
      httpStatus: error.statusCode,
      googleStatus: null,
      retryAfterSeconds: null,
      redactedMessage: redactSensitiveErrorText(error.message),
    };
  }

  const env = extractGoogleErrorEnvelope(error);
  const combined = `${env.message} ${env.reasons.join(' ')} ${env.quotaMetricText}`.toLowerCase();
  const redactedMessage = redactSensitiveErrorText(env.message);

  // 2. Explicit app-level cap/kill-switch codes
  if (env.errorCodeString === 'AI_KILL_SWITCH_ACTIVE' || env.errorCodeString === 'KILL_SWITCH_ON') {
    return {
      code: 'KILL_SWITCH_ON',
      httpStatus: env.httpStatus ?? 503,
      googleStatus: env.googleStatus,
      retryAfterSeconds: null,
      redactedMessage,
    };
  }
  if (
    env.errorCodeString === 'GLOBAL_DAILY_AI_CAP_REACHED' ||
    env.errorCodeString === 'GLOBAL_CAP_REACHED'
  ) {
    return {
      code: 'GLOBAL_CAP_REACHED',
      httpStatus: env.httpStatus ?? 429,
      googleStatus: env.googleStatus,
      retryAfterSeconds: null,
      redactedMessage,
    };
  }
  if (
    env.errorCodeString === 'DAILY_LIVE_CAP_REACHED' ||
    env.errorCodeString === 'USER_CAP_REACHED'
  ) {
    return {
      code: 'USER_CAP_REACHED',
      httpStatus: env.httpStatus ?? 429,
      googleStatus: env.googleStatus,
      retryAfterSeconds: null,
      redactedMessage,
    };
  }

  // 3. Missing API key config
  if (
    env.errorCodeString === 'CONFIG_MISSING_KEY' ||
    combined.includes('gemini_api_key is not configured') ||
    combined.includes('api key must be set') ||
    combined.includes('missing api key')
  ) {
    return {
      code: 'CONFIG_MISSING_KEY',
      httpStatus: env.httpStatus ?? 503,
      googleStatus: env.googleStatus,
      retryAfterSeconds: null,
      redactedMessage,
    };
  }

  // 4. Safety blocks reported via error
  if (
    combined.includes('safety') ||
    combined.includes('prohibited_content') ||
    combined.includes('blocked due to') ||
    combined.includes('blockreason') ||
    combined.includes('candidate was blocked')
  ) {
    return {
      code: 'GEMINI_SAFETY_BLOCK',
      httpStatus: env.httpStatus,
      googleStatus: env.googleStatus ?? 'SAFETY',
      retryAfterSeconds: null,
      redactedMessage,
    };
  }

  // 5. Invalid API key or restricted key / auth failure (400 API_KEY_INVALID or 401/403)
  const isInvalidKey =
    env.reasons.some((r) =>
      /API_KEY_INVALID|API_KEY_SERVICE_BLOCKED|API_KEY_HTTP_REFERRER_BLOCKED|API_KEY_IP_ADDRESS_BLOCKED/i.test(
        r
      )
    ) ||
    combined.includes('api_key_invalid') ||
    combined.includes('api key not valid') ||
    combined.includes('invalid api key') ||
    combined.includes('api key expired') ||
    combined.includes('api_key_service_blocked');

  if (isInvalidKey) {
    return {
      code: 'GEMINI_AUTH_403',
      httpStatus: env.httpStatus ?? 400,
      googleStatus: env.googleStatus ?? 'INVALID_ARGUMENT',
      retryAfterSeconds: null,
      redactedMessage,
    };
  }

  // 6. Grounding specifically unavailable/blocked when useGrounding=true
  if (
    context.useGrounding &&
    (env.httpStatus === 402 ||
      combined.includes('google_search') ||
      combined.includes('grounding') ||
      combined.includes('search tool') ||
      (combined.includes('search') &&
        (combined.includes('not supported') ||
          combined.includes('billing') ||
          combined.includes('quota') ||
          combined.includes('permission'))))
  ) {
    return {
      code: 'GROUNDING_NOT_AVAILABLE',
      httpStatus: env.httpStatus,
      googleStatus: env.googleStatus,
      retryAfterSeconds: env.retryAfterSeconds,
      redactedMessage,
    };
  }

  // 7. Auth / permission denied (401 / 403)
  if (
    env.httpStatus === 401 ||
    env.httpStatus === 403 ||
    env.googleStatus === 'PERMISSION_DENIED' ||
    env.googleStatus === 'UNAUTHENTICATED'
  ) {
    return {
      code: 'GEMINI_AUTH_403',
      httpStatus: env.httpStatus ?? 403,
      googleStatus: env.googleStatus ?? 'PERMISSION_DENIED',
      retryAfterSeconds: null,
      redactedMessage,
    };
  }

  // 8. Model not found (404)
  if (
    env.httpStatus === 404 ||
    env.googleStatus === 'NOT_FOUND' ||
    (combined.includes('models/') && combined.includes('not found')) ||
    combined.includes('is not found for api version')
  ) {
    return {
      code: 'GEMINI_MODEL_NOT_FOUND_404',
      httpStatus: env.httpStatus ?? 404,
      googleStatus: env.googleStatus ?? 'NOT_FOUND',
      retryAfterSeconds: null,
      redactedMessage,
    };
  }

  // 9. Rate limit (429) vs Quota exhausted
  if (
    env.httpStatus === 429 ||
    env.googleStatus === 'RESOURCE_EXHAUSTED' ||
    combined.includes('resource_exhausted') ||
    combined.includes('rate limit') ||
    combined.includes('too many requests') ||
    combined.includes('quota exceeded')
  ) {
    const looksLikeHardQuotaExhausted =
      combined.includes('limit: 0') ||
      combined.includes('quotavalue:0') ||
      combined.includes('perday') ||
      combined.includes('per_day') ||
      combined.includes('daily quota') ||
      (combined.includes('exceeded your current quota') &&
        env.retryAfterSeconds === null &&
        !combined.includes('per minute') &&
        !combined.includes('perminute'));

    if (looksLikeHardQuotaExhausted) {
      return {
        code: 'GEMINI_QUOTA_EXHAUSTED',
        httpStatus: env.httpStatus ?? 429,
        googleStatus: env.googleStatus ?? 'RESOURCE_EXHAUSTED',
        retryAfterSeconds: env.retryAfterSeconds,
        redactedMessage,
      };
    }

    return {
      code: 'GEMINI_RATE_LIMIT_429',
      httpStatus: env.httpStatus ?? 429,
      googleStatus: env.googleStatus ?? 'RESOURCE_EXHAUSTED',
      retryAfterSeconds: env.retryAfterSeconds,
      redactedMessage,
    };
  }

  // 10. Bad Request (400 / INVALID_ARGUMENT)
  if (env.httpStatus === 400 || env.googleStatus === 'INVALID_ARGUMENT') {
    return {
      code: 'GEMINI_BAD_REQUEST_400',
      httpStatus: env.httpStatus ?? 400,
      googleStatus: env.googleStatus ?? 'INVALID_ARGUMENT',
      retryAfterSeconds: null,
      redactedMessage,
    };
  }

  // 11. Timeouts (client or upstream)
  const errName = error instanceof Error ? error.name : '';
  if (
    errName === 'AbortError' ||
    errName === 'TimeoutError' ||
    env.httpStatus === 408 ||
    env.httpStatus === 504 ||
    env.googleStatus === 'DEADLINE_EXCEEDED' ||
    env.networkCauseCode === 'ETIMEDOUT' ||
    env.networkCauseCode === 'UND_ERR_HEADERS_TIMEOUT' ||
    env.networkCauseCode === 'UND_ERR_CONNECT_TIMEOUT' ||
    combined.includes('timed out') ||
    combined.includes('timeout')
  ) {
    return {
      code: 'TIMEOUT',
      httpStatus: env.httpStatus,
      googleStatus: env.googleStatus,
      retryAfterSeconds: null,
      redactedMessage,
    };
  }

  // 12. Upstream 5xx server errors
  if (
    (env.httpStatus !== null && env.httpStatus >= 500 && env.httpStatus <= 599) ||
    env.googleStatus === 'INTERNAL' ||
    env.googleStatus === 'UNAVAILABLE' ||
    combined.includes('overloaded') ||
    combined.includes('service unavailable')
  ) {
    return {
      code: 'GEMINI_SERVER_5XX',
      httpStatus: env.httpStatus ?? 503,
      googleStatus: env.googleStatus ?? 'UNAVAILABLE',
      retryAfterSeconds: env.retryAfterSeconds,
      redactedMessage,
    };
  }

  // 13. Network / DNS / Socket errors
  const networkCodes = new Set([
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'EAI_AGAIN',
    'ENETUNREACH',
    'EHOSTUNREACH',
    'EPIPE',
    'UND_ERR_SOCKET',
  ]);
  if (
    (env.networkCauseCode && networkCodes.has(env.networkCauseCode)) ||
    (env.errorCodeString && networkCodes.has(env.errorCodeString)) ||
    combined.includes('fetch failed') ||
    combined.includes('econnreset') ||
    combined.includes('econnrefused') ||
    combined.includes('enotfound') ||
    combined.includes('socket hang up') ||
    combined.includes('network error')
  ) {
    return {
      code: 'NETWORK',
      httpStatus: env.httpStatus,
      googleStatus: env.googleStatus,
      retryAfterSeconds: null,
      redactedMessage,
    };
  }

  return {
    code: 'UNKNOWN',
    httpStatus: env.httpStatus,
    googleStatus: env.googleStatus,
    retryAfterSeconds: env.retryAfterSeconds,
    redactedMessage,
  };
}

export function toStructuredGeminiError(
  classified: ClassifiedGeminiError,
  opts: { model?: string; coolingDown?: boolean; overrideMessage?: string } = {}
): StructuredGeminiError {
  const retryAfter = classified.retryAfterSeconds;
  const retryable = opts.coolingDown ? false : isRetryableGeminiCode(classified.code);

  if (opts.overrideMessage) {
    return {
      code: classified.code,
      retryable,
      retryAfterSeconds: retryAfter,
      userMessage: opts.overrideMessage,
    };
  }

  if (opts.coolingDown) {
    const secs = retryAfter && retryAfter > 0 ? retryAfter : 60;
    return {
      code: classified.code,
      retryable: false,
      retryAfterSeconds: secs,
      userMessage: `Gemini is temporarily cooling down after repeated upstream errors. Try again in ${secs} seconds.`,
    };
  }

  let userMessage: string;
  switch (classified.code) {
    case 'KILL_SWITCH_ON':
      userMessage =
        'Live AI checks are temporarily paused to protect shared service capacity. Demo Mode and pasted answers remain available.';
      break;
    case 'GLOBAL_CAP_REACHED':
      userMessage =
        'Today’s shared live AI allowance has been reached. Try again after midnight UTC or paste answers instead.';
      break;
    case 'USER_CAP_REACHED':
      userMessage =
        'Your daily live answer cap has been reached. Try again after midnight UTC or paste answers instead.';
      break;
    case 'CONFIG_MISSING_KEY':
      userMessage =
        'The server Gemini API key is missing. Add GEMINI_API_KEY in Settings > Secrets, or paste answers instead.';
      break;
    case 'GEMINI_AUTH_403':
      userMessage =
        'The server Gemini API key was rejected (invalid or restricted). Check GEMINI_API_KEY in Settings > Secrets, or paste answers instead.';
      break;
    case 'GEMINI_MODEL_NOT_FOUND_404':
      userMessage = opts.model
        ? `Gemini model "${opts.model}" was not found or is unavailable. Check GEMINI_MODEL in config, or paste answers instead.`
        : 'The configured Gemini model was not found or is unavailable. Check GEMINI_MODEL in config, or paste answers instead.';
      break;
    case 'GEMINI_RATE_LIMIT_429':
      userMessage =
        retryAfter && retryAfter > 0
          ? `Gemini free-tier rate limit reached. Try again in ${retryAfter} seconds.`
          : 'Gemini free-tier rate limit reached. Wait briefly and try again, or paste answers instead.';
      break;
    case 'GEMINI_QUOTA_EXHAUSTED':
      userMessage =
        'The Gemini API quota for this key is exhausted. Check your Google AI billing/quota, or paste answers instead.';
      break;
    case 'GEMINI_SAFETY_BLOCK':
      userMessage =
        'Gemini blocked this answer due to safety filters. Try rephrasing the prompt or paste an answer instead.';
      break;
    case 'GEMINI_BAD_REQUEST_400':
      userMessage =
        'Gemini rejected this request (400). Check the prompt or model configuration, or paste answers instead.';
      break;
    case 'GEMINI_SERVER_5XX':
      userMessage =
        'Gemini servers are temporarily overloaded or unavailable. Try again in a moment, or paste answers instead.';
      break;
    case 'TIMEOUT':
      userMessage =
        'Gemini took too long to respond and timed out. Try again in a moment, or paste answers instead.';
      break;
    case 'NETWORK':
      userMessage =
        'Unable to reach the Gemini API due to a network error. Check connectivity and try again, or paste answers instead.';
      break;
    case 'GROUNDING_NOT_AVAILABLE':
      userMessage =
        'Google Search grounding is not available on this API plan or key. Run without grounding or paste real chat answers instead.';
      break;
    case 'HEALTHCHECK_RATE_LIMITED':
      userMessage =
        retryAfter && retryAfter > 0
          ? `Connection check is limited to once per minute. Try again in ${retryAfter} seconds.`
          : 'Connection check is limited to once per minute. Wait briefly and try again.';
      break;
    default:
      userMessage =
        'Unable to complete the live Gemini API call right now. Try again or paste answers instead.';
      break;
  }

  return {
    code: classified.code,
    retryable,
    retryAfterSeconds: retryAfter,
    userMessage,
  };
}

export function formatStructuredErrorMessage(err: StructuredGeminiError): string {
  return `${err.userMessage} [${err.code}]`;
}

export function httpStatusForGeminiCode(code: GeminiErrorCode, fallback?: number | null): number {
  switch (code) {
    case 'KILL_SWITCH_ON':
    case 'CONFIG_MISSING_KEY':
    case 'GEMINI_SERVER_5XX':
      return 503;
    case 'GLOBAL_CAP_REACHED':
    case 'USER_CAP_REACHED':
    case 'GEMINI_RATE_LIMIT_429':
    case 'GEMINI_QUOTA_EXHAUSTED':
    case 'HEALTHCHECK_RATE_LIMITED':
      return 429;
    case 'GEMINI_AUTH_403':
      return 403;
    case 'GEMINI_MODEL_NOT_FOUND_404':
      return 404;
    case 'GEMINI_BAD_REQUEST_400':
      return 400;
    case 'GEMINI_SAFETY_BLOCK':
      return 422;
    case 'TIMEOUT':
      return 504;
    default:
      return fallback && fallback >= 400 && fallback < 600 ? fallback : 502;
  }
}

export class GeminiError extends Error {
  readonly statusCode: number;
  readonly code: GeminiErrorCode;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;
  readonly userMessage: string;
  readonly httpStatus: number | null;
  readonly googleStatus: string | null;
  readonly model?: string;
  readonly coolingDown: boolean;

  constructor(params: {
    code: GeminiErrorCode;
    retryable: boolean;
    retryAfterSeconds: number | null;
    userMessage: string;
    statusCode?: number;
    httpStatus?: number | null;
    googleStatus?: string | null;
    model?: string;
    coolingDown?: boolean;
  }) {
    super(params.userMessage);
    this.name = 'GeminiError';
    this.code = params.code;
    this.retryable = params.retryable;
    this.retryAfterSeconds = params.retryAfterSeconds;
    this.userMessage = params.userMessage;
    this.httpStatus = params.httpStatus ?? null;
    this.googleStatus = params.googleStatus ?? null;
    this.statusCode = params.statusCode ?? httpStatusForGeminiCode(params.code, params.httpStatus);
    this.model = params.model;
    this.coolingDown = Boolean(params.coolingDown);
  }

  toStructured(): StructuredGeminiError {
    return {
      code: this.code,
      retryable: this.retryable,
      retryAfterSeconds: this.retryAfterSeconds,
      userMessage: this.userMessage,
    };
  }
}

export interface UpstreamBreakerSnapshot {
  open: boolean;
  consecutiveFailures: number;
  cooldownRemainingSeconds: number;
  lastTriggerCode: GeminiErrorCode | null;
}

/**
 * Upstream Gemini circuit breaker: after 3 consecutive 429 or 5xx errors within 60 seconds,
 * opens for 60 seconds and pauses new calls with a "cooling down" structured error.
 */
export class GeminiUpstreamCircuitBreaker {
  private readonly threshold: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;
  private readonly getNowMs: () => number;

  private failureTimestamps: number[] = [];
  private cooldownUntilMs = 0;
  private lastTriggerCode: GeminiErrorCode | null = null;

  constructor(
    options: {
      threshold?: number;
      windowMs?: number;
      cooldownMs?: number;
      now?: () => number;
    } = {}
  ) {
    this.threshold = options.threshold ?? 3;
    this.windowMs = options.windowMs ?? 60_000;
    this.cooldownMs = options.cooldownMs ?? 60_000;
    this.getNowMs = options.now ?? (() => Date.now());
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    this.failureTimestamps = this.failureTimestamps.filter((ts) => ts >= cutoff);
  }

  getSnapshot(nowMs = this.getNowMs()): UpstreamBreakerSnapshot {
    this.prune(nowMs);
    const remainingMs = Math.max(0, this.cooldownUntilMs - nowMs);
    return {
      open: remainingMs > 0,
      consecutiveFailures: this.failureTimestamps.length,
      cooldownRemainingSeconds: remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0,
      lastTriggerCode: this.lastTriggerCode,
    };
  }

  isOpen(nowMs = this.getNowMs()): boolean {
    return nowMs < this.cooldownUntilMs;
  }

  assertCanCall(nowMs = this.getNowMs()): void {
    const snap = this.getSnapshot(nowMs);
    if (snap.open) {
      const triggerCode = snap.lastTriggerCode ?? 'GEMINI_RATE_LIMIT_429';
      const structured = toStructuredGeminiError(
        {
          code: triggerCode,
          httpStatus: triggerCode === 'GEMINI_RATE_LIMIT_429' ? 429 : 503,
          googleStatus: null,
          retryAfterSeconds: snap.cooldownRemainingSeconds,
          redactedMessage: 'Upstream circuit breaker cooling down.',
        },
        { coolingDown: true }
      );
      throw new GeminiError({
        ...structured,
        statusCode: triggerCode === 'GEMINI_RATE_LIMIT_429' ? 429 : 503,
        httpStatus: triggerCode === 'GEMINI_RATE_LIMIT_429' ? 429 : 503,
        coolingDown: true,
      });
    }
  }

  recordFailure(code: GeminiErrorCode, nowMs = this.getNowMs()): UpstreamBreakerSnapshot {
    if (code !== 'GEMINI_RATE_LIMIT_429' && code !== 'GEMINI_SERVER_5XX') {
      return this.getSnapshot(nowMs);
    }
    this.prune(nowMs);
    this.failureTimestamps.push(nowMs);
    this.lastTriggerCode = code;
    if (this.failureTimestamps.length >= this.threshold) {
      this.cooldownUntilMs = nowMs + this.cooldownMs;
      this.failureTimestamps = [];
    }
    return this.getSnapshot(nowMs);
  }

  recordSuccess(): void {
    this.failureTimestamps = [];
    this.cooldownUntilMs = 0;
    this.lastTriggerCode = null;
  }

  reset(): void {
    this.recordSuccess();
  }
}

export const serverGeminiCircuitBreaker = new GeminiUpstreamCircuitBreaker();

/**
 * Logs every failed Gemini call on the SERVER ONLY with structured, redacted fields.
 * Never logs keys, tokens, prompt text, or user data.
 */
export function logGeminiCallFailure(params: {
  error: unknown;
  model: string;
  useGrounding: boolean;
  attempt: number;
  durationMs: number;
  response?: unknown;
  forceLog?: boolean;
}): GeminiFailureLogEntry {
  const classified = classifyGeminiError(params.error, {
    useGrounding: params.useGrounding,
    response: params.response,
  });

  const entry: GeminiFailureLogEntry = {
    code: classified.code,
    httpStatus: classified.httpStatus,
    googleStatus: classified.googleStatus,
    retryAfterSeconds: classified.retryAfterSeconds,
    redactedMessage: classified.redactedMessage,
    model: params.model,
    useGrounding: params.useGrounding,
    attempt: params.attempt,
    durationMs: Math.max(0, Math.round(params.durationMs)),
  };

  if (params.forceLog || process.env.NODE_ENV !== 'test') {
    console.error('[SiteSeeing gemini_error]', JSON.stringify(entry));
  }

  return entry;
}

/**
 * Builds a safe configuration report containing ONLY variable names and parsed results
 * (never keys, tokens, or secret lengths/prefixes).
 */
export async function buildGeminiConfigReport(): Promise<GeminiConfigReport> {
  const snapshot = await serverGlobalCircuitBreaker.getSnapshot();
  const cfg = loadGeminiRuntimeConfig();

  return {
    GEMINI_API_KEY: cfg.geminiApiKeyPresent ? 'present' : 'missing',
    AI_KILL_SWITCH: {
      rawType: cfg.aiKillSwitchRawType,
      parsedValue: cfg.aiKillSwitch,
    },
    GLOBAL_DAILY_GEMINI_CAP: cfg.globalDailyGeminiCap,
    globalCountUsedToday: snapshot.geminiUsed,
    USE_GROUNDING: cfg.useGrounding,
    model: cfg.geminiModel,
    fallbackModel: cfg.geminiFallbackModel,
    thinking: cfg.geminiThinking,
    timeoutMs: cfg.geminiTimeoutMs,
    concurrency: cfg.geminiConcurrency,
    minIntervalMs: cfg.geminiMinIntervalMs,
  };
}

export async function logGeminiConfigReport(forceLog = false): Promise<GeminiConfigReport> {
  const report = await buildGeminiConfigReport();
  if (forceLog || process.env.NODE_ENV !== 'test') {
    console.info('[SiteSeeing gemini_config]', JSON.stringify(report));
  }
  return report;
}
