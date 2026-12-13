import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createGeminiFlashEngine } from '../../engines/gemini.ts';
import { withRetry } from '../../engines/retry.ts';
import {
  applyRunStreamEvent,
  formatBatchCompletionSummary,
  formatErrorWithCode,
  getRunItemStatusLabel,
  type RunItemResult,
} from '../../ui/views/runStreamState.ts';
import { AuthError, type VerifiedFirebaseUser } from '../firebaseAuth.ts';
import type {
  DailyQuotaRecord,
  LiveRunStore,
  SaveAnswerInput,
  ServerAnswerRecord,
  ServerProjectRecord,
  ServerPromptRecord,
} from '../firestoreRest.ts';
import { ThinkingLevel } from '@google/genai';
import {
  DEFAULT_GLOBAL_DAILY_GEMINI_CAP,
  loadGeminiRuntimeConfig,
  parseBooleanEnv,
  parseIntEnv,
  parseThinkingEnv,
  resolveThinkingConfig,
  runStartupConfigCheck,
  type ConfigWarning,
} from '../geminiConfig.ts';
import {
  classifyGeminiError,
  GeminiError,
  GeminiUpstreamCircuitBreaker,
  logGeminiCallFailure,
  redactSensitiveErrorText,
  toStructuredGeminiError,
} from '../geminiDiagnostics.ts';
import { createGlobalCircuitBreaker } from '../globalCircuitBreaker.ts';
import { SlidingWindowRateLimiter } from '../globalLimits.ts';
import { createServerQuotaStore } from '../quotaStore.ts';
import { createLiveRunRouter } from '../routes/liveRun.ts';

const TEST_USER: VerifiedFirebaseUser = {
  uid: 'uid_reliability_test',
  email: 'tester@example.com',
  emailVerified: true,
  idToken: 'fake-id-token',
};

const TEST_PROJECT: ServerProjectRecord = {
  id: 'proj_rel_1',
  ownerUid: TEST_USER.uid,
  name: 'Harbor Metrics',
  brandName: 'Harbor Metrics',
  domain: 'harbormetrics.com',
};

const TEST_PROMPTS: ServerPromptRecord[] = [
  { id: 'p_1', ownerUid: TEST_USER.uid, projectId: TEST_PROJECT.id, text: 'Best analytics tools' },
  { id: 'p_2', ownerUid: TEST_USER.uid, projectId: TEST_PROJECT.id, text: 'Best telescope stores' },
];

function createMemoryStore(initialUsed = 0): {
  store: LiveRunStore;
  savedAnswers: ServerAnswerRecord[];
  quotaMap: Record<string, number>;
} {
  const savedAnswers: ServerAnswerRecord[] = [];
  const quotaMap: Record<string, number> = {
    [`${TEST_USER.uid}:2026-12-13`]: initialUsed,
  };
  let seq = 1;

  const store: LiveRunStore = {
    async getProject(projectId) {
      return projectId === TEST_PROJECT.id ? TEST_PROJECT : null;
    },
    async listProjectPrompts(uid, projectId) {
      return TEST_PROMPTS.filter((p) => p.ownerUid === uid && p.projectId === projectId);
    },
    async listProjectAnswers(uid, projectId) {
      return savedAnswers.filter((a) => a.ownerUid === uid && a.projectId === projectId);
    },
    async getDailyQuota(uid, dateUtc): Promise<DailyQuotaRecord> {
      const key = `${uid}:${dateUtc}`;
      const exists = Object.prototype.hasOwnProperty.call(quotaMap, key);
      return { dateUtc, used: exists ? quotaMap[key] : 0, cap: 10, exists };
    },
    async saveDailyQuota(uid, dateUtc, used) {
      quotaMap[`${uid}:${dateUtc}`] = used;
    },
    async saveAnswer(input: SaveAnswerInput) {
      const id = `ans_rel_${seq++}`;
      savedAnswers.push({
        id,
        ...input,
        createdAt: '2026-12-13T12:00:00.000Z',
      });
      return id;
    },
  };

  return { store, savedAnswers, quotaMap };
}

