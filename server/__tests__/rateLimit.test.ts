import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiApp } from '../app.ts';
import type { AppCheckJwk } from '../appCheck.ts';
import { AuthError, type VerifyAuthFn } from '../firebaseAuth.ts';
import { AbuseGuard } from '../rateLimiter.ts';

async function withServer(
  app: ReturnType<typeof createApiApp>,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const mockVerifyAuth: VerifyAuthFn = async (authHeader) => {
  if (authHeader === 'Bearer valid-alice') {
    return {
      uid: 'uid_alice',
      email: 'alice@example.com',
      emailVerified: true,
      idToken: 'valid-alice',
    };
  }
  if (authHeader === 'Bearer valid-bob') {
    return {
      uid: 'uid_bob',
      email: 'bob@example.com',
      emailVerified: true,
      idToken: 'valid-bob',
    };
  }
  throw new AuthError('Sign in required.', 401);
};

function signMockAppCheckJwt(params: {
  privateKey: crypto.KeyObject;
  kid: string;
  projectId: string;
  exp: number;
  iat: number;
}): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: params.kid })
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: '1:123456:web:abcdef',
      iss: 'https://firebaseappcheck.googleapis.com/123456',
      aud: [`projects/${params.projectId}`],
      exp: params.exp,
      iat: params.iat,
    })
  ).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  signer.end();
  const sig = signer.sign(params.privateKey).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

