import { ThinkingLevel } from '@google/genai';
import {
  GEMINI_CONCURRENCY,
  GEMINI_MIN_INTERVAL_MS,
  GEMINI_THINKING,
  GEMINI_TIMEOUT_MS,
  USE_GROUNDING,
} from '../config/limits.ts';
import { DEFAULT_GEMINI_MODEL, FALLBACK_GEMINI_MODEL } from '../config/models.ts';

export const DEFAULT_GLOBAL_DAILY_GEMINI_CAP = 250;
export const DEFAULT_GLOBAL_DAILY_PSI_CAP = 100;
export const DEFAULT_GLOBAL_DAILY_PAGECHECK_CAP = 300;

export type GeminiThinkingSetting = 'lowest' | 'minimal' | 'low' | 'medium' | 'high';

export interface ResolvedThinkingConfig {
  setting: GeminiThinkingSetting;
  /** Exact SDK thinkingConfig object to pass to generateContent, or undefined if not applicable. */
  thinkingConfig?: {
    thinkingLevel?: ThinkingLevel;
    thinkingBudget?: number;
  };
  /** Concise human/diagnostic label of the effective control applied to this model. */
  appliedLabel: string;
}

export interface ConfigWarning {
  variable: string;
  issue: string;
  fallbackUsed: string | number | boolean;
}

export interface GeminiRuntimeConfig {
  geminiApiKeyPresent: boolean;
  aiKillSwitch: boolean;
  aiKillSwitchRawType: string;
  globalDailyGeminiCap: number;
  globalDailyPsiCap: number;
  globalDailyPageCheckCap: number;
  useGrounding: boolean;
  geminiModel: string;
  geminiFallbackModel: string;
  geminiThinking: GeminiThinkingSetting;
  geminiConcurrency: number;
  geminiMinIntervalMs: number;
  geminiTimeoutMs: number;
  /** Alias kept for backward compatibility; always equals geminiTimeoutMs. */
  requestTimeoutMs: number;
  warnings: ConfigWarning[];
}

export interface StartupConfigCheckResult {
  ok: boolean;
  problems: ConfigWarning[];
  config: GeminiRuntimeConfig;
}

const TRUE_TOKENS = new Set(['true', '1', 'yes']);
const FALSE_TOKENS = new Set(['false', '0', 'no']);
const SAFE_MODEL_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,79}$/;

/**
 * Robust boolean parser accepting true, false, 1, 0, yes, no (any case, trimmed).
 * Blank or undefined uses the documented default without error.
 * Unrecognized values log a warning by variable name and fall back to defaultValue.
 */
export function parseBooleanEnv(
  name: string,
  raw: string | boolean | number | undefined | null,
  defaultValue: boolean,
  warnings?: ConfigWarning[]
): boolean {
  if (raw === undefined || raw === null) {
    return defaultValue;
  }
  if (typeof raw === 'boolean') {
    return raw;
  }
  if (typeof raw === 'number') {
    if (raw === 1) return true;
    if (raw === 0) return false;
    warnings?.push({
      variable: name,
      issue: 'Expected boolean (true/false/1/0/yes/no); using default.',
      fallbackUsed: defaultValue,
    });
    return defaultValue;
  }

  const normalized = String(raw).trim().toLowerCase();
  if (normalized === '') {
    return defaultValue;
  }
  if (TRUE_TOKENS.has(normalized)) {
    return true;
  }
  if (FALSE_TOKENS.has(normalized)) {
    return false;
  }

  warnings?.push({
    variable: name,
    issue: 'Unrecognized boolean value (accepted: true, false, 1, 0, yes, no); using default.',
    fallbackUsed: defaultValue,
  });
  return defaultValue;
}

/**
 * Robust integer validator for caps and numeric limits.
 * Missing/blank values use defaultValue cleanly.
 * Invalid, non-numeric, NaN, or out-of-range values log a warning by variable name
 * and fall back to defaultValue (never silently 0 when min >= 1).
 */
export function parseIntEnv(
  name: string,
  raw: string | number | undefined | null,
  defaultValue: number,
  options: { min?: number; max?: number; warnOnMissing?: boolean } = {},
  warnings?: ConfigWarning[]
): number {
  const min = options.min ?? 1;
  const max = options.max ?? 100_000;

  if (raw === undefined || raw === null) {
    if (options.warnOnMissing) {
      warnings?.push({
        variable: name,
        issue: 'Not set; using documented default.',
        fallbackUsed: defaultValue,
      });
    }
    return defaultValue;
  }

  const trimmed = typeof raw === 'number' ? String(raw) : String(raw).trim();
  if (trimmed === '') {
    if (options.warnOnMissing) {
      warnings?.push({
        variable: name,
        issue: 'Blank value; using documented default.',
        fallbackUsed: defaultValue,
      });
    }
    return defaultValue;
  }

  // Reject partial numeric strings like "25abc"
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    warnings?.push({
      variable: name,
      issue: `Invalid number; must be an integer between ${min} and ${max}. Using default.`,
      fallbackUsed: defaultValue,
    });
    return defaultValue;
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min || parsed > max) {
    warnings?.push({
      variable: name,
      issue: `Out-of-range or non-integer value; must be an integer between ${min} and ${max}. Using default.`,
      fallbackUsed: defaultValue,
    });
    return defaultValue;
  }

  return parsed;
}

