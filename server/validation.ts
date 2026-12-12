import {
  MAX_BRAND_ALIASES,
  MAX_COMPETITORS,
  MAX_KEY_FACTS,
  MAX_PASTED_ANSWER_CHARS,
  MAX_PROMPT_CHARS,
  MAX_PROMPTS_PER_RUN,
  MAX_SAMPLES_PER_PROMPT,
  MAX_SETUP_PROMPTS,
} from '../config/limits.ts';
import type {
  AssistantSource,
  AuditRun,
  Citation,
  FixAction,
  FixStatus,
  PromptIntent,
  RawAnswer,
} from '../analysis/types.ts';
import { normalizeDomain, uniqueNonEmpty } from '../analysis/normalize.ts';
import { toSafeHttpUrl } from '../analysis/urlSafety.ts';
import type { NextFunction, Request, Response } from 'express';

export class ValidationError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function hasForbiddenPrototypeKey(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenPrototypeKey(item, depth + 1));
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      return true;
    }
    if (hasForbiddenPrototypeKey((value as Record<string, unknown>)[key], depth + 1)) {
      return true;
    }
  }
  return false;
}

export function assertPlainObject(
  body: unknown,
  message = 'Request payload must be a JSON object.'
): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError(message);
  }
  if (hasForbiddenPrototypeKey(body)) {
    throw new ValidationError('Request payload contains disallowed property names.');
  }
  return body as Record<string, unknown>;
}

/**
 * Express middleware enforcing that JSON write payloads are plain objects without
 * prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 */
export function createJsonBodyGuard() {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
      if (req.body !== undefined) {
        if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        if (hasForbiddenPrototypeKey(req.body)) {
          res.status(400).json({ error: 'Request body contains disallowed property names.' });
          return;
        }
      }
    }
    next();
  };
}

const VALID_INTENTS: PromptIntent[] = ['discovery', 'comparison', 'brand_check', 'use_case'];
const VALID_PASTED_ASSISTANTS: Array<Exclude<AssistantSource, 'gemini_api'>> = [
  'chatgpt_pasted',
  'claude_pasted',
  'perplexity_pasted',
  'gemini_web_pasted',
  'other_pasted',
];
const VALID_FIX_STATUSES: FixStatus[] = ['planned', 'in_progress', 'shipped', 'verified'];

function cleanStringList(input: unknown, maxItems: number, maxItemLength = 140): string[] {
  if (!Array.isArray(input)) return [];
  const filtered = input
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().slice(0, maxItemLength))
    .filter(Boolean);
  return uniqueNonEmpty(filtered).slice(0, maxItems);
}

export function validateBrandInput(body: unknown) {
  if (!body || typeof body !== 'object') {
    throw new ValidationError('Brand profile payload must be a JSON object.');
  }
  const raw = body as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > 100) {
    throw new ValidationError('Brand name is required and must be 100 characters or fewer.');
  }
  const domain = typeof raw.domain === 'string' ? normalizeDomain(raw.domain) : '';
  const category = typeof raw.category === 'string' ? raw.category.trim().slice(0, 120) : '';
  const aliases = cleanStringList(raw.aliases, MAX_BRAND_ALIASES, 80);
  const competitors = cleanStringList(raw.competitors, MAX_COMPETITORS, 80);
  const keyFacts = cleanStringList(raw.keyFacts, MAX_KEY_FACTS, 180);

  return { name, domain, category, aliases, competitors, keyFacts };
}

export function validatePromptsInput(body: unknown) {
  if (!body || typeof body !== 'object') {
    throw new ValidationError('Prompts payload must be a JSON object.');
  }
  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw.prompts)) {
    throw new ValidationError('prompts must be an array.');
  }
  if (raw.prompts.length > MAX_SETUP_PROMPTS) {
    throw new ValidationError(
      `Setup allows up to ${MAX_SETUP_PROMPTS} target prompts (live runs send up to ${MAX_PROMPTS_PER_RUN} prompts per run).`
    );
  }

  return raw.prompts.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new ValidationError(`Prompt #${idx + 1} is invalid.`);
    }
    const p = item as Record<string, unknown>;
    const text = typeof p.text === 'string' ? p.text.trim() : '';
    if (!text) {
      throw new ValidationError(`Prompt #${idx + 1} cannot be empty.`);
    }
    if (text.length > MAX_PROMPT_CHARS) {
      throw new ValidationError(
        `Prompt #${idx + 1} exceeds the ${MAX_PROMPT_CHARS}-character limit.`
      );
    }
    const intent = VALID_INTENTS.includes(p.intent as PromptIntent)
      ? (p.intent as PromptIntent)
      : 'discovery';
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : undefined;
    const createdAt = typeof p.createdAt === 'string' ? p.createdAt : undefined;
    return { id, text, intent, createdAt };
  });
}