async function withServer(
  router: express.Router,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use(
    (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (err instanceof AuthError) {
        res.status(err.statusCode).json({ error: err.message, code: 'AUTH_REQUIRED' });
        return;
      }
      if (err instanceof GeminiError) {
        res.status(err.statusCode).json({
          error: err.userMessage,
          code: err.code,
          retryable: err.retryable,
          retryAfterSeconds: err.retryAfterSeconds,
          userMessage: err.userMessage,
          structuredError: err.toStructured(),
        });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Server error' });
    }
  );

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('FIX-1 — Error classifier with realistic Google API payloads', () => {
  it('classifies 429 rate limit with google.rpc.RetryInfo retryDelay and builds friendly message', () => {
    const google429 = Object.assign(
      new Error(
        JSON.stringify({
          error: {
            code: 429,
            message: 'Quota exceeded for metric generativelanguage.googleapis.com/generate_content_free_tier_requests.',
            status: 'RESOURCE_EXHAUSTED',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                retryDelay: '40s',
              },
            ],
          },
        })
      ),
      { status: 429 }
    );

    const classified = classifyGeminiError(google429);
    assert.equal(classified.code, 'GEMINI_RATE_LIMIT_429');
    assert.equal(classified.httpStatus, 429);
    assert.equal(classified.googleStatus, 'RESOURCE_EXHAUSTED');
    assert.equal(classified.retryAfterSeconds, 40);

    const structured = toStructuredGeminiError(classified);
    assert.equal(structured.code, 'GEMINI_RATE_LIMIT_429');
    assert.equal(structured.retryable, true);
    assert.equal(structured.retryAfterSeconds, 40);
    assert.match(structured.userMessage, /40 seconds/);
  });

  it('classifies 403 restricted key (PERMISSION_DENIED) as GEMINI_AUTH_403 (non-retryable)', () => {
    const google403 = Object.assign(
      new Error(
        JSON.stringify({
          error: {
            code: 403,
            message: 'Requests from referer https://evil.test are blocked.',
            status: 'PERMISSION_DENIED',
            details: [{ reason: 'API_KEY_HTTP_REFERRER_BLOCKED' }],
          },
        })
      ),
      { status: 403 }
    );

    const classified = classifyGeminiError(google403);
    assert.equal(classified.code, 'GEMINI_AUTH_403');
    const structured = toStructuredGeminiError(classified);
    assert.equal(structured.retryable, false);
  });

  it('classifies 400 invalid API key (API_KEY_INVALID) as GEMINI_AUTH_403 (non-retryable)', () => {
    const google400Key = Object.assign(
      new Error(
        JSON.stringify({
          error: {
            code: 400,
            message: 'API key not valid. Please pass a valid API key.',
            status: 'INVALID_ARGUMENT',
            details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }],
          },
        })
      ),
      { status: 400 }
    );

    const classified = classifyGeminiError(google400Key);
    assert.equal(classified.code, 'GEMINI_AUTH_403');
    assert.equal(toStructuredGeminiError(classified).retryable, false);
  });

  it('classifies 404 bad model (NOT_FOUND) as GEMINI_MODEL_NOT_FOUND_404', () => {
    const google404 = Object.assign(
      new Error(
        JSON.stringify({
          error: {
            code: 404,
            message: 'models/gemini-nonexistent-99 is not found for API version v1beta',
            status: 'NOT_FOUND',
          },
        })
      ),
      { status: 404 }
    );

    const classified = classifyGeminiError(google404);
    assert.equal(classified.code, 'GEMINI_MODEL_NOT_FOUND_404');
    assert.equal(classified.httpStatus, 404);
    assert.equal(toStructuredGeminiError(classified).retryable, false);
  });

  it('classifies 400 malformed request as GEMINI_BAD_REQUEST_400', () => {
    const google400 = Object.assign(
      new Error(
        JSON.stringify({
          error: {
            code: 400,
            message: 'Invalid JSON payload received. Unknown name "badField".',
            status: 'INVALID_ARGUMENT',
          },
        })
      ),
      { status: 400 }
    );

    const classified = classifyGeminiError(google400);
    assert.equal(classified.code, 'GEMINI_BAD_REQUEST_400');
    assert.equal(toStructuredGeminiError(classified).retryable, false);
  });

  it('classifies promptFeedback and finishReason safety blocks as GEMINI_SAFETY_BLOCK', () => {
    const c1 = classifyGeminiError(new Error('empty'), {
      response: { promptFeedback: { blockReason: 'SAFETY' } },
    });
    assert.equal(c1.code, 'GEMINI_SAFETY_BLOCK');
    assert.equal(toStructuredGeminiError(c1).retryable, false);

    const c2 = classifyGeminiError(new Error('empty'), {
      response: { candidates: [{ finishReason: 'PROHIBITED_CONTENT' }] },
    });
    assert.equal(c2.code, 'GEMINI_SAFETY_BLOCK');
  });

  it('classifies quota exhausted (limit: 0), grounding unavailable, 5xx, timeout, and network errors', () => {
    assert.equal(
      classifyGeminiError(
        Object.assign(new Error('Quota exceeded: free_tier_requests, limit: 0'), { status: 429 })
      ).code,
      'GEMINI_QUOTA_EXHAUSTED'
    );

    assert.equal(
      classifyGeminiError(
        Object.assign(new Error('google_search grounding requires billing enabled'), { status: 403 }),
        { useGrounding: true }
      ).code,
      'GROUNDING_NOT_AVAILABLE'
    );

    assert.equal(
      classifyGeminiError(Object.assign(new Error('The model is overloaded'), { status: 503 })).code,
      'GEMINI_SERVER_5XX'
    );

    const timeoutErr = new Error('Request timed out');
    timeoutErr.name = 'TimeoutError';
    assert.equal(classifyGeminiError(timeoutErr).code, 'TIMEOUT');

    assert.equal(
      classifyGeminiError(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } })).code,
      'NETWORK'
    );
  });

  it('redacts API keys, bearer tokens, URL key params, and emails from logged messages', () => {
    const fakeKey = ['AIza', 'SySecretKey1234567890'].join('');
    const raw = `Failed calling https://api.example.com?key=${fakeKey} with Bearer eyJhbGciOi.payload.sig for alice@example.com`;
    const redacted = redactSensitiveErrorText(raw);
    assert.ok(!redacted.includes(fakeKey));
    assert.ok(!redacted.includes('eyJhbGciOi'));
    assert.ok(!redacted.includes('alice@example.com'));
    assert.ok(redacted.includes('[REDACTED'));
  });
});

