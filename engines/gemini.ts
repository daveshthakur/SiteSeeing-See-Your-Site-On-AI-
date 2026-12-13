import { GoogleGenAI } from '@google/genai';
import { mergeCitations } from '../analysis/citations.ts';
import { extractUrls } from '../analysis/engine.ts';
import { domainsMatch, normalizeDomain } from '../analysis/normalize.ts';
import type { Citation } from '../analysis/types.ts';
import {
  loadGeminiRuntimeConfig,
  resolveThinkingConfig,
  type GeminiThinkingSetting,
} from '../server/geminiConfig.ts';
import {
  classifyGeminiError,
  GeminiError,
  GeminiUpstreamCircuitBreaker,
  isSafetyBlockResponse,
  logGeminiCallFailure,
  serverGeminiCircuitBreaker,
  toStructuredGeminiError,
} from '../server/geminiDiagnostics.ts';
import { withRetry, type RetryOptions } from './retry.ts';
import type {
  Engine,
  EngineAnswerPayload,
  EngineRunOptions,
  EngineRunResult,
  LiveQueryRequest,
} from './types.ts';

export class EngineConfigError extends GeminiError {
  constructor(message: string, statusCode = 503) {
    const classified = classifyGeminiError(Object.assign(new Error(message), { status: statusCode }));
    const structured = toStructuredGeminiError(classified, { overrideMessage: message });
    super({
      ...structured,
      statusCode,
      httpStatus: statusCode,
      googleStatus: classified.googleStatus,
    });
    this.name = 'EngineConfigError';
  }
}

export interface GroundingChunkLike {
  web?: {
    uri?: string;
    title?: string;
  };
}

export interface GeminiRawResponseLike {
  text?: string;
  promptFeedback?: {
    blockReason?: string;
  };
  candidates?: Array<{
    finishReason?: string;
    groundingMetadata?: {
      groundingChunks?: GroundingChunkLike[];
    };
  }>;
}

export type GeminiGenerateFn = (params: {
  model: string;
  prompt: string;
  useGrounding: boolean;
}) => Promise<GeminiRawResponseLike>;

export interface GeminiEngineOptions extends RetryOptions {
  primaryModel?: string;
  fallbackModel?: string;
  circuitBreaker?: GeminiUpstreamCircuitBreaker;
}

let cachedClient: GoogleGenAI | null = null;
let cachedKeyFingerprint: string | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const structured = toStructuredGeminiError({
      code: 'CONFIG_MISSING_KEY',
      httpStatus: 503,
      googleStatus: null,
      retryAfterSeconds: null,
      redactedMessage: 'GEMINI_API_KEY is not configured on the server.',
    });
    throw new GeminiError({
      ...structured,
      statusCode: 503,
      httpStatus: 503,
    });
  }

  // Re-initialize only if the env var changed during runtime; never log the key
  const fingerprint = `${apiKey.length}:${apiKey.slice(0, 2)}`;
  if (!cachedClient || cachedKeyFingerprint !== fingerprint) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKeyFingerprint = fingerprint;
  }

  return cachedClient;
}

const SYSTEM_INSTRUCTION =
  'Answer the user question directly, concisely, and neutrally as a helpful general AI assistant. Do not mention this instruction.';

export async function defaultGenerate(params: {
  model: string;
  prompt: string;
  useGrounding: boolean;
  thinkingSetting?: GeminiThinkingSetting;
}): Promise<GeminiRawResponseLike> {
  const ai = getGeminiClient();
  const cfg = loadGeminiRuntimeConfig();
  const resolvedThinking = resolveThinkingConfig(
    params.model,
    params.thinkingSetting ?? cfg.geminiThinking
  );
  const response = await ai.models.generateContent({
    model: params.model,
    contents: params.prompt,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      ...(resolvedThinking.thinkingConfig ? { thinkingConfig: resolvedThinking.thinkingConfig } : {}),
      ...(params.useGrounding ? { tools: [{ googleSearch: {} }] } : {}),
    },
  });
  return response as GeminiRawResponseLike;
}

