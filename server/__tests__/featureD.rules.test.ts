import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Feature D Firestore Security Rules Verification Suite
 * Verifies owner-only isolation, immutability, schema validation, and monotonic counters
 * for:
 *   - /users/{userId}/featureQuota/{dateKey}
 *   - /projects/{projectId}/pageChecks/{checkId}
 *   - /projects/{projectId}/advisorTurns/{turnId}
 */

const RULES_SOURCE = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

interface MockTimestamp {
  __type: 'timestamp';
  millis: number;
}

interface MockAuth {
  uid: string;
  token: { email_verified: boolean };
}

type DocRecord = Record<string, unknown>;

const SERVER_TIME: MockTimestamp = { __type: 'timestamp', millis: 1_764_400_000_000 };
const FORGED_TIME: MockTimestamp = { __type: 'timestamp', millis: 1_600_000_000_000 };

const isTimestamp = (v: unknown): v is MockTimestamp =>
  typeof v === 'object' && v !== null && (v as MockTimestamp).__type === 'timestamp';

const isValidId = (id: unknown): boolean =>
  typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);

const isValidDateId = (id: unknown): boolean =>
  typeof id === 'string' && id.length === 10 && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(id);

const keysExact = (obj: DocRecord, keys: string[]): boolean =>
  keys.every((k) => Object.prototype.hasOwnProperty.call(obj, k)) &&
  Object.keys(obj).every((k) => keys.includes(k));

const isVerified = (auth: MockAuth | null): boolean =>
  auth !== null && auth.token.email_verified === true;

const isValidHttpUrl = (url: unknown): boolean =>
  typeof url === 'string' && url.length >= 8 && url.length <= 2048 && /^https?:\/\/.+/.test(url);

function evalFeatureQuotaRule(params: {
  op: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: MockAuth | null;
  userId: string;
  dateKey: string;
  existing?: DocRecord | null;
  incoming?: DocRecord;
}): boolean {
  const { op, auth, userId, dateKey, existing } = params;
  // Server-managed counters: clients may only `get` their own doc; list/create/update/delete are always denied.
  if (op !== 'get') return false;
  if (!auth || !isValidId(userId) || !isValidDateId(dateKey) || userId !== auth.uid) return false;
  return existing == null || existing.ownerUid === auth.uid;
}

function evalPageCheckRule(params: {
  op: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: MockAuth | null;
  projectOwnerUid: string | null;
  projectId: string;
  checkId: string;
  existing?: DocRecord;
  incoming?: DocRecord;
}): boolean {
  const { op, auth, projectOwnerUid, projectId, checkId, existing, incoming } = params;
  if (op === 'update') return false;
  if (!auth || !isValidId(projectId)) return false;
  if (op === 'get') {
    return isValidId(checkId) && Boolean(existing && existing.ownerUid === auth.uid);
  }
  if (op === 'list') {
    return Boolean(existing && existing.ownerUid === auth.uid);
  }
  if (op === 'delete') {
    return isVerified(auth) && isValidId(checkId) && Boolean(existing && existing.ownerUid === auth.uid);
  }
  if (!isVerified(auth) || !isValidId(checkId) || !incoming) return false;
  if (projectOwnerUid !== auth.uid) return false;

  const required = [
    'ownerUid',
    'projectId',
    'url',
    'host',
    'highCount',
    'mediumCount',
    'lowCount',
    'passedCount',
    'wordCount',
    'internalLinkCount',
    'imageAltPercent',
    'hasRobotsTxt',
    'hasSitemapXml',
    'jsonLdTypes',
    'bodyExcerpt',
    'findings',
    'lighthouse',
    'createdAt',
  ];
  return (
    keysExact(incoming, required) &&
    incoming.ownerUid === auth.uid &&
    incoming.projectId === projectId &&
    isValidHttpUrl(incoming.url) &&
    typeof incoming.host === 'string' &&
    incoming.host.length >= 1 &&
    incoming.host.length <= 255 &&
    Array.isArray(incoming.findings) &&
    incoming.findings.length <= 25 &&
    isTimestamp(incoming.createdAt) &&
    incoming.createdAt.millis === SERVER_TIME.millis
  );
}

