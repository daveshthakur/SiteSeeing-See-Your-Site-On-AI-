import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { runWithConcurrency } from '../../engines/concurrency.ts';
import { createGeminiFlashEngine } from '../../engines/gemini.ts';
import { withRetry } from '../../engines/retry.ts';
import { AuthError, type VerifiedFirebaseUser } from '../firebaseAuth.ts';
import type {
  DailyQuotaRecord,
  LiveRunStore,
  SaveAnswerInput,
  ServerAnswerRecord,
  ServerProjectRecord,
  ServerPromptRecord,
} from '../firestoreRest.ts';
import { createLiveRunRouter } from '../routes/liveRun.ts';

function createMemoryStore(seed: {
  projects: ServerProjectRecord[];
  prompts: ServerPromptRecord[];
  answers?: ServerAnswerRecord[];
  quotaByKey?: Record<string, number>;
}): { store: LiveRunStore; savedAnswers: ServerAnswerRecord[]; quotaMap: Record<string, number> } {
  const savedAnswers: ServerAnswerRecord[] = [...(seed.answers ?? [])];
  const quotaMap: Record<string, number> = { ...(seed.quotaByKey ?? {}) };
  let answerSeq = 1;

  const store: LiveRunStore = {
    async getProject(projectId) {
      return seed.projects.find((p) => p.id === projectId) ?? null;
    },
    async listProjectPrompts(uid, projectId) {
      return seed.prompts.filter((p) => p.ownerUid === uid && p.projectId === projectId);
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
      const id = `ans_test_${answerSeq++}`;
      savedAnswers.push({
        id,
        ...input,
        createdAt: '2026-11-25T12:00:00.000Z',
      });
      return id;
    },
  };

  return { store, savedAnswers, quotaMap };
}

async function withTestServer(
  router: express.Router,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: err.message, code: 'AUTH_REQUIRED' });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Server error' });
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Phase 3A — Gemini Flash engine, retries, grounding fallback, and concurrency', () => {
  it('tags mode=model_memory when useGrounding is false and mode=live_web with grounding URLs when true', async () => {
    const engine = createGeminiFlashEngine(async ({ useGrounding }) => {
      if (useGrounding) {
        return {
          text: 'Harbor Metrics is listed at https://harbormetrics.com/docs.',
          candidates: [
            {
              groundingMetadata: {
                groundingChunks: [
                  { web: { uri: 'https://harbormetrics.com/pricing', title: 'Pricing' } },
                  { web: { uri: 'https://plausible.io', title: 'Plausible' } },
                ],
              },
            },
          ],
        };
      }
      return { text: 'Harbor Metrics is a cookie-free analytics platform.' };
    });

    assert.equal(engine.id, 'gemini_flash');
    assert.equal(engine.supportsWebSearch, true);

    const memRes = await engine.run('Best cookie-free analytics?', { useGrounding: false });
    assert.equal(memRes.mode, 'model_memory');
    assert.deepEqual(memRes.urls, []);

    const webRes = await engine.run('Best cookie-free analytics?', { useGrounding: true });
    assert.equal(webRes.mode, 'live_web');
    assert.deepEqual(webRes.urls, [
      'https://harbormetrics.com/pricing',
      'https://plausible.io',
      'https://harbormetrics.com/docs',
    ]);
  });

  it('falls back from live_web to model_memory with a plain-English reason on grounding billing/quota error', async () => {
    const calls: boolean[] = [];
    const engine = createGeminiFlashEngine(
      async ({ useGrounding }) => {
        calls.push(useGrounding);
        if (useGrounding) {
          const err = new Error('Google Search grounding requires billing / quota exceeded');
          (err as { status?: number }).status = 402;
          throw err;
        }
        return { text: 'Fallback answer from model memory.' };
      },
      { sleepFn: async () => {} }
    );

    const result = await engine.run('Top EU analytics?', { useGrounding: true });
    assert.deepEqual(calls, [true, false]);
    assert.equal(result.mode, 'model_memory');
    assert.match(result.fallbackReason ?? '', /billing or quota/i);
    assert.match(result.fallbackReason ?? '', /model_memory/i);
  });

  it('retries 429 and 503 errors with exponential backoff before succeeding', async () => {
    const delays: number[] = [];
    let attempt = 0;

    const value = await withRetry(
      async () => {
        attempt++;
        if (attempt === 1) {
          const err = new Error('Rate limited');
          (err as { status?: number }).status = 429;
          throw err;
        }
        if (attempt === 2) {
          const err = new Error('Service unavailable');
          (err as { status?: number }).status = 503;
          throw err;
        }
        return 'ok';
      },
      {
        maxRetries: 2,
        baseMs: 100,
        sleepFn: async (ms) => {
          delays.push(ms);
        },
      }
    );

    assert.equal(value, 'ok');
    assert.equal(attempt, 3);
    assert.deepEqual(delays, [100, 200]);
  });

  it('caps runWithConcurrency strictly at 2 in-flight tasks', async () => {
    let active = 0;
    let peak = 0;

    const output = await runWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (item) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      return item * 10;
    });

    assert.equal(peak, 2);
    assert.deepEqual(output, [10, 20, 30, 40, 50, 60]);
  });
});

