import type { AnswerMode, AssistantSource, PastedEngineLabel } from '../analysis/types.ts';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const ADVISOR_GEMINI_MODEL = 'gemini-4-hydrogen';

export const PASTED_ENGINE_LABELS: readonly PastedEngineLabel[] = [
  'ChatGPT',
  'Claude',
  'Perplexity',
  'Gemini',
  'Google AI Overview',
  'Other',
] as const;

export const ASSISTANT_LABELS: Record<AssistantSource, string> = {
  gemini_api: 'Gemini API',
  chatgpt_pasted: 'ChatGPT (pasted)',
  claude_pasted: 'Claude (pasted)',
  perplexity_pasted: 'Perplexity (pasted)',
  gemini_web_pasted: 'Gemini Web (pasted)',
  other_pasted: 'Other assistant (pasted)',
};

export const ANSWER_MODE_META: Record<
  AnswerMode,
  { code: AnswerMode; label: string; shortDescription: string }
> = {
  live_web: {
    code: 'live_web',
    label: 'live_web',
    shortDescription: 'Server-side Gemini call with Google Search grounding enabled.',
  },
  model_memory: {
    code: 'model_memory',
    label: 'model_memory',
    shortDescription: 'Server-side Gemini call without live web search (model weights only).',
  },
  pasted: {
    code: 'pasted',
    label: 'pasted',
    shortDescription: 'Answer copied manually from a real assistant chat interface.',
  },
};
