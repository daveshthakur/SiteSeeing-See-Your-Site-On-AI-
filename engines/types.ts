import type { AnswerMode, AssistantSource, Citation } from '../analysis/types.ts';

/**
 * Phase 3A Engine contract implemented by server-side AI engines.
 */
export interface EngineRunOptions {
  useGrounding?: boolean;
  brandDomain?: string;
  sampleIndex?: number;
  modelId?: string;
}

export interface EngineRunResult {
  text: string;
  mode: 'live_web' | 'model_memory';
  urls: string[];
  modelId: string;
  capturedAt: string;
  fallbackReason?: string;
}

export interface Engine {
  id: string;
  label: string;
  supportsWebSearch: boolean;
  run(prompt: string, opts?: EngineRunOptions): Promise<EngineRunResult>;
}

// Preserved Phase 0 types for backward compatibility
export interface LiveQueryRequest {
  promptText: string;
  sampleIndex: number;
  useGrounding: boolean;
  brandDomain: string;
  modelId?: string;
}

export interface EngineAnswerPayload {
  promptText: string;
  sampleIndex: number;
  mode: AnswerMode;
  assistant: AssistantSource;
  modelId: string;
  text: string;
  citations: Citation[];
  capturedAt: string;
  caveat?: string;
}

export interface PastedAnswerInput {
  promptId: string;
  promptText: string;
  assistant: Exclude<AssistantSource, 'gemini_api'>;
  text: string;
  brandDomain: string;
  caveat?: string;
}
