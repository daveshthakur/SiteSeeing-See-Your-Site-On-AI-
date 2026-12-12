import path from 'node:path';
import { readIntegrityJson, writeIntegrityJson } from './integrityStore.ts';
import { logSecurityEvent } from './securityLog.ts';

const DEFAULT_GLOBAL_QUOTA_FILE = path.resolve(process.cwd(), '.data', 'quotas', '_global.json');
const SAFE_DATE_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const RETENTION_DAYS = 14;
const MAX_GLOBAL_QUOTA_BYTES = 256 * 1024;

export const DEFAULT_GLOBAL_DAILY_GEMINI_CAP = 250;
export const DEFAULT_GLOBAL_DAILY_PSI_CAP = 100;
export const DEFAULT_GLOBAL_DAILY_PAGECHECK_CAP = 300;

export type GlobalMeterKind = 'gemini' | 'psi' | 'pageCheck';

export interface GlobalDailyEntry {
  geminiCalls: number;
  psiCalls: number;
  pageChecks: number;
  updatedAt: string;
}

interface GlobalDiskState {
  version: 1;
  byDateUtc: Record<string, GlobalDailyEntry>;
}

export interface GlobalCircuitBreakerOptions {
  filePath?: string;
  geminiDailyCap?: number;
  psiDailyCap?: number;
  pageCheckDailyCap?: number;
  /** Override AI_KILL_SWITCH env var (used in tests). */
  isKillSwitchActive?: () => boolean;
  now?: () => Date;
}

export interface GlobalBudgetSnapshot {
  dateUtc: string;
  killSwitchActive: boolean;
  geminiUsed: number;
  geminiCap: number;
  geminiRemaining: number;
  psiUsed: number;
  psiCap: number;
  psiRemaining: number;
  pageChecksUsed: number;
  pageCheckCap: number;
  pageChecksRemaining: number;
  resetsAtUtc: string;
}

export class GlobalCircuitBreakerError extends Error {
  readonly statusCode: number;
  readonly code: 'AI_KILL_SWITCH_ACTIVE' | 'GLOBAL_DAILY_AI_CAP_REACHED';
  readonly snapshot: GlobalBudgetSnapshot;

  constructor(
    message: string,
    code: 'AI_KILL_SWITCH_ACTIVE' | 'GLOBAL_DAILY_AI_CAP_REACHED',
    statusCode: number,
    snapshot: GlobalBudgetSnapshot
  ) {
    super(message);
    this.name = 'GlobalCircuitBreakerError';
    this.code = code;
    this.statusCode = statusCode;
    this.snapshot = snapshot;
  }
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.floor(parsed);
}

function defaultKillSwitchActive(): boolean {
  const val = (process.env.AI_KILL_SWITCH ?? '').trim().toLowerCase();
  return val === 'true' || val === '1' || val === 'on';
}

function getUtcDateKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function getNextUtcMidnightIso(now: Date): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0)
  ).toISOString();
}

function emptyState(): GlobalDiskState {
  return { version: 1, byDateUtc: {} };
}

function pruneOldDates(records: Record<string, GlobalDailyEntry>, nowMs: number): Record<string, GlobalDailyEntry> {
  const cutoffMs = nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const pruned: Record<string, GlobalDailyEntry> = {};
  for (const [dateKey, entry] of Object.entries(records)) {
    if (!SAFE_DATE_REGEX.test(dateKey)) continue;
    const parsedMs = Date.parse(`${dateKey}T00:00:00.000Z`);
    if (Number.isFinite(parsedMs) && parsedMs >= cutoffMs) {
      pruned[dateKey] = entry;
    }
  }
  return pruned;
}

function clampNonNegInt(value: unknown, max = 100_000): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.floor(n)));
}

export interface GlobalCircuitBreaker {
  getSnapshot(now?: Date): Promise<GlobalBudgetSnapshot>;
  assertAvailable(kind: GlobalMeterKind, needed?: number, now?: Date): Promise<GlobalBudgetSnapshot>;
  consume(kind: GlobalMeterKind, amount: number, now?: Date): Promise<GlobalBudgetSnapshot>;
}

/**
 * Server-authoritative global daily spend & traffic circuit breaker persisted atomically
 * with SHA-256 tamper detection. Guarantees a hard daily cap across ALL users and supports
 * an instant AI_KILL_SWITCH environment override during viral traffic spikes.
 */
