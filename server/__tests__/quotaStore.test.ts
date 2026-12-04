import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServerQuotaStore } from '../quotaStore.ts';

describe('server/quotaStore — server-authoritative quota persistence & isolation', () => {
  it('persists per-user live and feature quotas monotonically and isolates users', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siteseeing-quota-test-'));
    try {
      const store = createServerQuotaStore(tmpDir);
      const today = new Date().toISOString().slice(0, 10);

      // Initial state is zero
      const initialLive = await store.getLiveDailyQuota('uid_alice', today);
      assert.deepEqual(initialLive, { used: 0, exists: false });

      // Increment live quota and verify rollback attempts cannot reduce it
      await store.saveLiveDailyQuota('uid_alice', today, 4);
      const afterRollbackAttempt = await store.saveLiveDailyQuota('uid_alice', today, 1);
      assert.equal(afterRollbackAttempt, 4);

      // User B remains completely isolated
      const bobLive = await store.getLiveDailyQuota('uid_bob', today);
      assert.deepEqual(bobLive, { used: 0, exists: false });

      // Feature quota persistence + monotonic guarantee
      await store.saveFeatureDailyQuota('uid_alice', today, {
        pageChecksUsed: 3,
        psiChecksUsed: 2,
        advisorMessagesUsed: 5,
      });
      await store.saveFeatureDailyQuota('uid_alice', today, {
        pageChecksUsed: 1,
        psiChecksUsed: 4,
        advisorMessagesUsed: 0,
      });

      // Reload from a fresh store instance pointed at the same directory
      const reloaded = createServerQuotaStore(tmpDir);
      const persistedFeature = await reloaded.getFeatureDailyQuota('uid_alice', today);
      assert.deepEqual(persistedFeature, {
        pageChecksUsed: 3,
        psiChecksUsed: 4,
        advisorMessagesUsed: 5,
        exists: true,
      });

      // Reject path-traversal UIDs and invalid date keys
      await assert.rejects(() => store.getLiveDailyQuota('../escape', today));
      await assert.rejects(() => store.getLiveDailyQuota('uid_alice', 'not-a-date'));

      // Account deletion removes persisted quota file cleanly
      await reloaded.deleteUserQuota('uid_alice');
      const afterDelete = await reloaded.getLiveDailyQuota('uid_alice', today);
      assert.deepEqual(afterDelete, { used: 0, exists: false });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