describe('Phase 3A — POST /api/run and GET /api/quota acceptance & failure paths', () => {
  const ALICE: VerifiedFirebaseUser = {
    uid: 'uid_alice',
    email: 'alice@example.com',
    emailVerified: true,
    idToken: 'token_alice',
  };

  function makeAuthVerifier() {
    return async (authHeader: string | undefined): Promise<VerifiedFirebaseUser> => {
      if (authHeader === 'Bearer token_alice') return ALICE;
      throw new AuthError('Sign in required.', 401);
    };
  }

  it('requires sign-in, enforces caps, runs 3x2=6 with mode_memory + batchId, blocks 11th answer, and supports reuseRecentAnswers', async () => {
    const mem = createMemoryStore({
      projects: [
        {
          id: 'proj_1',
          ownerUid: ALICE.uid,
          name: 'Harbor Metrics',
          brandName: 'Harbor Metrics',
          domain: 'harbormetrics.com',
        },
      ],
      prompts: [
        { id: 'p1', ownerUid: ALICE.uid, projectId: 'proj_1', text: 'Prompt 1' },
        { id: 'p2', ownerUid: ALICE.uid, projectId: 'proj_1', text: 'Prompt 2' },
        { id: 'p3', ownerUid: ALICE.uid, projectId: 'proj_1', text: 'Prompt 3' },
        { id: 'p4', ownerUid: ALICE.uid, projectId: 'proj_1', text: 'Prompt 4' },
        { id: 'p5', ownerUid: ALICE.uid, projectId: 'proj_1', text: 'Prompt 5' },
        { id: 'p6', ownerUid: ALICE.uid, projectId: 'proj_1', text: 'Prompt 6' },
      ],
    });

    let activeCalls = 0;
    let peakCalls = 0;
    const fakeEngine = createGeminiFlashEngine(async ({ prompt }) => {
      activeCalls++;
      peakCalls = Math.max(peakCalls, activeCalls);
      await new Promise((r) => setTimeout(r, 10));
      activeCalls--;
      return { text: `Gemini response for ${prompt}` };
    });

    const fixedNow = () => new Date('2026-11-25T12:00:00.000Z');
    const router = createLiveRunRouter({
      verifyAuth: makeAuthVerifier(),
      createStore: () => mem.store,
      engine: fakeEngine,
      useGrounding: false,
      dailyCap: 10,
      maxPromptsPerRun: 5,
      maxSamplesPerPrompt: 3,
      cacheHours: 24,
      concurrency: 2,
      now: fixedNow,
    });

    await withTestServer(router, async (baseUrl) => {
      // 1. Signed-out requests denied with 401
      const unauthQuota = await fetch(`${baseUrl}/api/quota`);
      assert.equal(unauthQuota.status, 401);

      const unauthRun = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: 'proj_1', promptIds: ['p1'], samplesPerPrompt: 1 }),
      });
      assert.equal(unauthRun.status, 401);

      // 2. MAX_PROMPTS_PER_RUN (5) and MAX_SAMPLES_PER_PROMPT (3) enforced
      const tooManyPrompts = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token_alice',
        },
        body: JSON.stringify({
          projectId: 'proj_1',
          promptIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
          samplesPerPrompt: 1,
        }),
      });
      assert.equal(tooManyPrompts.status, 400);

      const tooManySamples = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token_alice',
        },
        body: JSON.stringify({
          projectId: 'proj_1',
          promptIds: ['p1'],
          samplesPerPrompt: 4,
        }),
      });
      assert.equal(tooManySamples.status, 400);

      // 3. Acceptance run: 3 prompts x 2 samples = 6 answers saved with mode=model_memory & shared batchId
      const run1Res = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token_alice',
        },
        body: JSON.stringify({
          projectId: 'proj_1',
          promptIds: ['p1', 'p2', 'p3'],
          samplesPerPrompt: 2,
        }),
      });
      assert.equal(run1Res.status, 200);
      const run1Body = (await run1Res.json()) as {
        batchId: string;
        summary: { succeeded: number; reused: number; failed: number };
        quota: { used: number; remaining: number; cap: number };
        items: Array<{ status: string; mode: string; answerId: string }>;
      };

      assert.equal(run1Body.summary.succeeded, 6);
      assert.equal(run1Body.items.length, 6);
      assert.ok(run1Body.batchId.startsWith('batch_'));
      assert.ok(peakCalls <= 2, `Expected concurrency <= 2, got ${peakCalls}`);
      assert.equal(mem.savedAnswers.length, 6);
      assert.ok(mem.savedAnswers.every((a) => a.mode === 'model_memory'));
      assert.ok(mem.savedAnswers.every((a) => a.batchId === run1Body.batchId));

      // 4. GET /api/quota accurately reflects 6 used, 4 remaining
      const quotaAfter1 = await fetch(`${baseUrl}/api/quota`, {
        headers: { Authorization: 'Bearer token_alice' },
      });
      assert.equal(quotaAfter1.status, 200);
      const quotaData1 = (await quotaAfter1.json()) as { used: number; remaining: number; cap: number };
      assert.equal(quotaData1.used, 6);
      assert.equal(quotaData1.remaining, 4);
      assert.equal(quotaData1.cap, 10);

      // 5. Run 2: 2 prompts x 2 samples = 4 answers (reaches 10 of 10 daily cap)
      const run2Res = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token_alice',
        },
        body: JSON.stringify({
          projectId: 'proj_1',
          promptIds: ['p4', 'p5'],
          samplesPerPrompt: 2,
        }),
      });
      assert.equal(run2Res.status, 200);
      assert.equal(mem.savedAnswers.length, 10);

      // 6. 11th answer of the day is blocked with HTTP 429 + friendly message
      const run11Res = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token_alice',
        },
        body: JSON.stringify({
          projectId: 'proj_1',
          promptIds: ['p1'],
          samplesPerPrompt: 1,
        }),
      });
      assert.equal(run11Res.status, 429);
      const run11Body = (await run11Res.json()) as { error: string; code: string; quota: { used: number; remaining: number } };
      assert.equal(run11Body.code, 'DAILY_LIVE_CAP_REACHED');
      assert.match(run11Body.error, /10 of 10/i);
      assert.equal(run11Body.quota.used, 10);
      assert.equal(run11Body.quota.remaining, 0);

      // 7. Explicit reuseRecentAnswers=true reuses user's own cached answers within CACHE_HOURS without burning quota
      const reuseRes = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token_alice',
        },
        body: JSON.stringify({
          projectId: 'proj_1',
          promptIds: ['p1'],
          samplesPerPrompt: 2,
          reuseRecentAnswers: true,
        }),
      });
      assert.equal(reuseRes.status, 200);
      const reuseBody = (await reuseRes.json()) as {
        summary: { succeeded: number; reused: number };
        quota: { used: number; remaining: number };
      };
      assert.equal(reuseBody.summary.reused, 2);
      assert.equal(reuseBody.summary.succeeded, 0);
      assert.equal(reuseBody.quota.used, 10);
      assert.equal(reuseBody.quota.remaining, 0);
    });
  });
});

