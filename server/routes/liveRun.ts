import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  CACHE_HOURS,
  DAILY_LIVE_ANSWER_CAP,
  MAX_PROMPTS_PER_RUN,
  MAX_SAMPLES_PER_PROMPT,
} from '../../config/limits.ts';
import { runWithConcurrency } from '../../engines/concurrency.ts';
import {
  createGeminiFlashEngine,
  defaultGenerate,
  geminiFlashEngine,
  type GeminiGenerateFn,
} from '../../engines/gemini.ts';
import type { Engine } from '../../engines/types.ts';
import { AuthError, verifyFirebaseIdToken, type VerifiedFirebaseUser } from '../firebaseAuth.ts';
import {
  createFirestoreRestStore,
  type LiveRunStore,
  type ServerAnswerRecord,
} from '../firestoreRest.ts';
import { loadGeminiRuntimeConfig, resolveThinkingConfig } from '../geminiConfig.ts';
import {
  classifyGeminiError,
  GeminiError,
  logGeminiCallFailure,
  serverGeminiCircuitBreaker,
  toStructuredGeminiError,
  type GeminiErrorCode,
  type GeminiUpstreamCircuitBreaker,
  type StructuredGeminiError,
} from '../geminiDiagnostics.ts';
import {
  GlobalCircuitBreakerError,
  serverGlobalCircuitBreaker,
  type GlobalCircuitBreaker,
} from '../globalCircuitBreaker.ts';
import { SlidingWindowRateLimiter } from '../globalLimits.ts';

export interface LiveRunDeps {
  verifyAuth?: (authHeader: string | undefined) => Promise<VerifiedFirebaseUser>;
  createStore?: (idToken: string) => LiveRunStore;
  globalCircuitBreaker?: GlobalCircuitBreaker;
  upstreamCircuitBreaker?: GeminiUpstreamCircuitBreaker;
  engine?: Engine;
  healthGenerateFn?: GeminiGenerateFn;
  healthRateLimiter?: SlidingWindowRateLimiter;
  useGrounding?: boolean;
  dailyCap?: number;
  maxPromptsPerRun?: number;
  maxSamplesPerPrompt?: number;
  cacheHours?: number;
  concurrency?: number;
  minIntervalMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  now?: () => Date;
}

export interface RunItemStatus {
  promptId: string;
  promptText: string;
  sampleNumber: number;
  status: 'succeeded' | 'reused' | 'failed' | 'blocked_quota';
  mode?: 'live_web' | 'model_memory';
  model?: string;
  answerId?: string;
  reusedFromAnswerId?: string;
  urls?: string[];
  fallbackReason?: string;
  error?: string;
  errorCode?: GeminiErrorCode;
  structuredError?: StructuredGeminiError;
  stoppedEarly?: boolean;
}

export interface AskLiveSampleResult {
  sampleNumber: number;
  status: 'succeeded' | 'failed';
  mode?: 'live_web' | 'model_memory';
  model?: string;
  text?: string;
  urls?: string[];
  fallbackReason?: string;
  error?: string;
  errorCode?: GeminiErrorCode;
  structuredError?: StructuredGeminiError;
  stoppedEarly?: boolean;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_ASK_LIVE_QUESTION_CHARS = 400;

const BATCH_FATAL_NON_RETRYABLE_CODES = new Set<GeminiErrorCode>([
  'KILL_SWITCH_ON',
  'GLOBAL_CAP_REACHED',
  'USER_CAP_REACHED',
  'CONFIG_MISSING_KEY',
  'GEMINI_AUTH_403',
  'GEMINI_MODEL_NOT_FOUND_404',
  'GEMINI_QUOTA_EXHAUSTED',
  'GEMINI_BAD_REQUEST_400',
  'GROUNDING_NOT_AVAILABLE',
]);

function isBatchFatalError(error: unknown, structured: StructuredGeminiError): boolean {
  if (error instanceof GeminiError && error.coolingDown) return true;
  return BATCH_FATAL_NON_RETRYABLE_CODES.has(structured.code);
}

function getUtcDateKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function getNextUtcMidnightIso(now: Date): string {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0)
  );
  return next.toISOString();
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildQuotaPayload(params: {
  dateUtc: string;
  used: number;
  cap: number;
  now: Date;
  model: string;
  fallbackModel: string;
  thinking: string;
  thinkingApplied: string;
  timeoutMs: number;
  useGrounding: boolean;
  cacheHours: number;
  maxPromptsPerRun: number;
  maxSamplesPerPrompt: number;
  concurrency: number;
  minIntervalMs: number;
}) {
  const remaining = Math.max(0, params.cap - params.used);
  return {
    dateUtc: params.dateUtc,
    used: params.used,
    cap: params.cap,
    remaining,
    resetsAtUtc: getNextUtcMidnightIso(params.now),
    config: {
      model: params.model,
      fallbackModel: params.fallbackModel,
      thinking: params.thinking,
      thinkingApplied: params.thinkingApplied,
      timeoutMs: params.timeoutMs,
      useGrounding: params.useGrounding,
      cacheHours: params.cacheHours,
      maxPromptsPerRun: params.maxPromptsPerRun,
      maxSamplesPerPrompt: params.maxSamplesPerPrompt,
      dailyLiveAnswerCap: params.cap,
      concurrency: params.concurrency,
      minIntervalMs: params.minIntervalMs,
    },
  };
}