/**
 * Parses and validates a Gemini model identifier from config, falling back to a documented default.
 */
export function parseModelEnv(
  name: string,
  raw: string | undefined | null,
  defaultValue: string,
  warnings?: ConfigWarning[]
): string {
  if (raw === undefined || raw === null) return defaultValue;
  const trimmed = String(raw).trim().replace(/^models\//i, '');
  if (!trimmed) return defaultValue;
  if (!SAFE_MODEL_NAME_REGEX.test(trimmed)) {
    warnings?.push({
      variable: name,
      issue: 'Invalid model name format; using documented default.',
      fallbackUsed: defaultValue,
    });
    return defaultValue;
  }
  return trimmed;
}

const THINKING_ALIASES: Record<string, GeminiThinkingSetting> = {
  lowest: 'lowest',
  off: 'lowest',
  none: 'lowest',
  '0': 'lowest',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
};

/**
 * Parses GEMINI_THINKING from config (case-insensitive, trimmed).
 * Accepts: lowest (default), minimal, low, medium, high, off, none, 0.
 * Invalid values log a warning by variable name and fall back to defaultValue ('lowest').
 */
export function parseThinkingEnv(
  name: string,
  raw: string | undefined | null,
  defaultValue: GeminiThinkingSetting = GEMINI_THINKING,
  warnings?: ConfigWarning[]
): GeminiThinkingSetting {
  if (raw === undefined || raw === null) return defaultValue;
  const normalized = String(raw).trim().toLowerCase();
  if (!normalized) return defaultValue;
  const matched = THINKING_ALIASES[normalized];
  if (matched) return matched;

  warnings?.push({
    variable: name,
    issue: 'Unrecognized thinking setting (accepted: lowest, minimal, low, medium, high); using default.',
    fallbackUsed: defaultValue,
  });
  return defaultValue;
}

/**
 * Maps the configured GEMINI_THINKING setting to the exact SDK thinkingConfig supported
 * by the selected model family:
 * - Gemini 4 non-live series (gemini-4-hydrogen/neon/argon/carbon): uses thinkingLevel
 *   (LOW is the lowest supported; MINIMAL and thinkingBudget return 400 on these models).
 * - Gemini 3 series & gemini-4-live: uses thinkingLevel (MINIMAL is the lowest supported).
 * - Gemini 2.5 series: uses thinkingBudget (0 is the lowest supported).
 */
export function resolveThinkingConfig(
  model: string,
  setting: GeminiThinkingSetting = GEMINI_THINKING
): ResolvedThinkingConfig {
  const m = model.trim().toLowerCase().replace(/^models\//, '');

  // Gemini 4 non-live text models: thinkingLevel only, lowest supported = LOW
  if (/^gemini-4-/i.test(m) && !/^gemini-4-live/i.test(m)) {
    switch (setting) {
      case 'lowest':
      case 'minimal':
      case 'low':
        return {
          setting,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          appliedLabel: setting === 'low' ? 'LOW' : 'LOW (lowest supported)',
        };
      case 'medium':
        return {
          setting,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          appliedLabel: 'MEDIUM',
        };
      case 'high':
        return {
          setting,
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          appliedLabel: 'HIGH',
        };
    }
  }

  // Gemini 3 series and gemini-4-live: thinkingLevel, lowest supported = MINIMAL
  if (/^gemini-3/i.test(m) || /^gemini-4-live/i.test(m)) {
    switch (setting) {
      case 'lowest':
      case 'minimal':
        return {
          setting,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          appliedLabel: 'MINIMAL',
        };
      case 'low':
        return {
          setting,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          appliedLabel: 'LOW',
        };
      case 'medium':
        return {
          setting,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          appliedLabel: 'MEDIUM',
        };
      case 'high':
        return {
          setting,
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          appliedLabel: 'HIGH',
        };
    }
  }

  // Gemini 2.5 series: thinkingBudget (0 = lowest / disabled)
  if (/^gemini-2\.5-/i.test(m)) {
    const budgetBySetting: Record<GeminiThinkingSetting, number> = {
      lowest: 0,
      minimal: 0,
      low: 1024,
      medium: 8192,
      high: 24576,
    };
    const budget = budgetBySetting[setting];
    return {
      setting,
      thinkingConfig: { thinkingBudget: budget },
      appliedLabel: `thinkingBudget=${budget}`,
    };
  }

  return {
    setting,
    thinkingConfig: undefined,
    appliedLabel: 'default',
  };
}

/**
 * Loads and validates all Gemini runtime configuration from environment variables
 * with safe documented defaults. Never returns or logs raw secret values.
 */
export function loadGeminiRuntimeConfig(
  env: Record<string, string | undefined> = process.env
): GeminiRuntimeConfig {
  const warnings: ConfigWarning[] = [];

  const geminiApiKeyPresent = Boolean(env.GEMINI_API_KEY?.trim());
  const aiKillSwitchRawType = typeof env.AI_KILL_SWITCH;
  const aiKillSwitch = parseBooleanEnv('AI_KILL_SWITCH', env.AI_KILL_SWITCH, false, warnings);

  const globalDailyGeminiCap = parseIntEnv(
    'GLOBAL_DAILY_GEMINI_CAP',
    env.GLOBAL_DAILY_GEMINI_CAP,
    DEFAULT_GLOBAL_DAILY_GEMINI_CAP,
    { min: 1, max: 100_000 },
    warnings
  );
  const globalDailyPsiCap = parseIntEnv(
    'GLOBAL_DAILY_PSI_CAP',
    env.GLOBAL_DAILY_PSI_CAP,
    DEFAULT_GLOBAL_DAILY_PSI_CAP,
    { min: 1, max: 100_000 },
    warnings
  );
  const globalDailyPageCheckCap = parseIntEnv(
    'GLOBAL_DAILY_PAGECHECK_CAP',
    env.GLOBAL_DAILY_PAGECHECK_CAP,
    DEFAULT_GLOBAL_DAILY_PAGECHECK_CAP,
    { min: 1, max: 100_000 },
    warnings
  );

  const useGrounding = parseBooleanEnv('USE_GROUNDING', env.USE_GROUNDING, USE_GROUNDING, warnings);
  const geminiModel = parseModelEnv('GEMINI_MODEL', env.GEMINI_MODEL, DEFAULT_GEMINI_MODEL, warnings);
  const geminiFallbackModel = parseModelEnv(
    'GEMINI_FALLBACK_MODEL',
    env.GEMINI_FALLBACK_MODEL,
    FALLBACK_GEMINI_MODEL,
    warnings
  );
  const geminiThinking = parseThinkingEnv(
    'GEMINI_THINKING',
    env.GEMINI_THINKING,
    GEMINI_THINKING,
    warnings
  );
  const geminiConcurrency = parseIntEnv(
    'GEMINI_CONCURRENCY',
    env.GEMINI_CONCURRENCY,
    GEMINI_CONCURRENCY,
    { min: 1, max: 5 },
    warnings
  );
  const geminiMinIntervalMs = parseIntEnv(
    'GEMINI_MIN_INTERVAL_MS',
    env.GEMINI_MIN_INTERVAL_MS,
    GEMINI_MIN_INTERVAL_MS,
    { min: 0, max: 60_000 },
    warnings
  );

  const rawTimeout =
    env.GEMINI_TIMEOUT_MS !== undefined ? env.GEMINI_TIMEOUT_MS : env.GEMINI_REQUEST_TIMEOUT_MS;
  const timeoutVarName =
    env.GEMINI_TIMEOUT_MS !== undefined || env.GEMINI_REQUEST_TIMEOUT_MS === undefined
      ? 'GEMINI_TIMEOUT_MS'
      : 'GEMINI_REQUEST_TIMEOUT_MS';
  const geminiTimeoutMs = parseIntEnv(
    timeoutVarName,
    rawTimeout,
    GEMINI_TIMEOUT_MS,
    { min: 2_000, max: 180_000 },
    warnings
  );

  return {
    geminiApiKeyPresent,
    aiKillSwitch,
    aiKillSwitchRawType,
    globalDailyGeminiCap,
    globalDailyPsiCap,
    globalDailyPageCheckCap,
    useGrounding,
    geminiModel,
    geminiFallbackModel,
    geminiThinking,
    geminiConcurrency,
    geminiMinIntervalMs,
    geminiTimeoutMs,
    requestTimeoutMs: geminiTimeoutMs,
    warnings,
  };
}

/**
 * Runs a startup configuration audit and lists any problems strictly by variable name.
 * Never logs API keys, tokens, or raw secret values.
 */
export function runStartupConfigCheck(
  env: Record<string, string | undefined> = process.env,
  options: { forceLog?: boolean } = {}
): StartupConfigCheckResult {
  const config = loadGeminiRuntimeConfig(env);
  const problems: ConfigWarning[] = [...config.warnings];

  if (!config.geminiApiKeyPresent) {
    problems.unshift({
      variable: 'GEMINI_API_KEY',
      issue: 'Missing server API key; live Gemini calls will return CONFIG_MISSING_KEY.',
      fallbackUsed: 'unavailable',
    });
  }

  if (options.forceLog || process.env.NODE_ENV !== 'test') {
    if (problems.length > 0) {
      console.warn(
        '[SiteSeeing config_check]',
        JSON.stringify({
          status: 'warnings',
          problemVariables: problems.map((p) => p.variable),
          problems,
        })
      );
    } else {
      console.info(
        '[SiteSeeing config_check]',
        JSON.stringify({ status: 'ok', problemVariables: [] })
      );
    }
  }

  return {
    ok: problems.length === 0,
    problems,
    config,
  };
}