describe('Phase 3B — Partial failures, targeted retry, NDJSON progress stream, and POST /api/ask-live', () => {
  const ALICE: VerifiedFirebaseUser = {
    uid: 'uid_alice',
    email: 'alice@example.com',
    emailVerified: true,
    idToken: 'token_alice',
  };

  function makeAuthVerifier() {
    return async (authHeader: string | undefined): Promise<VerifiedFirebaseUser> => {
      if (authHeader === 'Bearer token_alice') return ALICE;
      throw new AuthError('Sign in required.', 401);
    };
  }

  it('leaves succeeded answers saved on partial failure, streams live progress, and retries only failed slots', async () => {
    const mem = createMemoryStore({
      projects: [
        {
          id: 'proj_1',
          ownerUid: ALICE.uid,
          name: 'Harbor Metrics',
          brandName: 'Harbor Metrics',
          domain: 'harbormetrics.com',
        },
      ],
      prompts: [
        { id: 'p1', ownerUid: ALICE.uid, projectId: 'proj_1', text: 'Best analytics?' },
        { id: 'p2', ownerUid: ALICE.uid, projectId: 'proj_1', text: 'GDPR analytics?' },
      ],
    });

    let failP2Sample1 = true;
    const fakeEngine = {
      id: 'gemini_flash',
      label: 'Gemini',
      supportsWebSearch: true,
      async run(prompt: string, opts?: { sampleIndex?: number }) {
        if (prompt === 'GDPR analytics?' && opts?.sampleIndex === 1 && failP2Sample1) {
          throw new Error('Temporary model glitch');
        }
        return {
          text: `Answer for ${prompt}`,
          mode: 'model_memory' as const,
          urls: [],
          modelId: 'gemini-4-hydrogen',
          capturedAt: '2026-11-25T12:00:00.000Z',
        };
      },
    };

    const router = createLiveRunRouter({
      verifyAuth: makeAuthVerifier(),
      createStore: () => mem.store,
      engine: fakeEngine,
      useGrounding: false,
      dailyCap: 10,
      now: () => new Date('2026-11-25T12:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      // 1. Run 2 prompts x 2 samples = 4 items via NDJSON streaming (?stream=1)
      const streamRes = await fetch(`${baseUrl}/api/run?stream=1`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/x-ndjson',
          Authorization: 'Bearer token_alice',
        },
        body: JSON.stringify({
          projectId: 'proj_1',
          promptIds: ['p1', 'p2'],
          samplesPerPrompt: 2,
        }),
      });
      assert.equal(streamRes.status, 200);
      const rawNdjson = await streamRes.text();
      const events = rawNdjson
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { type: string; item?: { promptId: string; sampleNumber: number; status: string }; result?: { summary: { succeeded: number; failed: number }; quota: { used: number; remaining: number }; items: Array<{ promptId: string; sampleNumber: number; status: string }> } });

      assert.equal(events[0].type, 'start');
      const itemEvents = events.filter((e) => e.type === 'item');
      assert.equal(itemEvents.length, 4);

      const doneEvent = events.find((e) => e.type === 'done');
      assert.ok(doneEvent?.result);
      assert.equal(doneEvent.result.summary.succeeded, 3);
      assert.equal(doneEvent.result.summary.failed, 1);
      // Successful answers remain saved and quota only charges succeeded answers (3, not 4)
      assert.equal(mem.savedAnswers.length, 3);
      assert.equal(doneEvent.result.quota.used, 3);
      assert.equal(doneEvent.result.quota.remaining, 7);

      const failedSlot = doneEvent.result.items.find((i) => i.status === 'failed')!;
      assert.equal(failedSlot.promptId, 'p2');
      assert.equal(failedSlot.sampleNumber, 1);

      // 2. Targeted retry of ONLY the failed item after upstream recovers saves 1 more answer without duplicating the 3 already saved
      failP2Sample1 = false;
      const retryRes = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token_alice',
        },
        body: JSON.stringify({
          projectId: 'proj_1',
          retryItems: [{ promptId: failedSlot.promptId, sampleNumber: failedSlot.sampleNumber }],
        }),
      });
      assert.equal(retryRes.status, 200);
      const retryBody = (await retryRes.json()) as {
        summary: { total: number; succeeded: number; failed: number };
        quota: { used: number; remaining: number };
      };
      assert.equal(retryBody.summary.total, 1);
      assert.equal(retryBody.summary.succeeded, 1);
      assert.equal(retryBody.summary.failed, 0);
      assert.equal(mem.savedAnswers.length, 4);
      assert.equal(retryBody.quota.used, 4);
      assert.equal(retryBody.quota.remaining, 6);
    });
  });

  it('POST /api/ask-live requires auth, stays ephemeral, counts against Firestore daily cap, and blocks 11th answer', async () => {
    const mem = createMemoryStore({
      projects: [],
      prompts: [],
      quotaByKey: { 'uid_alice:2026-11-25': 8 },
    });

    const fakeEngine = createGeminiFlashEngine(async ({ prompt }) => ({
      text: `Live side-by-side answer for: ${prompt}`,
    }));

    const router = createLiveRunRouter({
      verifyAuth: makeAuthVerifier(),
      createStore: () => mem.store,
      engine: fakeEngine,
      useGrounding: false,
      dailyCap: 10,
      maxSamplesPerPrompt: 3,
      now: () => new Date('2026-11-25T12:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      // 1. Signed-out rejected
      const unauth = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Best tools?', samples: 2 }),
      });
      assert.equal(unauth.status, 401);

      // 2. Over maxSamplesPerPrompt (4 > 3) rejected
      const tooMany = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
        body: JSON.stringify({ question: 'Best tools?', samples: 4 }),
      });
      assert.equal(tooMany.status, 400);

      // 3. Asking for 3 samples when only 2 remain today (8/10 used) is blocked with 429
      const overCap = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
        body: JSON.stringify({ question: 'Best tools?', samples: 3 }),
      });
      assert.equal(overCap.status, 429);
      const overCapBody = (await overCap.json()) as { code: string; error: string; quota: { remaining: number } };
      assert.equal(overCapBody.code, 'DAILY_LIVE_CAP_REACHED');
      assert.equal(overCapBody.quota.remaining, 2);

      // 4. Asking for 2 samples succeeds (reaches 10/10), returns ephemeral samples without saving to answers
      const okRes = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
        body: JSON.stringify({ question: 'Best cookie-free analytics?', samples: 2 }),
      });
      assert.equal(okRes.status, 200);
      const okBody = (await okRes.json()) as {
        batchId: string;
        samples: Array<{ sampleNumber: number; status: string; mode: string; text: string }>;
        quota: { used: number; remaining: number };
      };
      assert.equal(okBody.samples.length, 2);
      assert.ok(okBody.samples.every((s) => s.status === 'succeeded' && s.mode === 'model_memory'));
      assert.equal(okBody.quota.used, 10);
      assert.equal(okBody.quota.remaining, 0);
      // Ephemeral by default — nothing written to savedAnswers
      assert.equal(mem.savedAnswers.length, 0);

      // 5. Next request (11th answer of the day) is blocked with 429
      const blocked11 = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
        body: JSON.stringify({ question: 'One more?', samples: 1 }),
      });
      assert.equal(blocked11.status, 429);
    });
  });
});