describe('FIX-1 — Robust config parsing and startup check', () => {
  it('parses boolean values (false, 0, FALSE, " false ", blank, yes, 1) reliably', () => {
    const warnings: ConfigWarning[] = [];
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', 'false', false, warnings), false);
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', '0', false, warnings), false);
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', 'FALSE', false, warnings), false);
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', ' false ', false, warnings), false);
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', 'no', false, warnings), false);
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', '', false, warnings), false);
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', undefined, false, warnings), false);
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', 'true', false, warnings), true);
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', '1', false, warnings), true);
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', ' YES ', false, warnings), true);
    assert.equal(warnings.length, 0);

    // Invalid value warns and falls back to default (false)
    assert.equal(parseBooleanEnv('AI_KILL_SWITCH', 'maybe', false, warnings), false);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].variable, 'AI_KILL_SWITCH');
  });

  it('validates numeric caps and never silently falls back to 0', () => {
    const warnings: ConfigWarning[] = [];
    assert.equal(
      parseIntEnv('GLOBAL_DAILY_GEMINI_CAP', '', DEFAULT_GLOBAL_DAILY_GEMINI_CAP, { min: 1 }, warnings),
      DEFAULT_GLOBAL_DAILY_GEMINI_CAP
    );
    assert.equal(
      parseIntEnv('GLOBAL_DAILY_GEMINI_CAP', undefined, DEFAULT_GLOBAL_DAILY_GEMINI_CAP, { min: 1 }, warnings),
      DEFAULT_GLOBAL_DAILY_GEMINI_CAP
    );
    assert.equal(
      parseIntEnv('GLOBAL_DAILY_GEMINI_CAP', '0', DEFAULT_GLOBAL_DAILY_GEMINI_CAP, { min: 1 }, warnings),
      DEFAULT_GLOBAL_DAILY_GEMINI_CAP
    );
    assert.equal(
      parseIntEnv('GLOBAL_DAILY_GEMINI_CAP', 'not-a-num', DEFAULT_GLOBAL_DAILY_GEMINI_CAP, { min: 1 }, warnings),
      DEFAULT_GLOBAL_DAILY_GEMINI_CAP
    );
    assert.equal(
      parseIntEnv('GLOBAL_DAILY_GEMINI_CAP', '500', DEFAULT_GLOBAL_DAILY_GEMINI_CAP, { min: 1 }, warnings),
      500
    );
    assert.equal(warnings.length, 2);
  });

  it('does not block runs when AI_KILL_SWITCH is entered as "false" and reports missing key by name only', async () => {
    const prevKill = process.env.AI_KILL_SWITCH;
    try {
      process.env.AI_KILL_SWITCH = 'false';
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-cb-'));
      const breaker = createGlobalCircuitBreaker({ filePath: path.join(tmpDir, 'budget.json') });
      const snap = await breaker.assertAvailable('gemini', 1, new Date('2026-12-13T12:00:00Z'));
      assert.equal(snap.killSwitchActive, false);
      await fs.rm(tmpDir, { recursive: true, force: true });
    } finally {
      if (prevKill === undefined) delete process.env.AI_KILL_SWITCH;
      else process.env.AI_KILL_SWITCH = prevKill;
    }

    const check = runStartupConfigCheck({
      GEMINI_API_KEY: '',
      AI_KILL_SWITCH: ' false ',
      GLOBAL_DAILY_GEMINI_CAP: 'invalid',
    });
    assert.equal(check.ok, false);
    assert.equal(check.config.aiKillSwitch, false);
    assert.equal(check.config.globalDailyGeminiCap, DEFAULT_GLOBAL_DAILY_GEMINI_CAP);
    const vars = check.problems.map((p) => p.variable);
    assert.ok(vars.includes('GEMINI_API_KEY'));
    assert.ok(vars.includes('GLOBAL_DAILY_GEMINI_CAP'));
    assert.equal(loadGeminiRuntimeConfig({ AI_KILL_SWITCH: '0' }).aiKillSwitch, false);
  });
});