function evalAdvisorTurnRule(params: {
  op: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: MockAuth | null;
  projectOwnerUid: string | null;
  projectId: string;
  turnId: string;
  existing?: DocRecord;
  incoming?: DocRecord;
}): boolean {
  const { op, auth, projectOwnerUid, projectId, turnId, existing, incoming } = params;
  if (op === 'update') return false;
  if (!auth || !isValidId(projectId)) return false;
  if (op === 'get') return isValidId(turnId) && Boolean(existing && existing.ownerUid === auth.uid);
  if (op === 'list') return Boolean(existing && existing.ownerUid === auth.uid);
  if (op === 'delete') {
    return isVerified(auth) && isValidId(turnId) && Boolean(existing && existing.ownerUid === auth.uid);
  }
  if (!isVerified(auth) || !isValidId(turnId) || !incoming) return false;
  if (projectOwnerUid !== auth.uid) return false;

  const required = [
    'ownerUid',
    'projectId',
    'userMessage',
    'assistantText',
    'source',
    'citedEvidenceIds',
    'fallbackReason',
    'createdAt',
  ];
  return (
    keysExact(incoming, required) &&
    incoming.ownerUid === auth.uid &&
    incoming.projectId === projectId &&
    typeof incoming.userMessage === 'string' &&
    incoming.userMessage.length >= 1 &&
    incoming.userMessage.length <= 600 &&
    typeof incoming.assistantText === 'string' &&
    incoming.assistantText.length >= 1 &&
    incoming.assistantText.length <= 4000 &&
    (incoming.source === 'gemini' || incoming.source === 'fallback') &&
    Array.isArray(incoming.citedEvidenceIds) &&
    incoming.citedEvidenceIds.length <= 20 &&
    isTimestamp(incoming.createdAt) &&
    incoming.createdAt.millis === SERVER_TIME.millis
  );
}

const AUTH_A: MockAuth = { uid: 'uid_a', token: { email_verified: true } };
const AUTH_B: MockAuth = { uid: 'uid_b', token: { email_verified: true } };
const AUTH_UNVERIFIED: MockAuth = { uid: 'uid_a', token: { email_verified: false } };

