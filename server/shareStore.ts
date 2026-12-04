import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AuthError } from './firebaseAuth.ts';
import { ValidationError } from './validation.ts';

const DEFAULT_SHARES_FILE = path.resolve(process.cwd(), '.data', 'shares', 'shares.json');
const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_PROJECT_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
export const SHARE_TOKEN_REGEX = /^[A-Za-z0-9_-]{22,64}$/;
export const SHARE_TOKEN_BYTES = 24; // 192 bits of CSPRNG entropy (>= 128-bit requirement)
export const MAX_ACTIVE_SHARES_PER_USER = 20;

export interface PublicEngineRow {
  engineLabel: string;
  successes: number;
  total: number;
  lowPct: number;
  highPct: number;
}

export interface PublicCompetitorRow {
  name: string;
  isOwnBrand: boolean;
  successes: number;
  total: number;
  avgFirstPosition: number | null;
}

export interface PublicPromptRow {
  promptText: string;
  successes: number;
  total: number;
  stability: string;
  coveredFactsCount: number;
  totalKeyFacts: number;
}

export interface PublicReportPayload {
  brandName: string;
  domain: string;
  totalAnswers: number;
  generatedAt: string;
  summarySentences: string[];
  byEngine: PublicEngineRow[];
  competitors: PublicCompetitorRow[];
  byPrompt: PublicPromptRow[];
  realityCheck: {
    eligibleCount: number;
    driftStatement: string;
  } | null;
}

export interface StoredShareRecord {
  token: string;
  ownerUid: string;
  projectId: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  report: PublicReportPayload;
}

export interface OwnerShareSummary {
  token: string;
  projectId: string;
  brandName: string;
  totalAnswers: number;
  createdAt: string;
  expiresAt: string | null;
}

export interface PublicShareView {
  createdAt: string;
  expiresAt: string | null;
  report: PublicReportPayload;
}

interface SharesDiskState {
  version: 1;
  records: Record<string, StoredShareRecord>;
}

export interface ShareStore {
  createShare(input: {
    ownerUid: string;
    projectId: string;
    expiresInDays: number | null;
    report: PublicReportPayload;
    nowMs?: number;
  }): Promise<StoredShareRecord>;
  listSharesByOwner(
    ownerUid: string,
    projectId?: string,
    nowMs?: number
  ): Promise<OwnerShareSummary[]>;
  getPublicShare(token: string, nowMs?: number): Promise<PublicShareView | null>;
  revokeShare(
    ownerUid: string,
    token: string,
    nowMs?: number
  ): Promise<'revoked' | 'not_found' | 'forbidden'>;
  deleteSharesByOwner(ownerUid: string): Promise<number>;
}

function cleanText(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanNonNegInt(raw: unknown, max: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.floor(n)));
}

