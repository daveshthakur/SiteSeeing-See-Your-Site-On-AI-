import {
  MAX_BRAND_ALIASES,
  MAX_COMPETITORS,
  MAX_KEY_FACT_CHARS,
  MAX_KEY_FACTS,
  MAX_PASTED_ANSWER_CHARS,
  MAX_PROMPT_CHARS,
  MAX_SETUP_PROMPTS,
  MIN_KEY_FACTS,
} from '../config/limits.ts';
import { PASTED_ENGINE_LABELS } from '../config/models.ts';
import { normalizeDomain, normalizeWhitespace, uniqueNonEmpty } from './normalize.ts';
import type {
  CompetitorEntry,
  PastedAnswerRecord,
  PastedEngineLabel,
  PromptIntent,
  PromptItem,
  SightlineProject,
} from './types.ts';

const VALID_INTENTS: readonly PromptIntent[] = [
  'discovery',
  'comparison',
  'brand_check',
  'use_case',
];

const DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function isValidDomain(raw: string): boolean {
  const normalized = normalizeDomain(raw);
  return Boolean(normalized && DOMAIN_PATTERN.test(normalized));
}

export interface SetupValidationErrors {
  brandName?: string;
  aliases?: string;
  domain?: string;
  keyFacts?: string;
  competitors?: string;
  prompts?: string;
}

export interface SetupDraftInput {
  brandName: string;
  aliasesRaw: string;
  domain: string;
  keyFacts: string[];
  competitors: Array<{ id?: string; name: string; domain: string }>;
  prompts: Array<{ id?: string; text: string; intent?: PromptIntent; createdAt?: string }>;
}

export interface SetupValidationResult {
  valid: boolean;
  errors: SetupValidationErrors;
  normalized?: {
    brand: SightlineProject['brand'];
    prompts: PromptItem[];
  };
}

export function createEmptyProject(now = new Date().toISOString()): SightlineProject {
  return {
    schemaVersion: 1,
    updatedAt: now,
    brand: {
      name: '',
      aliases: [],
      domain: '',
      keyFacts: [],
      competitors: [],
    },
    prompts: [],
    answers: [],
  };
}

export function validateProjectSetup(
  draft: SetupDraftInput,
  now = new Date().toISOString(),
  idFactory: (prefix: string, index: number) => string = (prefix, idx) =>
    `${prefix}_${Date.now().toString(36)}_${idx}`
): SetupValidationResult {
  const errors: SetupValidationErrors = {};

  // 1. Brand name
  const name = normalizeWhitespace(draft.brandName);
  if (!name) {
    errors.brandName = 'Enter a brand name.';
  } else if (name.length > 100) {
    errors.brandName = 'Brand name must be 100 characters or fewer.';
  }

  // 2. Aliases (comma separated)
  const aliases = uniqueNonEmpty(
    draft.aliasesRaw
      .split(',')
      .map((a) => normalizeWhitespace(a))
      .filter(Boolean)
  );
  if (aliases.length > MAX_BRAND_ALIASES) {
    errors.aliases = `Enter at most ${MAX_BRAND_ALIASES} comma-separated aliases.`;
  }

  // 3. Domain
  const normalizedDomain = normalizeDomain(draft.domain);
  if (!normalizedDomain) {
    errors.domain = 'Enter your primary website domain (for example, acme.com).';
  } else if (!isValidDomain(normalizedDomain)) {
    errors.domain = 'Enter a valid domain name such as acme.com.';
  }

  // 4. Key facts (3 to 6 short phrases)
  const cleanedFacts = uniqueNonEmpty(draft.keyFacts);
  if (cleanedFacts.length < MIN_KEY_FACTS || cleanedFacts.length > MAX_KEY_FACTS) {
    errors.keyFacts = `Provide between ${MIN_KEY_FACTS} and ${MAX_KEY_FACTS} short key facts.`;
  } else if (cleanedFacts.some((f) => f.length > MAX_KEY_FACT_CHARS)) {
    errors.keyFacts = `Keep each key fact concise (${MAX_KEY_FACT_CHARS} characters or fewer).`;
  }

  // 5. Competitors (up to 5, name + domain)
  const nonEmptyCompetitors = draft.competitors.filter(
    (c) => normalizeWhitespace(c.name) || normalizeWhitespace(c.domain)
  );
  const competitors: CompetitorEntry[] = [];
  if (nonEmptyCompetitors.length > MAX_COMPETITORS) {
    errors.competitors = `Add at most ${MAX_COMPETITORS} competitors.`;
  } else {
    for (let i = 0; i < nonEmptyCompetitors.length; i++) {
      const comp = nonEmptyCompetitors[i];
      const compName = normalizeWhitespace(comp.name);
      const compDomain = normalizeDomain(comp.domain);
      if (!compName) {
        errors.competitors = `Competitor #${i + 1} is missing a name.`;
        break;
      }
      if (!compDomain || !isValidDomain(compDomain)) {
        errors.competitors = `Competitor "${compName}" needs a valid domain (for example, competitor.com).`;
        break;
      }
      competitors.push({
        id: comp.id?.trim() || idFactory('cmp', i + 1),
        name: compName,
        domain: compDomain,
      });
    }
  }

  // 6. Target prompts (1 to 15 questions customers ask AI)
  const nonEmptyPrompts = draft.prompts.filter((p) => normalizeWhitespace(p.text));
  const prompts: PromptItem[] = [];
  if (nonEmptyPrompts.length === 0) {
    errors.prompts = 'Add at least 1 target prompt customers ask AI.';
  } else if (nonEmptyPrompts.length > MAX_SETUP_PROMPTS) {
    errors.prompts = `You can configure up to ${MAX_SETUP_PROMPTS} target prompts.`;
  } else {
    const seenTexts = new Set<string>();
    for (let i = 0; i < nonEmptyPrompts.length; i++) {
      const p = nonEmptyPrompts[i];
      const text = normalizeWhitespace(p.text);
      if (text.length > MAX_PROMPT_CHARS) {
        errors.prompts = `Prompt #${i + 1} exceeds the ${MAX_PROMPT_CHARS}-character limit.`;
        break;
      }
      const key = text.toLowerCase();
      if (seenTexts.has(key)) {
        errors.prompts = `Duplicate prompt detected: "${text}".`;
        break;
      }
      seenTexts.add(key);
      prompts.push({
        id: p.id?.trim() || idFactory('prm', i + 1),
        text,
        intent:
          p.intent && VALID_INTENTS.includes(p.intent) ? p.intent : 'discovery',
        createdAt: p.createdAt || now,
      });
    }
  }

  const valid = Object.keys(errors).length === 0;
  if (!valid) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    normalized: {
      brand: {
        name,
        aliases,
        domain: normalizedDomain,
        keyFacts: cleanedFacts,
        competitors,
      },
      prompts,
    },
  };
}

