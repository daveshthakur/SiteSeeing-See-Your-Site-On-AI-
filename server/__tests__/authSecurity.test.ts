import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApiApp } from '../app.ts';
import type {
  FeatureDStore,
  SavedAdvisorTurnDoc,
  SavedPageCheckDoc,
  ServerFullAnswerRecord,
  ServerFullProjectRecord,
  ServerFullPromptRecord,
} from '../featureDFirestore.ts';
import {
  AuthError,
  verifyFirebaseIdTokenWithDeps,
  type VerifyTokenDeps,
} from '../firebaseAuth.ts';
import type { LiveRunStore, ServerAnswerRecord, ServerProjectRecord, ServerPromptRecord } from '../firestoreRest.ts';

const TEST_PROJECT_ID = 'siteseeing-test-project';
const FIXED_NOW_SEC = 1_750_000_000;

const trustedKeys = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const attackerKeys = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

function base64UrlEncodeJson(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function signTestJwt(
  payloadOverrides: Record<string, unknown> = {},
  options: {
    privateKeyPem?: string;
    headerOverrides?: Record<string, unknown>;
  } = {}
): string {
  const header = {
    alg: 'RS256',
    kid: 'trusted_kid_1',
    typ: 'JWT',
    ...options.headerOverrides,
  };
  const payload = {
    aud: TEST_PROJECT_ID,
    iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
    sub: 'uid_user_a',
    email: 'alice@example.com',
    email_verified: true,
    iat: FIXED_NOW_SEC - 60,
    auth_time: FIXED_NOW_SEC - 60,
    exp: FIXED_NOW_SEC + 3600,
    ...payloadOverrides,
  };
  const encodedHeader = base64UrlEncodeJson(header);
  const encodedPayload = base64UrlEncodeJson(payload);
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer
    .sign(options.privateKeyPem ?? trustedKeys.privateKey)
    .toString('base64url');

  return `${signingInput}.${signature}`;
}

const tokenVerifierDeps: VerifyTokenDeps = {
  getCerts: async () => ({
    trusted_kid_1: trustedKeys.publicKey,
  }),
  getProjectId: () => TEST_PROJECT_ID,
  nowSec: () => FIXED_NOW_SEC,
};

function createTestStores() {
  const projects: Record<string, ServerFullProjectRecord> = {
    proj_a: {
      id: 'proj_a',
      ownerUid: 'uid_user_a',
      name: 'Alice Brand',
      brandName: 'AliceCo',
      aliases: [],
      domain: 'alice.example',
      keyFacts: ['SOC 2 Type II certified'],
      competitors: [],
      updatedAt: '2026-05-01T00:00:00.000Z',
    },
    proj_b: {
      id: 'proj_b',
      ownerUid: 'uid_user_b',
      name: 'Bob Brand',
      brandName: 'BobCo',
      aliases: [],
      domain: 'bob.example',
      keyFacts: [],
      competitors: [],
      updatedAt: '2026-05-01T00:00:00.000Z',
    },
  };

  const prompts: ServerFullPromptRecord[] = [
    {
      id: 'prm_a1',
      ownerUid: 'uid_user_a',
      projectId: 'proj_a',
      text: 'Best analytics tools?',
      intent: 'discovery',
      createdAt: '2026-05-01T00:00:00.000Z',
    },
  ];

  const answers: ServerFullAnswerRecord[] = [];
  const pageChecks: SavedPageCheckDoc[] = [];
  const advisorTurns: SavedAdvisorTurnDoc[] = [];
  const dailyQuotaByUid: Record<string, number> = {
    uid_user_a: 5,
    uid_user_b: 0,
  };

  const liveRunStore: LiveRunStore = {
    async getProject(projectId: string): Promise<ServerProjectRecord | null> {
      const p = projects[projectId];
      return p
        ? { id: p.id, ownerUid: p.ownerUid, name: p.name, brandName: p.brandName, domain: p.domain }
        : null;
    },
    async listProjectPrompts(uid: string, projectId: string): Promise<ServerPromptRecord[]> {
      return prompts.filter((p) => p.ownerUid === uid && p.projectId === projectId);
    },
    async listProjectAnswers(uid: string, projectId: string): Promise<ServerAnswerRecord[]> {
      return answers.filter((a) => a.ownerUid === uid && a.projectId === projectId);
    },
    async getDailyQuota(uid: string, dateUtc: string) {
      const used = dailyQuotaByUid[uid] ?? 0;
      return { dateUtc, used, cap: 15, exists: used > 0 };
    },
    async saveDailyQuota(uid: string, _dateUtc: string, used: number) {
      dailyQuotaByUid[uid] = used;
    },
    async saveAnswer(input) {
      const id = `ans_${answers.length + 1}`;
      answers.push({ ...input, id, createdAt: '2026-05-01T00:00:00.000Z' });
      return id;
    },
  };

  const featureDStore: FeatureDStore = {
    async getProjectFull(projectId: string) {
      return projects[projectId] ?? null;
    },
    async listProjectPrompts(uid: string, projectId: string) {
      return prompts.filter((p) => p.ownerUid === uid && p.projectId === projectId);
    },
    async listProjectAnswers(uid: string, projectId: string) {
      return answers.filter((a) => a.ownerUid === uid && a.projectId === projectId);
    },
    async getFeatureQuota(_uid: string, dateKey: string) {
      return { dateKey, pageChecksUsed: 0, psiChecksUsed: 0, advisorMessagesUsed: 0, exists: false };
    },
    async saveFeatureQuota() {},
    async listPageChecks(uid: string, projectId: string) {
      return pageChecks.filter((c) => c.ownerUid === uid && c.projectId === projectId);
    },
    async savePageCheck(doc) {
      const saved: SavedPageCheckDoc = { ...doc, id: 'pchk_1', checkedAt: '2026-05-01T00:00:00.000Z' };
      pageChecks.push(saved);
      return saved;
    },
    async listAdvisorTurns(uid: string, projectId: string) {
      return advisorTurns.filter((t) => t.ownerUid === uid && t.projectId === projectId);
    },
    async saveAdvisorTurn(doc) {
      const saved: SavedAdvisorTurnDoc = { ...doc, id: 'adv_1', createdAt: '2026-05-01T00:00:00.000Z' };
      advisorTurns.push(saved);
      return saved;
    },
    async deleteAdvisorTurn() {},
  };

  return { liveRunStore, featureDStore };
}

async function startTestServer() {
  const { liveRunStore, featureDStore } = createTestStores();
  const verifyAuth = (header: string | undefined) =>
    verifyFirebaseIdTokenWithDeps(header, tokenVerifierDeps);

  const app = createApiApp({
    verifyAuth,
    liveRunDeps: {
      createStore: () => liveRunStore,
      engine: {
        id: 'gemini_flash',
        label: 'Gemini',
        supportsWebSearch: false,
        async run() {
          return {
            text: 'AliceCo is a strong option.',
            mode: 'model_memory',
            urls: [],
            modelId: 'gemini-2.5-flash',
            capturedAt: '2026-05-01T00:00:00.000Z',
          };
        },
      },
      now: () => new Date(FIXED_NOW_SEC * 1000),
    },
    pageCheckDeps: {
      createStore: () => featureDStore,
      fetchDeps: {
        dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: async () =>
          new Response('<html><head><title>AliceCo</title></head><body><h1>AliceCo</h1></body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      },
      now: () => new Date(FIXED_NOW_SEC * 1000),
    },
    advisorDeps: {
      createStore: () => featureDStore,
      generateFn: async () => 'Focus on your key facts [E1].',
      now: () => new Date(FIXED_NOW_SEC * 1000),
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('Group A — RS256 Firebase ID token verification', () => {
  it('accepts a valid RS256 signed Firebase token', async () => {
    const token = signTestJwt({ sub: 'uid_user_a', email: 'alice@example.com' });
    const verified = await verifyFirebaseIdTokenWithDeps(`Bearer ${token}`, tokenVerifierDeps);
    assert.equal(verified.uid, 'uid_user_a');
    assert.equal(verified.email, 'alice@example.com');
    assert.equal(verified.emailVerified, true);
  });

  it('rejects missing, malformed, expired, forged, tampered, wrong-aud/iss, prototype-kid, and unverified tokens', async () => {
    await assert.rejects(
      () => verifyFirebaseIdTokenWithDeps(undefined, tokenVerifierDeps),
      (err: unknown) => err instanceof AuthError && err.statusCode === 401
    );

    await assert.rejects(
      () => verifyFirebaseIdTokenWithDeps('Bearer not-a-jwt', tokenVerifierDeps),
      (err: unknown) => err instanceof AuthError && err.statusCode === 401
    );

    // Expired token
    const expiredToken = signTestJwt({ exp: FIXED_NOW_SEC - 10 });
    await assert.rejects(
      () => verifyFirebaseIdTokenWithDeps(`Bearer ${expiredToken}`, tokenVerifierDeps),
      (err: unknown) => err instanceof AuthError && err.statusCode === 401
    );

    // Forged token signed with attacker RSA key
    const forgedToken = signTestJwt({}, { privateKeyPem: attackerKeys.privateKey });
    await assert.rejects(
      () => verifyFirebaseIdTokenWithDeps(`Bearer ${forgedToken}`, tokenVerifierDeps),
      (err: unknown) => err instanceof AuthError && err.statusCode === 401
    );

    // Tampered payload after signing
    const validToken = signTestJwt({ sub: 'uid_user_b' });
    const [h, , sig] = validToken.split('.');
    const tamperedPayload = base64UrlEncodeJson({
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      sub: 'uid_user_a',
      email_verified: true,
      iat: FIXED_NOW_SEC - 60,
      exp: FIXED_NOW_SEC + 3600,
    });
    await assert.rejects(
      () => verifyFirebaseIdTokenWithDeps(`Bearer ${h}.${tamperedPayload}.${sig}`, tokenVerifierDeps),
      (err: unknown) => err instanceof AuthError && err.statusCode === 401
    );

    // alg: none attack
    const algNoneToken = `${base64UrlEncodeJson({ alg: 'none', kid: 'trusted_kid_1' })}.${tamperedPayload}.sig`;
    await assert.rejects(
      () => verifyFirebaseIdTokenWithDeps(`Bearer ${algNoneToken}`, tokenVerifierDeps),
      (err: unknown) => err instanceof AuthError && err.statusCode === 401
    );

    // Prototype pollution kid
    const protoKidToken = signTestJwt({}, { headerOverrides: { kid: 'toString' } });
    await assert.rejects(
      () => verifyFirebaseIdTokenWithDeps(`Bearer ${protoKidToken}`, tokenVerifierDeps),
      (err: unknown) => err instanceof AuthError && err.statusCode === 401
    );

    // Wrong audience
    const wrongAudToken = signTestJwt({ aud: 'some-other-project' });
    await assert.rejects(
      () => verifyFirebaseIdTokenWithDeps(`Bearer ${wrongAudToken}`, tokenVerifierDeps),
      (err: unknown) => err instanceof AuthError && err.statusCode === 401
    );

    // Wrong issuer
    const wrongIssToken = signTestJwt({ iss: 'https://evil.example/project' });
    await assert.rejects(
      () => verifyFirebaseIdTokenWithDeps(`Bearer ${wrongIssToken}`, tokenVerifierDeps),
      (err: unknown) => err instanceof AuthError && err.statusCode === 401
    );

    // Unverified email
    const unverifiedToken = signTestJwt({ email_verified: false });
    await assert.rejects(
      () => verifyFirebaseIdTokenWithDeps(`Bearer ${unverifiedToken}`, tokenVerifierDeps),
      (err: unknown) => err instanceof AuthError && err.statusCode === 403
    );
  });
});

describe('Group A — Deny-by-default API auth & strict project ownership', () => {
  it('rejects signed-out, expired, and forged calls across all protected and unknown /api routes', async () => {
    const srv = await startTestServer();
    try {
      // Explicit public route stays accessible signed-out
      const health = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(health.status, 200);

      // Every protected route + unknown route must deny by default when signed out
      const protectedCalls: Array<{ method: string; path: string; body?: unknown }> = [
        { method: 'GET', path: '/api/quota' },
        { method: 'POST', path: '/api/run', body: { projectId: 'proj_a', promptIds: ['prm_a1'], samplesPerPrompt: 1 } },
        { method: 'POST', path: '/api/ask-live', body: { question: 'Best analytics?', samples: 1 } },
        { method: 'GET', path: '/api/page-check?projectId=proj_a' },
        { method: 'POST', path: '/api/page-check', body: { projectId: 'proj_a', url: 'https://alice.example' } },
        { method: 'GET', path: '/api/advisor?projectId=proj_a' },
        { method: 'POST', path: '/api/advisor', body: { projectId: 'proj_a', message: 'Help me' } },
        { method: 'DELETE', path: '/api/advisor?projectId=proj_a' },
        { method: 'GET', path: '/api/workspace' },
        { method: 'PUT', path: '/api/brand', body: { name: 'Attacker' } },
        { method: 'PUT', path: '/api/prompts', body: { prompts: [] } },
        { method: 'POST', path: '/api/runs', body: { samplesPerPrompt: 1 } },
        { method: 'POST', path: '/api/fixes', body: { title: 'Test' } },
        { method: 'GET', path: '/api/budget' },
        { method: 'GET', path: '/api/reports/workspace/json' },
        { method: 'GET', path: '/api/unknown-admin-probe' },
      ];

      for (const call of protectedCalls) {
        const res = await fetch(`${srv.baseUrl}${call.path}`, {
          method: call.method,
          headers: call.body ? { 'content-type': 'application/json' } : undefined,
          body: call.body ? JSON.stringify(call.body) : undefined,
        });
        assert.equal(
          res.status,
          401,
          `Expected 401 when signed out for ${call.method} ${call.path}, got ${res.status}`
        );
      }

      // Expired & forged tokens rejected on protected routes
      const expiredToken = signTestJwt({ sub: 'uid_user_a', exp: FIXED_NOW_SEC - 5 });
      const forgedToken = signTestJwt({ sub: 'uid_user_a' }, { privateKeyPem: attackerKeys.privateKey });

      for (const badToken of [expiredToken, forgedToken]) {
        const res = await fetch(`${srv.baseUrl}/api/quota`, {
          headers: { Authorization: `Bearer ${badToken}` },
        });
        assert.equal(res.status, 401);

        const runRes = await fetch(`${srv.baseUrl}/api/runs`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${badToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ samplesPerPrompt: 1 }),
        });
        assert.equal(runRes.status, 401);
      }
    } finally {
      await srv.close();
    }
  });

  it('blocks User B from reading or running on User A project and ignores client-supplied uid', async () => {
    const srv = await startTestServer();
    const tokenA = signTestJwt({ sub: 'uid_user_a', email: 'alice@example.com' });
    const tokenB = signTestJwt({ sub: 'uid_user_b', email: 'bob@example.com' });

    const uidAFile = path.resolve(process.cwd(), '.data', 'workspaces', 'uid_user_a.json');
    const uidBFile = path.resolve(process.cwd(), '.data', 'workspaces', 'uid_user_b.json');

    try {
      // 1. User B attempting to spoof uid via query param on /api/quota gets ONLY User B's quota (0), never User A's (5)
      const quotaResB = await fetch(`${srv.baseUrl}/api/quota?uid=uid_user_a&ownerUid=uid_user_a`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(quotaResB.status, 200);
      const quotaBodyB = (await quotaResB.json()) as { used: number };
      assert.equal(quotaBodyB.used, 0);

      // 2. User B cannot run on User A's projectId (even when injecting uid/ownerUid)
      const runCross = await fetch(`${srv.baseUrl}/api/run`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenB}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          uid: 'uid_user_a',
          ownerUid: 'uid_user_a',
          projectId: 'proj_a',
          promptIds: ['prm_a1'],
          samplesPerPrompt: 1,
        }),
      });
      assert.equal(runCross.status, 404);

      // 3. User B cannot run /api/ask-live referencing User A's projectId
      const askCross = await fetch(`${srv.baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenB}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          projectId: 'proj_a',
          question: 'Best analytics?',
          samples: 1,
        }),
      });
      assert.equal(askCross.status, 404);

      // 4. User B cannot read or execute Page Check on User A's project
      const pcGetCross = await fetch(`${srv.baseUrl}/api/page-check?projectId=proj_a&uid=uid_user_a`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(pcGetCross.status, 404);

      const pcPostCross = await fetch(`${srv.baseUrl}/api/page-check`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenB}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ projectId: 'proj_a', url: 'https://alice.example' }),
      });
      assert.equal(pcPostCross.status, 404);

      // 5. User B cannot read, message, or clear Advisor on User A's project
      const advGetCross = await fetch(`${srv.baseUrl}/api/advisor?projectId=proj_a`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(advGetCross.status, 404);

      const advPostCross = await fetch(`${srv.baseUrl}/api/advisor`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenB}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ projectId: 'proj_a', message: 'Summarize project' }),
      });
      assert.equal(advPostCross.status, 404);

      const advDelCross = await fetch(`${srv.baseUrl}/api/advisor?projectId=proj_a`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(advDelCross.status, 404);

      // 6. User A can access their own project cleanly
      const pcGetA = await fetch(`${srv.baseUrl}/api/page-check?projectId=proj_a`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(pcGetA.status, 200);

      // 7. Legacy workspace routes strictly isolate User A and User B on disk
      const putBrandA = await fetch(`${srv.baseUrl}/api/brand`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${tokenA}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: 'Alice Private Brand', domain: 'alice.example' }),
      });
      assert.equal(putBrandA.status, 200);

      const getWsB = await fetch(`${srv.baseUrl}/api/workspace`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(getWsB.status, 200);
      const wsB = (await getWsB.json()) as { brand: { name: string } | null };
      assert.equal(wsB.brand, null);
    } finally {
      await srv.close();
      await fs.rm(uidAFile, { force: true });
      await fs.rm(uidBFile, { force: true });
    }
  });
});