export function createGlobalCircuitBreaker(
  options: GlobalCircuitBreakerOptions = {}
): GlobalCircuitBreaker {
  const resolvedPath = path.resolve(options.filePath ?? DEFAULT_GLOBAL_QUOTA_FILE);
  const getNow = options.now ?? (() => new Date());
  const isKillSwitch = options.isKillSwitchActive ?? defaultKillSwitchActive;
  let queue: Promise<unknown> = Promise.resolve();

  const getCaps = () => ({
    geminiCap:
      options.geminiDailyCap ??
      parsePositiveIntEnv('GLOBAL_DAILY_GEMINI_CAP', DEFAULT_GLOBAL_DAILY_GEMINI_CAP),
    psiCap:
      options.psiDailyCap ??
      parsePositiveIntEnv('GLOBAL_DAILY_PSI_CAP', DEFAULT_GLOBAL_DAILY_PSI_CAP),
    pageCheckCap:
      options.pageCheckDailyCap ??
      parsePositiveIntEnv('GLOBAL_DAILY_PAGECHECK_CAP', DEFAULT_GLOBAL_DAILY_PAGECHECK_CAP),
  });

  async function readState(): Promise<GlobalDiskState> {
    const result = await readIntegrityJson<GlobalDiskState>(resolvedPath, emptyState);
    const data = result.data;
    return {
      version: 1,
      byDateUtc:
        data && data.byDateUtc && typeof data.byDateUtc === 'object' && !Array.isArray(data.byDateUtc)
          ? data.byDateUtc
          : {},
    };
  }

  function buildSnapshot(state: GlobalDiskState, now: Date): GlobalBudgetSnapshot {
    const dateUtc = getUtcDateKey(now);
    const entry = Object.prototype.hasOwnProperty.call(state.byDateUtc, dateUtc)
      ? state.byDateUtc[dateUtc]
      : undefined;
    const caps = getCaps();

    const geminiUsed = clampNonNegInt(entry?.geminiCalls ?? 0);
    const psiUsed = clampNonNegInt(entry?.psiCalls ?? 0);
    const pageChecksUsed = clampNonNegInt(entry?.pageChecks ?? 0);

    return {
      dateUtc,
      killSwitchActive: isKillSwitch(),
      geminiUsed,
      geminiCap: caps.geminiCap,
      geminiRemaining: Math.max(0, caps.geminiCap - geminiUsed),
      psiUsed,
      psiCap: caps.psiCap,
      psiRemaining: Math.max(0, caps.psiCap - psiUsed),
      pageChecksUsed,
      pageCheckCap: caps.pageCheckCap,
      pageChecksRemaining: Math.max(0, caps.pageCheckCap - pageChecksUsed),
      resetsAtUtc: getNextUtcMidnightIso(now),
    };
  }

  function serialize<T>(fn: () => Promise<T>): Promise<T> {
    const task = queue.then(fn);
    queue = task.catch(() => undefined);
    return task;
  }

  return {
    async getSnapshot(now = getNow()): Promise<GlobalBudgetSnapshot> {
      const state = await readState();
      return buildSnapshot(state, now);
    },

    async assertAvailable(kind: GlobalMeterKind, needed = 1, now = getNow()): Promise<GlobalBudgetSnapshot> {
      const count = Math.max(0, Math.floor(needed));
      const state = await readState();
      const snapshot = buildSnapshot(state, now);

      if (kind === 'gemini' && snapshot.killSwitchActive) {
        logSecurityEvent('global_cap_hit', {
          code: 'AI_KILL_SWITCH_ACTIVE',
          status: 503,
          tier: 'gemini',
        });
        throw new GlobalCircuitBreakerError(
          'Live AI checks are temporarily paused to protect shared service capacity. Demo Mode, pasted answers, HTML Page Checks, and rule-based Advisor cards remain available.',
          'AI_KILL_SWITCH_ACTIVE',
          503,
          snapshot
        );
      }

      if (count === 0) return snapshot;

      if (kind === 'gemini' && snapshot.geminiUsed + count > snapshot.geminiCap) {
        logSecurityEvent('global_cap_hit', {
          code: 'GLOBAL_GEMINI_CAP',
          status: 429,
          tier: 'gemini',
        });
        throw new GlobalCircuitBreakerError(
          'Today’s shared live AI allowance has been reached due to high visitor traffic. Live AI resets at midnight UTC — Demo Mode, pasted answers, HTML Page Checks, and rule-based Advisor cards remain fully available.',
          'GLOBAL_DAILY_AI_CAP_REACHED',
          429,
          snapshot
        );
      }

      if (kind === 'psi' && snapshot.psiUsed + count > snapshot.psiCap) {
        logSecurityEvent('global_cap_hit', {
          code: 'GLOBAL_PSI_CAP',
          status: 429,
          tier: 'psi',
        });
        throw new GlobalCircuitBreakerError(
          'Today’s shared Google Lighthouse lab allowance has been reached. HTML Page Checks still run normally.',
          'GLOBAL_DAILY_AI_CAP_REACHED',
          429,
          snapshot
        );
      }

      if (kind === 'pageCheck' && snapshot.pageChecksUsed + count > snapshot.pageCheckCap) {
        logSecurityEvent('global_cap_hit', {
          code: 'GLOBAL_PAGECHECK_CAP',
          status: 429,
          tier: 'pageCheck',
        });
        throw new GlobalCircuitBreakerError(
          'Today’s shared Page Check allowance has been reached due to high traffic. It resets at midnight UTC.',
          'GLOBAL_DAILY_AI_CAP_REACHED',
          429,
          snapshot
        );
      }

      return snapshot;
    },

    async consume(kind: GlobalMeterKind, amount: number, now = getNow()): Promise<GlobalBudgetSnapshot> {
      const delta = clampNonNegInt(amount, 500);
      if (delta === 0) {
        return this.getSnapshot(now);
      }
      return serialize(async () => {
        const state = await readState();
        const dateUtc = getUtcDateKey(now);
        const prev = Object.prototype.hasOwnProperty.call(state.byDateUtc, dateUtc)
          ? state.byDateUtc[dateUtc]
          : { geminiCalls: 0, psiCalls: 0, pageChecks: 0, updatedAt: now.toISOString() };

        const nextEntry: GlobalDailyEntry = {
          geminiCalls: clampNonNegInt(prev.geminiCalls) + (kind === 'gemini' ? delta : 0),
          psiCalls: clampNonNegInt(prev.psiCalls) + (kind === 'psi' ? delta : 0),
          pageChecks: clampNonNegInt(prev.pageChecks) + (kind === 'pageCheck' ? delta : 0),
          updatedAt: now.toISOString(),
        };

        state.byDateUtc[dateUtc] = nextEntry;
        state.byDateUtc = pruneOldDates(state.byDateUtc, now.getTime());

        await writeIntegrityJson(resolvedPath, state, MAX_GLOBAL_QUOTA_BYTES);
        return buildSnapshot(state, now);
      });
    },
  };
}

export const serverGlobalCircuitBreaker = createGlobalCircuitBreaker();