export function validateRunRequest(body: unknown) {
  if (!body || typeof body !== 'object') {
    throw new ValidationError('Run request must be a JSON object.');
  }
  const raw = body as Record<string, unknown>;
  const label =
    typeof raw.label === 'string' && raw.label.trim()
      ? raw.label.trim().slice(0, 100)
      : `Visibility Check — ${new Date().toISOString().slice(0, 10)}`;

  const samplesRaw = Number(raw.samplesPerPrompt ?? 1);
  if (
    !Number.isInteger(samplesRaw) ||
    samplesRaw < 1 ||
    samplesRaw > MAX_SAMPLES_PER_PROMPT
  ) {
    throw new ValidationError(
      `samplesPerPrompt must be a whole number between 1 and ${MAX_SAMPLES_PER_PROMPT}.`
    );
  }

  const useGrounding = Boolean(raw.useGrounding);
  const manualOnly = Boolean(raw.manualOnly);
  const promptIds = Array.isArray(raw.promptIds)
    ? raw.promptIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : undefined;

  if (promptIds && promptIds.length > MAX_PROMPTS_PER_RUN) {
    throw new ValidationError(
      `A single run can include at most ${MAX_PROMPTS_PER_RUN} prompts.`
    );
  }

  return { label, samplesPerPrompt: samplesRaw, useGrounding, manualOnly, promptIds };
}

export function validatePasteRequest(body: unknown) {
  if (!body || typeof body !== 'object') {
    throw new ValidationError('Pasted answer payload must be a JSON object.');
  }
  const raw = body as Record<string, unknown>;
  const promptId = typeof raw.promptId === 'string' ? raw.promptId.trim() : '';
  if (!promptId) {
    throw new ValidationError('Select which prompt this pasted answer responds to.');
  }
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  if (!text) {
    throw new ValidationError('Pasted answer text cannot be empty.');
  }
  if (text.length > MAX_PASTED_ANSWER_CHARS) {
    throw new ValidationError(
      `Pasted answer exceeds the ${MAX_PASTED_ANSWER_CHARS.toLocaleString()}-character limit.`
    );
  }
  const assistant = VALID_PASTED_ASSISTANTS.includes(
    raw.assistant as Exclude<AssistantSource, 'gemini_api'>
  )
    ? (raw.assistant as Exclude<AssistantSource, 'gemini_api'>)
    : 'chatgpt_pasted';
  const caveat = typeof raw.caveat === 'string' ? raw.caveat.trim().slice(0, 240) : undefined;

  return { promptId, text, assistant, caveat };
}

export function validateFixCreate(body: unknown) {
  if (!body || typeof body !== 'object') {
    throw new ValidationError('Fix payload must be a JSON object.');
  }
  const raw = body as Record<string, unknown>;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!title || title.length > 180) {
    throw new ValidationError('Fix title is required and must be 180 characters or fewer.');
  }
  const rationale = typeof raw.rationale === 'string' ? raw.rationale.trim().slice(0, 600) : '';
  const rawTargetUrl = typeof raw.targetUrl === 'string' ? raw.targetUrl.trim() : '';
  let targetUrl: string | undefined;
  if (rawTargetUrl) {
    const safeUrl = toSafeHttpUrl(rawTargetUrl, 300);
    if (!safeUrl) {
      throw new ValidationError('Target URL must be a valid http:// or https:// URL.');
    }
    targetUrl = safeUrl;
  }
  const gapId = typeof raw.gapId === 'string' ? raw.gapId.trim() : undefined;
  const baselineRunId =
    typeof raw.baselineRunId === 'string' ? raw.baselineRunId.trim() : undefined;
  const targetPromptIds = Array.isArray(raw.targetPromptIds)
    ? raw.targetPromptIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];

  return { title, rationale, targetUrl, gapId, baselineRunId, targetPromptIds };
}

export function validateFixPatch(body: unknown) {
  if (!body || typeof body !== 'object') {
    throw new ValidationError('Fix update payload must be a JSON object.');
  }
  const raw = body as Record<string, unknown>;
  const patch: {
    title?: string;
    rationale?: string;
    targetUrl?: string;
    status?: FixStatus;
    targetPromptIds?: string[];
  } = {};

  if (raw.title !== undefined) {
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!title || title.length > 180) {
      throw new ValidationError('Fix title must be 1–180 characters.');
    }
    patch.title = title;
  }
  if (raw.rationale !== undefined) {
    patch.rationale = typeof raw.rationale === 'string' ? raw.rationale.trim().slice(0, 600) : '';
  }
  if (raw.targetUrl !== undefined) {
    const rawTargetUrl = typeof raw.targetUrl === 'string' ? raw.targetUrl.trim() : '';
    if (!rawTargetUrl) {
      patch.targetUrl = '';
    } else {
      const safeUrl = toSafeHttpUrl(rawTargetUrl, 300);
      if (!safeUrl) {
        throw new ValidationError('Target URL must be a valid http:// or https:// URL.');
      }
      patch.targetUrl = safeUrl;
    }
  }
  if (raw.status !== undefined) {
    if (!VALID_FIX_STATUSES.includes(raw.status as FixStatus)) {
      throw new ValidationError('Invalid fix status.');
    }
    patch.status = raw.status as FixStatus;
  }
  if (raw.targetPromptIds !== undefined) {
    patch.targetPromptIds = Array.isArray(raw.targetPromptIds)
      ? raw.targetPromptIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
  }
  return patch;
}

