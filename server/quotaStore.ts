import fs from 'node:fs/promises';
import path from 'node:path';
import { AuthError } from './firebaseAuth.ts';

const DEFAULT_QUOTAS_DIR = path.resolve(process.cwd(), '.data', 'quotas');
const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_DATE_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const MAX_COUNTER_VALUE = 1000;
const RETENTION_DAYS = 14;

export interface ServerLiveQuotaEntry {
  used: number;
  updatedAt: string;
}

export interface ServerFeatureQuotaEntry {
  pageChecksUsed: number;
  psiChecksUsed: number;
  advisorMessagesUsed: number;
  updatedAt: string;
}

interface UserQuotaDiskState {
  version: 1;
  liveByDateUtc: Record<string, ServerLiveQuotaEntry>;
  featureByDateKey: Record<string, ServerFeatureQuotaEntry>;
}

export interface ServerQuotaStore {
  getLiveDailyQuota(uid: string, dateUtc: string): Promise<{ used: number; exists: boolean }>;
  saveLiveDailyQuota(uid: string, dateUtc: string, used: number): Promise<number>;
  getFeatureDailyQuota(
    uid: string,
    dateKey: string
  ): Promise<{
    pageChecksUsed: number;
    psiChecksUsed: number;
    advisorMessagesUsed: number;
    exists: boolean;
  }>;
  saveFeatureDailyQuota(
    uid: string,
    dateKey: string,
    next: { pageChecksUsed: number; psiChecksUsed: number; advisorMessagesUsed: number }
  ): Promise<{
    pageChecksUsed: number;
    psiChecksUsed: number;
    advisorMessagesUsed: number;
  }>;
  deleteUserQuota(uid: string): Promise<void>;
}

function clampCounter(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_COUNTER_VALUE, Math.floor(value)));
}

function assertSafeUid(uid: string): void {
  if (!uid || !SAFE_UID_REGEX.test(uid)) {
    throw new AuthError('Invalid authenticated user identifier.', 401);
  }
}

function assertSafeDateKey(dateKey: string): void {
  if (!dateKey || !SAFE_DATE_REGEX.test(dateKey)) {
    throw new Error('Invalid quota date key.');
  }
}

function emptyState(): UserQuotaDiskState {
  return {
    version: 1,
    liveByDateUtc: {},
    featureByDateKey: {},
  };
}

function pruneOldDates<T>(records: Record<string, T>, nowMs = Date.now()): Record<string, T> {
  const cutoffMs = nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const pruned: Record<string, T> = {};
  for (const [dateKey, entry] of Object.entries(records)) {
    if (!SAFE_DATE_REGEX.test(dateKey)) continue;
    const parsedMs = Date.parse(`${dateKey}T00:00:00.000Z`);
    if (Number.isFinite(parsedMs) && parsedMs >= cutoffMs) {
      pruned[dateKey] = entry;
    }
  }
  return pruned;
}

/**
 * Server-authoritative per-user daily quota store persisted atomically on the server.
 * Clients have zero write access to quota counters (Firestore client writes are denied
 * in firestore.rules) and all increments are enforced monotonically on the server.
 */