describe('Group C — Abuse & Cost Protection (Rate Limits, Cooldowns, Body Caps, Schema Guard & App Check)', () => {
  it('requires sign-in and enforces per-IP rate limit on /api/link-preview while resisting X-Forwarded-For spoofing', async () => {
    let clockMs = 1_764_500_000_000;
    const guard = new AbuseGuard({
      now: () => clockMs,
      tiers: {
        linkPreview: { maxPerIp: 2, windowMs: 60_000 },
      },
      cooldown: { strikeThreshold: 5, cooldownDurationMs: 60_000 },
    });

    const app = createApiApp({
      verifyAuth: mockVerifyAuth,
      abuseGuard: guard,
      linkPreviewOptions: {
        dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: async () =>
          new Response('<html><head><title>Example</title></head><body>Hi</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      },
    });

    await withServer(app, async (baseUrl) => {
      // Unauthenticated request is rejected with 401
      const unauth = await fetch(`${baseUrl}/api/link-preview?url=https://example.com`);
      assert.equal(unauth.status, 401);

      // Two legitimate signed-in requests succeed
      const r1 = await fetch(`${baseUrl}/api/link-preview?url=https://example.com`, {
        headers: { Authorization: 'Bearer valid-alice' },
      });
      assert.equal(r1.status, 200);
      const r2 = await fetch(`${baseUrl}/api/link-preview?url=https://example.com`, {
        headers: { Authorization: 'Bearer valid-alice' },
      });
      assert.equal(r2.status, 200);

      // Third request from the same connection with a forged multi-hop X-Forwarded-For prefix
      // MUST still be rate-limited because trust proxy = 1 ignores untrusted leftmost client hops
      const r3 = await fetch(`${baseUrl}/api/link-preview?url=https://example.com`, {
        headers: {
          Authorization: 'Bearer valid-alice',
          'x-forwarded-for': '203.0.113.99, 127.0.0.1',
        },
      });
      assert.equal(r3.status, 429);
      const body3 = (await r3.json()) as { code: string };
      assert.equal(body3.code, 'RATE_LIMITED');
      assert.ok(Number(r3.headers.get('retry-after')) >= 1);

      // Advance clock past window -> allowed again
      clockMs += 61_000;
      const r4 = await fetch(`${baseUrl}/api/link-preview?url=https://example.com`, {
        headers: { Authorization: 'Bearer valid-alice' },
      });
      assert.equal(r4.status, 200);
    });
  });

  it('enforces per-user rate limits on Gemini routes and triggers a friendly temporary cooldown after repeated cap hits', async () => {
    let clockMs = 1_764_500_000_000;
    const guard = new AbuseGuard({
      now: () => clockMs,
      tiers: {
        gemini: { maxPerIp: 50, maxPerUser: 2, windowMs: 60_000 },
        standard: { maxPerIp: 100, maxPerUser: 100, windowMs: 60_000 },
      },
      cooldown: { strikeThreshold: 3, strikeWindowMs: 10 * 60_000, cooldownDurationMs: 180_000 },
    });

    const app = createApiApp({
      verifyAuth: mockVerifyAuth,
      abuseGuard: guard,
      liveRunDeps: {
        createStore: () => ({
          getProject: async () => null,
          listProjectPrompts: async () => [],
          listProjectAnswers: async () => [],
          getDailyQuota: async () => ({ dateUtc: '2026-12-03', used: 10, cap: 10, exists: true }),
          saveDailyQuota: async () => undefined,
          saveAnswer: async () => 'ans_1',
        }),
      },
    });

    await withServer(app, async (baseUrl) => {
      // Alice hits her daily cap twice (2 strikes via res.locals.capLimitHit)
      const c1 = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ question: 'Best analytics tool?', samples: 1 }),
      });
      assert.equal(c1.status, 429);
      assert.equal(((await c1.json()) as { code: string }).code, 'DAILY_LIVE_CAP_REACHED');

      const c2 = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ question: 'Best analytics tool?', samples: 1 }),
      });
      assert.equal(c2.status, 429);
      assert.equal(((await c2.json()) as { code: string }).code, 'DAILY_LIVE_CAP_REACHED');

      // Third attempt exceeds per-user rate limit -> 3rd strike triggers temporary cooldown
      const c3 = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ question: 'Best analytics tool?', samples: 1 }),
      });
      assert.equal(c3.status, 429);
      const b3 = (await c3.json()) as { code: string; error: string };
      assert.equal(b3.code, 'TEMP_COOLDOWN');
      assert.match(b3.error, /pause for 3 minutes/i);

      // Even after the 1-minute rate window expires, Alice remains in temporary cooldown
      clockMs += 65_000;
      const c4 = await fetch(`${baseUrl}/api/quota`, {
        headers: { Authorization: 'Bearer valid-alice' },
      });
      assert.equal(c4.status, 429);
      assert.equal(((await c4.json()) as { code: string }).code, 'TEMP_COOLDOWN');

      // Bob is unaffected by Alice's per-user cooldown
      const bobRes = await fetch(`${baseUrl}/api/quota`, {
        headers: { Authorization: 'Bearer valid-bob' },
      });
      assert.equal(bobRes.status, 200);

      // Once the 3-minute cooldown expires, Alice is automatically unblocked
      clockMs += 120_000;
      const c5 = await fetch(`${baseUrl}/api/quota`, {
        headers: { Authorization: 'Bearer valid-alice' },
      });
      assert.equal(c5.status, 200);
    });
  });

  it('rejects oversized (>100 KB) JSON payloads, malformed JSON, array bodies, and prototype-pollution keys', async () => {
    const app = createApiApp({ verifyAuth: mockVerifyAuth });

    await withServer(app, async (baseUrl) => {
      // > 100 KB payload -> 413 PAYLOAD_TOO_LARGE
      const hugePayload = JSON.stringify({ question: 'x'.repeat(110 * 1024) });
      const res413 = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-alice',
          'Content-Type': 'application/json',
        },
        body: hugePayload,
      });
      assert.equal(res413.status, 413);
      assert.equal(((await res413.json()) as { code: string }).code, 'PAYLOAD_TOO_LARGE');

      // Malformed JSON -> 400 INVALID_JSON
      const resBadJson = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-alice',
          'Content-Type': 'application/json',
        },
        body: '{"question":',
      });
      assert.equal(resBadJson.status, 400);
      assert.equal(((await resBadJson.json()) as { code: string }).code, 'INVALID_JSON');

      // JSON array instead of plain object -> 400
      const resArray = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(['not', 'an', 'object']),
      });
      assert.equal(resArray.status, 400);

      // Prototype-pollution key -> 400
      const resProto = await fetch(`${baseUrl}/api/ask-live`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-alice',
          'Content-Type': 'application/json',
        },
        body: '{"question":"hi","constructor":{"prototype":{"polluted":true}}}',
      });
      assert.equal(resProto.status, 400);

      // Oversized link-preview url (>2048 chars) -> 400
      const resLongUrl = await fetch(
        `${baseUrl}/api/link-preview?url=${encodeURIComponent(`https://example.com/${'a'.repeat(2100)}`)}`,
        { headers: { Authorization: 'Bearer valid-alice' } }
      );
      assert.equal(resLongUrl.status, 400);
    });
  });

  it('enforces Firebase App Check RS256 verification when APP_CHECK_ENFORCE is enabled', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const exportedJwk = publicKey.export({ format: 'jwk' }) as Record<string, string>;
    const mockJwk: AppCheckJwk = {
      kty: 'RSA',
      kid: 'appcheck-key-1',
      alg: 'RS256',
      use: 'sig',
      n: exportedJwk.n,
      e: exportedJwk.e,
    };

    const nowSec = Math.floor(Date.now() / 1000);
    const app = createApiApp({
      verifyAuth: mockVerifyAuth,
      appCheckDeps: {
        enforce: true,
        projectId: 'test-project-123',
        fetchJwks: async () => [mockJwk],
        nowSeconds: () => nowSec,
      },
      liveRunDeps: {
        createStore: () => ({
          getProject: async () => null,
          listProjectPrompts: async () => [],
          listProjectAnswers: async () => [],
          getDailyQuota: async () => ({ dateUtc: '2026-12-03', used: 0, cap: 10, exists: false }),
          saveDailyQuota: async () => undefined,
          saveAnswer: async () => 'ans_1',
        }),
      },
    });

    await withServer(app, async (baseUrl) => {
      // Missing App Check header -> 401 APP_CHECK_REQUIRED
      const missingRes = await fetch(`${baseUrl}/api/quota`, {
        headers: { Authorization: 'Bearer valid-alice' },
      });
      assert.equal(missingRes.status, 401);
      assert.equal(((await missingRes.json()) as { code: string }).code, 'APP_CHECK_REQUIRED');

      // Valid RS256 App Check token -> 200
      const validToken = signMockAppCheckJwt({
        privateKey,
        kid: 'appcheck-key-1',
        projectId: 'test-project-123',
        exp: nowSec + 600,
        iat: nowSec - 10,
      });
      const okRes = await fetch(`${baseUrl}/api/quota`, {
        headers: {
          Authorization: 'Bearer valid-alice',
          'X-Firebase-AppCheck': validToken,
        },
      });
      assert.equal(okRes.status, 200);

      // Expired App Check token -> 401
      const expiredToken = signMockAppCheckJwt({
        privateKey,
        kid: 'appcheck-key-1',
        projectId: 'test-project-123',
        exp: nowSec - 60,
        iat: nowSec - 600,
      });
      const expiredRes = await fetch(`${baseUrl}/api/quota`, {
        headers: {
          Authorization: 'Bearer valid-alice',
          'X-Firebase-AppCheck': expiredToken,
        },
      });
      assert.equal(expiredRes.status, 401);
    });
  });
});