function cleanPct(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * Strictly allowlists and sanitizes the public share payload.
 * Guarantees owner email, owner UID, raw answers, and private notes can NEVER be stored or exposed.
 */
export function sanitizePublicReportPayload(raw: unknown): PublicReportPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('Share report payload must be an object.');
  }
  const obj = raw as Record<string, unknown>;

  const brandName = cleanText(obj.brandName, 120);
  if (!brandName) {
    throw new ValidationError('Brand name is required to create a shareable report.');
  }

  const domain = cleanText(obj.domain, 255);
  const totalAnswers = cleanNonNegInt(obj.totalAnswers, 10000);
  if (totalAnswers <= 0) {
    throw new ValidationError('At least one analyzed answer is required to share a report.');
  }

  const generatedAtRaw = cleanText(obj.generatedAt, 40);
  const generatedAt =
    generatedAtRaw && Number.isFinite(Date.parse(generatedAtRaw))
      ? new Date(generatedAtRaw).toISOString()
      : new Date().toISOString();

  const summarySentences = Array.isArray(obj.summarySentences)
    ? obj.summarySentences
        .slice(0, 6)
        .map((s) => cleanText(s, 300))
        .filter((s) => s.length > 0)
    : [];

  const byEngine: PublicEngineRow[] = Array.isArray(obj.byEngine)
    ? obj.byEngine.slice(0, 12).map((row) => {
        const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
        return {
          engineLabel: cleanText(r.engineLabel, 60, 'AI engine'),
          successes: cleanNonNegInt(r.successes, 10000),
          total: cleanNonNegInt(r.total, 10000),
          lowPct: cleanPct(r.lowPct),
          highPct: cleanPct(r.highPct),
        };
      })
    : [];

  const competitors: PublicCompetitorRow[] = Array.isArray(obj.competitors)
    ? obj.competitors.slice(0, 15).map((row) => {
        const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
        const posNum =
          typeof r.avgFirstPosition === 'number' && Number.isFinite(r.avgFirstPosition)
            ? Math.max(1, Math.min(100, Number(r.avgFirstPosition.toFixed(1))))
            : null;
        return {
          name: cleanText(r.name, 100, 'Brand'),
          isOwnBrand: r.isOwnBrand === true,
          successes: cleanNonNegInt(r.successes, 10000),
          total: cleanNonNegInt(r.total, 10000),
          avgFirstPosition: posNum,
        };
      })
    : [];

  const byPrompt: PublicPromptRow[] = Array.isArray(obj.byPrompt)
    ? obj.byPrompt.slice(0, 50).map((row) => {
        const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
        return {
          promptText: cleanText(r.promptText, 400, 'Prompt'),
          successes: cleanNonNegInt(r.successes, 10000),
          total: cleanNonNegInt(r.total, 10000),
          stability: cleanText(r.stability, 48, 'Unknown'),
          coveredFactsCount: cleanNonNegInt(r.coveredFactsCount, 100),
          totalKeyFacts: cleanNonNegInt(r.totalKeyFacts, 100),
        };
      })
    : [];

  let realityCheck: PublicReportPayload['realityCheck'] = null;
  if (obj.realityCheck && typeof obj.realityCheck === 'object' && !Array.isArray(obj.realityCheck)) {
    const rc = obj.realityCheck as Record<string, unknown>;
    const eligibleCount = cleanNonNegInt(rc.eligibleCount, 10000);
    const driftStatement = cleanText(rc.driftStatement, 300);
    if (eligibleCount > 0 && driftStatement) {
      realityCheck = { eligibleCount, driftStatement };
    }
  }

  return {
    brandName,
    domain,
    totalAnswers,
    generatedAt,
    summarySentences,
    byEngine,
    competitors,
    byPrompt,
    realityCheck,
  };
}

/**
 * Generates a cryptographically secure 192-bit URL-safe share token.
 */
export function generateShareToken(): string {
  return crypto.randomBytes(SHARE_TOKEN_BYTES).toString('base64url');
}

function isExpired(expiresAt: string | null, nowMs: number): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  return !Number.isFinite(parsed) || nowMs >= parsed;
}

