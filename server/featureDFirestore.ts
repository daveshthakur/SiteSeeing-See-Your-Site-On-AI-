import crypto from 'node:crypto';
import type { PageCheckFinding } from '../analysis/pageCheck.ts';
import type {
  AnswerMode,
  CompetitorEntry,
  PastedEngineLabel,
  PromptIntent,
  SightlineProject,
} from '../analysis/types.ts';
import { getFirebaseServerConfig } from './firebaseAuth.ts';
import { FirestoreRestError } from './firestoreRest.ts';
import { serverQuotaStore } from './quotaStore.ts';

export interface ServerFullProjectRecord {
  id: string;
  ownerUid: string;
  name: string;
  brandName: string;
  aliases: string[];
  domain: string;
  keyFacts: string[];
  competitors: CompetitorEntry[];
  updatedAt: string;
}

export interface ServerFullPromptRecord {
  id: string;
  ownerUid: string;
  projectId: string;
  text: string;
  intent: PromptIntent;
  createdAt: string;
}

export interface ServerFullAnswerRecord {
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
  createdAt: string;
}

export interface PageSpeedLabData {
  status: 'ok' | 'unavailable' | 'cap_reached';
  label: 'Google Lighthouse lab data';
  message?: string;
  fetchedAt?: string;
  cached?: boolean;
  performance: number | null;
  accessibility: number | null;
  seo: number | null;
  opportunities: Array<{ title: string; detail: string }>;
}

export interface SavedPageCheckDoc {
  id: string;
  ownerUid: string;
  projectId: string;
  url: string;
  host: string;
  checkedAt: string;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  passedCount: number;
  wordCount: number;
  internalLinkCount: number;
  imageAltPercent: number | null;
  hasRobotsTxt: boolean;
  hasSitemapXml: boolean;
  jsonLdTypes: string[];
  bodyExcerpt: string;
  findings: PageCheckFinding[];
  lighthouse: PageSpeedLabData | null;
}

export interface SavedAdvisorTurnDoc {
  id: string;
  ownerUid: string;
  projectId: string;
  userMessage: string;
  assistantText: string;
  source: 'gemini' | 'fallback';
  citedEvidenceIds: string[];
  fallbackReason: string;
  createdAt: string;
}

export interface FeatureDailyQuotaDoc {
  dateKey: string;
  pageChecksUsed: number;
  psiChecksUsed: number;
  advisorMessagesUsed: number;
  exists: boolean;
}

export interface FeatureDStore {
  getProjectFull(projectId: string): Promise<ServerFullProjectRecord | null>;
  listProjectPrompts(uid: string, projectId: string): Promise<ServerFullPromptRecord[]>;
  listProjectAnswers(uid: string, projectId: string): Promise<ServerFullAnswerRecord[]>;
  getFeatureQuota(uid: string, dateKey: string): Promise<FeatureDailyQuotaDoc>;
  saveFeatureQuota(
    uid: string,
    dateKey: string,
    next: { pageChecksUsed: number; psiChecksUsed: number; advisorMessagesUsed: number },
    docExists: boolean
  ): Promise<void>;
  listPageChecks(uid: string, projectId: string): Promise<SavedPageCheckDoc[]>;
  savePageCheck(doc: Omit<SavedPageCheckDoc, 'id' | 'checkedAt'>): Promise<SavedPageCheckDoc>;
  listAdvisorTurns(uid: string, projectId: string): Promise<SavedAdvisorTurnDoc[]>;
  saveAdvisorTurn(doc: Omit<SavedAdvisorTurnDoc, 'id' | 'createdAt'>): Promise<SavedAdvisorTurnDoc>;
  deleteAdvisorTurn(projectId: string, turnId: string): Promise<void>;
}

