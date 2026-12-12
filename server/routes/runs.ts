import crypto from 'node:crypto';
import { Router } from 'express';
import { MAX_PROMPTS_PER_RUN, USE_GROUNDING } from '../../config/limits.ts';
import { DEFAULT_GEMINI_MODEL } from '../../config/models.ts';
import type { AuditRun, PromptItem, RawAnswer } from '../../analysis/types.ts';
import { assertWithinDailyCap, getBudgetState, getUtcDateKey } from '../../engines/budget.ts';
import { buildCacheKey, createCacheEntry, isCacheValid } from '../../engines/cache.ts';
import { runGeminiAnswer } from '../../engines/gemini.ts';
import { buildPastedAnswer } from '../../engines/pasted.ts';
import { getVerifiedAuthUser } from '../firebaseAuth.ts';
import { serverGlobalCircuitBreaker } from '../globalCircuitBreaker.ts';
import { readStore, updateStore } from '../store.ts';
import { ValidationError, validatePasteRequest, validateRunRequest } from '../validation.ts';

export const runsRouter = Router();

function selectPrompts(allPrompts: PromptItem[], requestedIds?: string[]): PromptItem[] {
  const chosen = requestedIds?.length
    ? allPrompts.filter((p) => requestedIds.includes(p.id))
    : allPrompts.slice(0, MAX_PROMPTS_PER_RUN);
  if (chosen.length === 0) {
    throw new ValidationError('Add at least one prompt before starting a visibility run.');
  }
  return chosen.slice(0, MAX_PROMPTS_PER_RUN);
}

/**
 * Computes exact uncached live API calls vs 24h cache hits prior to execution.
 */