export function isValidPastedEngineLabel(value: unknown): value is PastedEngineLabel {
  return (
    typeof value === 'string' &&
    (PASTED_ENGINE_LABELS as readonly string[]).includes(value)
  );
}

export function addPastedAnswer(
  project: SightlineProject,
  input: {
    promptId: string;
    engineLabel: PastedEngineLabel;
    text: string;
    note?: string;
    id?: string;
    capturedAt?: string;
  }
): { project: SightlineProject; record: PastedAnswerRecord } {
  const prompt = project.prompts.find((p) => p.id === input.promptId);
  if (!prompt) {
    throw new Error('Select a valid target prompt before saving an answer.');
  }
  if (!isValidPastedEngineLabel(input.engineLabel)) {
    throw new Error('Select a supported AI engine label.');
  }
  const cleanText = input.text.trim();
  if (!cleanText) {
    throw new Error('Paste the assistant answer text before saving.');
  }
  if (cleanText.length > MAX_PASTED_ANSWER_CHARS) {
    throw new Error(
      `Answer text exceeds the ${MAX_PASTED_ANSWER_CHARS.toLocaleString()}-character limit.`
    );
  }

  const existingForPair = project.answers.filter(
    (a) => a.promptId === prompt.id && a.engineLabel === input.engineLabel
  );
  const maxSample = existingForPair.reduce(
    (max, item) => Math.max(max, item.sampleNumber),
    0
  );

  const capturedAt = input.capturedAt || new Date().toISOString();
  const record: PastedAnswerRecord = {
    id: input.id || `ans_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    promptId: prompt.id,
    promptText: prompt.text,
    engineLabel: input.engineLabel,
    sampleNumber: maxSample + 1,
    mode: 'pasted',
    text: cleanText,
    capturedAt,
    ...(input.note?.trim() ? { note: input.note.trim().slice(0, 240) } : {}),
  };

  return {
    record,
    project: {
      ...project,
      updatedAt: capturedAt,
      answers: [record, ...project.answers],
    },
  };
}

export function deletePastedAnswer(
  project: SightlineProject,
  answerId: string,
  now = new Date().toISOString()
): SightlineProject {
  return {
    ...project,
    updatedAt: now,
    answers: project.answers.filter((a) => a.id !== answerId),
  };
}

export function serializeProjectJson(project: SightlineProject): string {
  return JSON.stringify(project, null, 2);
}

export function parseProjectJson(rawJson: string): SightlineProject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('The selected file is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Project JSON must be an object.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw new Error('Unsupported or missing schemaVersion (expected SiteSeeing project schemaVersion: 1).');
  }

  const rawBrand = obj.brand as Record<string, unknown> | undefined;
  if (!rawBrand || typeof rawBrand !== 'object') {
    throw new Error('Project JSON is missing a brand object.');
  }

  const rawPrompts = Array.isArray(obj.prompts) ? obj.prompts : null;
  if (!rawPrompts) {
    throw new Error('Project JSON is missing a prompts array.');
  }

  const rawAnswers = Array.isArray(obj.answers) ? obj.answers : null;
  if (!rawAnswers) {
    throw new Error('Project JSON is missing an answers array.');
  }

  const brandName = typeof rawBrand.name === 'string' ? rawBrand.name : '';
  const aliases = Array.isArray(rawBrand.aliases)
    ? rawBrand.aliases.filter((v): v is string => typeof v === 'string')
    : [];
  const domain = typeof rawBrand.domain === 'string' ? rawBrand.domain : '';
  const keyFacts = Array.isArray(rawBrand.keyFacts)
    ? rawBrand.keyFacts.filter((v): v is string => typeof v === 'string')
    : [];
  const competitors = Array.isArray(rawBrand.competitors)
    ? rawBrand.competitors.map((c) => {
        const rec = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
        return {
          id: typeof rec.id === 'string' ? rec.id : undefined,
          name: typeof rec.name === 'string' ? rec.name : '',
          domain: typeof rec.domain === 'string' ? rec.domain : '',
        };
      })
    : [];

  const promptDrafts = rawPrompts.map((p) => {
    const rec = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
    return {
      id: typeof rec.id === 'string' ? rec.id : undefined,
      text: typeof rec.text === 'string' ? rec.text : '',
      intent: typeof rec.intent === 'string' ? (rec.intent as PromptIntent) : 'discovery',
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
    };
  });

  const validation = validateProjectSetup({
    brandName,
    aliasesRaw: aliases.join(', '),
    domain,
    keyFacts,
    competitors,
    prompts: promptDrafts,
  });

  if (!validation.valid || !validation.normalized) {
    const firstError = Object.values(validation.errors).find(Boolean);
    throw new Error(`Invalid project setup in JSON: ${firstError ?? 'validation failed.'}`);
  }

  const promptById = new Map(validation.normalized.prompts.map((p) => [p.id, p]));
  const answers: PastedAnswerRecord[] = rawAnswers.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Answer #${idx + 1} in JSON is malformed.`);
    }
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `ans_import_${idx + 1}`;
    const promptId = typeof rec.promptId === 'string' ? rec.promptId.trim() : '';
    const prompt = promptById.get(promptId);
    const promptText =
      typeof rec.promptText === 'string' && rec.promptText.trim()
        ? rec.promptText.trim()
        : prompt?.text ?? '';
    if (!promptId || !promptText) {
      throw new Error(`Answer #${idx + 1} is missing a valid promptId or promptText.`);
    }
    if (!isValidPastedEngineLabel(rec.engineLabel)) {
      throw new Error(`Answer #${idx + 1} has an unrecognized engineLabel.`);
    }
    const text = typeof rec.text === 'string' ? rec.text.trim() : '';
    if (!text) {
      throw new Error(`Answer #${idx + 1} has empty text.`);
    }
    const sampleNumber =
      typeof rec.sampleNumber === 'number' && Number.isInteger(rec.sampleNumber) && rec.sampleNumber >= 1
        ? rec.sampleNumber
        : 1;
    const capturedAt =
      typeof rec.capturedAt === 'string' && rec.capturedAt.trim()
        ? rec.capturedAt
        : new Date().toISOString();

    return {
      id,
      promptId,
      promptText,
      engineLabel: rec.engineLabel,
      sampleNumber,
      mode: 'pasted',
      text,
      capturedAt,
      ...(typeof rec.note === 'string' && rec.note.trim() ? { note: rec.note.trim() } : {}),
    };
  });

  return {
    schemaVersion: 1,
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
        ? obj.updatedAt
        : new Date().toISOString(),
    brand: validation.normalized.brand,
    prompts: validation.normalized.prompts,
    answers,
  };
}