export function assembleServerSightlineProject(
  project: ServerFullProjectRecord,
  prompts: ServerFullPromptRecord[],
  answers: ServerFullAnswerRecord[]
): SightlineProject {
  return {
    schemaVersion: 1,
    updatedAt: project.updatedAt,
    brand: {
      name: project.brandName,
      aliases: project.aliases,
      domain: project.domain,
      keyFacts: project.keyFacts,
      competitors: project.competitors,
    },
    prompts: prompts.map((p) => ({
      id: p.id,
      text: p.text,
      intent: p.intent,
      createdAt: p.createdAt,
    })),
    answers: answers.map((a) => ({
      id: a.id,
      promptId: a.promptId,
      promptText: a.promptText,
      engineLabel: a.engine,
      sampleNumber: a.sampleNumber,
      mode: a.mode,
      text: a.text,
      capturedAt: a.createdAt,
      urls: a.urls,
      batchId: a.batchId || undefined,
      note: a.note || undefined,
    })),
  };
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

function readBool(fields: Record<string, FirestoreValue> | undefined, key: string): boolean {
  return fields?.[key]?.booleanValue === true;
}

function readInt(
  fields: Record<string, FirestoreValue> | undefined,
  key: string,
  fallback = 0
): number {
  const raw = fields?.[key]?.integerValue ?? fields?.[key]?.doubleValue;
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
}

function readNullableInt(
  fields: Record<string, FirestoreValue> | undefined,
  key: string
): number | null {
  if (!fields || !(key in fields) || fields[key]?.nullValue !== undefined) return null;
  const raw = fields[key]?.integerValue ?? fields[key]?.doubleValue;
  if (raw === undefined) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.floor(parsed) : null;
}

function readStringArray(
  fields: Record<string, FirestoreValue> | undefined,
  key: string
): string[] {
  const values = fields?.[key]?.arrayValue?.values ?? [];
  return values.map((v) => v.stringValue ?? '').filter(Boolean);
}

function readTimestamp(
  fields: Record<string, FirestoreValue> | undefined,
  key: string
): string {
  return fields?.[key]?.timestampValue ?? fields?.[key]?.stringValue ?? new Date().toISOString();
}

function docIdFromName(name: string): string {
  const parts = name.split('/');
  return parts[parts.length - 1] ?? '';
}

function encodeFinding(f: PageCheckFinding): FirestoreValue {
  return {
    mapValue: {
      fields: {
        id: { stringValue: f.id.slice(0, 64) },
        ruleKey: { stringValue: f.ruleKey.slice(0, 64) },
        category: { stringValue: f.category },
        title: { stringValue: f.title.slice(0, 120) },
        severity: { stringValue: f.severity },
        passed: { booleanValue: f.passed },
        whatWeSaw: { stringValue: f.whatWeSaw.slice(0, 300) },
        whyItMatters: { stringValue: f.whyItMatters.slice(0, 300) },
        suggestedFix: { stringValue: f.suggestedFix.slice(0, 300) },
        isHeuristic: { booleanValue: Boolean(f.isHeuristic) },
      },
    },
  };
}

function decodeFinding(v: FirestoreValue): PageCheckFinding | null {
  const f = v.mapValue?.fields;
  if (!f) return null;
  const category = readString(f, 'category');
  const severity = readString(f, 'severity');
  return {
    id: readString(f, 'id'),
    ruleKey: readString(f, 'ruleKey'),
    category:
      category === 'technical' || category === 'structured_data' ? category : 'content',
    title: readString(f, 'title'),
    severity: severity === 'High' || severity === 'Medium' ? severity : 'Low',
    passed: readBool(f, 'passed'),
    whatWeSaw: readString(f, 'whatWeSaw'),
    whyItMatters: readString(f, 'whyItMatters'),
    suggestedFix: readString(f, 'suggestedFix'),
    isHeuristic: readBool(f, 'isHeuristic') || undefined,
  };
}

function encodeLighthouse(lh: PageSpeedLabData | null): FirestoreValue {
  if (!lh) return { nullValue: null };
  return {
    mapValue: {
      fields: {
        status: { stringValue: lh.status },
        label: { stringValue: lh.label },
        message: { stringValue: (lh.message ?? '').slice(0, 240) },
        fetchedAt: { stringValue: (lh.fetchedAt ?? '').slice(0, 64) },
        performance:
          lh.performance === null
            ? { nullValue: null }
            : { integerValue: String(Math.max(0, Math.min(100, Math.round(lh.performance)))) },
        accessibility:
          lh.accessibility === null
            ? { nullValue: null }
            : { integerValue: String(Math.max(0, Math.min(100, Math.round(lh.accessibility)))) },
        seo:
          lh.seo === null
            ? { nullValue: null }
            : { integerValue: String(Math.max(0, Math.min(100, Math.round(lh.seo)))) },
        opportunities: {
          arrayValue: {
            values: lh.opportunities.slice(0, 3).map((opp) => ({
              mapValue: {
                fields: {
                  title: { stringValue: opp.title.slice(0, 140) },
                  detail: { stringValue: opp.detail.slice(0, 180) },
                },
              },
            })),
          },
        },
      },
    },
  };
}

function decodeLighthouse(fields: Record<string, FirestoreValue> | undefined): PageSpeedLabData | null {
  const lhFields = fields?.lighthouse?.mapValue?.fields;
  if (!lhFields) return null;
  const rawStatus = readString(lhFields, 'status');
  const status: PageSpeedLabData['status'] =
    rawStatus === 'ok' || rawStatus === 'cap_reached' ? rawStatus : 'unavailable';
  const opps = (lhFields.opportunities?.arrayValue?.values ?? [])
    .map((entry) => {
      const of = entry.mapValue?.fields;
      if (!of) return null;
      return { title: readString(of, 'title'), detail: readString(of, 'detail') };
    })
    .filter((o): o is { title: string; detail: string } => Boolean(o && o.title));

  return {
    status,
    label: 'Google Lighthouse lab data',
    message: readString(lhFields, 'message') || undefined,
    fetchedAt: readString(lhFields, 'fetchedAt') || undefined,
    performance: readNullableInt(lhFields, 'performance'),
    accessibility: readNullableInt(lhFields, 'accessibility'),
    seo: readNullableInt(lhFields, 'seo'),
    opportunities: opps,
  };
}

/**
 * User-scoped Firestore REST client for Feature D collections:
 * - projects/{pid}/pageChecks/{checkId}
 * - projects/{pid}/advisorTurns/{turnId}
 * - users/{uid}/featureQuota/{dateKey}
 */
export function createFeatureDFirestoreStore(idToken: string): FeatureDStore {
  const { projectId: firebaseProjectId, firestoreDatabaseId } = getFirebaseServerConfig();
  const docsRoot = `projects/${firebaseProjectId}/databases/${firestoreDatabaseId}/documents`;
  const apiBase = `https://firestore.googleapis.com/v1/${docsRoot}`;

  async function requestJson<T>(
    url: string,
    init: RequestInit
  ): Promise<{ status: number; data: T | null }> {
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
      throw new FirestoreRestError(
        apiMsg,
        response.status >= 400 && response.status < 600 ? response.status : 502
      );
    }

    return { status: response.status, data: parsed as T };
  }

  async function runOwnerQuery(
    parentPath: string,
    collectionId: string,
    uid: string
  ): Promise<FirestoreDocument[]> {
    const queryUrl = parentPath ? `${apiBase}/${parentPath}:runQuery` : `${apiBase}:runQuery`;
    const { data } = await requestJson<Array<{ document?: FirestoreDocument }>>(queryUrl, {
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
    async getProjectFull(projectId: string): Promise<ServerFullProjectRecord | null> {
      try {
        const { status, data } = await requestJson<FirestoreDocument>(
          `${apiBase}/projects/${encodeURIComponent(projectId)}`,
          { method: 'GET' }
        );
        if (status === 404 || !data) return null;
        const compValues = data.fields?.competitors?.arrayValue?.values ?? [];
        const competitors: CompetitorEntry[] = compValues
          .map((cv) => {
            const cf = cv.mapValue?.fields;
            if (!cf) return null;
            return {
              id: readString(cf, 'id'),
              name: readString(cf, 'name'),
              domain: readString(cf, 'domain'),
            };
          })
          .filter((c): c is CompetitorEntry => Boolean(c && (c.name || c.domain)));

        return {
          id: docIdFromName(data.name),
          ownerUid: readString(data.fields, 'ownerUid'),
          name: readString(data.fields, 'name'),
          brandName: readString(data.fields, 'brandName'),
          aliases: readStringArray(data.fields, 'aliases'),
          domain: readString(data.fields, 'domain'),
          keyFacts: readStringArray(data.fields, 'keyFacts'),
          competitors,
          updatedAt: readTimestamp(data.fields, 'updatedAt'),
        };
      } catch (err) {
        if (err instanceof FirestoreRestError && err.statusCode === 403) {
          return null;
        }
        throw err;
      }
    },

    async listProjectPrompts(uid: string, projectId: string): Promise<ServerFullPromptRecord[]> {
      const docs = await runOwnerQuery('', 'prompts', uid);
      return docs
        .map((d) => {
          const rawIntent = readString(d.fields, 'intent');
          const intent: PromptIntent =
            rawIntent === 'comparison' || rawIntent === 'brand_check' || rawIntent === 'use_case'
              ? rawIntent
              : 'discovery';
          return {
            id: docIdFromName(d.name),
            ownerUid: readString(d.fields, 'ownerUid'),
            projectId: readString(d.fields, 'projectId'),
            text: readString(d.fields, 'text'),
            intent,
            createdAt: readTimestamp(d.fields, 'createdAt'),
          };
        })
        .filter((p) => p.projectId === projectId);
    },

    async listProjectAnswers(uid: string, projectId: string): Promise<ServerFullAnswerRecord[]> {
      const docs = await runOwnerQuery('', 'answers', uid);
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
          createdAt: readTimestamp(d.fields, 'createdAt'),
        }))
        .filter((a) => a.projectId === projectId);
    },

    async getFeatureQuota(uid: string, dateKey: string): Promise<FeatureDailyQuotaDoc> {
      const serverQuota = await serverQuotaStore.getFeatureDailyQuota(uid, dateKey);
      let legacyPageChecks = 0;
      let legacyPsiChecks = 0;
      let legacyAdvisorMsgs = 0;
      let legacyExists = false;
      try {
        const { status, data } = await requestJson<FirestoreDocument>(
          `${apiBase}/users/${encodeURIComponent(uid)}/featureQuota/${encodeURIComponent(dateKey)}`,
          { method: 'GET' }
        );
        if (status !== 404 && data) {
          legacyPageChecks = Math.max(0, readInt(data.fields, 'pageChecksUsed', 0));
          legacyPsiChecks = Math.max(0, readInt(data.fields, 'psiChecksUsed', 0));
          legacyAdvisorMsgs = Math.max(0, readInt(data.fields, 'advisorMessagesUsed', 0));
          legacyExists = true;
        }
      } catch (err) {
        if (!(err instanceof FirestoreRestError && err.statusCode === 403)) {
          throw err;
        }
      }
      return {
        dateKey,
        pageChecksUsed: Math.max(serverQuota.pageChecksUsed, legacyPageChecks),
        psiChecksUsed: Math.max(serverQuota.psiChecksUsed, legacyPsiChecks),
        advisorMessagesUsed: Math.max(serverQuota.advisorMessagesUsed, legacyAdvisorMsgs),
        exists: serverQuota.exists || legacyExists,
      };
    },

    async saveFeatureQuota(
      uid: string,
      dateKey: string,
      next: { pageChecksUsed: number; psiChecksUsed: number; advisorMessagesUsed: number },
      _docExists: boolean
    ): Promise<void> {
      // Server-authoritative write: Firestore client writes to users/{uid}/featureQuota are denied in firestore.rules.
      await serverQuotaStore.saveFeatureDailyQuota(uid, dateKey, next);
    },

    async listPageChecks(uid: string, projectId: string): Promise<SavedPageCheckDoc[]> {
      const docs = await runOwnerQuery(`projects/${encodeURIComponent(projectId)}`, 'pageChecks', uid);
      return docs
        .map((d) => ({
          id: docIdFromName(d.name),
          ownerUid: readString(d.fields, 'ownerUid'),
          projectId: readString(d.fields, 'projectId'),
          url: readString(d.fields, 'url'),
          host: readString(d.fields, 'host'),
          checkedAt: readTimestamp(d.fields, 'createdAt'),
          highCount: readInt(d.fields, 'highCount', 0),
          mediumCount: readInt(d.fields, 'mediumCount', 0),
          lowCount: readInt(d.fields, 'lowCount', 0),
          passedCount: readInt(d.fields, 'passedCount', 0),
          wordCount: readInt(d.fields, 'wordCount', 0),
          internalLinkCount: readInt(d.fields, 'internalLinkCount', 0),
          imageAltPercent: readNullableInt(d.fields, 'imageAltPercent'),
          hasRobotsTxt: readBool(d.fields, 'hasRobotsTxt'),
          hasSitemapXml: readBool(d.fields, 'hasSitemapXml'),
          jsonLdTypes: readStringArray(d.fields, 'jsonLdTypes'),
          bodyExcerpt: readString(d.fields, 'bodyExcerpt'),
          findings: (d.fields?.findings?.arrayValue?.values ?? [])
            .map(decodeFinding)
            .filter((f): f is PageCheckFinding => Boolean(f)),
          lighthouse: decodeLighthouse(d.fields),
        }))
        .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
        .slice(0, 10);
    },

    async savePageCheck(
      input: Omit<SavedPageCheckDoc, 'id' | 'checkedAt'>
    ): Promise<SavedPageCheckDoc> {
      const checkId = `pchk_${crypto.randomBytes(8).toString('hex')}`;
      const docName = `${docsRoot}/projects/${input.projectId}/pageChecks/${checkId}`;
      const checkedAt = new Date().toISOString();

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
                  url: { stringValue: input.url.slice(0, 2048) },
                  host: { stringValue: input.host.slice(0, 255) },
                  highCount: { integerValue: String(Math.max(0, Math.min(100, input.highCount))) },
                  mediumCount: { integerValue: String(Math.max(0, Math.min(100, input.mediumCount))) },
                  lowCount: { integerValue: String(Math.max(0, Math.min(100, input.lowCount))) },
                  passedCount: { integerValue: String(Math.max(0, Math.min(100, input.passedCount))) },
                  wordCount: { integerValue: String(Math.max(0, Math.min(500000, input.wordCount))) },
                  internalLinkCount: {
                    integerValue: String(Math.max(0, Math.min(50000, input.internalLinkCount))),
                  },
                  imageAltPercent:
                    input.imageAltPercent === null
                      ? { nullValue: null }
                      : {
                          integerValue: String(
                            Math.max(0, Math.min(100, Math.round(input.imageAltPercent)))
                          ),
                        },
                  hasRobotsTxt: { booleanValue: input.hasRobotsTxt },
                  hasSitemapXml: { booleanValue: input.hasSitemapXml },
                  jsonLdTypes: {
                    arrayValue: {
                      values: input.jsonLdTypes
                        .slice(0, 20)
                        .map((t) => ({ stringValue: t.slice(0, 60) })),
                    },
                  },
                  bodyExcerpt: { stringValue: input.bodyExcerpt.slice(0, 220) },
                  findings: {
                    arrayValue: {
                      values: input.findings.slice(0, 25).map(encodeFinding),
                    },
                  },
                  lighthouse: encodeLighthouse(input.lighthouse),
                },
              },
              updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
              currentDocument: { exists: false },
            },
          ],
        }),
      });

      return { ...input, id: checkId, checkedAt };
    },

    async listAdvisorTurns(uid: string, projectId: string): Promise<SavedAdvisorTurnDoc[]> {
      const docs = await runOwnerQuery(
        `projects/${encodeURIComponent(projectId)}`,
        'advisorTurns',
        uid
      );
      return docs
        .map((d) => ({
          id: docIdFromName(d.name),
          ownerUid: readString(d.fields, 'ownerUid'),
          projectId: readString(d.fields, 'projectId'),
          userMessage: readString(d.fields, 'userMessage'),
          assistantText: readString(d.fields, 'assistantText'),
          source: (readString(d.fields, 'source') === 'gemini' ? 'gemini' : 'fallback') as
            | 'gemini'
            | 'fallback',
          citedEvidenceIds: readStringArray(d.fields, 'citedEvidenceIds'),
          fallbackReason: readString(d.fields, 'fallbackReason'),
          createdAt: readTimestamp(d.fields, 'createdAt'),
        }))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async saveAdvisorTurn(
      input: Omit<SavedAdvisorTurnDoc, 'id' | 'createdAt'>
    ): Promise<SavedAdvisorTurnDoc> {
      const turnId = `adv_${crypto.randomBytes(8).toString('hex')}`;
      const docName = `${docsRoot}/projects/${input.projectId}/advisorTurns/${turnId}`;
      const createdAt = new Date().toISOString();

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
                  userMessage: { stringValue: input.userMessage.slice(0, 600) },
                  assistantText: { stringValue: input.assistantText.slice(0, 4000) },
                  source: { stringValue: input.source },
                  citedEvidenceIds: {
                    arrayValue: {
                      values: input.citedEvidenceIds
                        .slice(0, 20)
                        .map((id) => ({ stringValue: id.slice(0, 16) })),
                    },
                  },
                  fallbackReason: { stringValue: input.fallbackReason.slice(0, 300) },
                },
              },
              updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
              currentDocument: { exists: false },
            },
          ],
        }),
      });

      return { ...input, id: turnId, createdAt };
    },

    async deleteAdvisorTurn(projectId: string, turnId: string): Promise<void> {
      await requestJson(
        `${apiBase}/projects/${encodeURIComponent(projectId)}/advisorTurns/${encodeURIComponent(turnId)}`,
        { method: 'DELETE' }
      );
    },
  };
}
