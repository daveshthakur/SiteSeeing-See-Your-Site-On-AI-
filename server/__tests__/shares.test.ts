import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApiApp } from '../app.ts';
import { AuthError, type VerifyAuthFn } from '../firebaseAuth.ts';
import { createServerShareStore } from '../shareStore.ts';

async function startTestServer(app: http.RequestListener): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const verifyAuth: VerifyAuthFn = async (header) => {
  if (header === 'Bearer token-alice') {
    return { uid: 'uid-alice', email: 'alice@private.example', emailVerified: true, idToken: 'token-alice' };
  }
  if (header === 'Bearer token-bob') {
    return { uid: 'uid-bob', email: 'bob@other.example', emailVerified: true, idToken: 'token-bob' };
  }
  throw new AuthError('Sign in required.', 401);
};

const samplePayloadWithPrivateAttempts = {
  brandName: 'Northstar Ledger',
  domain: 'northstar.example',
  totalAnswers: 12,
  generatedAt: '2026-12-04T00:00:00.000Z',
  ownerEmail: 'alice@private.example',
  email: 'alice@private.example',
  ownerUid: 'uid-alice',
  note: 'CONFIDENTIAL PRIVATE NOTE',
  privateNotes: 'DO NOT EXPOSE',
  summarySentences: ['Named in 8 of 12 answers (67%).'],
  byEngine: [{ engineLabel: 'Gemini', successes: 8, total: 12, lowPct: 39, highPct: 86 }],
  competitors: [{ name: 'Northstar Ledger', isOwnBrand: true, successes: 8, total: 12, avgFirstPosition: 1.5 }],
  byPrompt: [
    {
      promptText: 'Best multi-entity accounting tool?',
      successes: 4,
      total: 6,
      stability: 'Stable',
      coveredFactsCount: 2,
      totalKeyFacts: 3,
      note: 'PRIVATE PROMPT NOTE',
    },
  ],
};

