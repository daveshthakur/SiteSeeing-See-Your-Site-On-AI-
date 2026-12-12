import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  CACHE_HOURS,
  DAILY_LIVE_ANSWER_CAP,
  MAX_PROMPTS_PER_RUN,
  MAX_SAMPLES_PER_PROMPT,
  RUN_CONCURRENCY,
  USE_GROUNDING,
} from '../../config/limits.ts';
import { DEFAULT_GEMINI_MODEL } from '../../config/models.ts';
import { runWithConcurrency } from '../../engines/concurrency.ts';
import { geminiFlashEngine } from '../../engines/gemini.ts';
import type { Engine } from '../../engines/types.ts';
import { AuthError, verifyFirebaseIdToken, type VerifiedFirebaseUser } from '../firebaseAuth.ts';
import {
  createFirestoreRestStore,
  type LiveRunStore,
  type ServerAnswerRecord,
} from '../firestoreRest.ts';
import {
  GlobalCircuitBreakerError,
  serverGlobalCircuitBreaker,
  type GlobalCircuitBreaker,
} from '../globalCircuitBreaker.ts';

export interface LiveRunDeps {
  verifyAuth?: (authHeader: string | undefined) => Promise<VerifiedFirebaseUser>;
  createStore?: (idToken: string) => LiveRunStore;
  globalCircuitBreaker?: GlobalCircuitBreaker;
  engine?: Engine;
  useGrounding?: boolean;
  dailyCap?: number;
  maxPromptsPerRun?: number;
  maxSamplesPerPrompt?: number;
  cacheHours?: number;
  concurrency?: number;
  now?: () => Date;
}

export interface RunItemStatus {
  promptId: string;
  promptText: string;
  sampleNumber: number;
  status: 'succeeded' | 'reused' | 'failed' | 'blocked_quota';
  mode?: 'live_web' | 'model_memory';
  answerId?: string;
  reusedFromAnswerId?: string;
  urls?: string[];
  fallbackReason?: string;
  error?: string;
}

export interface AskLiveSampleResult {
  sampleNumber: number;
  status: 'succeeded' | 'failed';
  mode?: 'live_web' | 'model_memory';
  text?: string;
  urls?: string[];
  fallbackReason?: string;
  error?: string;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_ASK_LIVE_QUESTION_CHARS = 400;

function getUtcDateKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function getNextUtcMidnightIso(now: Date): string {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0)
  );
  return next.toISOString();
}

