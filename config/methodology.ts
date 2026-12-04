import { CACHE_HOURS, DAILY_LIVE_ANSWER_CAP, SMALL_SAMPLE_THRESHOLD } from './limits.ts';

export interface MethodologyEntry {
  key: string;
  title: string;
  formula: string;
  details: string;
  caveat: string;
}

export const METHODOLOGY_NOTES: Record<string, MethodologyEntry> = {
  brand_mentioned: {
    key: 'brand_mentioned',
    title: 'Brand mentioned',
    formula: 'Answers containing canonical brand name or an alias / total answers in scope',
    details:
      'Uses word-boundary matching against the brand name and configured aliases. Short aliases (4 characters or fewer) require exact capitalization to reduce false positives on common English words.',
    caveat:
      'Always click the count to inspect highlighted excerpts and verify ambiguous brand names.',
  },
  named_first_third: {
    key: 'named_first_third',
    title: 'Mentioned in opening third',
    formula: 'Answers whose first brand match occurs in the first 33% of characters / total answers',
    details:
      'Measures prominence by character offset of the first detected brand match relative to total answer length. No arbitrary weighting or hidden score is applied.',
    caveat:
      'Long list-style answers may mention a brand early in an overview paragraph or late in an alphabetical list.',
  },
  named_before_competitors: {
    key: 'named_before_competitors',
    title: 'Named ahead of competitors',
    formula:
      'Answers where the brand appears earlier than every mentioned competitor / answers naming at least one competitor',
    details:
      'Only answers that mention at least one configured competitor are included in the denominator so brand-only prompts do not inflate the count.',
    caveat:
      'Order can vary between samples of the same prompt; inspect all samples before drawing conclusions.',
  },
  own_domain_cited: {
    key: 'own_domain_cited',
    title: 'Own domain cited',
    formula: 'Answers with a link or search grounding citation matching the brand root domain / total answers',
    details:
      'Checks both Google Search grounding chunks (in live_web mode) and explicit URLs present in the answer text (in any mode), normalized to root domain without www.',
    caveat:
      'In model_memory mode without search grounding, models rarely emit URLs, so 0 citations is expected.',
  },
  key_facts_present: {
    key: 'key_facts_present',
    title: 'Key facts reflected',
    formula: 'Answers matching at least one configured brand fact / answers where the brand was mentioned',
    details:
      'Checks deterministic token overlap against each key fact (requiring exact phrase match or >= 70% of meaningful keywords). Denominator is answers that mention the brand.',
    caveat:
      'Paraphrased claims using different wording may not match automatically; check raw answers directly.',
  },
  fix_verification: {
    key: 'fix_verification',
    title: 'Before / after fix check',
    formula: 'Raw mention counts on target prompts in check run compared against baseline run',
    details:
      'Compares the exact target prompts linked to a fix using raw numerators and denominators rather than percentage lifts. Flags when baseline and check runs use different answer modes.',
    caveat:
      'Model outputs are stochastic and web indexes update slowly. Small before/after differences are directional only.',
  },
};

export const HONEST_LIMITS_COPY = {
  apiVsChat:
    'API answers can differ from consumer chat apps (ChatGPT, Claude, Gemini Web) because consumer apps add hidden system prompts, live search heuristics, memory, and personalization. Paste real chat answers alongside API runs to verify.',
  smallSample: `Samples below ${SMALL_SAMPLE_THRESHOLD} answers carry wide statistical uncertainty. Treat small counts (such as 2 of 3 or 4 of 5) as directional evidence, not a stable visibility rate.`,
  costSafety: `Live API calls are capped at ${DAILY_LIVE_ANSWER_CAP} per UTC day and cached for ${CACHE_HOURS} hours. Pasted answers never count toward the daily cap.`,
};
