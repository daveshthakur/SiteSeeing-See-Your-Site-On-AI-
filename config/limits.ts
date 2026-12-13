/**
 * Cost safety, sampling, grounding, caching, and retry constants.
 * All runtime caps and limits are sourced exclusively from this file.
 */

export const DAILY_LIVE_ANSWER_CAP = 10;
export const MAX_SAMPLES_PER_PROMPT = 3;
export const MAX_PROMPTS_PER_RUN = 5;
export const USE_GROUNDING = false;
export const CACHE_HOURS = 24;

export const GEMINI_CONCURRENCY = 1;
export const GEMINI_MIN_INTERVAL_MS = 3000;
export const GEMINI_THINKING = 'lowest';
export const GEMINI_TIMEOUT_MS = 45000;
export const RUN_CONCURRENCY = GEMINI_CONCURRENCY;
export const MAX_RETRIES = 2;
export const RETRY_BASE_MS = 800;
export const REQUEST_TIMEOUT_MS = GEMINI_TIMEOUT_MS;

export const SMALL_SAMPLE_THRESHOLD = 10;
export const MAX_PASTED_ANSWER_CHARS = 20000;
export const MAX_PROMPT_CHARS = 500;
export const MAX_BRAND_ALIASES = 10;
export const MAX_COMPETITORS = 5;
export const MIN_KEY_FACTS = 3;
export const MAX_KEY_FACTS = 6;
export const MAX_KEY_FACT_CHARS = 140;
export const MAX_SETUP_PROMPTS = 15;

// Feature D — Page Check, PageSpeed Insights, and Hybrid Advisor caps
export const ADVISOR_DAILY_CAP = 6;
export const GEMINI_GLOBAL_DAILY_CEILING = 14;
export const PAGECHECK_DAILY_CAP = 10;
export const PSI_DAILY_CAP = 5;
export const CONTEXT_MAX_TOKENS = 2500;
export const PAGECHECK_MAX_BYTES = 1024 * 1024; // 1 MB body cap
export const PAGECHECK_TIMEOUT_MS = 5000;
export const PAGECHECK_MAX_REDIRECTS = 3;
export const ADVISOR_MAX_TURNS = 4;
export const ADVISOR_MAX_EXCERPTS = 6;
export const ADVISOR_EXCERPT_MAX_CHARS = 200;
export const ADVISOR_CACHE_HOURS = 24;
export const PSI_CACHE_HOURS = 24;

export const LIMITS_SNAPSHOT = {
  DAILY_LIVE_ANSWER_CAP,
  MAX_SAMPLES_PER_PROMPT,
  MAX_PROMPTS_PER_RUN,
  MAX_SETUP_PROMPTS,
  MIN_KEY_FACTS,
  MAX_KEY_FACTS,
  MAX_COMPETITORS,
  USE_GROUNDING,
  CACHE_HOURS,
  GEMINI_CONCURRENCY,
  GEMINI_MIN_INTERVAL_MS,
  GEMINI_THINKING,
  GEMINI_TIMEOUT_MS,
  RUN_CONCURRENCY,
  MAX_RETRIES,
  RETRY_BASE_MS,
  REQUEST_TIMEOUT_MS,
  SMALL_SAMPLE_THRESHOLD,
  ADVISOR_DAILY_CAP,
  GEMINI_GLOBAL_DAILY_CEILING,
  PAGECHECK_DAILY_CAP,
  PSI_DAILY_CAP,
  CONTEXT_MAX_TOKENS,
} as const;