const VALID_RUN_MODES = new Set(['live_web', 'model_memory', 'pasted']);
const SAFE_SHORT_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

/**
 * Strictly validates and sanitizes imported workspace fixes (bounds count, string lengths,
 * enum status, and enforces http(s)-only targetUrl).
 */
export function validateImportedFixes(rawFixes: unknown): FixAction[] {
  if (!Array.isArray(rawFixes)) {
    throw new ValidationError('Imported fixes must be an array.');
  }
  if (rawFixes.length > 50) {
    throw new ValidationError('Workspace import supports at most 50 fixes.');
  }
  const now = new Date().toISOString();
  return rawFixes.map((item, idx): FixAction => {
    const obj = assertPlainObject(item, `Imported fix #${idx + 1} must be an object.`);
    const validated = validateFixCreate(obj);
    const idRaw = typeof obj.id === 'string' ? obj.id.trim() : '';
    const id = SAFE_SHORT_ID_REGEX.test(idRaw) ? idRaw : `fix_imp_${idx + 1}`;
    const status = VALID_FIX_STATUSES.includes(obj.status as FixStatus)
      ? (obj.status as FixStatus)
      : 'planned';
    const createdAt =
      typeof obj.createdAt === 'string' && Number.isFinite(Date.parse(obj.createdAt))
        ? obj.createdAt
        : now;
    const shippedAt =
      typeof obj.shippedAt === 'string' && Number.isFinite(Date.parse(obj.shippedAt))
        ? obj.shippedAt
        : undefined;
    return {
      id,
      title: validated.title,
      rationale: validated.rationale,
      targetUrl: validated.targetUrl,
      gapId: validated.gapId?.slice(0, 128),
      baselineRunId: validated.baselineRunId?.slice(0, 128),
      targetPromptIds: validated.targetPromptIds.slice(0, 20),
      status,
      createdAt,
      shippedAt,
      verifications: [],
    };
  });
}

/**
 * Strictly validates and sanitizes imported workspace runs (bounds run count, prompt count,
 * answer count, answer length, and enforces http(s)-only citation URLs).
 */