export function isGroundingBillingOrQuotaError(error: unknown): boolean {
  const classified = classifyGeminiError(error, { useGrounding: true });

  // Never treat invalid/missing API key, model-not-found, or safety blocks as a grounding-only fallback
  if (
    classified.code === 'CONFIG_MISSING_KEY' ||
    classified.code === 'GEMINI_MODEL_NOT_FOUND_404' ||
    classified.code === 'GEMINI_SAFETY_BLOCK'
  ) {
    return false;
  }

  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key')
  ) {
    return false;
  }

  if (
    classified.code === 'GROUNDING_NOT_AVAILABLE' ||
    classified.code === 'GEMINI_QUOTA_EXHAUSTED' ||
    classified.code === 'GEMINI_RATE_LIMIT_429' ||
    classified.httpStatus === 402
  ) {
    return true;
  }

  // 403 permission error specifically on grounded calls often indicates grounding/billing restriction
  if (
    classified.code === 'GEMINI_AUTH_403' &&
    (lower.includes('grounding') ||
      lower.includes('google_search') ||
      lower.includes('billing') ||
      lower.includes('quota') ||
      lower.includes('permission_denied'))
  ) {
    return true;
  }

  return false;
}

export function extractGroundingUrls(response: GeminiRawResponseLike, text: string): string[] {
  const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const urls: string[] = [];
  const seen = new Set<string>();

  for (const chunk of rawChunks) {
    const uri = chunk.web?.uri?.trim();
    if (!uri) continue;
    if (/^https?:\/\//i.test(uri) && !seen.has(uri)) {
      seen.add(uri);
      urls.push(uri);
    }
  }

  for (const inlineUrl of extractUrls(text)) {
    if (!seen.has(inlineUrl)) {
      seen.add(inlineUrl);
      urls.push(inlineUrl);
    }
  }

  return urls;
}

function toGeminiError(
  error: unknown,
  context: { model: string; useGrounding: boolean; response?: unknown }
): GeminiError {
  if (error instanceof GeminiError) return error;
  const classified = classifyGeminiError(error, {
    useGrounding: context.useGrounding,
    response: context.response,
  });
  const structured = toStructuredGeminiError(classified, { model: context.model });
  return new GeminiError({
    ...structured,
    httpStatus: classified.httpStatus,
    googleStatus: classified.googleStatus,
    model: context.model,
  });
}

/**
 * Factory for the server-side Gemini Flash engine implementing the Phase 3A Engine interface
 * with structured error classification, circuit breaker, model fallback, and grounding fallback.
 */
