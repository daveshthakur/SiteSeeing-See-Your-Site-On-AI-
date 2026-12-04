import { GoogleGenAI } from '@google/genai';
import { mergeCitations } from '../analysis/citations.ts';
import { extractUrls } from '../analysis/engine.ts';
import { domainsMatch, normalizeDomain } from '../analysis/normalize.ts';
import type { Citation } from '../analysis/types.ts';
import { USE_GROUNDING } from '../config/limits.ts';
import { DEFAULT_GEMINI_MODEL } from '../config/models.ts';
import { getErrorStatusCode, withRetry, type RetryOptions } from './retry.ts';
import type {
  Engine,
  EngineAnswerPayload,
  EngineRunOptions,
  EngineRunResult,
  LiveQueryRequest,
} from './types.ts';

export class EngineConfigError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'EngineConfigError';
    this.statusCode = statusCode;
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
  candidates?: Array<{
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

let cachedClient: GoogleGenAI | null = null;
let cachedKeyFingerprint: string | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new EngineConfigError(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets, or paste real chat answers to analyze immediately.',
      503
    );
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

async function defaultGenerate(params: {
  model: string;
  prompt: string;
  useGrounding: boolean;
}): Promise<GeminiRawResponseLike> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: params.model,
    contents: params.prompt,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      ...(params.useGrounding ? { tools: [{ googleSearch: {} }] } : {}),
    },
  });
  return response as GeminiRawResponseLike;
}

export function isGroundingBillingOrQuotaError(error: unknown): boolean {
  const status = getErrorStatusCode(error);
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  const lower = rawMessage.toLowerCase();

  // Never treat invalid/missing API key as a grounding-only billing fallback
  if (lower.includes('api_key_invalid') || lower.includes('api key not valid')) {
    return false;
  }

  if (
    status === 402 ||
    status === 429 ||
    lower.includes('billing') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('grounding') ||
    lower.includes('google_search') ||
    lower.includes('search tool') ||
    lower.includes('paid tier') ||
    lower.includes('free tier')
  ) {
    return true;
  }

  // 403 permission error specifically on grounded calls often indicates grounding/billing restriction
  if (status === 403 || lower.includes('permission_denied')) {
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

function mapGeminiError(error: unknown): EngineConfigError {
  if (error instanceof EngineConfigError) return error;
  const status = getErrorStatusCode(error) ?? 502;
  const rawMessage = error instanceof Error ? error.message : 'Upstream Gemini API request failed.';

  if (status === 400 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMessage)) {
    return new EngineConfigError(
      'The server Gemini API key was rejected (400/403). Check GEMINI_API_KEY in Settings > Secrets, or paste real answers manually.',
      status === 400 ? 400 : 403
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(rawMessage)) {
    return new EngineConfigError(
      'Gemini API rate or quota limit reached (429). Wait briefly, reuse recent answers, or paste real chat answers.',
      429
    );
  }
  if (status === 503 || /UNAVAILABLE/i.test(rawMessage)) {
    return new EngineConfigError(
      'Gemini API is temporarily overloaded (503) even after retries. Try again in a moment.',
      503
    );
  }
  if (status === 404 || /NOT_FOUND/i.test(rawMessage)) {
    return new EngineConfigError(
      `Configured Gemini model (${DEFAULT_GEMINI_MODEL}) returned 404. Check model availability or paste answers manually.`,
      502
    );
  }
  return new EngineConfigError(
    'Unable to complete the live Gemini API call right now. Please try again or paste an answer manually.',
    502
  );
}

/**
 * Factory for the server-side Gemini Flash engine implementing the Phase 3A Engine interface.
 */
export function createGeminiFlashEngine(
  generateFn: GeminiGenerateFn = defaultGenerate,
  retryOptions: RetryOptions = {}
): Engine {
  return {
    id: 'gemini_flash',
    label: 'Gemini',
    supportsWebSearch: true,

    async run(prompt: string, opts: EngineRunOptions = {}): Promise<EngineRunResult> {
      const cleanPrompt = prompt.trim();
      if (!cleanPrompt) {
        throw new EngineConfigError('Prompt text cannot be empty.', 400);
      }

      const modelId = opts.modelId ?? DEFAULT_GEMINI_MODEL;
      const requestedGrounding = opts.useGrounding ?? USE_GROUNDING;

      // Path A: Grounding requested (live_web), with automatic billing/quota fallback to model_memory
      if (requestedGrounding) {
        try {
          const response = await withRetry(
            () => generateFn({ model: modelId, prompt: cleanPrompt, useGrounding: true }),
            retryOptions
          );
          const text = (response.text ?? '').trim();
          if (!text) {
            throw new EngineConfigError('Gemini returned an empty response for this prompt.', 502);
          }
          const urls = extractGroundingUrls(response, text);
          return {
            text,
            mode: 'live_web',
            urls,
            modelId,
            capturedAt: new Date().toISOString(),
          };
        } catch (groundingError) {
          if (!isGroundingBillingOrQuotaError(groundingError)) {
            throw mapGeminiError(groundingError);
          }

          // Fall back cleanly to model_memory and tell the user why
          const reasonDetail =
            groundingError instanceof Error && groundingError.message
              ? groundingError.message.slice(0, 180)
              : 'billing or quota restriction on Google Search grounding';

          try {
            const fallbackResponse = await withRetry(
              () => generateFn({ model: modelId, prompt: cleanPrompt, useGrounding: false }),
              retryOptions
            );
            const text = (fallbackResponse.text ?? '').trim();
            if (!text) {
              throw new EngineConfigError('Gemini returned an empty response on fallback.', 502);
            }
            return {
              text,
              mode: 'model_memory',
              urls: extractUrls(text),
              modelId,
              capturedAt: new Date().toISOString(),
              fallbackReason: `Google Search grounding failed due to a billing or quota limit (${reasonDetail}); fell back to model_memory without live web search.`,
            };
          } catch (fallbackError) {
            throw mapGeminiError(fallbackError);
          }
        }
      }

      // Path B: Standard model_memory run (USE_GROUNDING = false)
      try {
        const response = await withRetry(
          () => generateFn({ model: modelId, prompt: cleanPrompt, useGrounding: false }),
          retryOptions
        );
        const text = (response.text ?? '').trim();
        if (!text) {
          throw new EngineConfigError('Gemini returned an empty response for this prompt.', 502);
        }
        return {
          text,
          mode: 'model_memory',
          urls: extractUrls(text),
          modelId,
          capturedAt: new Date().toISOString(),
        };
      } catch (error) {
        throw mapGeminiError(error);
      }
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