function findReusableAnswers(params: {
  existingAnswers: ServerAnswerRecord[];
  promptId: string;
  targetMode: 'live_web' | 'model_memory';
  neededCount: number;
  now: Date;
  cacheHours: number;
}): ServerAnswerRecord[] {
  const cutoffMs = params.now.getTime() - params.cacheHours * 60 * 60 * 1000;
  return params.existingAnswers
    .filter((a) => {
      if (a.promptId !== params.promptId) return false;
      if (a.engine !== 'Gemini') return false;
      if (a.mode !== params.targetMode) return false;
      const createdMs = Date.parse(a.createdAt);
      return Number.isFinite(createdMs) && createdMs >= cutoffMs;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, params.neededCount);
}

function wantsNdjsonStream(req: Request): boolean {
  if (req.query.stream === '1' || req.query.stream === 'true') return true;
  const accept = req.headers.accept ?? '';
  return accept.includes('application/x-ndjson');
}

function writeNdjsonLine(res: Response, payload: unknown): void {
  res.write(`${JSON.stringify(payload)}\n`);
}

function errorToStructured(error: unknown, context: { model: string; useGrounding: boolean }): StructuredGeminiError {
  if (error instanceof GeminiError) {
    return error.toStructured();
  }
  const classified = classifyGeminiError(error, { useGrounding: context.useGrounding });
  return toStructuredGeminiError(classified, { model: context.model });
}

/**
 * Serialized idempotent per-itemId user quota helper.
 * Delegates to store.reserveLiveQuota/commitLiveQuota/refundLiveQuota when available,
 * and falls back to an idempotent in-memory ledger backed by getDailyQuota/saveDailyQuota
 * for lightweight test stores.
 */
function createBatchUserQuotaLedger(params: {
  store: LiveRunStore;
  uid: string;
  dateUtc: string;
  initialUsed: number;
  initialExists: boolean;
  cap: number;
}) {
  const itemStates = new Map<string, 'reserved' | 'committed' | 'refunded'>();
  let currentUsed = params.initialUsed;
  let docExists = params.initialExists;
  let chain: Promise<unknown> = Promise.resolve();

  const serialize = <T>(fn: () => Promise<T>): Promise<T> => {
    const task = chain.then(fn);
    chain = task.catch(() => undefined);
    return task;
  };

  return {
    async reserve(itemId: string): Promise<{ allowed: boolean; used: number }> {
      if (params.store.reserveLiveQuota) {
        const res = await params.store.reserveLiveQuota(
          params.uid,
          params.dateUtc,
          itemId,
          params.cap
        );
        currentUsed = res.used;
        return { allowed: res.allowed, used: res.used };
      }
      return serialize(async () => {
        const existing = itemStates.get(itemId);
        if (existing === 'reserved' || existing === 'committed') {
          return { allowed: true, used: currentUsed };
        }
        if (currentUsed + 1 > params.cap) {
          return { allowed: false, used: currentUsed };
        }
        currentUsed += 1;
        itemStates.set(itemId, 'reserved');
        await params.store.saveDailyQuota(params.uid, params.dateUtc, currentUsed, docExists);
        docExists = true;
        return { allowed: true, used: currentUsed };
      });
    },

    async commit(itemId: string): Promise<number> {
      if (params.store.commitLiveQuota) {
        const res = await params.store.commitLiveQuota(params.uid, params.dateUtc, itemId);
        currentUsed = res.used;
        return res.used;
      }
      return serialize(async () => {
        if (itemStates.get(itemId) === 'reserved') {
          itemStates.set(itemId, 'committed');
        }
        return currentUsed;
      });
    },

    async refund(itemId: string): Promise<number> {
      if (params.store.refundLiveQuota) {
        const res = await params.store.refundLiveQuota(params.uid, params.dateUtc, itemId);
        currentUsed = res.used;
        return res.used;
      }
      return serialize(async () => {
        if (itemStates.get(itemId) !== 'reserved') {
          return currentUsed;
        }
        itemStates.set(itemId, 'refunded');
        currentUsed = Math.max(0, currentUsed - 1);
        await params.store.saveDailyQuota(params.uid, params.dateUtc, currentUsed, docExists);
        return currentUsed;
      });
    },

    async getFinalUsed(): Promise<number> {
      if (params.store.reserveLiveQuota) {
        const latest = await params.store.getDailyQuota(params.uid, params.dateUtc);
        return latest.used;
      }
      return currentUsed;
    },
  };
}

/**
 * Serializes live call start spacing to enforce GEMINI_MIN_INTERVAL_MS between starts.
 */
function createIntervalPacer(minIntervalMs: number, sleepFn: (ms: number) => Promise<void>) {
  let lastStartMs = 0;
  let gate: Promise<void> = Promise.resolve();

  return async function waitTurn(): Promise<void> {
    if (minIntervalMs <= 0) return;
    const prev = gate;
    let release!: () => void;
    gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;
    try {
      if (lastStartMs > 0) {
        const elapsed = Date.now() - lastStartMs;
        if (elapsed < minIntervalMs) {
          await sleepFn(minIntervalMs - elapsed);
        }
      }
      lastStartMs = Date.now();
    } finally {
      release();
    }
  };
}

export function createLiveRunRouter(deps: LiveRunDeps = {}): Router {
  const router = Router();

  const verifyAuth = deps.verifyAuth ?? verifyFirebaseIdToken;
  const createStore = deps.createStore ?? createFirestoreRestStore;
  const circuitBreaker = deps.globalCircuitBreaker ?? serverGlobalCircuitBreaker;
  const upstreamBreaker = deps.upstreamCircuitBreaker ?? serverGeminiCircuitBreaker;
  const engine = deps.engine ?? geminiFlashEngine;
  const dailyCap = deps.dailyCap ?? DAILY_LIVE_ANSWER_CAP;
  const maxPromptsPerRun = deps.maxPromptsPerRun ?? MAX_PROMPTS_PER_RUN;
  const maxSamplesPerPrompt = deps.maxSamplesPerPrompt ?? MAX_SAMPLES_PER_PROMPT;
  const cacheHours = deps.cacheHours ?? CACHE_HOURS;
  const sleepFn = deps.sleepFn ?? defaultSleep;
  const getNow = deps.now ?? (() => new Date());
  const healthRateLimiter = deps.healthRateLimiter ?? new SlidingWindowRateLimiter(1, 60_000);
  const lastHealthLatencyMsByUser = new Map<string, number>();

  const getRuntime = () => {
    const cfg = loadGeminiRuntimeConfig();
    const resolvedThinking = resolveThinkingConfig(cfg.geminiModel, cfg.geminiThinking);
    return {
      cfg,
      useGrounding: deps.useGrounding ?? cfg.useGrounding,
      concurrency: deps.concurrency ?? cfg.geminiConcurrency,
      minIntervalMs:
        deps.minIntervalMs !== undefined
          ? deps.minIntervalMs
          : deps.engine
            ? 0
            : cfg.geminiMinIntervalMs,
      primaryModel: cfg.geminiModel,
      fallbackModel: cfg.geminiFallbackModel,
      thinkingSetting: cfg.geminiThinking,
      thinkingApplied: resolvedThinking.appliedLabel,
      timeoutMs: cfg.geminiTimeoutMs,
    };
  };

  const resolveAuth = async (req: Request, res: Response): Promise<VerifiedFirebaseUser> => {
    const existing = res.locals?.authUser as VerifiedFirebaseUser | undefined;
    if (existing && existing.uid) return existing;
    return verifyAuth(req.headers.authorization);
  };

  /**
   * GET /api/health/gemini — signed-in diagnostic health probe (rate limited to 1/min per user).
   * Runs one tiny "Reply OK" call with 0 retries and zero cap usage, returning OK or the exact safe code
   * along with active model, thinking setting, and measured latency.
   */
  router.get('/health/gemini', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = await resolveAuth(req, res);
      const now = getNow();
      const rt = getRuntime();
      const breakerSnap = upstreamBreaker.getSnapshot(now.getTime());
      const prevMeasuredLatencyMs = lastHealthLatencyMsByUser.get(authUser.uid) ?? null;

      const rate = healthRateLimiter.checkAndRecord(`health_gemini:${authUser.uid}`, now.getTime());
      if (!rate.allowed) {
        const structured: StructuredGeminiError = {
          code: 'HEALTHCHECK_RATE_LIMITED',
          retryable: true,
          retryAfterSeconds: rate.retryAfterSec,
          userMessage: `Connection check is limited to once per minute. Try again in ${rate.retryAfterSec} seconds.`,
        };
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        res.status(429).json({
          ok: false,
          ...structured,
          error: structured.userMessage,
          model: rt.primaryModel,
          thinkingSetting: rt.thinkingSetting,
          thinkingApplied: rt.thinkingApplied,
          timeoutMs: rt.timeoutMs,
          durationMs: 0,
          lastMeasuredLatencyMs: prevMeasuredLatencyMs,
          circuitBreaker: breakerSnap,
        });
        return;
      }

      const startedAt = Date.now();

      // Pre-check kill switch & global cap without consuming quota
      try {
        await circuitBreaker.assertAvailable('gemini', 1, now);
      } catch (cbErr) {
        const structured = errorToStructured(cbErr, {
          model: rt.primaryModel,
          useGrounding: false,
        });
        const elapsed = Date.now() - startedAt;
        logGeminiCallFailure({
          error: cbErr,
          model: rt.primaryModel,
          useGrounding: false,
          attempt: 0,
          durationMs: elapsed,
        });
        res.json({
          ok: false,
          ...structured,
          error: structured.userMessage,
          model: rt.primaryModel,
          thinkingSetting: rt.thinkingSetting,
          thinkingApplied: rt.thinkingApplied,
          timeoutMs: rt.timeoutMs,
          durationMs: elapsed,
          lastMeasuredLatencyMs: prevMeasuredLatencyMs,
          circuitBreaker: upstreamBreaker.getSnapshot(getNow().getTime()),
        });
        return;
      }

      if (breakerSnap.open) {
        const triggerCode = breakerSnap.lastTriggerCode ?? 'GEMINI_RATE_LIMIT_429';
        const structured = toStructuredGeminiError(
          {
            code: triggerCode,
            httpStatus: triggerCode === 'GEMINI_RATE_LIMIT_429' ? 429 : 503,
            googleStatus: null,
            retryAfterSeconds: breakerSnap.cooldownRemainingSeconds,
            redactedMessage: 'Circuit breaker cooling down.',
          },
          { coolingDown: true }
        );
        res.json({
          ok: false,
          ...structured,
          error: structured.userMessage,
          model: rt.primaryModel,
          thinkingSetting: rt.thinkingSetting,
          thinkingApplied: rt.thinkingApplied,
          timeoutMs: rt.timeoutMs,
          durationMs: Date.now() - startedAt,
          lastMeasuredLatencyMs: prevMeasuredLatencyMs,
          circuitBreaker: breakerSnap,
        });
        return;
      }

      try {
        const probeEngine = createGeminiFlashEngine(deps.healthGenerateFn ?? defaultGenerate, {
          maxRetries: 0,
          primaryModel: rt.primaryModel,
          fallbackModel: rt.primaryModel, // Health probe tests primary directly
          circuitBreaker: upstreamBreaker,
          timeoutMs: rt.timeoutMs,
        });
        const result = await probeEngine.run('Reply OK', {
          useGrounding: false,
          modelId: rt.primaryModel,
        });
        const durationMs = Date.now() - startedAt;
        lastHealthLatencyMsByUser.set(authUser.uid, durationMs);
        res.json({
          ok: true,
          code: 'OK',
          retryable: false,
          retryAfterSeconds: null,
          userMessage: `Gemini connection OK (${result.modelId}).`,
          model: result.modelId,
          thinkingSetting: rt.thinkingSetting,
          thinkingApplied: rt.thinkingApplied,
          timeoutMs: rt.timeoutMs,
          durationMs,
          lastMeasuredLatencyMs: durationMs,
          circuitBreaker: upstreamBreaker.getSnapshot(getNow().getTime()),
        });
      } catch (err) {
        const structured = errorToStructured(err, {
          model: rt.primaryModel,
          useGrounding: false,
        });
        const durationMs = Date.now() - startedAt;
        lastHealthLatencyMsByUser.set(authUser.uid, durationMs);
        res.json({
          ok: false,
          ...structured,
          error: structured.userMessage,
          model: rt.primaryModel,
          thinkingSetting: rt.thinkingSetting,
          thinkingApplied: rt.thinkingApplied,
          timeoutMs: rt.timeoutMs,
          durationMs,
          lastMeasuredLatencyMs: durationMs,
          circuitBreaker: upstreamBreaker.getSnapshot(getNow().getTime()),
        });
      }
    } catch (error) {
      if (error instanceof AuthError) {
        res.status(error.statusCode).json({ error: error.message, code: 'AUTH_REQUIRED' });
        return;
      }
      next(error);
    }
  });

  /**
   * GET /api/quota — returns signed-in user's used and remaining live answers today (UTC).
   */
  router.get('/quota', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = await resolveAuth(req, res);
      const store = createStore(authUser.idToken);
      const now = getNow();
      const dateUtc = getUtcDateKey(now);
      const rt = getRuntime();
      const [quotaDoc, globalBudget] = await Promise.all([
        store.getDailyQuota(authUser.uid, dateUtc),
        circuitBreaker.getSnapshot(now),
      ]);

      res.json({
        ...buildQuotaPayload({
          dateUtc,
          used: quotaDoc.used,
          cap: dailyCap,
          now,
          model: rt.primaryModel,
          fallbackModel: rt.fallbackModel,
          thinking: rt.thinkingSetting,
          thinkingApplied: rt.thinkingApplied,
          timeoutMs: rt.timeoutMs,
          useGrounding: rt.useGrounding,
          cacheHours,
          maxPromptsPerRun,
          maxSamplesPerPrompt,
          concurrency: rt.concurrency,
          minIntervalMs: rt.minIntervalMs,
        }),
        globalBudget: {
          killSwitchActive: globalBudget.killSwitchActive,
          geminiRemaining: globalBudget.geminiRemaining,
          resetsAtUtc: globalBudget.resetsAtUtc,
        },
        circuitBreaker: upstreamBreaker.getSnapshot(now.getTime()),
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /api/run — executes a capped, paced server-side Gemini Flash batch for the signed-in user.
   */
  router.post('/run', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = await resolveAuth(req, res);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const streamMode = wantsNdjsonStream(req);
      const rt = getRuntime();

      // 1. Validate projectId
      const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
      if (!VALID_ID_REGEX.test(projectId)) {
        res.status(400).json({ error: 'A valid projectId is required.' });
        return;
      }

      // 2. Parse retryItems OR promptIds + samplesPerPrompt
      const isRetryRequest = Array.isArray(body.retryItems);
      let validatedRetryItems: Array<{ promptId: string; sampleNumber: number }> = [];
      let uniquePromptIds: string[] = [];
      let samplesPerPrompt = 1;
      const reuseRecentAnswers = !isRetryRequest && body.reuseRecentAnswers === true;

      if (isRetryRequest) {
        const rawRetry = body.retryItems as unknown[];
        const maxItems = maxPromptsPerRun * maxSamplesPerPrompt;
        if (rawRetry.length === 0 || rawRetry.length > maxItems) {
          res.status(400).json({
            error: `retryItems must contain between 1 and ${maxItems} failed items.`,
          });
          return;
        }

        const seenSlots = new Set<string>();
        for (const entry of rawRetry) {
          if (!entry || typeof entry !== 'object') {
            res.status(400).json({ error: 'Each retry item must include promptId and sampleNumber.' });
            return;
          }
          const rec = entry as Record<string, unknown>;
          const pid = typeof rec.promptId === 'string' ? rec.promptId.trim() : '';
          const sampleNumber = Number(rec.sampleNumber);
          if (
            !VALID_ID_REGEX.test(pid) ||
            !Number.isInteger(sampleNumber) ||
            sampleNumber < 1 ||
            sampleNumber > 1000
          ) {
            res.status(400).json({ error: 'Invalid promptId or sampleNumber in retryItems.' });
            return;
          }
          const slotKey = `${pid}#${sampleNumber}`;
          if (!seenSlots.has(slotKey)) {
            seenSlots.add(slotKey);
            validatedRetryItems.push({ promptId: pid, sampleNumber });
          }
        }

        uniquePromptIds = Array.from(new Set(validatedRetryItems.map((r) => r.promptId)));
        if (uniquePromptIds.length > maxPromptsPerRun) {
          res.status(400).json({
            error: `You can retry at most ${maxPromptsPerRun} prompts per live run.`,
            code: 'MAX_PROMPTS_EXCEEDED',
          });
          return;
        }
      } else {
        if (!Array.isArray(body.promptIds) || body.promptIds.length === 0) {
          res.status(400).json({ error: 'Select at least 1 prompt to run.' });
          return;
        }

        uniquePromptIds = Array.from(
          new Set(
            body.promptIds
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter((id) => VALID_ID_REGEX.test(id))
          )
        );

        if (uniquePromptIds.length === 0) {
          res.status(400).json({ error: 'No valid promptIds were provided.' });
          return;
        }

        if (uniquePromptIds.length > maxPromptsPerRun) {
          res.status(400).json({
            error: `You can run at most ${maxPromptsPerRun} prompts per live run (you selected ${uniquePromptIds.length}).`,
            code: 'MAX_PROMPTS_EXCEEDED',
          });
          return;
        }

        samplesPerPrompt = Number(body.samplesPerPrompt);
        if (
          !Number.isInteger(samplesPerPrompt) ||
          samplesPerPrompt < 1 ||
          samplesPerPrompt > maxSamplesPerPrompt
        ) {
          res.status(400).json({
            error: `samplesPerPrompt must be a whole number between 1 and ${maxSamplesPerPrompt}.`,
            code: 'MAX_SAMPLES_EXCEEDED',
          });
          return;
        }
      }

      // 3. Verify project ownership & load prompts/answers from user-scoped Firestore
      const store = createStore(authUser.idToken);
      const project = await store.getProject(projectId);
      if (!project || project.ownerUid !== authUser.uid) {
        res.status(404).json({
          error: 'Project not found or you do not have permission to access it.',
        });
        return;
      }

      const [projectPrompts, existingAnswers] = await Promise.all([
        store.listProjectPrompts(authUser.uid, projectId),
        store.listProjectAnswers(authUser.uid, projectId),
      ]);

      const promptById = new Map(projectPrompts.map((p) => [p.id, p]));
      const missingPromptIds = uniquePromptIds.filter((id) => !promptById.has(id));
      if (missingPromptIds.length > 0) {
        res.status(400).json({
          error: 'One or more selected prompts do not belong to this project.',
        });
        return;
      }

      // 4. Plan work items & apply explicit user choice for reusing recent answers
      const now = getNow();
      const dateUtc = getUtcDateKey(now);
      const targetMode: 'live_web' | 'model_memory' = rt.useGrounding ? 'live_web' : 'model_memory';

      interface WorkItem {
        promptId: string;
        promptText: string;
        sampleNumber: number;
        reusedAnswer?: ServerAnswerRecord;
      }

      const workItems: WorkItem[] = [];
      if (isRetryRequest) {
        for (const item of validatedRetryItems) {
          const prompt = promptById.get(item.promptId)!;
          workItems.push({
            promptId: item.promptId,
            promptText: prompt.text,
            sampleNumber: item.sampleNumber,
          });
        }
      } else {
        for (const promptId of uniquePromptIds) {
          const prompt = promptById.get(promptId)!;
          const reusable = reuseRecentAnswers
            ? findReusableAnswers({
                existingAnswers,
                promptId,
                targetMode,
                neededCount: samplesPerPrompt,
                now,
                cacheHours,
              })
            : [];

          const maxExistingSample = existingAnswers
            .filter((a) => a.promptId === promptId && a.engine === 'Gemini')
            .reduce((max, a) => Math.max(max, a.sampleNumber), 0);

          let nextSample = maxExistingSample + 1;
          for (let i = 0; i < samplesPerPrompt; i++) {
            const cached = reusable[i];
            if (cached) {
              workItems.push({
                promptId,
                promptText: prompt.text,
                sampleNumber: cached.sampleNumber,
                reusedAnswer: cached,
              });
            } else {
              workItems.push({
                promptId,
                promptText: prompt.text,
                sampleNumber: nextSample++,
              });
            }
          }
        }
      }

      const neededLiveCalls = workItems.filter((item) => !item.reusedAnswer).length;

      // 5. Pre-flight per-user cap check
      const quotaDoc = await store.getDailyQuota(authUser.uid, dateUtc);
      const remaining = Math.max(0, dailyCap - quotaDoc.used);

      if (neededLiveCalls > remaining) {
        const quota = buildQuotaPayload({
          dateUtc,
          used: quotaDoc.used,
          cap: dailyCap,
          now,
          model: rt.primaryModel,
          fallbackModel: rt.fallbackModel,
          thinking: rt.thinkingSetting,
          thinkingApplied: rt.thinkingApplied,
          timeoutMs: rt.timeoutMs,
          useGrounding: rt.useGrounding,
          cacheHours,
          maxPromptsPerRun,
          maxSamplesPerPrompt,
          concurrency: rt.concurrency,
          minIntervalMs: rt.minIntervalMs,
        });

        const friendlyMsg =
          remaining === 0
            ? `Daily live answer limit reached (${quotaDoc.used} of ${dailyCap} used today). Your quota resets at midnight UTC — you can reuse recent answers from the last ${cacheHours} hours or paste chat answers manually.`
            : `This run needs ${neededLiveCalls} new live ${
                neededLiveCalls === 1 ? 'answer' : 'answers'
              }, but you only have ${remaining} of ${dailyCap} remaining today. Select fewer prompts or samples, enable "Reuse recent answers", or try again after midnight UTC.`;

        logGeminiCallFailure({
          error: Object.assign(new Error('User daily live answer cap reached.'), {
            status: 429,
            code: 'USER_CAP_REACHED',
          }),
          model: rt.primaryModel,
          useGrounding: rt.useGrounding,
          attempt: 0,
          durationMs: 0,
        });

        const structuredError: StructuredGeminiError = {
          code: 'USER_CAP_REACHED',
          retryable: false,
          retryAfterSeconds: null,
          userMessage: friendlyMsg,
        };

        res.locals.capLimitHit = true;
        res.status(429).json({
          error: friendlyMsg,
          code: 'DAILY_LIVE_CAP_REACHED',
          errorCode: structuredError.code,
          retryable: structuredError.retryable,
          retryAfterSeconds: structuredError.retryAfterSeconds,
          userMessage: structuredError.userMessage,
          structuredError,
          neededLiveCalls,
          quota,
        });
        return;
      }

      // 5b. Pre-flight global daily AI circuit breaker & kill-switch check
      if (neededLiveCalls > 0) {
        try {
          await circuitBreaker.assertAvailable('gemini', neededLiveCalls, now);
        } catch (cbError) {
          logGeminiCallFailure({
            error: cbError,
            model: rt.primaryModel,
            useGrounding: rt.useGrounding,
            attempt: 0,
            durationMs: 0,
          });
          throw cbError;
        }
      }

      // 5c. Pre-flight upstream cooldown check (when default engine is used)
      if (neededLiveCalls > 0 && engine === geminiFlashEngine && upstreamBreaker.isOpen(now.getTime())) {
        upstreamBreaker.assertCanCall(now.getTime());
      }

      // 6. Execute work items with configured concurrency + pacing + idempotent reserve/refund
      const batchId = `batch_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const userLedger = createBatchUserQuotaLedger({
        store,
        uid: authUser.uid,
        dateUtc,
        initialUsed: quotaDoc.used,
        initialExists: quotaDoc.exists,
        cap: dailyCap,
      });
      const waitPacingTurn = createIntervalPacer(rt.minIntervalMs, sleepFn);

      if (streamMode) {
        res.status(200);
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();

        writeNdjsonLine(res, {
          type: 'start',
          batchId,
          engine: engine.id,
          engineLabel: engine.label,
          requestedMode: targetMode,
          total: workItems.length,
          items: workItems.map((w) => ({
            promptId: w.promptId,
            promptText: w.promptText,
            sampleNumber: w.sampleNumber,
            plannedReuse: Boolean(w.reusedAnswer),
          })),
        });
      }

      let completedCount = 0;
      const abortState: { error: StructuredGeminiError | null } = { error: null };
      const getAbortError = (): StructuredGeminiError | null => abortState.error;

      const itemResults = await runWithConcurrency<WorkItem, RunItemStatus>(
        workItems,
        rt.concurrency,
        async (item, index) => {
          let outcome: RunItemStatus;
          const initialAbort = getAbortError();

          if (item.reusedAnswer) {
            outcome = {
              promptId: item.promptId,
              promptText: item.promptText,
              sampleNumber: item.reusedAnswer.sampleNumber,
              status: 'reused',
              mode: item.reusedAnswer.mode === 'live_web' ? 'live_web' : 'model_memory',
              model: item.reusedAnswer.model,
              answerId: item.reusedAnswer.id,
              reusedFromAnswerId: item.reusedAnswer.id,
              urls: item.reusedAnswer.urls,
            };
          } else if (initialAbort) {
            // Stop remaining items immediately after a non-retryable fatal error
            outcome = {
              promptId: item.promptId,
              promptText: item.promptText,
              sampleNumber: item.sampleNumber,
              status: 'failed',
              error: initialAbort.userMessage,
              errorCode: initialAbort.code,
              structuredError: initialAbort,
              stoppedEarly: true,
            };
          } else {
            // Pace consecutive live calls before marking the item running
            await waitPacingTurn();

            const postPaceAbort = getAbortError();
            if (postPaceAbort) {
              outcome = {
                promptId: item.promptId,
                promptText: item.promptText,
                sampleNumber: item.sampleNumber,
                status: 'failed',
                error: postPaceAbort.userMessage,
                errorCode: postPaceAbort.code,
                structuredError: postPaceAbort,
                stoppedEarly: true,
              };
            } else {
              if (streamMode) {
                writeNdjsonLine(res, {
                  type: 'item_start',
                  index,
                  promptId: item.promptId,
                  sampleNumber: item.sampleNumber,
                });
              }

              const itemId = `${batchId}:${item.promptId}:${item.sampleNumber}`;
              let userReserved = false;
              let globalReserved = false;

              try {
                // Reserve 1 unit on user cap and 1 unit on global circuit breaker (idempotent per itemId)
                const userRes = await userLedger.reserve(itemId);
                if (!userRes.allowed) {
                  throw new GeminiError({
                    code: 'USER_CAP_REACHED',
                    retryable: false,
                    retryAfterSeconds: null,
                    userMessage:
                      'Your daily live answer cap has been reached. Try again after midnight UTC or paste answers instead.',
                    statusCode: 429,
                  });
                }
                userReserved = true;

                await circuitBreaker.reserve('gemini', itemId, now);
                globalReserved = true;

                const result = await engine.run(item.promptText, {
                  useGrounding: rt.useGrounding,
                  brandDomain: project.domain,
                  sampleIndex: item.sampleNumber,
                });

                const answerId = await store.saveAnswer({
                  ownerUid: authUser.uid,
                  projectId,
                  promptId: item.promptId,
                  promptText: item.promptText,
                  engine: 'Gemini',
                  mode: result.mode,
                  sampleNumber: item.sampleNumber,
                  text: result.text,
                  urls: result.urls,
                  batchId,
                  note: result.fallbackReason ?? '',
                  model: result.modelId,
                });

                await Promise.all([
                  userLedger.commit(itemId),
                  circuitBreaker.commit('gemini', itemId, now),
                ]);

                outcome = {
                  promptId: item.promptId,
                  promptText: item.promptText,
                  sampleNumber: item.sampleNumber,
                  status: 'succeeded',
                  mode: result.mode,
                  model: result.modelId,
                  answerId,
                  urls: result.urls,
                  fallbackReason: result.fallbackReason,
                };
              } catch (error) {
                const structured = errorToStructured(error, {
                  model: rt.primaryModel,
                  useGrounding: rt.useGrounding,
                });

                // Refund reservation on ANY failure except safety block
                if (structured.code === 'GEMINI_SAFETY_BLOCK') {
                  if (userReserved) await userLedger.commit(itemId);
                  if (globalReserved) await circuitBreaker.commit('gemini', itemId, now);
                } else {
                  if (userReserved) await userLedger.refund(itemId);
                  if (globalReserved) await circuitBreaker.refund('gemini', itemId, now);
                }

                if (isBatchFatalError(error, structured) && !abortState.error) {
                  abortState.error = structured;
                }

                outcome = {
                  promptId: item.promptId,
                  promptText: item.promptText,
                  sampleNumber: item.sampleNumber,
                  status: 'failed',
                  error: structured.userMessage,
                  errorCode: structured.code,
                  structuredError: structured,
                };
              }
            }
          }

          completedCount++;
          if (streamMode) {
            writeNdjsonLine(res, {
              type: 'item',
              index,
              completed: completedCount,
              total: workItems.length,
              item: outcome,
            });
          }

          return outcome;
        }
      );

      // 7. Build final summary & updated quota (failed non-safety calls have already been refunded)
      const succeeded = itemResults.filter((i) => i.status === 'succeeded').length;
      const reused = itemResults.filter((i) => i.status === 'reused').length;
      const failedItemsList = itemResults.filter((i) => i.status === 'failed');
      const failed = failedItemsList.length;
      const fallbackCount = itemResults.filter((i) => Boolean(i.fallbackReason)).length;
      const primaryFailureCode = failedItemsList[0]?.errorCode ?? null;
      const finalUsed = await userLedger.getFinalUsed();

      const updatedQuota = buildQuotaPayload({
        dateUtc,
        used: finalUsed,
        cap: dailyCap,
        now,
        model: rt.primaryModel,
        fallbackModel: rt.fallbackModel,
        thinking: rt.thinkingSetting,
        thinkingApplied: rt.thinkingApplied,
        timeoutMs: rt.timeoutMs,
        useGrounding: rt.useGrounding,
        cacheHours,
        maxPromptsPerRun,
        maxSamplesPerPrompt,
        concurrency: rt.concurrency,
        minIntervalMs: rt.minIntervalMs,
      });

      const finalPayload = {
        batchId,
        engine: engine.id,
        engineLabel: engine.label,
        requestedMode: targetMode,
        quota: updatedQuota,
        circuitBreaker: upstreamBreaker.getSnapshot(getNow().getTime()),
        summary: {
          total: itemResults.length,
          succeeded,
          reused,
          failed,
          fallbackCount,
          primaryFailureCode,
          stoppedEarly: Boolean(abortState.error),
        },
        items: itemResults,
      };

      if (streamMode) {
        writeNdjsonLine(res, { type: 'done', result: finalPayload });
        res.end();
        return;
      }

      res.json(finalPayload);
    } catch (error) {
      if (res.headersSent) {
        const structured = errorToStructured(error, {
          model: loadGeminiRuntimeConfig().geminiModel,
          useGrounding: false,
        });
        writeNdjsonLine(res, {
          type: 'error',
          error: structured.userMessage,
          structuredError: structured,
        });
        res.end();
        return;
      }
      if (error instanceof AuthError) {
        res.status(error.statusCode).json({ error: error.message, code: 'AUTH_REQUIRED' });
        return;
      }
      if (error instanceof GlobalCircuitBreakerError) {
        const mappedCode: GeminiErrorCode =
          error.code === 'AI_KILL_SWITCH_ACTIVE' ? 'KILL_SWITCH_ON' : 'GLOBAL_CAP_REACHED';
        const structuredError: StructuredGeminiError = {
          code: mappedCode,
          retryable: false,
          retryAfterSeconds: null,
          userMessage: error.message,
        };
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
          errorCode: mappedCode,
          retryable: false,
          retryAfterSeconds: null,
          userMessage: error.message,
          structuredError,
          resetsAtUtc: error.snapshot.resetsAtUtc,
        });
        return;
      }
      if (error instanceof GeminiError) {
        res.status(error.statusCode).json({
          error: error.userMessage,
          code: error.code,
          retryable: error.retryable,
          retryAfterSeconds: error.retryAfterSeconds,
          userMessage: error.userMessage,
          structuredError: error.toStructured(),
        });
        return;
      }
      next(error);
    }
  });

  /**
   * POST /api/ask-live — ad-hoc question runner returning up to MAX_SAMPLES_PER_PROMPT (3)
   * sampled answers side by side with idempotent reserve/refund cap accounting & structured errors.
   */
  router.post('/ask-live', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = await resolveAuth(req, res);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rt = getRuntime();

      const question = typeof body.question === 'string' ? body.question.trim() : '';
      if (!question) {
        res.status(400).json({ error: 'Enter a question to ask live.' });
        return;
      }
      if (question.length > MAX_ASK_LIVE_QUESTION_CHARS) {
        res.status(400).json({
          error: `Question must be ${MAX_ASK_LIVE_QUESTION_CHARS} characters or fewer.`,
        });
        return;
      }

      const samples = Number(body.samples ?? 2);
      if (!Number.isInteger(samples) || samples < 1 || samples > maxSamplesPerPrompt) {
        res.status(400).json({
          error: `samples must be a whole number between 1 and ${maxSamplesPerPrompt}.`,
          code: 'MAX_SAMPLES_EXCEEDED',
        });
        return;
      }

      const brandDomain =
        typeof body.brandDomain === 'string' ? body.brandDomain.trim().slice(0, 255) : undefined;

      const store = createStore(authUser.idToken);

      if (body.projectId !== undefined && body.projectId !== null && body.projectId !== '') {
        const requestedProjectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
        if (!VALID_ID_REGEX.test(requestedProjectId)) {
          res.status(400).json({ error: 'Invalid projectId.' });
          return;
        }
        const project = await store.getProject(requestedProjectId);
        if (!project || project.ownerUid !== authUser.uid) {
          res.status(404).json({
            error: 'Project not found or you do not have permission to access it.',
          });
          return;
        }
      }

      const now = getNow();
      const dateUtc = getUtcDateKey(now);
      const targetMode: 'live_web' | 'model_memory' = rt.useGrounding ? 'live_web' : 'model_memory';

      const quotaDoc = await store.getDailyQuota(authUser.uid, dateUtc);
      const remaining = Math.max(0, dailyCap - quotaDoc.used);

      if (samples > remaining) {
        const quota = buildQuotaPayload({
          dateUtc,
          used: quotaDoc.used,
          cap: dailyCap,
          now,
          model: rt.primaryModel,
          fallbackModel: rt.fallbackModel,
          thinking: rt.thinkingSetting,
          thinkingApplied: rt.thinkingApplied,
          timeoutMs: rt.timeoutMs,
          useGrounding: rt.useGrounding,
          cacheHours,
          maxPromptsPerRun,
          maxSamplesPerPrompt,
          concurrency: rt.concurrency,
          minIntervalMs: rt.minIntervalMs,
        });

        const friendlyMsg =
          remaining === 0
            ? `Daily live answer limit reached (${quotaDoc.used} of ${dailyCap} used today). Your quota resets at midnight UTC.`
            : `Ask-it-live needs ${samples} live ${
                samples === 1 ? 'answer' : 'answers'
              }, but you only have ${remaining} of ${dailyCap} left today. Choose fewer samples or try again after midnight UTC.`;

        const structuredError: StructuredGeminiError = {
          code: 'USER_CAP_REACHED',
          retryable: false,
          retryAfterSeconds: null,
          userMessage: friendlyMsg,
        };

        res.locals.capLimitHit = true;
        res.status(429).json({
          error: friendlyMsg,
          code: 'DAILY_LIVE_CAP_REACHED',
          errorCode: structuredError.code,
          retryable: false,
          retryAfterSeconds: null,
          userMessage: friendlyMsg,
          structuredError,
          neededLiveCalls: samples,
          quota,
        });
        return;
      }

      await circuitBreaker.assertAvailable('gemini', samples, now);

      if (engine === geminiFlashEngine && upstreamBreaker.isOpen(now.getTime())) {
        upstreamBreaker.assertCanCall(now.getTime());
      }

      const batchId = `asklive_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const sampleNumbers = Array.from({ length: samples }, (_, i) => i + 1);
      const userLedger = createBatchUserQuotaLedger({
        store,
        uid: authUser.uid,
        dateUtc,
        initialUsed: quotaDoc.used,
        initialExists: quotaDoc.exists,
        cap: dailyCap,
      });
      const waitPacingTurn = createIntervalPacer(rt.minIntervalMs, sleepFn);
      const abortState: { error: StructuredGeminiError | null } = { error: null };
      const getAbortError = (): StructuredGeminiError | null => abortState.error;

      const sampleResults = await runWithConcurrency<number, AskLiveSampleResult>(
        sampleNumbers,
        rt.concurrency,
        async (sampleNumber) => {
          const initialAbort = getAbortError();
          if (initialAbort) {
            return {
              sampleNumber,
              status: 'failed',
              error: initialAbort.userMessage,
              errorCode: initialAbort.code,
              structuredError: initialAbort,
              stoppedEarly: true,
            };
          }

          await waitPacingTurn();

          const postPaceAbort = getAbortError();
          if (postPaceAbort) {
            return {
              sampleNumber,
              status: 'failed',
              error: postPaceAbort.userMessage,
              errorCode: postPaceAbort.code,
              structuredError: postPaceAbort,
              stoppedEarly: true,
            };
          }

          const itemId = `${batchId}:sample_${sampleNumber}`;
          let userReserved = false;
          let globalReserved = false;

          try {
            const userRes = await userLedger.reserve(itemId);
            if (!userRes.allowed) {
              throw new GeminiError({
                code: 'USER_CAP_REACHED',
                retryable: false,
                retryAfterSeconds: null,
                userMessage:
                  'Your daily live answer cap has been reached. Try again after midnight UTC or paste answers instead.',
                statusCode: 429,
              });
            }
            userReserved = true;

            await circuitBreaker.reserve('gemini', itemId, now);
            globalReserved = true;

            const result = await engine.run(question, {
              useGrounding: rt.useGrounding,
              brandDomain,
              sampleIndex: sampleNumber,
            });

            await Promise.all([
              userLedger.commit(itemId),
              circuitBreaker.commit('gemini', itemId, now),
            ]);

            return {
              sampleNumber,
              status: 'succeeded',
              mode: result.mode,
              model: result.modelId,
              text: result.text,
              urls: result.urls,
              fallbackReason: result.fallbackReason,
            };
          } catch (error) {
            const structured = errorToStructured(error, {
              model: rt.primaryModel,
              useGrounding: rt.useGrounding,
            });

            if (structured.code === 'GEMINI_SAFETY_BLOCK') {
              if (userReserved) await userLedger.commit(itemId);
              if (globalReserved) await circuitBreaker.commit('gemini', itemId, now);
            } else {
              if (userReserved) await userLedger.refund(itemId);
              if (globalReserved) await circuitBreaker.refund('gemini', itemId, now);
            }

            if (isBatchFatalError(error, structured) && !abortState.error) {
              abortState.error = structured;
            }

            return {
              sampleNumber,
              status: 'failed',
              error: structured.userMessage,
              errorCode: structured.code,
              structuredError: structured,
            };
          }
        }
      );

      const succeeded = sampleResults.filter((s) => s.status === 'succeeded').length;
      const failedSamples = sampleResults.filter((s) => s.status === 'failed');
      const failed = failedSamples.length;
      const fallbackCount = sampleResults.filter((s) => Boolean(s.fallbackReason)).length;
      const finalUsed = await userLedger.getFinalUsed();

      const updatedQuota = buildQuotaPayload({
        dateUtc,
        used: finalUsed,
        cap: dailyCap,
        now,
        model: rt.primaryModel,
        fallbackModel: rt.fallbackModel,
        thinking: rt.thinkingSetting,
        thinkingApplied: rt.thinkingApplied,
        timeoutMs: rt.timeoutMs,
        useGrounding: rt.useGrounding,
        cacheHours,
        maxPromptsPerRun,
        maxSamplesPerPrompt,
        concurrency: rt.concurrency,
        minIntervalMs: rt.minIntervalMs,
      });

      res.json({
        batchId,
        engine: engine.id,
        engineLabel: engine.label,
        question,
        requestedMode: targetMode,
        quota: updatedQuota,
        circuitBreaker: upstreamBreaker.getSnapshot(getNow().getTime()),
        summary: {
          total: sampleResults.length,
          succeeded,
          failed,
          fallbackCount,
          primaryFailureCode: failedSamples[0]?.errorCode ?? null,
          stoppedEarly: Boolean(abortState.error),
        },
        samples: sampleResults,
      });
    } catch (error) {
      if (error instanceof AuthError) {
        res.status(error.statusCode).json({ error: error.message, code: 'AUTH_REQUIRED' });
        return;
      }
      if (error instanceof GlobalCircuitBreakerError) {
        const mappedCode: GeminiErrorCode =
          error.code === 'AI_KILL_SWITCH_ACTIVE' ? 'KILL_SWITCH_ON' : 'GLOBAL_CAP_REACHED';
        const structuredError: StructuredGeminiError = {
          code: mappedCode,
          retryable: false,
          retryAfterSeconds: null,
          userMessage: error.message,
        };
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
          errorCode: mappedCode,
          retryable: false,
          retryAfterSeconds: null,
          userMessage: error.message,
          structuredError,
          resetsAtUtc: error.snapshot.resetsAtUtc,
        });
        return;
      }
      if (error instanceof GeminiError) {
        res.status(error.statusCode).json({
          error: error.userMessage,
          code: error.code,
          retryable: error.retryable,
          retryAfterSeconds: error.retryAfterSeconds,
          userMessage: error.userMessage,
          structuredError: error.toStructured(),
        });
        return;
      }
      next(error);
    }
  });

  return router;
}