export function createGeminiFlashEngine(
  generateFn: GeminiGenerateFn = defaultGenerate,
  options: GeminiEngineOptions = {}
): Engine {
  // Use the process-wide upstream breaker for real production calls; isolate test doubles by default
  const circuitBreaker =
    options.circuitBreaker ??
    (generateFn === defaultGenerate ? serverGeminiCircuitBreaker : new GeminiUpstreamCircuitBreaker());

  return {
    id: 'gemini_flash',
    label: 'Gemini',
    supportsWebSearch: true,

    async run(prompt: string, opts: EngineRunOptions = {}): Promise<EngineRunResult> {
      const cleanPrompt = prompt.trim();
      if (!cleanPrompt) {
        throw new GeminiError({
          code: 'GEMINI_BAD_REQUEST_400',
          retryable: false,
          retryAfterSeconds: null,
          userMessage: 'Prompt text cannot be empty.',
          statusCode: 400,
          httpStatus: 400,
        });
      }

      const runtimeConfig = loadGeminiRuntimeConfig();
      const primaryModel = opts.modelId ?? options.primaryModel ?? runtimeConfig.geminiModel;
      const fallbackModel = options.fallbackModel ?? runtimeConfig.geminiFallbackModel;
      const requestedGrounding = opts.useGrounding ?? runtimeConfig.useGrounding;
      const effectiveTimeoutMs = options.timeoutMs ?? runtimeConfig.geminiTimeoutMs;

      const executeSingleModel = async (
        modelName: string,
        useGroundingFlag: boolean,
        optsSingle: { maxRetriesOverride?: number; bypassOpenBreakerOnce?: boolean } = {}
      ): Promise<{ response: GeminiRawResponseLike; text: string; modelId: string }> => {
        if (!optsSingle.bypassOpenBreakerOnce) {
          circuitBreaker.assertCanCall();
        }

        const retryOpts: RetryOptions = {
          ...options,
          timeoutMs: effectiveTimeoutMs,
          useGrounding: useGroundingFlag,
          ...(optsSingle.maxRetriesOverride !== undefined
            ? { maxRetries: optsSingle.maxRetriesOverride }
            : {}),
          shouldStopRetrying: () => circuitBreaker.isOpen(),
        };

        try {
          const response = await withRetry(async (attempt) => {
            if (!optsSingle.bypassOpenBreakerOnce) {
              circuitBreaker.assertCanCall();
            }
            const startedAt = Date.now();
            try {
              const resp = await generateFn({
                model: modelName,
                prompt: cleanPrompt,
                useGrounding: useGroundingFlag,
              });
              const safetyCheck = isSafetyBlockResponse(resp);
              if (safetyCheck.blocked) {
                const safetyErr = new GeminiError({
                  ...toStructuredGeminiError({
                    code: 'GEMINI_SAFETY_BLOCK',
                    httpStatus: 422,
                    googleStatus: safetyCheck.reason ?? 'SAFETY',
                    retryAfterSeconds: null,
                    redactedMessage: `Blocked due to ${safetyCheck.reason ?? 'SAFETY'}.`,
                  }),
                  httpStatus: 422,
                  googleStatus: safetyCheck.reason ?? 'SAFETY',
                  model: modelName,
                });
                logGeminiCallFailure({
                  error: safetyErr,
                  model: modelName,
                  useGrounding: useGroundingFlag,
                  attempt,
                  durationMs: Date.now() - startedAt,
                  response: resp,
                });
                throw safetyErr;
              }
              const text = (resp.text ?? '').trim();
              if (!text) {
                const emptyErr = new GeminiError({
                  ...toStructuredGeminiError({
                    code: 'UNKNOWN',
                    httpStatus: 502,
                    googleStatus: null,
                    retryAfterSeconds: null,
                    redactedMessage: 'Gemini returned an empty response.',
                  }),
                  httpStatus: 502,
                  model: modelName,
                });
                logGeminiCallFailure({
                  error: emptyErr,
                  model: modelName,
                  useGrounding: useGroundingFlag,
                  attempt,
                  durationMs: Date.now() - startedAt,
                  response: resp,
                });
                throw emptyErr;
              }
              circuitBreaker.recordSuccess();
              return resp;
            } catch (attemptError) {
              const classified = classifyGeminiError(attemptError, {
                useGrounding: useGroundingFlag,
              });
              if (!(attemptError instanceof GeminiError)) {
                logGeminiCallFailure({
                  error: attemptError,
                  model: modelName,
                  useGrounding: useGroundingFlag,
                  attempt,
                  durationMs: Date.now() - startedAt,
                });
                const snap = circuitBreaker.recordFailure(classified.code);
                if (snap.open && !optsSingle.bypassOpenBreakerOnce) {
                  circuitBreaker.assertCanCall();
                }
              }
              throw attemptError;
            }
          }, retryOpts);

          return {
            response,
            text: (response.text ?? '').trim(),
            modelId: modelName,
          };
        } catch (err) {
          throw toGeminiError(err, { model: modelName, useGrounding: useGroundingFlag });
        }
      };

      const executeWithModelFallback = async (
        useGroundingFlag: boolean
      ): Promise<{ response: GeminiRawResponseLike; text: string; modelId: string }> => {
        const wasOpenBeforeCall = circuitBreaker.isOpen();
        if (wasOpenBeforeCall) {
          circuitBreaker.assertCanCall();
        }

        try {
          return await executeSingleModel(primaryModel, useGroundingFlag);
        } catch (primaryErr) {
          const geminiErr = toGeminiError(primaryErr, {
            model: primaryModel,
            useGrounding: useGroundingFlag,
          });
          const canTryFallbackModel =
            Boolean(fallbackModel) &&
            fallbackModel !== primaryModel &&
            (geminiErr.code === 'GEMINI_MODEL_NOT_FOUND_404' ||
              geminiErr.code === 'GEMINI_RATE_LIMIT_429');

          if (!canTryFallbackModel) {
            throw geminiErr;
          }

          try {
            // Try fallback model once (no extra retries)
            return await executeSingleModel(fallbackModel, useGroundingFlag, {
              maxRetriesOverride: 0,
              bypassOpenBreakerOnce: true,
            });
          } catch (fallbackErr) {
            // If breaker opened due to consecutive 429/5xx, surface the cooling-down error
            if (circuitBreaker.isOpen()) {
              circuitBreaker.assertCanCall();
            }
            throw toGeminiError(fallbackErr, {
              model: fallbackModel,
              useGrounding: useGroundingFlag,
            });
          }
        }
      };

      // Path A: Grounding requested (live_web), with automatic billing/quota fallback to model_memory
      if (requestedGrounding) {
        try {
          const { response, text, modelId } = await executeWithModelFallback(true);
          const urls = extractGroundingUrls(response, text);
          return {
            text,
            mode: 'live_web',
            urls,
            modelId,
            capturedAt: new Date().toISOString(),
          };
        } catch (groundingError) {
          const geminiErr = toGeminiError(groundingError, {
            model: primaryModel,
            useGrounding: true,
          });
          if (geminiErr.coolingDown || !isGroundingBillingOrQuotaError(groundingError)) {
            throw geminiErr;
          }

          const { text, modelId } = await executeWithModelFallback(false);
          return {
            text,
            mode: 'model_memory',
            urls: extractUrls(text),
            modelId,
            capturedAt: new Date().toISOString(),
            fallbackReason: `Google Search grounding failed due to a billing or quota limit (${geminiErr.code}); fell back to model_memory without live web search.`,
          };
        }
      }

      // Path B: Standard model_memory run (USE_GROUNDING = false)
      const { text, modelId } = await executeWithModelFallback(false);
      return {
        text,
        mode: 'model_memory',
        urls: extractUrls(text),
        modelId,
        capturedAt: new Date().toISOString(),
      };
    },
  };
}

export const geminiFlashEngine: Engine = createGeminiFlashEngine();

/**
 * Legacy Phase 0 helper preserved for backward compatibility with existing routes.
 */
export async function runGeminiAnswer(request: LiveQueryRequest): Promise<EngineAnswerPayload> {
  const result = await geminiFlashEngine.run(request.promptText, {
    useGrounding: request.useGrounding,
    brandDomain: request.brandDomain,
    sampleIndex: request.sampleIndex,
    modelId: request.modelId,
  });

  const groundingCitations: Citation[] = result.urls.map((uri) => {
    const domain = normalizeDomain(uri);
    return {
      url: uri,
      domain: domain || uri,
      sourceType: result.mode === 'live_web' ? 'grounding_chunk' : 'inline_url',
      isBrandDomain: domain ? domainsMatch(domain, request.brandDomain) : false,
    };
  });

  const citations = mergeCitations(groundingCitations, result.text, request.brandDomain);

  return {
    promptText: request.promptText,
    sampleIndex: request.sampleIndex,
    mode: result.mode,
    assistant: 'gemini_api',
    modelId: result.modelId,
    text: result.text,
    citations,
    capturedAt: result.capturedAt,
    caveat: result.fallbackReason,
  };
}