runsRouter.post('/runs/preflight', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const parsed = validateRunRequest({
      ...req.body,
      useGrounding: req.body?.useGrounding ?? USE_GROUNDING,
    });
    const store = await readStore(authUser.uid);
    if (!store.brand) {
      throw new ValidationError('Configure your brand profile before running a check.');
    }
    const prompts = selectPrompts(store.prompts, parsed.promptIds);
    const mode = parsed.useGrounding ? 'live_web' : 'model_memory';
    const budget = getBudgetState(store.dailyUsage);

    let cachedHits = 0;
    let liveCallsNeeded = 0;

    if (!parsed.manualOnly) {
      for (const prompt of prompts) {
        for (let sampleIndex = 1; sampleIndex <= parsed.samplesPerPrompt; sampleIndex++) {
          const key = buildCacheKey({
            promptText: prompt.text,
            mode,
            modelId: DEFAULT_GEMINI_MODEL,
            sampleIndex,
          });
          if (isCacheValid(store.cache[key])) {
            cachedHits += 1;
          } else {
            liveCallsNeeded += 1;
          }
        }
      }
    }

    res.json({
      promptCount: prompts.length,
      samplesPerPrompt: parsed.samplesPerPrompt,
      totalAnswersPlanned: parsed.manualOnly ? 0 : prompts.length * parsed.samplesPerPrompt,
      mode: parsed.manualOnly ? 'pasted' : mode,
      cachedHits,
      liveCallsNeeded,
      withinDailyCap: liveCallsNeeded <= budget.remaining,
      budget,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Executes a bounded live/cached Gemini run, or initializes a manual-paste run.
 */
runsRouter.post('/runs', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const parsed = validateRunRequest({
      ...req.body,
      useGrounding: req.body?.useGrounding ?? USE_GROUNDING,
    });

    const snapshotStore = await readStore(authUser.uid);
    if (!snapshotStore.brand) {
      throw new ValidationError('Configure your brand profile before starting a run.');
    }

    const brand = snapshotStore.brand;
    const prompts = selectPrompts(snapshotStore.prompts, parsed.promptIds);
    const runId = `run_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    if (parsed.manualOnly) {
      const manualRun: AuditRun = {
        id: runId,
        label: parsed.label,
        brandSnapshot: { ...brand },
        prompts,
        requestedSamplesPerPrompt: 1,
        useGrounding: false,
        answers: [],
        createdAt: now,
      };
      const budget = await updateStore(authUser.uid, (store) => {
        store.runs.unshift(manualRun);
        return getBudgetState(store.dailyUsage);
      });
      res.status(201).json({ run: manualRun, budget });
      return;
    }

    const mode = parsed.useGrounding ? 'live_web' : 'model_memory';

    // Determine uncached work upfront and enforce daily cap before making any external call
    interface PlannedQuery {
      prompt: PromptItem;
      sampleIndex: number;
      cacheKey: string;
      cachedEntry?: typeof snapshotStore.cache[string];
    }

    const plan: PlannedQuery[] = [];
    let liveCallsNeeded = 0;

    for (const prompt of prompts) {
      for (let sampleIndex = 1; sampleIndex <= parsed.samplesPerPrompt; sampleIndex++) {
        const cacheKey = buildCacheKey({
          promptText: prompt.text,
          mode,
          modelId: DEFAULT_GEMINI_MODEL,
          sampleIndex,
        });
        const entry = snapshotStore.cache[cacheKey];
        if (isCacheValid(entry)) {
          plan.push({ prompt, sampleIndex, cacheKey, cachedEntry: entry });
        } else {
          plan.push({ prompt, sampleIndex, cacheKey });
          liveCallsNeeded += 1;
        }
      }
    }

    assertWithinDailyCap(snapshotStore.dailyUsage, liveCallsNeeded);
    if (liveCallsNeeded > 0) {
      await serverGlobalCircuitBreaker.assertAvailable('gemini', liveCallsNeeded);
    }

    const answers: RawAnswer[] = [];
    const newCacheEntries: Array<{ key: string; payload: Omit<RawAnswer, 'id' | 'runId' | 'promptId' | 'fromCache'> }> = [];
    let liveCallsExecuted = 0;

    for (const item of plan) {
      if (item.cachedEntry) {
        answers.push({
          ...item.cachedEntry.answer,
          id: `ans_${crypto.randomUUID().slice(0, 8)}`,
          runId,
          promptId: item.prompt.id,
          fromCache: true,
        });
      } else {
        const payload = await runGeminiAnswer({
          promptText: item.prompt.text,
          sampleIndex: item.sampleIndex,
          useGrounding: parsed.useGrounding,
          brandDomain: brand.domain,
          modelId: DEFAULT_GEMINI_MODEL,
        });
        liveCallsExecuted += 1;
        newCacheEntries.push({ key: item.cacheKey, payload });
        answers.push({
          ...payload,
          id: `ans_${crypto.randomUUID().slice(0, 8)}`,
          runId,
          promptId: item.prompt.id,
          fromCache: false,
        });
      }
    }

    const completedRun: AuditRun = {
      id: runId,
      label: parsed.label,
      brandSnapshot: { ...brand },
      prompts,
      requestedSamplesPerPrompt: parsed.samplesPerPrompt,
      useGrounding: parsed.useGrounding,
      answers,
      createdAt: now,
      completedAt: new Date().toISOString(),
    };

    const budget = await updateStore(authUser.uid, (store) => {
      const dateUtc = getUtcDateKey();
      store.dailyUsage[dateUtc] = (store.dailyUsage[dateUtc] ?? 0) + liveCallsExecuted;
      for (const entry of newCacheEntries) {
        store.cache[entry.key] = createCacheEntry(entry.key, entry.payload);
      }
      store.runs.unshift(completedRun);
      return getBudgetState(store.dailyUsage);
    });

    if (liveCallsExecuted > 0) {
      await serverGlobalCircuitBreaker.consume('gemini', liveCallsExecuted);
    }

    res.status(201).json({
      run: completedRun,
      budget,
      liveCallsExecuted,
      cachedHitsUsed: answers.length - liveCallsExecuted,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Adds a manually pasted answer from any consumer AI chat to an existing run.
 * Always tagged mode='pasted' and never consumes live API budget.
 */
runsRouter.post('/runs/:runId/paste', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const { runId } = req.params;
    const input = validatePasteRequest(req.body);

    const updatedRun = await updateStore<AuditRun>(authUser.uid, (store) => {
      const run = store.runs.find((r) => r.id === runId);
      if (!run) {
        throw new ValidationError('Target run not found.');
      }
      const prompt =
        run.prompts.find((p) => p.id === input.promptId) ??
        store.prompts.find((p) => p.id === input.promptId);
      if (!prompt) {
        throw new ValidationError('Selected prompt was not found in this run.');
      }
      if (!run.prompts.some((p) => p.id === prompt.id)) {
        run.prompts.push(prompt);
      }

      const existingForPrompt = run.answers.filter((a) => a.promptId === prompt.id);
      const payload = buildPastedAnswer(
        {
          promptId: prompt.id,
          promptText: prompt.text,
          assistant: input.assistant,
          text: input.text,
          brandDomain: run.brandSnapshot.domain,
          caveat: input.caveat,
        },
        existingForPrompt.length + 1
      );

      const pastedAnswer: RawAnswer = {
        ...payload,
        id: `ans_${crypto.randomUUID().slice(0, 8)}`,
        runId: run.id,
        promptId: prompt.id,
        fromCache: false,
      };

      run.answers.push(pastedAnswer);
      run.completedAt = new Date().toISOString();
      return run;
    });

    res.status(201).json({ run: updatedRun });
  } catch (err) {
    next(err);
  }
});

runsRouter.delete('/runs/:runId', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const { runId } = req.params;
    await updateStore(authUser.uid, (store) => {
      store.runs = store.runs.filter((r) => r.id !== runId);
    });
    res.json({ deleted: true, runId });
  } catch (err) {
    next(err);
  }
});