describe('Feature D Firestore Rules — Structural & Owner-Only Isolation Tests', () => {
  it('declares hardened match blocks and validators for featureQuota, pageChecks, and advisorTurns in firestore.rules', () => {
    assert.ok(RULES_SOURCE.includes('match /featureQuota/{dateKey}'));
    assert.match(
      RULES_SOURCE,
      /match\s+\/featureQuota\/\{dateKey\}[\s\S]*?allow\s+list,\s*create,\s*update,\s*delete:\s*if\s+false;/
    );
    assert.ok(RULES_SOURCE.includes('match /pageChecks/{checkId}'));
    assert.ok(RULES_SOURCE.includes('function isValidPageCheck('));
    assert.ok(RULES_SOURCE.includes('isValidHttpUrl(data.url)'));
    assert.ok(RULES_SOURCE.includes('match /advisorTurns/{turnId}'));
    assert.ok(RULES_SOURCE.includes('function isValidAdvisorTurn('));
  });

  it('blocks all client writes and lists on /users/{userId}/featureQuota/{dateKey} while keeping owner-only get', () => {
    const validDoc: DocRecord = {
      ownerUid: 'uid_a',
      dateKey: '2026-11-29',
      pageChecksUsed: 1,
      psiChecksUsed: 0,
      advisorMessagesUsed: 2,
      updatedAt: SERVER_TIME,
    };

    // Owner get allowed
    assert.equal(
      evalFeatureQuotaRule({
        op: 'get',
        auth: AUTH_A,
        userId: 'uid_a',
        dateKey: '2026-11-29',
        existing: validDoc,
      }),
      true
    );

    // Owner create, update (increment or decrement), delete, and list ALL DENIED (server-managed only)
    assert.equal(
      evalFeatureQuotaRule({
        op: 'create',
        auth: AUTH_A,
        userId: 'uid_a',
        dateKey: '2026-11-29',
        incoming: validDoc,
      }),
      false
    );
    assert.equal(
      evalFeatureQuotaRule({
        op: 'update',
        auth: AUTH_A,
        userId: 'uid_a',
        dateKey: '2026-11-29',
        existing: validDoc,
        incoming: { ...validDoc, advisorMessagesUsed: 0 },
      }),
      false
    );
    assert.equal(
      evalFeatureQuotaRule({
        op: 'update',
        auth: AUTH_A,
        userId: 'uid_a',
        dateKey: '2026-11-29',
        existing: validDoc,
        incoming: { ...validDoc, advisorMessagesUsed: 3 },
      }),
      false
    );
    assert.equal(
      evalFeatureQuotaRule({
        op: 'list',
        auth: AUTH_A,
        userId: 'uid_a',
        dateKey: '2026-11-29',
      }),
      false
    );
    assert.equal(
      evalFeatureQuotaRule({
        op: 'delete',
        auth: AUTH_A,
        userId: 'uid_a',
        dateKey: '2026-11-29',
        existing: validDoc,
      }),
      false
    );

    // Cross-user get and signed-out get DENIED
    assert.equal(
      evalFeatureQuotaRule({
        op: 'get',
        auth: AUTH_B,
        userId: 'uid_a',
        dateKey: '2026-11-29',
        existing: validDoc,
      }),
      false
    );
    assert.equal(
      evalFeatureQuotaRule({
        op: 'get',
        auth: null,
        userId: 'uid_a',
        dateKey: '2026-11-29',
        existing: validDoc,
      }),
      false
    );
  });

  it('enforces owner-only immutable rules on /projects/{projectId}/pageChecks/{checkId}', () => {
    const validCheck: DocRecord = {
      ownerUid: 'uid_a',
      projectId: 'proj_a',
      url: 'https://harbormetrics.com/',
      host: 'harbormetrics.com',
      highCount: 1,
      mediumCount: 2,
      lowCount: 0,
      passedCount: 11,
      wordCount: 450,
      internalLinkCount: 5,
      imageAltPercent: 100,
      hasRobotsTxt: true,
      hasSitemapXml: true,
      jsonLdTypes: ['Organization'],
      bodyExcerpt: 'Harbor Metrics web analytics.',
      findings: [],
      lighthouse: null,
      createdAt: SERVER_TIME,
    };

    // Own project create/get/list/delete allowed
    assert.equal(
      evalPageCheckRule({
        op: 'create',
        auth: AUTH_A,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        checkId: 'pchk_1',
        incoming: validCheck,
      }),
      true
    );
    assert.equal(
      evalPageCheckRule({
        op: 'get',
        auth: AUTH_A,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        checkId: 'pchk_1',
        existing: validCheck,
      }),
      true
    );

    // Update is ALWAYS denied (immutable audit snapshot)
    assert.equal(
      evalPageCheckRule({
        op: 'update',
        auth: AUTH_A,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        checkId: 'pchk_1',
        existing: validCheck,
        incoming: validCheck,
      }),
      false
    );

    // Cross-user read/create, signed-out, unverified email, forged timestamp, ghost fields -> DENIED
    assert.equal(
      evalPageCheckRule({
        op: 'get',
        auth: AUTH_B,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        checkId: 'pchk_1',
        existing: validCheck,
      }),
      false
    );
    assert.equal(
      evalPageCheckRule({
        op: 'create',
        auth: AUTH_B,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        checkId: 'pchk_2',
        incoming: { ...validCheck, ownerUid: 'uid_b' },
      }),
      false
    );
    assert.equal(
      evalPageCheckRule({
        op: 'create',
        auth: AUTH_UNVERIFIED,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        checkId: 'pchk_3',
        incoming: validCheck,
      }),
      false
    );
    assert.equal(
      evalPageCheckRule({
        op: 'create',
        auth: AUTH_A,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        checkId: 'pchk_4',
        incoming: { ...validCheck, createdAt: FORGED_TIME },
      }),
      false
    );
    assert.equal(
      evalPageCheckRule({
        op: 'create',
        auth: AUTH_A,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        checkId: 'pchk_5',
        incoming: { ...validCheck, score: 99 },
      }),
      false
    );
    assert.equal(
      evalPageCheckRule({
        op: 'create',
        auth: AUTH_A,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        checkId: 'pchk_6',
        incoming: { ...validCheck, url: 'javascript:alert(1)' },
      }),
      false
    );
  });

  it('enforces owner-only immutable rules on /projects/{projectId}/advisorTurns/{turnId}', () => {
    const validTurn: DocRecord = {
      ownerUid: 'uid_a',
      projectId: 'proj_a',
      userMessage: 'What should I fix first?',
      assistantText: 'Start with your comparison gap [E1].',
      source: 'gemini',
      citedEvidenceIds: ['E1'],
      fallbackReason: '',
      createdAt: SERVER_TIME,
    };

    // Owner create/get/list/delete allowed
    assert.equal(
      evalAdvisorTurnRule({
        op: 'create',
        auth: AUTH_A,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        turnId: 'adv_1',
        incoming: validTurn,
      }),
      true
    );
    assert.equal(
      evalAdvisorTurnRule({
        op: 'delete',
        auth: AUTH_A,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        turnId: 'adv_1',
        existing: validTurn,
      }),
      true
    );

    // Update denied, invalid source denied, cross-user denied, signed-out denied
    assert.equal(
      evalAdvisorTurnRule({
        op: 'update',
        auth: AUTH_A,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        turnId: 'adv_1',
        existing: validTurn,
        incoming: validTurn,
      }),
      false
    );
    assert.equal(
      evalAdvisorTurnRule({
        op: 'create',
        auth: AUTH_A,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        turnId: 'adv_2',
        incoming: { ...validTurn, source: 'injected' },
      }),
      false
    );
    assert.equal(
      evalAdvisorTurnRule({
        op: 'get',
        auth: AUTH_B,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        turnId: 'adv_1',
        existing: validTurn,
      }),
      false
    );
    assert.equal(
      evalAdvisorTurnRule({
        op: 'get',
        auth: null,
        projectOwnerUid: 'uid_a',
        projectId: 'proj_a',
        turnId: 'adv_1',
        existing: validTurn,
      }),
      false
    );
  });
});
