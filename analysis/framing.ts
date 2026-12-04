import type { KeyFactCheck } from './types.ts';
import { buildExcerpt, escapeRegex, normalizeWhitespace, tokenizeMeaningful } from './normalize.ts';

/**
 * Checks whether configured concrete brand facts appear in an answer.
 * Uses transparent deterministic rules:
 * 1) Direct normalized substring match of the fact, OR
 * 2) At least 70% of meaningful tokens (minimum 2 tokens when fact has >=2) present in the answer.
 */
export function checkKeyFacts(text: string, keyFacts: string[]): KeyFactCheck[] {
  const lowerText = text.toLowerCase();
  const answerTokens = new Set(tokenizeMeaningful(text));

  return keyFacts
    .map((fact) => normalizeWhitespace(fact))
    .filter(Boolean)
    .map((fact) => {
      const lowerFact = fact.toLowerCase();
      const exactIdx = lowerText.indexOf(lowerFact);
      if (exactIdx !== -1) {
        return {
          fact,
          matched: true,
          matchedTerms: [fact],
          snippet: buildExcerpt(text, exactIdx, exactIdx + fact.length),
        };
      }

      const factTokens = tokenizeMeaningful(fact);
      if (factTokens.length === 0) {
        return { fact, matched: false, matchedTerms: [] };
      }

      const matchedTerms = factTokens.filter((token) => answerTokens.has(token));
      const ratio = matchedTerms.length / factTokens.length;
      const requiredMin = factTokens.length >= 2 ? 2 : 1;
      const matched = matchedTerms.length >= requiredMin && ratio >= 0.7;

      let snippet: string | undefined;
      if (matched && matchedTerms.length > 0) {
        const firstTermRegex = new RegExp(escapeRegex(matchedTerms[0]), 'i');
        const m = firstTermRegex.exec(text);
        if (m) {
          snippet = buildExcerpt(text, m.index, m.index + m[0].length);
        }
      }

      return {
        fact,
        matched,
        matchedTerms,
        snippet,
      };
    });
}