describe('FIX-1 — Cap reserve/refund idempotency (user quota store + global circuit breaker)', () => {
  it('makes reserve, commit, and refund idempotent per itemId on ServerQuotaStore', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-quota-'));
    try {
      const store = createServerQuotaStore(tmpDir);
      const dateUtc = '2026-12-13';

      // Reserve item A twice -> only charged once
      const r1 = await store.reserveLiveQuota('u1', dateUtc, 'item_a', 10);
      const r2 = await store.reserveLiveQuota('u1', dateUtc, 'item_a', 10);
      assert.equal(r1.allowed, true);
      assert.equal(r1.used, 1);
      assert.equal(r2.used, 1);

      // Refund item A twice -> counter returns to 0 and never goes negative
      const f1 = await store.refundLiveQuota('u1', dateUtc, 'item_a');
      const f2 = await store.refundLiveQuota('u1', dateUtc, 'item_a');
      assert.equal(f1.used, 0);
      assert.equal(f2.used, 0);

      // Reserve & commit item B -> refund after commit is a no-op
      await store.reserveLiveQuota('u1', dateUtc, 'item_b', 10);
      const c1 = await store.commitLiveQuota('u1', dateUtc, 'item_b');
      assert.equal(c1.used, 1);
      const fAfterCommit = await store.refundLiveQuota('u1', dateUtc, 'item_b');
      assert.equal(fAfterCommit.used, 1);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('makes reserve, commit, and refund idempotent per itemId on GlobalCircuitBreaker', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-gcb-'));
    try {
      const breaker = createGlobalCircuitBreaker({ filePath: path.join(tmpDir, 'budget.json') });
      const now = new Date('2026-12-13T12:00:00Z');

      const s1 = await breaker.reserve('gemini', 'batch1:p1:1', now);
      const s2 = await breaker.reserve('gemini', 'batch1:p1:1', now);
      assert.equal(s1.snapshot.geminiUsed, 1);
      assert.equal(s2.snapshot.geminiUsed, 1);
      assert.equal(s2.alreadyReserved, true);

      const r1 = await breaker.refund('gemini', 'batch1:p1:1', now);
      const r2 = await breaker.refund('gemini', 'batch1:p1:1', now);
      assert.equal(r1.snapshot.geminiUsed, 0);
      assert.equal(r2.snapshot.geminiUsed, 0);
      assert.equal(r2.refunded, false);

      await breaker.reserve('gemini', 'batch1:p1:2', now);
      await breaker.commit('gemini', 'batch1:p1:2', now);
      const afterCommit = await breaker.refund('gemini', 'batch1:p1:2', now);
      assert.equal(afterCommit.snapshot.geminiUsed, 1);
      assert.equal(afterCommit.refunded, false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('FIX-1 — Retry backoff timing (fake timers) & upstream circuit breaker', () => {
  it('waits the returned 429 retryDelay using fake timers and retries at most 2 times', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const flushMicrotasks = async () => {
      for (let i = 0; i < 6; i++) {
        await Promise.resolve();
      }
    };

    try {
      const observedDelays: number[] = [];
      let attempts = 0;

      const promise = withRetry(
        async () => {
          attempts++;
          throw Object.assign(
            new Error(
              JSON.stringify({
                error: {
                  code: 429,
                  status: 'RESOURCE_EXHAUSTED',
                  message: 'Rate limit reached',
                  details: [{ retryDelay: '40s' }],
                },
              })
            ),
            { status: 429 }
          );
        },
        {
          maxRetries: 2,
          randomFn: () => 0,
          onAttemptFailure: ({ willRetry, delayMs }) => {
            if (willRetry) observedDelays.push(delayMs);
          },
        }
      );

      // Attach catch immediately so Node does not flag unhandled rejection during timer ticks
      const caughtPromise = promise.catch((err) => err);

      await flushMicrotasks();
      assert.equal(attempts, 1);
      t.mock.timers.tick(39_999);
      await flushMicrotasks();
      assert.equal(attempts, 1, 'Must wait full 40s before retry #1');
      t.mock.timers.tick(1);
      await flushMicrotasks();
      assert.equal(attempts, 2);

      t.mock.timers.tick(40_000);
      await flushMicrotasks();
      assert.equal(attempts, 3);

      const err = await caughtPromise;
      assert.ok(err instanceof Error);
      assert.equal(attempts, 3, '1 initial attempt + 2 retries = 3 total attempts');
      assert.deepEqual(observedDelays, [40_000, 40_000]);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('uses exponential backoff with jitter on 5xx and performs 0 retries on 400, 403, 404, and safety blocks', async () => {
    const delays5xx: number[] = [];
    let attempts5xx = 0;
    await assert.rejects(
      () =>
        withRetry(
          async () => {
            attempts5xx++;
            throw Object.assign(new Error('Service unavailable'), { status: 503 });
          },
          {
            maxRetries: 2,
            baseMs: 500,
            sleepFn: async (ms) => {
              delays5xx.push(ms);
            },
            randomFn: () => 0.4, // jitter = floor(0.4 * 250) = 100ms
          }
        )
    );
    assert.equal(attempts5xx, 3);
    assert.deepEqual(delays5xx, [600, 1100]);

    for (const nonRetryable of [
      Object.assign(new Error('Invalid argument'), { status: 400 }),
      Object.assign(new Error('Permission denied'), { status: 403 }),
      Object.assign(new Error('models/missing is not found'), { status: 404 }),
      new GeminiError({
        code: 'GEMINI_SAFETY_BLOCK',
        retryable: false,
        retryAfterSeconds: null,
        userMessage: 'Blocked',
      }),
    ]) {
      let count = 0;
      await assert.rejects(() =>
        withRetry(
          async () => {
            count++;
            throw nonRetryable;
          },
          { maxRetries: 2, sleepFn: async () => undefined }
        )
      );
      assert.equal(count, 1, 'Non-retryable error must perform 0 retries');
    }
  });

  it('opens upstream circuit breaker for 60s after 3 consecutive 429/5xx within 60s', () => {
    let nowMs = 1_700_000_000_000;
    const breaker = new GeminiUpstreamCircuitBreaker({
      threshold: 3,
      windowMs: 60_000,
      cooldownMs: 60_000,
      now: () => nowMs,
    });

    breaker.recordFailure('GEMINI_RATE_LIMIT_429');
    nowMs += 5_000;
    breaker.recordFailure('GEMINI_SERVER_5XX');
    assert.equal(breaker.isOpen(), false);

    nowMs += 5_000;
    const snap = breaker.recordFailure('GEMINI_RATE_LIMIT_429');
    assert.equal(snap.open, true);
    assert.equal(snap.cooldownRemainingSeconds, 60);

    assert.throws(
      () => breaker.assertCanCall(),
      (err: unknown) => {
        assert.ok(err instanceof GeminiError);
        assert.equal(err.coolingDown, true);
        assert.match(err.userMessage, /cooling down/i);
        return true;
      }
    );

    // After 60 seconds cooldown expires
    nowMs += 60_001;
    assert.equal(breaker.isOpen(), false);
    assert.doesNotThrow(() => breaker.assertCanCall());
  });
});

describe('FIX-1 — Queued-state UI stream transitions & formatting', () => {
  it('shows waiting items as "queued" and only switches the active item to "running…"', () => {
    let items: RunItemResult[] = [];
    items = applyRunStreamEvent(items, {
      type: 'start',
      batchId: 'b_1',
      total: 3,
      items: [
        { promptId: 'p_1', promptText: 'Prompt 1', sampleNumber: 1 },
        { promptId: 'p_1', promptText: 'Prompt 1', sampleNumber: 2 },
        { promptId: 'p_2', promptText: 'Prompt 2', sampleNumber: 1 },
      ],
    });

    assert.deepEqual(
      items.map((i) => getRunItemStatusLabel(i.status)),
      ['queued', 'queued', 'queued']
    );

    items = applyRunStreamEvent(items, {
      type: 'item_start',
      index: 0,
      promptId: 'p_1',
      sampleNumber: 1,
    });
    assert.deepEqual(
      items.map((i) => getRunItemStatusLabel(i.status)),
      ['running…', 'queued', 'queued']
    );

    items = applyRunStreamEvent(items, {
      type: 'item',
      index: 0,
      completed: 1,
      total: 3,
      item: {
        promptId: 'p_1',
        promptText: 'Prompt 1',
        sampleNumber: 1,
        status: 'succeeded',
        mode: 'model_memory',
        model: 'gemini-4-hydrogen',
        answerId: 'ans_1',
      },
    });
    items = applyRunStreamEvent(items, {
      type: 'item',
      index: 1,
      completed: 2,
      total: 3,
      item: {
        promptId: 'p_1',
        promptText: 'Prompt 1',
        sampleNumber: 2,
        status: 'failed',
        errorCode: 'GEMINI_RATE_LIMIT_429',
        error: 'Gemini free-tier rate limit reached. Try again in 40 seconds.',
      },
    });

    assert.equal(
      formatErrorWithCode({
        userMessage: 'Gemini free-tier rate limit reached. Try again in 40 seconds.',
        code: 'GEMINI_RATE_LIMIT_429',
      }),
      'Gemini free-tier rate limit reached. Try again in 40 seconds. [GEMINI_RATE_LIMIT_429]'
    );

    assert.equal(
      formatBatchCompletionSummary(items),
      '1 saved, 1 failed (GEMINI_RATE_LIMIT_429)'
    );
  });
});

describe('FIX-1 — Integration tests across /api/run, /api/health/gemini, fallbacks, and cap refunds', () => {
  it('returns GEMINI_AUTH_403 with 0 retries, 0 cap consumed, stops remaining items, and never leaks secrets or prompts', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-int-403-'));
    try {
      const globalBreaker = createGlobalCircuitBreaker({ filePath: path.join(tmpDir, 'budget.json') });
      const { store, quotaMap } = createMemoryStore(2); // 2 used, 8 left today
      let generateCalls = 0;

      const fakeSecretKey = ['AIza', 'SySuperSecret999999999999'].join('');
      const engine = createGeminiFlashEngine(
        async () => {
          generateCalls++;
          throw Object.assign(
            new Error(`Permission denied for key ${fakeSecretKey}`),
            { status: 403 }
          );
        },
        { maxRetries: 2, sleepFn: async () => undefined }
      );

      const router = createLiveRunRouter({
        verifyAuth: async () => TEST_USER,
        createStore: () => store,
        globalCircuitBreaker: globalBreaker,
        engine,
        concurrency: 1,
        minIntervalMs: 0,
        now: () => new Date('2026-12-13T12:00:00Z'),
      });

      await withServer(router, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake' },
          body: JSON.stringify({
            projectId: TEST_PROJECT.id,
            promptIds: ['p_1', 'p_2'],
            samplesPerPrompt: 1,
          }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as {
          quota: { used: number; remaining: number };
          summary: { succeeded: number; failed: number; primaryFailureCode: string; stoppedEarly: boolean };
          items: Array<{ status: string; errorCode?: string; error?: string; stoppedEarly?: boolean }>;
        };

        assert.equal(generateCalls, 1, '0 retries on 403 and stopped before calling item 2');
        assert.equal(body.summary.succeeded, 0);
        assert.equal(body.summary.failed, 2);
        assert.equal(body.summary.primaryFailureCode, 'GEMINI_AUTH_403');
        assert.equal(body.summary.stoppedEarly, true);
        assert.equal(body.items[0].errorCode, 'GEMINI_AUTH_403');
        assert.equal(body.items[1].stoppedEarly, true);

        // Failed runs do NOT reduce "left today" or consume global budget
        assert.equal(body.quota.used, 2);
        assert.equal(body.quota.remaining, 8);
        assert.equal(quotaMap[`${TEST_USER.uid}:2026-12-13`], 2);
        assert.equal((await globalBreaker.getSnapshot(new Date('2026-12-13T12:00:00Z'))).geminiUsed, 0);

        // Secret never appears in HTTP response or diagnostic log entry
        assert.ok(!JSON.stringify(body).includes(fakeSecretKey));
        const logEntry = logGeminiCallFailure({
          error: new Error(`Permission denied for ${fakeSecretKey}`),
          model: 'gemini-4-hydrogen',
          useGrounding: false,
          attempt: 1,
          durationMs: 12,
        });
        assert.ok(!logEntry.redactedMessage.includes(fakeSecretKey));
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('tries GEMINI_FALLBACK_MODEL once on 404 and persists the model name on the saved answer', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-int-404-'));
    try {
      const globalBreaker = createGlobalCircuitBreaker({ filePath: path.join(tmpDir, 'budget.json') });
      const { store, savedAnswers } = createMemoryStore(0);
      const triedModels: string[] = [];

      const engine = createGeminiFlashEngine(
        async ({ model }) => {
          triedModels.push(model);
          if (model === 'gemini-4-hydrogen') {
            throw Object.assign(new Error('models/gemini-4-hydrogen is not found'), { status: 404 });
          }
          return { text: 'Harbor Metrics is a strong privacy-first analytics option.' };
        },
        {
          primaryModel: 'gemini-4-hydrogen',
          fallbackModel: 'gemini-3.5-flash-lite',
          maxRetries: 2,
          sleepFn: async () => undefined,
        }
      );

      const router = createLiveRunRouter({
        verifyAuth: async () => TEST_USER,
        createStore: () => store,
        globalCircuitBreaker: globalBreaker,
        engine,
        concurrency: 1,
        minIntervalMs: 0,
        now: () => new Date('2026-12-13T12:00:00Z'),
      });

      await withServer(router, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake' },
          body: JSON.stringify({
            projectId: TEST_PROJECT.id,
            promptIds: ['p_1'],
            samplesPerPrompt: 1,
          }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as {
          summary: { succeeded: number; failed: number };
          items: Array<{ model?: string }>;
        };
        assert.equal(body.summary.succeeded, 1);
        assert.deepEqual(triedModels, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
        assert.equal(body.items[0].model, 'gemini-3.5-flash-lite');
        assert.equal(savedAnswers[0].model, 'gemini-3.5-flash-lite');
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('retries 429 up to 2 times using returned delay, triggers cooldown on persistent 429, and refunds cap', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-int-429-'));
    try {
      const globalBreaker = createGlobalCircuitBreaker({ filePath: path.join(tmpDir, 'budget.json') });
      const upstreamBreaker = new GeminiUpstreamCircuitBreaker();
      const { store } = createMemoryStore(1);
      const sleptMs: number[] = [];
      let calls = 0;

      const engine = createGeminiFlashEngine(
        async () => {
          calls++;
          throw Object.assign(
            new Error(
              JSON.stringify({
                error: {
                  code: 429,
                  status: 'RESOURCE_EXHAUSTED',
                  message: 'Rate limit reached',
                  details: [{ retryDelay: '40s' }],
                },
              })
            ),
            { status: 429 }
          );
        },
        {
          primaryModel: 'gemini-4-hydrogen',
          fallbackModel: 'gemini-3.5-flash-lite',
          circuitBreaker: upstreamBreaker,
          maxRetries: 2,
          sleepFn: async (ms) => {
            sleptMs.push(ms);
          },
          randomFn: () => 0,
        }
      );

      const router = createLiveRunRouter({
        verifyAuth: async () => TEST_USER,
        createStore: () => store,
        globalCircuitBreaker: globalBreaker,
        upstreamCircuitBreaker: upstreamBreaker,
        engine,
        concurrency: 1,
        minIntervalMs: 0,
        now: () => new Date('2026-12-13T12:00:00Z'),
      });

      await withServer(router, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake' },
          body: JSON.stringify({
            projectId: TEST_PROJECT.id,
            promptIds: ['p_1'],
            samplesPerPrompt: 1,
          }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as {
          quota: { used: number; remaining: number };
          circuitBreaker: { open: boolean };
          items: Array<{ error?: string; errorCode?: string }>;
        };

        // 3 primary attempts (2 retries @ 40s) + 1 fallback attempt = 4 calls
        assert.equal(calls, 4);
        assert.deepEqual(sleptMs, [40_000, 40_000]);
        assert.equal(body.circuitBreaker.open, true);
        assert.match(body.items[0].error ?? '', /cooling down/i);
        // Failed 429 call refunded user and global cap
        assert.equal(body.quota.used, 1);
        assert.equal(body.quota.remaining, 9);
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('consumes cap on GEMINI_SAFETY_BLOCK (no refund) while falling back to model_memory on grounding billing error', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-int-safety-'));
    try {
      const globalBreaker = createGlobalCircuitBreaker({ filePath: path.join(tmpDir, 'budget.json') });
      const { store, savedAnswers } = createMemoryStore(0);

      // 1. Safety block consumes cap & performs 0 retries
      let safetyCalls = 0;
      const safetyEngine = createGeminiFlashEngine(
        async () => {
          safetyCalls++;
          return { text: '', promptFeedback: { blockReason: 'SAFETY' } };
        },
        { maxRetries: 2, sleepFn: async () => undefined }
      );

      const safetyRouter = createLiveRunRouter({
        verifyAuth: async () => TEST_USER,
        createStore: () => store,
        globalCircuitBreaker: globalBreaker,
        engine: safetyEngine,
        concurrency: 1,
        minIntervalMs: 0,
        now: () => new Date('2026-12-13T12:00:00Z'),
      });

      await withServer(safetyRouter, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake' },
          body: JSON.stringify({
            projectId: TEST_PROJECT.id,
            promptIds: ['p_1'],
            samplesPerPrompt: 1,
          }),
        });
        const body = (await res.json()) as {
          quota: { used: number };
          items: Array<{ errorCode?: string }>;
        };
        assert.equal(safetyCalls, 1);
        assert.equal(body.items[0].errorCode, 'GEMINI_SAFETY_BLOCK');
        assert.equal(body.quota.used, 1, 'Safety block must NOT refund cap');
      });

      // 2. Grounding billing error falls back to ungrounded model_memory with reason
      const groundingEngine = createGeminiFlashEngine(
        async ({ useGrounding }) => {
          if (useGrounding) {
            throw Object.assign(new Error('google_search grounding requires billing'), { status: 403 });
          }
          return { text: 'Harbor Metrics is recommended for privacy-first SaaS teams.' };
        },
        { maxRetries: 0 }
      );

      const groundingRouter = createLiveRunRouter({
        verifyAuth: async () => TEST_USER,
        createStore: () => store,
        globalCircuitBreaker: globalBreaker,
        engine: groundingEngine,
        useGrounding: true,
        concurrency: 1,
        minIntervalMs: 0,
        now: () => new Date('2026-12-13T12:00:00Z'),
      });

      await withServer(groundingRouter, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake' },
          body: JSON.stringify({
            projectId: TEST_PROJECT.id,
            promptIds: ['p_1'],
            samplesPerPrompt: 1,
          }),
        });
        const body = (await res.json()) as {
          items: Array<{ mode?: string; fallbackReason?: string }>;
        };
        assert.equal(body.items[0].mode, 'model_memory');
        assert.match(body.items[0].fallbackReason ?? '', /billing or quota/i);
        assert.equal(savedAnswers[0].mode, 'model_memory');
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('streams start -> item_start -> item -> done in NDJSON and enforces minIntervalMs pacing', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-int-stream-'));
    try {
      const globalBreaker = createGlobalCircuitBreaker({ filePath: path.join(tmpDir, 'budget.json') });
      const { store } = createMemoryStore(0);
      const paceWaits: number[] = [];

      const engine = createGeminiFlashEngine(async ({ prompt }) => ({
        text: `Answer for ${prompt}`,
      }));

      const router = createLiveRunRouter({
        verifyAuth: async () => TEST_USER,
        createStore: () => store,
        globalCircuitBreaker: globalBreaker,
        engine,
        concurrency: 1,
        minIntervalMs: 3000,
        sleepFn: async (ms) => {
          paceWaits.push(ms);
        },
        now: () => new Date('2026-12-13T12:00:00Z'),
      });

      await withServer(router, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/run?stream=1`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/x-ndjson',
            Authorization: 'Bearer fake',
          },
          body: JSON.stringify({
            projectId: TEST_PROJECT.id,
            promptIds: ['p_1', 'p_2'],
            samplesPerPrompt: 1,
          }),
        });
        assert.equal(res.status, 200);
        const raw = await res.text();
        const events = raw
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as { type: string; index?: number });

        assert.deepEqual(
          events.map((e) => e.type),
          ['start', 'item_start', 'item', 'item_start', 'item', 'done']
        );
        assert.equal(paceWaits.length, 1, 'Pacer waits once between item 1 and item 2');
        assert.ok(paceWaits[0] > 0 && paceWaits[0] <= 3000);
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('GET /api/health/gemini requires auth, returns OK or error code without consuming cap, and enforces 1/min rate limit', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-int-health-'));
    try {
      const globalBreaker = createGlobalCircuitBreaker({ filePath: path.join(tmpDir, 'budget.json') });
      const healthLimiter = new SlidingWindowRateLimiter(1, 60_000);
      let shouldFailAuth = false;

      const router = createLiveRunRouter({
        verifyAuth: async (authHeader) => {
          if (!authHeader) throw new AuthError('Sign in required', 401);
          return TEST_USER;
        },
        globalCircuitBreaker: globalBreaker,
        upstreamCircuitBreaker: new GeminiUpstreamCircuitBreaker(),
        healthRateLimiter: healthLimiter,
        healthGenerateFn: async () => {
          if (shouldFailAuth) {
            throw Object.assign(new Error('API key not valid'), { status: 400 });
          }
          return { text: 'OK' };
        },
        now: () => new Date('2026-12-13T12:00:00Z'),
      });

      await withServer(router, async (baseUrl) => {
        // Signed-out -> 401
        const unauth = await fetch(`${baseUrl}/api/health/gemini`);
        assert.equal(unauth.status, 401);

        // First signed-in check -> OK, returns model + thinking + latency, 0 global cap used
        const okRes = await fetch(`${baseUrl}/api/health/gemini`, {
          headers: { Authorization: 'Bearer fake' },
        });
        assert.equal(okRes.status, 200);
        const okBody = (await okRes.json()) as {
          ok: boolean;
          code: string;
          model: string;
          thinkingSetting: string;
          thinkingApplied: string;
          timeoutMs: number;
          durationMs: number;
          lastMeasuredLatencyMs: number;
        };
        assert.equal(okBody.ok, true);
        assert.equal(okBody.code, 'OK');
        assert.equal(okBody.model, 'gemini-4-hydrogen');
        assert.equal(okBody.thinkingSetting, 'lowest');
        assert.match(okBody.thinkingApplied, /LOW/);
        assert.equal(okBody.timeoutMs, 45000);
        assert.equal(typeof okBody.durationMs, 'number');
        assert.equal(okBody.lastMeasuredLatencyMs, okBody.durationMs);
        assert.equal((await globalBreaker.getSnapshot(new Date('2026-12-13T12:00:00Z'))).geminiUsed, 0);

        // Second check within 60s -> 429 HEALTHCHECK_RATE_LIMITED (distinct from Google 429)
        const limitedRes = await fetch(`${baseUrl}/api/health/gemini`, {
          headers: { Authorization: 'Bearer fake' },
        });
        assert.equal(limitedRes.status, 429);
        const limitedBody = (await limitedRes.json()) as {
          ok: boolean;
          code: string;
          model: string;
          thinkingSetting: string;
          lastMeasuredLatencyMs: number | null;
        };
        assert.equal(limitedBody.ok, false);
        assert.equal(limitedBody.code, 'HEALTHCHECK_RATE_LIMITED');
        assert.equal(limitedBody.model, 'gemini-4-hydrogen');
        assert.equal(limitedBody.thinkingSetting, 'lowest');
        assert.equal(limitedBody.lastMeasuredLatencyMs, okBody.durationMs);

        // Separate user sees exact diagnostic code on failure
        shouldFailAuth = true;
        const freshRouter = createLiveRunRouter({
          verifyAuth: async () => ({ ...TEST_USER, uid: 'uid_other' }),
          globalCircuitBreaker: globalBreaker,
          upstreamCircuitBreaker: new GeminiUpstreamCircuitBreaker(),
          healthRateLimiter: new SlidingWindowRateLimiter(1, 60_000),
          healthGenerateFn: async () => {
            throw Object.assign(new Error('API key not valid'), { status: 400 });
          },
          now: () => new Date('2026-12-13T12:00:00Z'),
        });
        await withServer(freshRouter, async (freshUrl) => {
          const failRes = await fetch(`${freshUrl}/api/health/gemini`, {
            headers: { Authorization: 'Bearer fake' },
          });
          assert.equal(failRes.status, 200);
          const failBody = (await failRes.json()) as { ok: boolean; code: string };
          assert.equal(failBody.ok, false);
          assert.equal(failBody.code, 'GEMINI_AUTH_403');
        });
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('FIX-1b: resolves GEMINI_THINKING per model family and defaults GEMINI_TIMEOUT_MS to 45000', () => {
    const warnings: ConfigWarning[] = [];
    assert.equal(parseThinkingEnv('GEMINI_THINKING', undefined, 'lowest', warnings), 'lowest');
    assert.equal(parseThinkingEnv('GEMINI_THINKING', ' LOW ', 'lowest', warnings), 'low');
    assert.equal(parseThinkingEnv('GEMINI_THINKING', 'off', 'lowest', warnings), 'lowest');
    assert.equal(parseThinkingEnv('GEMINI_THINKING', 'bogus', 'lowest', warnings), 'lowest');
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].variable, 'GEMINI_THINKING');

    // Gemini 4 uses ThinkingLevel.LOW for lowest (never MINIMAL or thinkingBudget)
    const g4 = resolveThinkingConfig('gemini-4-hydrogen', 'lowest');
    assert.deepEqual(g4.thinkingConfig, { thinkingLevel: ThinkingLevel.LOW });

    // Gemini 3 uses ThinkingLevel.MINIMAL for lowest
    const g3 = resolveThinkingConfig('gemini-3.5-flash-lite', 'lowest');
    assert.deepEqual(g3.thinkingConfig, { thinkingLevel: ThinkingLevel.MINIMAL });

    // Gemini 2.5 uses thinkingBudget: 0 for lowest
    const g25 = resolveThinkingConfig('gemini-2.5-flash', 'lowest');
    assert.deepEqual(g25.thinkingConfig, { thinkingBudget: 0 });

    // Default GEMINI_TIMEOUT_MS is 45000; custom valid override works; invalid warns and falls back to 45000
    assert.equal(loadGeminiRuntimeConfig({}).geminiTimeoutMs, 45000);
    assert.equal(loadGeminiRuntimeConfig({}).geminiThinking, 'lowest');
    assert.equal(loadGeminiRuntimeConfig({ GEMINI_TIMEOUT_MS: '60000' }).geminiTimeoutMs, 60000);
    const badCfg = loadGeminiRuntimeConfig({ GEMINI_TIMEOUT_MS: '500' });
    assert.equal(badCfg.geminiTimeoutMs, 45000);
    assert.ok(badCfg.warnings.some((w) => w.variable === 'GEMINI_TIMEOUT_MS'));
  });

  it('FIX-1b: retries TIMEOUT at most once and refunds both user cap and global cap', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-int-timeout-'));
    try {
      const globalBreaker = createGlobalCircuitBreaker({ filePath: path.join(tmpDir, 'budget.json') });
      const { store, quotaMap } = createMemoryStore(3); // 3 used, 7 left today
      let calls = 0;

      const engine = createGeminiFlashEngine(
        async () => {
          calls++;
          const err = new Error('Upstream model request timed out after 45s.');
          err.name = 'TimeoutError';
          throw err;
        },
        {
          maxRetries: 2, // Even with maxRetries=2, TIMEOUT must retry at most once (2 total attempts)
          sleepFn: async () => undefined,
        }
      );

      const router = createLiveRunRouter({
        verifyAuth: async () => TEST_USER,
        createStore: () => store,
        globalCircuitBreaker: globalBreaker,
        engine,
        concurrency: 1,
        minIntervalMs: 0,
        now: () => new Date('2026-12-13T12:00:00Z'),
      });

      await withServer(router, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake' },
          body: JSON.stringify({
            projectId: TEST_PROJECT.id,
            promptIds: ['p_1'],
            samplesPerPrompt: 1,
          }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as {
          quota: { used: number; remaining: number };
          summary: { succeeded: number; failed: number; primaryFailureCode: string };
          items: Array<{ status: string; errorCode?: string }>;
        };

        assert.equal(calls, 2, 'TIMEOUT must be retried at most once (1 initial + 1 retry = 2)');
        assert.equal(body.summary.succeeded, 0);
        assert.equal(body.summary.failed, 1);
        assert.equal(body.summary.primaryFailureCode, 'TIMEOUT');
        assert.equal(body.items[0].errorCode, 'TIMEOUT');

        // TIMEOUT must NOT consume user cap or global cap
        assert.equal(body.quota.used, 3);
        assert.equal(body.quota.remaining, 7);
        assert.equal(quotaMap[`${TEST_USER.uid}:2026-12-13`], 3);
        assert.equal((await globalBreaker.getSnapshot(new Date('2026-12-13T12:00:00Z'))).geminiUsed, 0);
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