export function validateImportedRuns(rawRuns: unknown): AuditRun[] {
  if (!Array.isArray(rawRuns)) {
    throw new ValidationError('Imported runs must be an array.');
  }
  if (rawRuns.length > 30) {
    throw new ValidationError('Workspace import supports at most 30 runs.');
  }
  const now = new Date().toISOString();
  return rawRuns.map((item, idx): AuditRun => {
    const obj = assertPlainObject(item, `Imported run #${idx + 1} must be an object.`);
    const idRaw = typeof obj.id === 'string' ? obj.id.trim() : '';
    const id = SAFE_SHORT_ID_REGEX.test(idRaw) ? idRaw : `run_imp_${idx + 1}`;
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim().slice(0, 100)
        : `Imported Run #${idx + 1}`;

    const brandInput = validateBrandInput(obj.brandSnapshot);
    const brandObj = obj.brandSnapshot as Record<string, unknown>;
    const brandIdRaw = typeof brandObj.id === 'string' ? brandObj.id.trim() : '';
    const brandSnapshot = {
      id: SAFE_SHORT_ID_REGEX.test(brandIdRaw) ? brandIdRaw : `brand_imp_${idx + 1}`,
      ...brandInput,
      updatedAt:
        typeof brandObj.updatedAt === 'string' && Number.isFinite(Date.parse(brandObj.updatedAt))
          ? brandObj.updatedAt
          : now,
    };

    const prompts = Array.isArray(obj.prompts)
      ? validatePromptsInput({ prompts: obj.prompts }).map((p, pIdx) => ({
          id: p.id && SAFE_SHORT_ID_REGEX.test(p.id) ? p.id : `prm_imp_${pIdx + 1}`,
          text: p.text,
          intent: p.intent,
          createdAt: p.createdAt ?? now,
        }))
      : [];

    const rawAnswers = Array.isArray(obj.answers) ? obj.answers : [];
    if (rawAnswers.length > 100) {
      throw new ValidationError(`Imported run #${idx + 1} exceeds the 100-answer limit.`);
    }

    const answers: RawAnswer[] = rawAnswers.map((ans, aIdx): RawAnswer => {
      const a = assertPlainObject(ans, `Imported answer #${aIdx + 1} must be an object.`);
      const text = typeof a.text === 'string' ? a.text.trim() : '';
      if (!text || text.length > MAX_PASTED_ANSWER_CHARS) {
        throw new ValidationError(
          `Imported answer #${aIdx + 1} must be between 1 and ${MAX_PASTED_ANSWER_CHARS} characters.`
        );
      }
      const mode =
        typeof a.mode === 'string' && VALID_RUN_MODES.has(a.mode)
          ? (a.mode as 'live_web' | 'model_memory' | 'pasted')
          : 'pasted';

      const citations: Citation[] = [];
      if (Array.isArray(a.citations)) {
        for (const rawCit of a.citations.slice(0, 50)) {
          if (!rawCit || typeof rawCit !== 'object' || Array.isArray(rawCit)) continue;
          const c = rawCit as Record<string, unknown>;
          const safeUrl = typeof c.url === 'string' ? toSafeHttpUrl(c.url) : null;
          if (!safeUrl) continue;
          let domain = typeof c.domain === 'string' ? normalizeDomain(c.domain) : '';
          if (!domain) {
            try {
              domain = normalizeDomain(new URL(safeUrl).hostname);
            } catch {
              continue;
            }
          }
          citations.push({
            url: safeUrl,
            domain: domain.slice(0, 255),
            title: typeof c.title === 'string' ? c.title.trim().slice(0, 200) : undefined,
            sourceType: c.sourceType === 'grounding_chunk' ? 'grounding_chunk' : 'inline_url',
            isBrandDomain: Boolean(c.isBrandDomain),
          });
        }
      }

      const ansIdRaw = typeof a.id === 'string' ? a.id.trim() : '';
      const promptIdRaw = typeof a.promptId === 'string' ? a.promptId.trim() : '';
      const sampleIndexRaw = Number(a.sampleIndex ?? 1);
      const sampleIndex =
        Number.isInteger(sampleIndexRaw) && sampleIndexRaw >= 1 && sampleIndexRaw <= 100
          ? sampleIndexRaw
          : 1;

      return {
        id: SAFE_SHORT_ID_REGEX.test(ansIdRaw) ? ansIdRaw : `ans_imp_${idx + 1}_${aIdx + 1}`,
        runId: id,
        promptId: SAFE_SHORT_ID_REGEX.test(promptIdRaw) ? promptIdRaw : prompts[0]?.id ?? 'prm_imp_1',
        promptText:
          typeof a.promptText === 'string' && a.promptText.trim()
            ? a.promptText.trim().slice(0, MAX_PROMPT_CHARS)
            : prompts[0]?.text ?? 'Imported prompt',
        assistant:
          typeof a.assistant === 'string' &&
          (a.assistant === 'gemini_api' ||
            VALID_PASTED_ASSISTANTS.includes(a.assistant as Exclude<AssistantSource, 'gemini_api'>))
            ? (a.assistant as AssistantSource)
            : 'other_pasted',
        mode,
        modelId:
          typeof a.modelId === 'string' && a.modelId.trim()
            ? a.modelId.trim().slice(0, 80)
            : 'imported',
        sampleIndex,
        text,
        citations,
        capturedAt:
          typeof a.capturedAt === 'string' && Number.isFinite(Date.parse(a.capturedAt))
            ? a.capturedAt
            : now,
        fromCache: Boolean(a.fromCache),
        caveat: typeof a.caveat === 'string' ? a.caveat.trim().slice(0, 240) : undefined,
      };
    });

    const requestedSamplesRaw = Number(obj.requestedSamplesPerPrompt ?? 1);
    const requestedSamplesPerPrompt =
      Number.isInteger(requestedSamplesRaw) &&
      requestedSamplesRaw >= 1 &&
      requestedSamplesRaw <= MAX_SAMPLES_PER_PROMPT
        ? requestedSamplesRaw
        : 1;

    return {
      id,
      label,
      brandSnapshot,
      prompts,
      requestedSamplesPerPrompt,
      useGrounding: Boolean(obj.useGrounding),
      answers,
      createdAt:
        typeof obj.createdAt === 'string' && Number.isFinite(Date.parse(obj.createdAt))
          ? obj.createdAt
          : now,
      completedAt:
        typeof obj.completedAt === 'string' && Number.isFinite(Date.parse(obj.completedAt))
          ? obj.completedAt
          : undefined,
    };
  });
}