function buildQuotaPayload(params: {
  dateUtc: string;
  used: number;
  cap: number;
  now: Date;
  useGrounding: boolean;
  cacheHours: number;
  maxPromptsPerRun: number;
  maxSamplesPerPrompt: number;
  concurrency: number;
}) {
  const remaining = Math.max(0, params.cap - params.used);
  return {
    dateUtc: params.dateUtc,
    used: params.used,
    cap: params.cap,
    remaining,
    resetsAtUtc: getNextUtcMidnightIso(params.now),
    config: {
      model: DEFAULT_GEMINI_MODEL,
      useGrounding: params.useGrounding,
      cacheHours: params.cacheHours,
      maxPromptsPerRun: params.maxPromptsPerRun,
      maxSamplesPerPrompt: params.maxSamplesPerPrompt,
      dailyLiveAnswerCap: params.cap,
      concurrency: params.concurrency,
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

export function createLiveRunRouter(deps: LiveRunDeps = {}): Router {
  const router = Router();

  const verifyAuth = deps.verifyAuth ?? verifyFirebaseIdToken;
  const createStore = deps.createStore ?? createFirestoreRestStore;
  const circuitBreaker = deps.globalCircuitBreaker ?? serverGlobalCircuitBreaker;
  const engine = deps.engine ?? geminiFlashEngine;
  const useGrounding = deps.useGrounding ?? USE_GROUNDING;
  const dailyCap = deps.dailyCap ?? DAILY_LIVE_ANSWER_CAP;
  const maxPromptsPerRun = deps.maxPromptsPerRun ?? MAX_PROMPTS_PER_RUN;
  const maxSamplesPerPrompt = deps.maxSamplesPerPrompt ?? MAX_SAMPLES_PER_PROMPT;
  const cacheHours = deps.cacheHours ?? CACHE_HOURS;
  const concurrency = deps.concurrency ?? RUN_CONCURRENCY;
  const getNow = deps.now ?? (() => new Date());

  const resolveAuth = async (req: Request, res: Response): Promise<VerifiedFirebaseUser> => {
    const existing = res.locals?.authUser as VerifiedFirebaseUser | undefined;
    if (existing && existing.uid) return existing;
    return verifyAuth(req.headers.authorization);
  };

  /**
   * GET /api/quota — returns signed-in user's used and remaining live answers today (UTC).
   */
  router.get('/quota', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = await resolveAuth(req, res);
      const store = createStore(authUser.idToken);
      const now = getNow();
      const dateUtc = getUtcDateKey(now);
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
          useGrounding,
          cacheHours,
          maxPromptsPerRun,
          maxSamplesPerPrompt,
          concurrency,
        }),
        globalBudget: {
          killSwitchActive: globalBudget.killSwitchActive,
          geminiRemaining: globalBudget.geminiRemaining,
          resetsAtUtc: globalBudget.resetsAtUtc,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /api/run — executes a capped server-side Gemini Flash batch for the signed-in user.
   * Supports:
   * - Standard batch: { projectId, promptIds, samplesPerPrompt, reuseRecentAnswers }
   * - Targeted partial-failure retry: { projectId, retryItems: [{ promptId, sampleNumber }] }
   * - Optional live progress streaming via ?stream=1 or Accept: application/x-ndjson
   */
  router.post('/run', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = await resolveAuth(req, res);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const streamMode = wantsNdjsonStream(req);

      // 1. Validate projectId
      const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
      if (!VALID_ID_REGEX.test(projectId)) {
        res.status(400).json({ error: 'A valid projectId is required.' });
        return;
      }

      // 2. Parse either retryItems (partial-failure targeted retry) OR standard promptIds + samplesPerPrompt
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

      // 4. Plan work items & apply explicit user choice for reusing recent answers (same user, CACHE_HOURS)
      const now = getNow();
      const dateUtc = getUtcDateKey(now);
      const targetMode: 'live_web' | 'model_memory' = useGrounding ? 'live_web' : 'model_memory';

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

      // 5. Enforce per-user DAILY_LIVE_ANSWER_CAP stored in Firestore under users/{uid}/quota/{dateUtc}
      const quotaDoc = await store.getDailyQuota(authUser.uid, dateUtc);
      const remaining = Math.max(0, dailyCap - quotaDoc.used);

      if (neededLiveCalls > remaining) {
        const quota = buildQuotaPayload({
          dateUtc,
          used: quotaDoc.used,
          cap: dailyCap,
          now,
          useGrounding,
          cacheHours,
          maxPromptsPerRun,
          maxSamplesPerPrompt,
          concurrency,
        });

        const friendlyMsg =
          remaining === 0
            ? `Daily live answer limit reached (${quotaDoc.used} of ${dailyCap} used today). Your quota resets at midnight UTC — you can reuse recent answers from the last ${cacheHours} hours or paste chat answers manually.`
            : `This run needs ${neededLiveCalls} new live ${
                neededLiveCalls === 1 ? 'answer' : 'answers'
              }, but you only have ${remaining} of ${dailyCap} remaining today. Select fewer prompts or samples, enable "Reuse recent answers", or try again after midnight UTC.`;

        res.locals.capLimitHit = true;
        res.status(429).json({
          error: friendlyMsg,
          code: 'DAILY_LIVE_CAP_REACHED',
          neededLiveCalls,
          quota,
        });
        return;
      }

      // 5b. Enforce global daily AI circuit breaker & emergency kill-switch across all users
      if (neededLiveCalls > 0) {
        await circuitBreaker.assertAvailable('gemini', neededLiveCalls, now);
      }

      // 6. Execute work items with strict concurrency = 2, saving each live answer with shared batchId
      const batchId = `batch_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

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

      const itemResults = await runWithConcurrency<WorkItem, RunItemStatus>(
        workItems,
        concurrency,
        async (item, index) => {
          let outcome: RunItemStatus;

          if (item.reusedAnswer) {
            outcome = {
              promptId: item.promptId,
              promptText: item.promptText,
              sampleNumber: item.reusedAnswer.sampleNumber,
              status: 'reused',
              mode:
                item.reusedAnswer.mode === 'live_web' ? 'live_web' : 'model_memory',
              answerId: item.reusedAnswer.id,
              reusedFromAnswerId: item.reusedAnswer.id,
              urls: item.reusedAnswer.urls,
            };
          } else {
            try {
              const result = await engine.run(item.promptText, {
                useGrounding,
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
              });

              outcome = {
                promptId: item.promptId,
                promptText: item.promptText,
                sampleNumber: item.sampleNumber,
                status: 'succeeded',
                mode: result.mode,
                answerId,
                urls: result.urls,
                fallbackReason: result.fallbackReason,
              };
            } catch (error) {
              outcome = {
                promptId: item.promptId,
                promptText: item.promptText,
                sampleNumber: item.sampleNumber,
                status: 'failed',
                error:
                  error instanceof Error
                    ? error.message
                    : 'Unable to generate this answer right now.',
              };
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

      // 7. Persist updated daily quota (only successful live answers count toward the daily cap)
      const succeeded = itemResults.filter((i) => i.status === 'succeeded').length;
      const reused = itemResults.filter((i) => i.status === 'reused').length;
      const failed = itemResults.filter((i) => i.status === 'failed').length;
      const fallbackCount = itemResults.filter((i) => Boolean(i.fallbackReason)).length;

      let nextUsed = quotaDoc.used;
      if (succeeded > 0) {
        nextUsed = quotaDoc.used + succeeded;
        await Promise.all([
          store.saveDailyQuota(authUser.uid, dateUtc, nextUsed, quotaDoc.exists),
          circuitBreaker.consume('gemini', succeeded, now),
        ]);
      }

      const updatedQuota = buildQuotaPayload({
        dateUtc,
        used: nextUsed,
        cap: dailyCap,
        now,
        useGrounding,
        cacheHours,
        maxPromptsPerRun,
        maxSamplesPerPrompt,
        concurrency,
      });

      const finalPayload = {
        batchId,
        engine: engine.id,
        engineLabel: engine.label,
        requestedMode: targetMode,
        quota: updatedQuota,
        summary: {
          total: itemResults.length,
          succeeded,
          reused,
          failed,
          fallbackCount,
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
        writeNdjsonLine(res, {
          type: 'error',
          error: error instanceof Error ? error.message : 'Unexpected server error.',
        });
        res.end();
        return;
      }
      if (error instanceof AuthError) {
        res.status(error.statusCode).json({ error: error.message, code: 'AUTH_REQUIRED' });
        return;
      }
      if (error instanceof GlobalCircuitBreakerError) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
          resetsAtUtc: error.snapshot.resetsAtUtc,
        });
        return;
      }
      next(error);
    }
  });

  /**
   * POST /api/ask-live — ad-hoc question runner returning up to MAX_SAMPLES_PER_PROMPT (3)
   * sampled answers side by side. Enforces server-side auth & per-user DAILY_LIVE_ANSWER_CAP
   * in Firestore under users/{uid}/quota/{dateUtc}. Ephemeral by default (does not write to answers).
   */
  router.post('/ask-live', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = await resolveAuth(req, res);
      const body = (req.body ?? {}) as Record<string, unknown>;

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

      // Enforce per-user DAILY_LIVE_ANSWER_CAP on the server in Firestore
      const store = createStore(authUser.idToken);

      // If the caller associates this ask-live call with a projectId, verify strict ownership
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
      const targetMode: 'live_web' | 'model_memory' = useGrounding ? 'live_web' : 'model_memory';

      const quotaDoc = await store.getDailyQuota(authUser.uid, dateUtc);
      const remaining = Math.max(0, dailyCap - quotaDoc.used);

      if (samples > remaining) {
        const quota = buildQuotaPayload({
          dateUtc,
          used: quotaDoc.used,
          cap: dailyCap,
          now,
          useGrounding,
          cacheHours,
          maxPromptsPerRun,
          maxSamplesPerPrompt,
          concurrency,
        });

        const friendlyMsg =
          remaining === 0
            ? `Daily live answer limit reached (${quotaDoc.used} of ${dailyCap} used today). Your quota resets at midnight UTC.`
            : `Ask-it-live needs ${samples} live ${
                samples === 1 ? 'answer' : 'answers'
              }, but you only have ${remaining} of ${dailyCap} left today. Choose fewer samples or try again after midnight UTC.`;

        res.locals.capLimitHit = true;
        res.status(429).json({
          error: friendlyMsg,
          code: 'DAILY_LIVE_CAP_REACHED',
          neededLiveCalls: samples,
          quota,
        });
        return;
      }

      await circuitBreaker.assertAvailable('gemini', samples, now);

      const batchId = `asklive_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const sampleNumbers = Array.from({ length: samples }, (_, i) => i + 1);

      const sampleResults = await runWithConcurrency<number, AskLiveSampleResult>(
        sampleNumbers,
        concurrency,
        async (sampleNumber) => {
          try {
            const result = await engine.run(question, {
              useGrounding,
              brandDomain,
              sampleIndex: sampleNumber,
            });
            return {
              sampleNumber,
              status: 'succeeded',
              mode: result.mode,
              text: result.text,
              urls: result.urls,
              fallbackReason: result.fallbackReason,
            };
          } catch (error) {
            return {
              sampleNumber,
              status: 'failed',
              error:
                error instanceof Error
                  ? error.message
                  : 'Unable to generate this sample right now.',
            };
          }
        }
      );

      const succeeded = sampleResults.filter((s) => s.status === 'succeeded').length;
      const failed = sampleResults.filter((s) => s.status === 'failed').length;
      const fallbackCount = sampleResults.filter((s) => Boolean(s.fallbackReason)).length;

      let nextUsed = quotaDoc.used;
      if (succeeded > 0) {
        nextUsed = quotaDoc.used + succeeded;
        await Promise.all([
          store.saveDailyQuota(authUser.uid, dateUtc, nextUsed, quotaDoc.exists),
          circuitBreaker.consume('gemini', succeeded, now),
        ]);
      }

      const updatedQuota = buildQuotaPayload({
        dateUtc,
        used: nextUsed,
        cap: dailyCap,
        now,
        useGrounding,
        cacheHours,
        maxPromptsPerRun,
        maxSamplesPerPrompt,
        concurrency,
      });

      res.json({
        batchId,
        engine: engine.id,
        engineLabel: engine.label,
        question,
        requestedMode: targetMode,
        quota: updatedQuota,
        summary: {
          total: sampleResults.length,
          succeeded,
          failed,
          fallbackCount,
        },
        samples: sampleResults,
      });
    } catch (error) {
      if (error instanceof AuthError) {
        res.status(error.statusCode).json({ error: error.message, code: 'AUTH_REQUIRED' });
        return;
      }
      if (error instanceof GlobalCircuitBreakerError) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
          resetsAtUtc: error.snapshot.resetsAtUtc,
        });
        return;
      }
      next(error);
    }
  });

  return router;
}