describe('Group J — Hardened Share Links (>=128-bit CSPRNG, expiry, revoke, no PII/notes, noindex)', () => {
  it('generates >=128-bit CSPRNG tokens, strips owner email & private notes, sets noindex, and enforces owner-only revoke', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-shares-'));
    const shareStore = createServerShareStore(path.join(tmpDir, 'shares.json'));
    let currentNow = Date.parse('2026-12-04T00:00:00.000Z');

    const app = createApiApp({
      verifyAuth,
      sharesDeps: {
        shareStore,
        nowMs: () => currentNow,
      },
      accountDeps: {
        deleteUserFirestoreData: async () => ({
          projects: 0,
          prompts: 0,
          answers: 0,
          pageChecks: 0,
          advisorTurns: 0,
          userProfile: 0,
        }),
        deleteUserWorkspace: async () => false,
        deleteUserQuota: async () => undefined,
      },
    });

    const { baseUrl, close } = await startTestServer(app);
    try {
      // 1. Signed-out creation & listing rejected
      const anonCreate = await fetch(`${baseUrl}/api/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: 'proj-1', expiresInDays: 7, report: samplePayloadWithPrivateAttempts }),
      });
      assert.equal(anonCreate.status, 401);

      const anonList = await fetch(`${baseUrl}/api/shares`);
      assert.equal(anonList.status, 401);

      // 2. Alice creates a share link expiring in 7 days
      const createRes = await fetch(`${baseUrl}/api/shares`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          projectId: 'proj-1',
          expiresInDays: 7,
          report: samplePayloadWithPrivateAttempts,
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { share: { token: string; expiresAt: string } };
      const token = created.share.token;

      // Verify >= 128-bit CSPRNG token (we use 24 bytes = 192 bits)
      const decodedBytes = Buffer.from(token, 'base64url');
      assert.ok(decodedBytes.byteLength >= 16, `Token entropy too low: ${decodedBytes.byteLength * 8} bits`);
      assert.equal(decodedBytes.byteLength, 24);

      // 3. Public signed-out read succeeds with noindex + no-store and ZERO owner email / UID / private notes
      const publicRes = await fetch(`${baseUrl}/api/public/reports/${encodeURIComponent(token)}`);
      assert.equal(publicRes.status, 200);
      assert.equal(publicRes.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.equal(publicRes.headers.get('cache-control'), 'no-store');

      const rawPublicText = await publicRes.text();
      assert.doesNotMatch(rawPublicText, /alice@private\.example/);
      assert.doesNotMatch(rawPublicText, /uid-alice/);
      assert.doesNotMatch(rawPublicText, /CONFIDENTIAL PRIVATE NOTE/);
      assert.doesNotMatch(rawPublicText, /DO NOT EXPOSE/);
      assert.doesNotMatch(rawPublicText, /PRIVATE PROMPT NOTE/);

      const parsedPublic = JSON.parse(rawPublicText) as {
        report: { brandName: string; totalAnswers: number };
      };
      assert.equal(parsedPublic.report.brandName, 'Northstar Ledger');
      assert.equal(parsedPublic.report.totalAnswers, 12);

      // 4. Bob cannot see or revoke Alice's share link
      const bobList = await fetch(`${baseUrl}/api/shares`, {
        headers: { Authorization: 'Bearer token-bob' },
      });
      assert.equal(bobList.status, 200);
      const bobData = (await bobList.json()) as { shares: unknown[] };
      assert.equal(bobData.shares.length, 0);

      const bobRevoke = await fetch(`${baseUrl}/api/shares/${encodeURIComponent(token)}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-bob' },
      });
      assert.equal(bobRevoke.status, 403);

      // 5. Expiry works: advance clock past 7 days -> 404 SHARE_NOT_FOUND
      currentNow += 8 * 24 * 60 * 60 * 1000;
      const expiredRes = await fetch(`${baseUrl}/api/public/reports/${encodeURIComponent(token)}`);
      assert.equal(expiredRes.status, 404);

      // Reset clock, create a second non-expiring link, and test instant revoke
      currentNow = Date.parse('2026-12-04T00:00:00.000Z');
      const createRes2 = await fetch(`${baseUrl}/api/shares`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          projectId: 'proj-1',
          expiresInDays: null,
          report: samplePayloadWithPrivateAttempts,
        }),
      });
      assert.equal(createRes2.status, 201);
      const token2 = ((await createRes2.json()) as { share: { token: string } }).share.token;
      assert.notEqual(token2, token);

      const okBeforeRevoke = await fetch(`${baseUrl}/api/public/reports/${encodeURIComponent(token2)}`);
      assert.equal(okBeforeRevoke.status, 200);

      const revokeRes = await fetch(`${baseUrl}/api/shares/${encodeURIComponent(token2)}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-alice' },
      });
      assert.equal(revokeRes.status, 200);

      const goneAfterRevoke = await fetch(`${baseUrl}/api/public/reports/${encodeURIComponent(token2)}`);
      assert.equal(goneAfterRevoke.status, 404);

      // 6. Account deletion also purges all of Alice's active share links
      const createRes3 = await fetch(`${baseUrl}/api/shares`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          projectId: 'proj-1',
          expiresInDays: 30,
          report: samplePayloadWithPrivateAttempts,
        }),
      });
      assert.equal(createRes3.status, 201);
      const token3 = ((await createRes3.json()) as { share: { token: string } }).share.token;

      const delAccount = await fetch(`${baseUrl}/api/account/data`, {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer token-alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      assert.equal(delAccount.status, 200);
      const delBody = (await delAccount.json()) as { counts: { sharedReports: number } };
      assert.ok(delBody.counts.sharedReports >= 1);

      const goneAfterAccountDelete = await fetch(
        `${baseUrl}/api/public/reports/${encodeURIComponent(token3)}`
      );
      assert.equal(goneAfterAccountDelete.status, 404);
    } finally {
      await close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