export function createServerShareStore(filePath = DEFAULT_SHARES_FILE): ShareStore {
  const resolvedPath = path.resolve(filePath);
  const dirPath = path.dirname(resolvedPath);
  let writeQueue: Promise<unknown> = Promise.resolve();

  async function readState(): Promise<SharesDiskState> {
    try {
      const raw = await fs.readFile(resolvedPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<SharesDiskState>;
      return {
        version: 1,
        records:
          parsed.records && typeof parsed.records === 'object' && !Array.isArray(parsed.records)
            ? parsed.records
            : {},
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        return { version: 1, records: {} };
      }
      throw err;
    }
  }

  async function writeStateAtomic(state: SharesDiskState): Promise<void> {
    await fs.mkdir(dirPath, { recursive: true });
    const tempPath = `${resolvedPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(state, null, 2), 'utf8');
    await fs.rename(tempPath, resolvedPath);
  }

  function serialize<T>(mutator: (state: SharesDiskState) => T | Promise<T>): Promise<T> {
    const task = writeQueue.then(async () => {
      const state = await readState();
      const result = await mutator(state);
      await writeStateAtomic(state);
      return result;
    });
    writeQueue = task.catch(() => undefined);
    return task;
  }

  return {
    async createShare({ ownerUid, projectId, expiresInDays, report, nowMs = Date.now() }) {
      if (!ownerUid || !SAFE_UID_REGEX.test(ownerUid)) {
        throw new AuthError('Invalid authenticated user identifier.', 401);
      }
      const safeProjectId = projectId.trim() || 'default';
      if (!SAFE_PROJECT_ID_REGEX.test(safeProjectId)) {
        throw new ValidationError('Invalid project identifier.');
      }

      let expiresAt: string | null = null;
      if (expiresInDays !== null) {
        if (
          typeof expiresInDays !== 'number' ||
          !Number.isInteger(expiresInDays) ||
          expiresInDays < 1 ||
          expiresInDays > 365
        ) {
          throw new ValidationError('Expiry must be between 1 and 365 days, or omitted for no expiry.');
        }
        expiresAt = new Date(nowMs + expiresInDays * 24 * 60 * 60 * 1000).toISOString();
      }

      const cleanReport = sanitizePublicReportPayload(report);

      return serialize((state) => {
        // Prune expired/revoked shares for this user while enforcing max active links per user
        let activeCount = 0;
        for (const [tok, rec] of Object.entries(state.records)) {
          if (rec.revokedAt || isExpired(rec.expiresAt, nowMs)) {
            delete state.records[tok];
            continue;
          }
          if (rec.ownerUid === ownerUid) {
            activeCount += 1;
          }
        }

        if (activeCount >= MAX_ACTIVE_SHARES_PER_USER) {
          throw new ValidationError(
            `You have reached the maximum of ${MAX_ACTIVE_SHARES_PER_USER} active share links. Revoke an older link first.`
          );
        }

        let token = generateShareToken();
        while (Object.prototype.hasOwnProperty.call(state.records, token)) {
          token = generateShareToken();
        }

        const record: StoredShareRecord = {
          token,
          ownerUid,
          projectId: safeProjectId,
          createdAt: new Date(nowMs).toISOString(),
          expiresAt,
          revokedAt: null,
          report: cleanReport,
        };

        state.records[token] = record;
        return record;
      });
    },

    async listSharesByOwner(ownerUid, projectId, nowMs = Date.now()) {
      if (!ownerUid || !SAFE_UID_REGEX.test(ownerUid)) {
        throw new AuthError('Invalid authenticated user identifier.', 401);
      }
      const state = await readState();
      const summaries: OwnerShareSummary[] = [];
      for (const rec of Object.values(state.records)) {
        if (rec.ownerUid !== ownerUid) continue;
        if (rec.revokedAt || isExpired(rec.expiresAt, nowMs)) continue;
        if (projectId && rec.projectId !== projectId) continue;
        summaries.push({
          token: rec.token,
          projectId: rec.projectId,
          brandName: rec.report.brandName,
          totalAnswers: rec.report.totalAnswers,
          createdAt: rec.createdAt,
          expiresAt: rec.expiresAt,
        });
      }
      summaries.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return summaries;
    },

    async getPublicShare(token, nowMs = Date.now()) {
      if (!token || !SHARE_TOKEN_REGEX.test(token)) {
        return null;
      }
      const state = await readState();
      if (!Object.prototype.hasOwnProperty.call(state.records, token)) {
        return null;
      }
      const rec = state.records[token];
      if (!rec || rec.revokedAt || isExpired(rec.expiresAt, nowMs)) {
        return null;
      }
      // Return strictly the sanitized public view — NEVER ownerUid, email, or private notes
      return {
        createdAt: rec.createdAt,
        expiresAt: rec.expiresAt,
        report: rec.report,
      };
    },

    async revokeShare(ownerUid, token, nowMs = Date.now()) {
      if (!ownerUid || !SAFE_UID_REGEX.test(ownerUid)) {
        throw new AuthError('Invalid authenticated user identifier.', 401);
      }
      if (!token || !SHARE_TOKEN_REGEX.test(token)) {
        return 'not_found';
      }
      return serialize((state) => {
        if (!Object.prototype.hasOwnProperty.call(state.records, token)) {
          return 'not_found';
        }
        const rec = state.records[token];
        if (!rec || rec.revokedAt) {
          return 'not_found';
        }
        if (rec.ownerUid !== ownerUid) {
          return 'forbidden';
        }
        rec.revokedAt = new Date(nowMs).toISOString();
        delete state.records[token];
        return 'revoked';
      });
    },

    async deleteSharesByOwner(ownerUid) {
      if (!ownerUid || !SAFE_UID_REGEX.test(ownerUid)) {
        throw new AuthError('Invalid authenticated user identifier.', 401);
      }
      return serialize((state) => {
        let removed = 0;
        for (const [tok, rec] of Object.entries(state.records)) {
          if (rec.ownerUid === ownerUid) {
            delete state.records[tok];
            removed += 1;
          }
        }
        return removed;
      });
    },
  };
}

export const serverShareStore = createServerShareStore();
