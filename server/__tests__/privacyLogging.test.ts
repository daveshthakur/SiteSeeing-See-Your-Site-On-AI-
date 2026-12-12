import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createApiApp } from '../app.ts';
import { AuthError, type VerifyAuthFn } from '../firebaseAuth.ts';
import {
  getSecurityEventCounts,
  hashIdentifier,
  logSecurityEvent,
  resetSecurityEventCounts,
  sanitizeLogPath,
} from '../securityLog.ts';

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

const mockVerifyAuth: VerifyAuthFn = async (authHeader) => {
  if (authHeader === 'Bearer valid-user-a') {
    return { uid: 'uid-alice-123', email: 'alice@example.com', emailVerified: true, idToken: 'valid-user-a' };
  }
  throw new AuthError('Invalid or missing authentication token.', 401);
};

describe('Group I — Privacy-Safe Logging, Generic Errors, and Account Data Deletion', () => {
  it('rejects signed-out DELETE /api/account/data and requires explicit DELETE confirmation', async () => {
    const app = createApiApp({ verifyAuth: mockVerifyAuth });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const signedOut = await fetch(`${baseUrl}/api/account/data`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      assert.equal(signedOut.status, 401);

      const missingConfirm = await fetch(`${baseUrl}/api/account/data`, {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer valid-user-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirm: 'no' }),
      });
      assert.equal(missingConfirm.status, 400);
    } finally {
      await close();
    }
  });

  it('deletes ONLY the verified signed-in user data across Firestore, workspace, quota, and shares (ignores body uid)', async () => {
    resetSecurityEventCounts();
    const deletedUids: string[] = [];

    const app = createApiApp({
      verifyAuth: mockVerifyAuth,
      accountDeps: {
        deleteUserFirestoreData: async (uid) => {
          deletedUids.push(`fs:${uid}`);
          return {
            projects: 2,
            prompts: 6,
            answers: 14,
            pageChecks: 3,
            advisorTurns: 5,
            userProfile: 1,
          };
        },
        deleteUserWorkspace: async (uid) => {
          deletedUids.push(`ws:${uid}`);
          return true;
        },
        deleteUserQuota: async (uid) => {
          deletedUids.push(`quota:${uid}`);
        },
        deleteUserShares: async (uid) => {
          deletedUids.push(`shares:${uid}`);
          return 1;
        },
      },
    });

    const { baseUrl, close } = await startTestServer(app);
    try {
      // Even if a malicious client passes another uid in the body, server deletes ONLY verified uid-alice-123
      const res = await fetch(`${baseUrl}/api/account/data`, {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer valid-user-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirm: 'DELETE', uid: 'uid-victim-999' }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        deleted: boolean;
        counts: Record<string, number | boolean>;
      };

      assert.equal(data.deleted, true);
      assert.equal(data.counts.projects, 2);
      assert.equal(data.counts.answers, 14);
      assert.equal(data.counts.sharedReports, 1);
      assert.equal(data.counts.workspaceCleared, true);
      assert.equal(data.counts.quotaCleared, true);

      assert.deepEqual(deletedUids, [
        'fs:uid-alice-123',
        'ws:uid-alice-123',
        'quota:uid-alice-123',
        'shares:uid-alice-123',
      ]);

      const counts = getSecurityEventCounts();
      assert.equal(counts.account_data_deleted, 1);
    } finally {
      await close();
    }
  });

  it('never leaks stack traces or raw internal error messages on 500 responses and records count-only security events', async () => {
    resetSecurityEventCounts();
    const app = createApiApp({
      verifyAuth: mockVerifyAuth,
      accountDeps: {
        deleteUserFirestoreData: async () => {
          throw new Error('SECRET_TOKEN_LEAK=AIzaSySecret12345 at https://user:pass@internal.host/db');
        },
      },
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      // Trigger auth_failure
      const authFail = await fetch(`${baseUrl}/api/quota`);
      assert.equal(authFail.status, 401);

      // Trigger blocked_url (signed-in request to cloud metadata IP)
      const blockedUrl = await fetch(
        `${baseUrl}/api/link-preview?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`,
        {
          headers: {
            Authorization: 'Bearer valid-user-a',
          },
        }
      );
      assert.equal(blockedUrl.status, 400);

      // Trigger unexpected 500 error
      const boom = await fetch(`${baseUrl}/api/account/data`, {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer valid-user-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      assert.equal(boom.status, 500);
      const rawBody = await boom.text();
      assert.doesNotMatch(rawBody, /SECRET_TOKEN_LEAK/);
      assert.doesNotMatch(rawBody, /AIzaSy/);
      assert.doesNotMatch(rawBody, /user:pass/);
      assert.doesNotMatch(rawBody, /at\s+.*\.ts:/);
      assert.deepEqual(JSON.parse(rawBody), {
        error: 'Unexpected server error while processing your request.',
        code: 'INTERNAL_ERROR',
      });

      const counts = getSecurityEventCounts();
      assert.ok((counts.auth_failure ?? 0) >= 1);
      assert.ok((counts.blocked_url ?? 0) >= 1);
      assert.ok((counts.server_error ?? 0) >= 1);
    } finally {
      await close();
    }
  });

  it('hashes UIDs and strips query strings from logged paths', () => {
    const h = hashIdentifier('uid-alice-123');
    assert.ok(h && h.length === 8 && !h.includes('alice'));
    assert.equal(sanitizeLogPath('/api/link-preview?url=https://user:pass@secret.test&token=abc'), '/api/link-preview');
    assert.equal(logSecurityEvent('blocked_url', { code: 'PRIVATE_IP_BLOCKED', uid: 'uid-alice-123' }) >= 1, true);
  });
});
