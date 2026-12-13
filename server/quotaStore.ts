import fs from 'node:fs/promises';
import path from 'node:path';
import { AuthError } from './firebaseAuth.ts';
import { readIntegrityJson, writeIntegrityJson } from './integrityStore.ts';

const DEFAULT_QUOTAS_DIR = path.resolve(process.cwd(), '.data', 'quotas');
const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_DATE_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const MAX_COUNTER_VALUE = 1000;
const RETENTION_DAYS = 14;
const MAX_QUOTA_FILE_BYTES = 256 * 1024;
const MAX_RESERVATION_KEYS = 200;

export type QuotaReservationStatus = 'reserved' | 'committed' | 'refunded';

export interface ServerLiveQuotaEntry {
  used: number;
  reservations?: Record<string, QuotaReservationStatus>;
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

export interface LiveQuotaReserveResult {
  allowed: boolean;
  used: number;
  remaining: number;
  alreadyReserved: boolean;
}

export interface LiveQuotaRefundResult {
  refunded: boolean;
  used: number;
}

export interface ServerQuotaStore {
  getLiveDailyQuota(uid: string, dateUtc: string): Promise<{ used: number; exists: boolean }>;
  saveLiveDailyQuota(uid: string, dateUtc: string, used: number): Promise<number>;
  reserveLiveQuota(
    uid: string,
    dateUtc: string,
    itemId: string,
    cap: number
  ): Promise<LiveQuotaReserveResult>;
  commitLiveQuota(uid: string, dateUtc: string, itemId: string): Promise<{ committed: boolean; used: number }>;
  refundLiveQuota(uid: string, dateUtc: string, itemId: string): Promise<LiveQuotaRefundResult>;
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

function trimReservations(
  reservations: Record<string, QuotaReservationStatus>
): Record<string, QuotaReservationStatus> {
  const entries = Object.entries(reservations);
  if (entries.length <= MAX_RESERVATION_KEYS) return reservations;
  return Object.fromEntries(entries.slice(entries.length - MAX_RESERVATION_KEYS));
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
 * Supports idempotent per-itemId reserve/commit/refund accounting so failed calls
 * never reduce "left today" while preventing concurrent cap bypass.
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
    const { data: parsed } = await readIntegrityJson<Partial<UserQuotaDiskState>>(
      filePath,
      emptyState
    );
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
  }

  async function writeUserStateAtomic(uid: string, state: UserQuotaDiskState): Promise<void> {
    const filePath = resolveUserQuotaPath(uid);
    const payload: UserQuotaDiskState = {
      version: 1,
      liveByDateUtc: pruneOldDates(state.liveByDateUtc),
      featureByDateKey: pruneOldDates(state.featureByDateKey),
    };
    await writeIntegrityJson(filePath, payload, MAX_QUOTA_FILE_BYTES);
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
        const prev = Object.prototype.hasOwnProperty.call(state.liveByDateUtc, dateUtc)
          ? state.liveByDateUtc[dateUtc]
          : undefined;
        const current = prev ? clampCounter(prev.used) : 0;
        const monotonicUsed = Math.max(current, clampCounter(used));
        state.liveByDateUtc[dateUtc] = {
          used: monotonicUsed,
          reservations: prev?.reservations,
          updatedAt: new Date().toISOString(),
        };
        return monotonicUsed;
      });
    },

    async reserveLiveQuota(
      uid: string,
      dateUtc: string,
      itemId: string,
      cap: number
    ): Promise<LiveQuotaReserveResult> {
      assertSafeUid(uid);
      assertSafeDateKey(dateUtc);
      const cleanItemId = itemId.trim().slice(0, 140);
      const safeCap = Math.max(1, clampCounter(cap));

      return serializeUserMutation(uid, (state) => {
        const prev = Object.prototype.hasOwnProperty.call(state.liveByDateUtc, dateUtc)
          ? state.liveByDateUtc[dateUtc]
          : { used: 0, reservations: {}, updatedAt: new Date().toISOString() };
        const currentUsed = clampCounter(prev.used);
        const reservations = { ...(prev.reservations ?? {}) };
        const existingStatus = Object.prototype.hasOwnProperty.call(reservations, cleanItemId)
          ? reservations[cleanItemId]
          : undefined;

        if (existingStatus === 'reserved' || existingStatus === 'committed') {
          return {
            allowed: true,
            used: currentUsed,
            remaining: Math.max(0, safeCap - currentUsed),
            alreadyReserved: true,
          };
        }

        if (currentUsed + 1 > safeCap) {
          return {
            allowed: false,
            used: currentUsed,
            remaining: Math.max(0, safeCap - currentUsed),
            alreadyReserved: false,
          };
        }

        const nextUsed = clampCounter(currentUsed + 1);
        reservations[cleanItemId] = 'reserved';
        state.liveByDateUtc[dateUtc] = {
          used: nextUsed,
          reservations: trimReservations(reservations),
          updatedAt: new Date().toISOString(),
        };

        return {
          allowed: true,
          used: nextUsed,
          remaining: Math.max(0, safeCap - nextUsed),
          alreadyReserved: false,
        };
      });
    },

    async commitLiveQuota(
      uid: string,
      dateUtc: string,
      itemId: string
    ): Promise<{ committed: boolean; used: number }> {
      assertSafeUid(uid);
      assertSafeDateKey(dateUtc);
      const cleanItemId = itemId.trim().slice(0, 140);

      return serializeUserMutation(uid, (state) => {
        const prev = Object.prototype.hasOwnProperty.call(state.liveByDateUtc, dateUtc)
          ? state.liveByDateUtc[dateUtc]
          : undefined;
        if (!prev) return { committed: false, used: 0 };

        const reservations = { ...(prev.reservations ?? {}) };
        if (reservations[cleanItemId] !== 'reserved') {
          return { committed: false, used: clampCounter(prev.used) };
        }
        reservations[cleanItemId] = 'committed';
        state.liveByDateUtc[dateUtc] = {
          used: clampCounter(prev.used),
          reservations: trimReservations(reservations),
          updatedAt: new Date().toISOString(),
        };
        return { committed: true, used: clampCounter(prev.used) };
      });
    },

    async refundLiveQuota(
      uid: string,
      dateUtc: string,
      itemId: string
    ): Promise<LiveQuotaRefundResult> {
      assertSafeUid(uid);
      assertSafeDateKey(dateUtc);
      const cleanItemId = itemId.trim().slice(0, 140);

      return serializeUserMutation(uid, (state) => {
        const prev = Object.prototype.hasOwnProperty.call(state.liveByDateUtc, dateUtc)
          ? state.liveByDateUtc[dateUtc]
          : undefined;
        if (!prev) return { refunded: false, used: 0 };

        const reservations = { ...(prev.reservations ?? {}) };
        if (reservations[cleanItemId] !== 'reserved') {
          return { refunded: false, used: clampCounter(prev.used) };
        }

        const nextUsed = Math.max(0, clampCounter(prev.used) - 1);
        reservations[cleanItemId] = 'refunded';
        state.liveByDateUtc[dateUtc] = {
          used: nextUsed,
          reservations: trimReservations(reservations),
          updatedAt: new Date().toISOString(),
        };
        return { refunded: true, used: nextUsed };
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
