import crypto from 'node:crypto';
import type { AnswerMode, PastedEngineLabel } from '../analysis/types.ts';
import { sanitizeHttpUrlList } from '../analysis/urlSafety.ts';
import { DAILY_LIVE_ANSWER_CAP, MAX_PASTED_ANSWER_CHARS } from '../config/limits.ts';
import { getFirebaseServerConfig } from './firebaseAuth.ts';
import { serverQuotaStore } from './quotaStore.ts';

export interface ServerProjectRecord {
  id: string;
  ownerUid: string;
  name: string;
  brandName: string;
  domain: string;
}

export interface ServerPromptRecord {
  id: string;
  ownerUid: string;
  projectId: string;
  text: string;
}

export interface ServerAnswerRecord {
  id: string;
  ownerUid: string;
  projectId: string;
  promptId: string;
  promptText: string;
  engine: PastedEngineLabel;
  mode: AnswerMode;
  sampleNumber: number;
  text: string;
  urls: string[];
  batchId: string;
  note: string;
  model?: string;
  createdAt: string;
}

export interface SaveAnswerInput {
  ownerUid: string;
  projectId: string;
  promptId: string;
  promptText: string;
  engine: PastedEngineLabel;
  mode: AnswerMode;
  sampleNumber: number;
  text: string;
  urls: string[];
  batchId: string;
  note: string;
  model?: string;
}

export interface DailyQuotaRecord {
  dateUtc: string;
  used: number;
  cap: number;
  exists: boolean;
}

export interface LiveRunStore {
  getProject(projectId: string): Promise<ServerProjectRecord | null>;
  listProjectPrompts(uid: string, projectId: string): Promise<ServerPromptRecord[]>;
  listProjectAnswers(uid: string, projectId: string): Promise<ServerAnswerRecord[]>;
  getDailyQuota(uid: string, dateUtc: string): Promise<DailyQuotaRecord>;
  saveDailyQuota(uid: string, dateUtc: string, used: number, docExists: boolean): Promise<void>;
  reserveLiveQuota?(
    uid: string,
    dateUtc: string,
    itemId: string,
    cap: number
  ): Promise<{ allowed: boolean; used: number; remaining: number; alreadyReserved: boolean }>;
  commitLiveQuota?(
    uid: string,
    dateUtc: string,
    itemId: string
  ): Promise<{ committed: boolean; used: number }>;
  refundLiveQuota?(
    uid: string,
    dateUtc: string,
    itemId: string
  ): Promise<{ refunded: boolean; used: number }>;
  saveAnswer(input: SaveAnswerInput): Promise<string>;
}

export class FirestoreRestError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'FirestoreRestError';
    this.statusCode = statusCode;
  }
}

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
  nullValue?: null;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

function readString(fields: Record<string, FirestoreValue> | undefined, key: string): string {
  return fields?.[key]?.stringValue ?? '';
}

function readInt(fields: Record<string, FirestoreValue> | undefined, key: string, fallback = 0): number {
  const raw = fields?.[key]?.integerValue ?? fields?.[key]?.doubleValue;
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
}

function readStringArray(fields: Record<string, FirestoreValue> | undefined, key: string): string[] {
  const values = fields?.[key]?.arrayValue?.values ?? [];
  return values
    .map((v) => v.stringValue ?? '')
    .filter((s) => s.length > 0);
}

function readTimestamp(fields: Record<string, FirestoreValue> | undefined, key: string): string {
  return fields?.[key]?.timestampValue ?? fields?.[key]?.stringValue ?? new Date().toISOString();
}

function docIdFromName(name: string): string {
  const parts = name.split('/');
  return parts[parts.length - 1] ?? '';
}

function generateAnswerId(): string {
  return `ans_${crypto.randomBytes(8).toString('hex')}`;
}

/**
 * User-scoped Firestore REST client that forwards the caller's verified Firebase
 * ID token so Firestore evaluates `firestore.rules` directly with zero IAM setup.
 */
