import { extractInlineCitations } from '../analysis/citations.ts';
import type { EngineAnswerPayload, PastedAnswerInput } from './types.ts';

/**
 * Normalizes a manually pasted transcript from any AI assistant chat UI.
 * Always tagged mode='pasted' and never consumes the daily live API cap.
 */
export function buildPastedAnswer(
  input: PastedAnswerInput,
  nextSampleIndex: number
): EngineAnswerPayload {
  const cleanText = input.text.trim();
  const citations = extractInlineCitations(cleanText, input.brandDomain);

  return {
    promptText: input.promptText,
    sampleIndex: nextSampleIndex,
    mode: 'pasted',
    assistant: input.assistant,
    modelId: 'manual-paste',
    text: cleanText,
    citations,
    capturedAt: new Date().toISOString(),
    caveat: input.caveat?.trim() || undefined,
  };
}