export function createServerQuotaStore(baseDir = DEFAULT_QUOTAS_DIR): ServerQuotaStore {
  const resolvedBaseDir = path.resolve(baseDir);
  const writeQueues = new Map<string, Promise<unknown>>();

  function resolveUserQuotaPath(uid: string): string {
    assertSafeUid(uid);
    const targetPath = path.resolve(resolvedBaseDir, `${uid}.json`);
    if (!targetPath.startsWith(`${resolvedBaseDir}${path.sep}`)) {
      throw new AuthError('Invalid quota store path.', 403);
    }
    return targetPath;
  }

  async function readUserState(uid: string): Promise<UserQuotaDiskState> {
    const filePath = resolveUserQuotaPath(uid);
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<UserQuotaDiskState>;
      return {
        version: 1,
        liveByDateUtc:
          parsed.liveByDateUtc && typeof parsed.liveByDateUtc === 'object'
            ? parsed.liveByDateUtc
            : {},
        featureByDateKey:
          parsed.featureByDateKey && typeof parsed.featureByDateKey === 'object'
            ? parsed.featureByDateKey
            : {},
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        return emptyState();
      }
      throw err;
    }
  }

  async function writeUserStateAtomic(uid: string, state: UserQuotaDiskState): Promise<void> {
    const filePath = resolveUserQuotaPath(uid);
    await fs.mkdir(resolvedBaseDir, { recursive: true });
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
    const payload: UserQuotaDiskState = {
      version: 1,
      liveByDateUtc: pruneOldDates(state.liveByDateUtc),
      featureByDateKey: pruneOldDates(state.featureByDateKey),
    };
    await fs.writeFile(tempPath, JSON.stringify(payload, null, 2), 'utf8');
    await fs.rename(tempPath, filePath);
  }

  async function serializeUserMutation<T>(
    uid: string,
    mutator: (state: UserQuotaDiskState) => T | Promise<T>
  ): Promise<T> {
    resolveUserQuotaPath(uid);
    const prev = writeQueues.get(uid) ?? Promise.resolve();
    const task = prev.then(async () => {
      const state = await readUserState(uid);
      const result = await mutator(state);
      await writeUserStateAtomic(uid, state);
      return result;
    });
    writeQueues.set(uid, task.catch(() => undefined));
    return task;
  }

  return {
    async getLiveDailyQuota(uid: string, dateUtc: string): Promise<{ used: number; exists: boolean }> {
      assertSafeUid(uid);
      assertSafeDateKey(dateUtc);
      const state = await readUserState(uid);
      const entry = Object.prototype.hasOwnProperty.call(state.liveByDateUtc, dateUtc)
        ? state.liveByDateUtc[dateUtc]
        : undefined;
      if (!entry) {
        return { used: 0, exists: false };
      }
      return { used: clampCounter(entry.used), exists: true };
    },

    async saveLiveDailyQuota(uid: string, dateUtc: string, used: number): Promise<number> {
      assertSafeUid(uid);
      assertSafeDateKey(dateUtc);
      return serializeUserMutation(uid, (state) => {
        const current = Object.prototype.hasOwnProperty.call(state.liveByDateUtc, dateUtc)
          ? clampCounter(state.liveByDateUtc[dateUtc].used)
          : 0;
        const monotonicUsed = Math.max(current, clampCounter(used));
        state.liveByDateUtc[dateUtc] = {
          used: monotonicUsed,
          updatedAt: new Date().toISOString(),
        };
        return monotonicUsed;
      });
    },

    async getFeatureDailyQuota(
      uid: string,
      dateKey: string
    ): Promise<{
      pageChecksUsed: number;
      psiChecksUsed: number;
      advisorMessagesUsed: number;
      exists: boolean;
    }> {
      assertSafeUid(uid);
      assertSafeDateKey(dateKey);
      const state = await readUserState(uid);
      const entry = Object.prototype.hasOwnProperty.call(state.featureByDateKey, dateKey)
        ? state.featureByDateKey[dateKey]
        : undefined;
      if (!entry) {
        return {
          pageChecksUsed: 0,
          psiChecksUsed: 0,
          advisorMessagesUsed: 0,
          exists: false,
        };
      }
      return {
        pageChecksUsed: clampCounter(entry.pageChecksUsed),
        psiChecksUsed: clampCounter(entry.psiChecksUsed),
        advisorMessagesUsed: clampCounter(entry.advisorMessagesUsed),
        exists: true,
      };
    },

    async saveFeatureDailyQuota(
      uid: string,
      dateKey: string,
      next: { pageChecksUsed: number; psiChecksUsed: number; advisorMessagesUsed: number }
    ): Promise<{
      pageChecksUsed: number;
      psiChecksUsed: number;
      advisorMessagesUsed: number;
    }> {
      assertSafeUid(uid);
      assertSafeDateKey(dateKey);
      return serializeUserMutation(uid, (state) => {
        const prev = Object.prototype.hasOwnProperty.call(state.featureByDateKey, dateKey)
          ? state.featureByDateKey[dateKey]
          : undefined;
        const monotonic = {
          pageChecksUsed: Math.max(clampCounter(prev?.pageChecksUsed ?? 0), clampCounter(next.pageChecksUsed)),
          psiChecksUsed: Math.max(clampCounter(prev?.psiChecksUsed ?? 0), clampCounter(next.psiChecksUsed)),
          advisorMessagesUsed: Math.max(
            clampCounter(prev?.advisorMessagesUsed ?? 0),
            clampCounter(next.advisorMessagesUsed)
          ),
        };
        state.featureByDateKey[dateKey] = {
          ...monotonic,
          updatedAt: new Date().toISOString(),
        };
        return monotonic;
      });
    },

    async deleteUserQuota(uid: string): Promise<void> {
      const filePath = resolveUserQuotaPath(uid);
      const prev = writeQueues.get(uid) ?? Promise.resolve();
      const task = prev.then(async () => {
        try {
          await fs.unlink(filePath);
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code !== 'ENOENT') throw err;
        }
      });
      writeQueues.set(uid, task.catch(() => undefined));
      await task;
    },
  };
}

export const serverQuotaStore = createServerQuotaStore();