export function createFirestoreRestStore(idToken: string): LiveRunStore {
  const { projectId: firebaseProjectId, firestoreDatabaseId } = getFirebaseServerConfig();
  const docsRoot = `projects/${firebaseProjectId}/databases/${firestoreDatabaseId}/documents`;
  const apiBase = `https://firestore.googleapis.com/v1/${docsRoot}`;

  async function requestJson<T>(url: string, init: RequestInit): Promise<{ status: number; data: T | null }> {
    const response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });

    if (response.status === 404) {
      return { status: 404, data: null };
    }

    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const apiMsg =
        typeof parsed === 'object' &&
        parsed !== null &&
        'error' in parsed &&
        typeof (parsed as { error?: { message?: string } }).error?.message === 'string'
          ? (parsed as { error: { message: string } }).error.message
          : `Firestore request failed with HTTP ${response.status}.`;

      if (response.status === 403) {
        throw new FirestoreRestError(
          'Firestore denied access to this resource. Confirm you own the project and are signed in.',
          403
        );
      }
      throw new FirestoreRestError(apiMsg, response.status >= 400 && response.status < 600 ? response.status : 502);
    }

    return { status: response.status, data: parsed as T };
  }

  async function runOwnerQuery(collectionId: string, uid: string): Promise<FirestoreDocument[]> {
    const { data } = await requestJson<Array<{ document?: FirestoreDocument }>>(`${apiBase}:runQuery`, {
      method: 'POST',
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerUid' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
        },
      }),
    });

    if (!Array.isArray(data)) return [];
    return data
      .map((entry) => entry.document)
      .filter((docItem): docItem is FirestoreDocument => Boolean(docItem && docItem.name));
  }

  return {
    async getProject(projectId: string): Promise<ServerProjectRecord | null> {
      try {
        const { status, data } = await requestJson<FirestoreDocument>(
          `${apiBase}/projects/${encodeURIComponent(projectId)}`,
          { method: 'GET' }
        );
        if (status === 404 || !data) return null;
        return {
          id: docIdFromName(data.name),
          ownerUid: readString(data.fields, 'ownerUid'),
          name: readString(data.fields, 'name'),
          brandName: readString(data.fields, 'brandName'),
          domain: readString(data.fields, 'domain'),
        };
      } catch (err) {
        if (err instanceof FirestoreRestError && err.statusCode === 403) {
          return null;
        }
        throw err;
      }
    },

    async listProjectPrompts(uid: string, projectId: string): Promise<ServerPromptRecord[]> {
      const docs = await runOwnerQuery('prompts', uid);
      return docs
        .map((d) => ({
          id: docIdFromName(d.name),
          ownerUid: readString(d.fields, 'ownerUid'),
          projectId: readString(d.fields, 'projectId'),
          text: readString(d.fields, 'text'),
        }))
        .filter((p) => p.projectId === projectId);
    },

    async listProjectAnswers(uid: string, projectId: string): Promise<ServerAnswerRecord[]> {
      const docs = await runOwnerQuery('answers', uid);
      return docs
        .map((d) => ({
          id: docIdFromName(d.name),
          ownerUid: readString(d.fields, 'ownerUid'),
          projectId: readString(d.fields, 'projectId'),
          promptId: readString(d.fields, 'promptId'),
          promptText: readString(d.fields, 'promptText'),
          engine: (readString(d.fields, 'engine') || 'Other') as PastedEngineLabel,
          mode: (readString(d.fields, 'mode') || 'pasted') as AnswerMode,
          sampleNumber: Math.max(1, readInt(d.fields, 'sampleNumber', 1)),
          text: readString(d.fields, 'text'),
          urls: readStringArray(d.fields, 'urls'),
          batchId: readString(d.fields, 'batchId'),
          note: readString(d.fields, 'note'),
          model: readString(d.fields, 'model') || undefined,
          createdAt: readTimestamp(d.fields, 'createdAt'),
        }))
        .filter((a) => a.projectId === projectId);
    },

    async getDailyQuota(uid: string, dateUtc: string): Promise<DailyQuotaRecord> {
      const serverQuota = await serverQuotaStore.getLiveDailyQuota(uid, dateUtc);
      let legacyUsed = 0;
      let legacyExists = false;
      try {
        const { status, data } = await requestJson<FirestoreDocument>(
          `${apiBase}/users/${encodeURIComponent(uid)}/quota/${encodeURIComponent(dateUtc)}`,
          { method: 'GET' }
        );
        if (status !== 404 && data) {
          legacyUsed = Math.max(0, readInt(data.fields, 'liveAnswersUsed', 0));
          legacyExists = true;
        }
      } catch (err) {
        if (!(err instanceof FirestoreRestError && err.statusCode === 403)) {
          throw err;
        }
      }
      return {
        dateUtc,
        used: Math.max(serverQuota.used, legacyUsed),
        cap: DAILY_LIVE_ANSWER_CAP,
        exists: serverQuota.exists || legacyExists,
      };
    },

    async saveDailyQuota(uid: string, dateUtc: string, used: number, _docExists: boolean): Promise<void> {
      // Server-authoritative write: Firestore client writes to users/{uid}/quota are denied in firestore.rules.
      await serverQuotaStore.saveLiveDailyQuota(uid, dateUtc, used);
    },

    async reserveLiveQuota(uid: string, dateUtc: string, itemId: string, cap: number) {
      return serverQuotaStore.reserveLiveQuota(uid, dateUtc, itemId, cap);
    },

    async commitLiveQuota(uid: string, dateUtc: string, itemId: string) {
      return serverQuotaStore.commitLiveQuota(uid, dateUtc, itemId);
    },

    async refundLiveQuota(uid: string, dateUtc: string, itemId: string) {
      return serverQuotaStore.refundLiveQuota(uid, dateUtc, itemId);
    },

    async saveAnswer(input: SaveAnswerInput): Promise<string> {
      const answerId = generateAnswerId();
      const docName = `${docsRoot}/answers/${answerId}`;
      const cleanUrls = sanitizeHttpUrlList(input.urls, 50, 2048);
      const cleanModel = input.model?.trim().slice(0, 80);

      await requestJson(`${apiBase}:commit`, {
        method: 'POST',
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: docName,
                fields: {
                  ownerUid: { stringValue: input.ownerUid },
                  projectId: { stringValue: input.projectId },
                  promptId: { stringValue: input.promptId },
                  promptText: { stringValue: input.promptText.trim().slice(0, 400) },
                  engine: { stringValue: input.engine },
                  mode: { stringValue: input.mode },
                  sampleNumber: {
                    integerValue: String(Math.max(1, Math.min(1000, Math.floor(input.sampleNumber)))),
                  },
                  text: { stringValue: input.text.trim().slice(0, MAX_PASTED_ANSWER_CHARS) },
                  urls: {
                    arrayValue: {
                      values: cleanUrls.map((u) => ({ stringValue: u })),
                    },
                  },
                  batchId: { stringValue: input.batchId.trim().slice(0, 128) },
                  note: { stringValue: input.note.trim().slice(0, 500) },
                  ...(cleanModel ? { model: { stringValue: cleanModel } } : {}),
                },
              },
              updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
              currentDocument: { exists: false },
            },
          ],
        }),
      });

      return answerId;
    },
  };
}
