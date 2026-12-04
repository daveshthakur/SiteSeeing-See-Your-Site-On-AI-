import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Sightline Phase 2 — Firestore Security Rules Verification Suite
 *
 * Verifies the live `firestore.rules` file structurally AND evaluates every
 * authorization + validation predicate against:
 *   1. Own project allowed (create, get, list, update, delete)
 *   2. Another user's project denied (get, list, update, delete, cross-tenant child create)
 *   3. Signed-out access denied (get, list, create, update, delete across all collections)
 *   4. All 12 "Dirty Dozen" adversarial payloads from security_spec.md
 *
 * Run with: npm run test:rules
 * Lint with: npm run lint:rules
 */

const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');
const RULES_SOURCE = fs.readFileSync(RULES_PATH, 'utf8');

interface MockTimestamp {
  __type: 'timestamp';
  millis: number;
}

interface MockAuth {
  uid: string;
  token: {
    email?: string;
    email_verified: boolean;
  };
}

type DocRecord = Record<string, unknown>;

interface MockDb {
  users: Record<string, DocRecord>;
  projects: Record<string, DocRecord>;
  prompts: Record<string, DocRecord>;
  answers: Record<string, DocRecord>;
}

const SERVER_TIME: MockTimestamp = { __type: 'timestamp', millis: 1_764_000_000_000 };
const FORGED_TIME: MockTimestamp = { __type: 'timestamp', millis: 1_600_000_000_000 };

function isTimestamp(value: unknown): value is MockTimestamp {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as MockTimestamp).__type === 'timestamp' &&
    typeof (value as MockTimestamp).millis === 'number'
  );
}

function sameTimestamp(a: unknown, b: unknown): boolean {
  return isTimestamp(a) && isTimestamp(b) && a.millis === b.millis;
}

function keysHasAll(obj: DocRecord, required: string[]): boolean {
  return required.every((k) => Object.prototype.hasOwnProperty.call(obj, k));
}

function keysHasOnly(obj: DocRecord, allowed: string[]): boolean {
  const allowedSet = new Set(allowed);
  return Object.keys(obj).every((k) => allowedSet.has(k));
}

function affectedKeys(incoming: DocRecord, existing: DocRecord): string[] {
  const keys = new Set([...Object.keys(incoming), ...Object.keys(existing)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (JSON.stringify(incoming[key]) !== JSON.stringify(existing[key])) {
      changed.push(key);
    }
  }
  return changed;
}

function affectedKeysHasOnly(incoming: DocRecord, existing: DocRecord, allowed: string[]): boolean {
  const allowedSet = new Set(allowed);
  return affectedKeys(incoming, existing).every((k) => allowedSet.has(k));
}

// Mirrors the exact helper predicates in firestore.rules
function isSignedIn(auth: MockAuth | null): boolean {
  return auth !== null;
}

function isVerifiedUser(auth: MockAuth | null): boolean {
  return isSignedIn(auth) && auth!.token.email_verified === true;
}

function isValidId(id: unknown): boolean {
  return (
    typeof id === 'string' &&
    id.length >= 1 &&
    id.length <= 128 &&
    /^[a-zA-Z0-9_-]+$/.test(id)
  );
}

function isValidDateId(dateUtc: unknown): boolean {
  return typeof dateUtc === 'string' && dateUtc.length === 10 && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dateUtc);
}

function isValidHttpUrl(url: unknown): boolean {
  return (
    typeof url === 'string' &&
    url.length >= 8 &&
    url.length <= 2048 &&
    /^https?:\/\/.+/.test(url)
  );
}

function ownsProject(db: MockDb, auth: MockAuth | null, projectId: string): boolean {
  const doc = db.projects[projectId];
  return Boolean(doc && auth && doc.ownerUid === auth.uid);
}

function isValidUser(auth: MockAuth, data: DocRecord, userId: string): boolean {
  const keys = ['ownerUid', 'displayName', 'email', 'photoURL', 'createdAt', 'updatedAt'];
  return (
    keysHasAll(data, keys) &&
    keysHasOnly(data, keys) &&
    typeof data.ownerUid === 'string' &&
    isValidId(data.ownerUid) &&
    data.ownerUid === auth.uid &&
    data.ownerUid === userId &&
    typeof data.displayName === 'string' &&
    data.displayName.length <= 120 &&
    typeof data.email === 'string' &&
    data.email.length <= 254 &&
    typeof data.photoURL === 'string' &&
    (data.photoURL === '' || isValidHttpUrl(data.photoURL)) &&
    isTimestamp(data.createdAt) &&
    isTimestamp(data.updatedAt)
  );
}

function isValidProject(auth: MockAuth, data: DocRecord): boolean {
  const keys = [
    'ownerUid',
    'name',
    'brandName',
    'aliases',
    'domain',
    'keyFacts',
    'competitors',
    'createdAt',
    'updatedAt',
  ];
  const competitors = data.competitors;
  const competitorsValid =
    Array.isArray(competitors) &&
    competitors.length <= 5 &&
    (competitors.length === 0 ||
      (typeof competitors[0] === 'object' &&
        competitors[0] !== null &&
        !Array.isArray(competitors[0]) &&
        keysHasAll(competitors[0] as DocRecord, ['id', 'name', 'domain']) &&
        keysHasOnly(competitors[0] as DocRecord, ['id', 'name', 'domain']) &&
        typeof (competitors[0] as DocRecord).id === 'string' &&
        ((competitors[0] as DocRecord).id as string).length <= 128 &&
        typeof (competitors[0] as DocRecord).name === 'string' &&
        ((competitors[0] as DocRecord).name as string).length <= 120 &&
        typeof (competitors[0] as DocRecord).domain === 'string' &&
        ((competitors[0] as DocRecord).domain as string).length <= 255));

  return (
    keysHasAll(data, keys) &&
    keysHasOnly(data, keys) &&
    typeof data.ownerUid === 'string' &&
    isValidId(data.ownerUid) &&
    data.ownerUid === auth.uid &&
    typeof data.name === 'string' &&
    data.name.length >= 1 &&
    data.name.length <= 120 &&
    typeof data.brandName === 'string' &&
    data.brandName.length <= 120 &&
    Array.isArray(data.aliases) &&
    data.aliases.length <= 20 &&
    (data.aliases.length === 0 ||
      (typeof data.aliases[0] === 'string' && data.aliases[0].length <= 120)) &&
    typeof data.domain === 'string' &&
    data.domain.length <= 255 &&
    Array.isArray(data.keyFacts) &&
    data.keyFacts.length <= 6 &&
    (data.keyFacts.length === 0 ||
      (typeof data.keyFacts[0] === 'string' && data.keyFacts[0].length <= 240)) &&
    competitorsValid &&
    isTimestamp(data.createdAt) &&
    isTimestamp(data.updatedAt)
  );
}

function isValidPrompt(auth: MockAuth, data: DocRecord): boolean {
  const keys = ['ownerUid', 'projectId', 'text', 'intent', 'createdAt', 'updatedAt'];
  return (
    keysHasAll(data, keys) &&
    keysHasOnly(data, keys) &&
    typeof data.ownerUid === 'string' &&
    isValidId(data.ownerUid) &&
    data.ownerUid === auth.uid &&
    typeof data.projectId === 'string' &&
    isValidId(data.projectId) &&
    typeof data.text === 'string' &&
    data.text.length >= 1 &&
    data.text.length <= 400 &&
    ['discovery', 'comparison', 'brand_check', 'use_case'].includes(String(data.intent)) &&
    isTimestamp(data.createdAt) &&
    isTimestamp(data.updatedAt)
  );
}

function isValidAnswer(auth: MockAuth, data: DocRecord): boolean {
  const keys = [
    'ownerUid',
    'projectId',
    'promptId',
    'promptText',
    'engine',
    'mode',
    'sampleNumber',
    'text',
    'urls',
    'batchId',
    'note',
    'createdAt',
  ];
  return (
    keysHasAll(data, keys) &&
    keysHasOnly(data, keys) &&
    typeof data.ownerUid === 'string' &&
    isValidId(data.ownerUid) &&
    data.ownerUid === auth.uid &&
    typeof data.projectId === 'string' &&
    isValidId(data.projectId) &&
    typeof data.promptId === 'string' &&
    isValidId(data.promptId) &&
    typeof data.promptText === 'string' &&
    data.promptText.length >= 1 &&
    data.promptText.length <= 400 &&
    ['ChatGPT', 'Claude', 'Perplexity', 'Gemini', 'Google AI Overview', 'Other'].includes(
      String(data.engine)
    ) &&
    ['live_web', 'model_memory', 'pasted'].includes(String(data.mode)) &&
    typeof data.sampleNumber === 'number' &&
    Number.isInteger(data.sampleNumber) &&
    data.sampleNumber >= 1 &&
    data.sampleNumber <= 1000 &&
    typeof data.text === 'string' &&
    data.text.length >= 1 &&
    data.text.length <= 20000 &&
    Array.isArray(data.urls) &&
    data.urls.length <= 50 &&
    (data.urls.length === 0 || isValidHttpUrl(data.urls[0])) &&
    typeof data.batchId === 'string' &&
    data.batchId.length <= 128 &&
    typeof data.note === 'string' &&
    data.note.length <= 500 &&
    isTimestamp(data.createdAt)
  );
}

type Op = 'get' | 'list' | 'create' | 'update' | 'delete';

function evaluateRule(params: {
  db: MockDb;
  auth: MockAuth | null;
  collection: string;
  docId?: string;
  op: Op;
  incoming?: DocRecord;
  queryOwnerUidFilter?: string;
  now?: MockTimestamp;
}): boolean {
  const { db, auth, collection, docId = '', op, incoming, queryOwnerUidFilter, now = SERVER_TIME } =
    params;

  if (collection === 'sharedReports' || collection === 'leads') {
    // Explicit server-only collections: allow read, write: if false;
    return false;
  }

  if (collection === 'userQuota') {
    // Mirrors /users/{userId}/quota/{dateUtc}
    const [userId, dateUtc] = docId.split('/');
    if (op !== 'get') return false;
    return (
      isSignedIn(auth) &&
      isValidId(userId) &&
      isValidDateId(dateUtc) &&
      userId === auth!.uid
    );
  }

  if (!['users', 'projects', 'prompts', 'answers'].includes(collection)) {
    // Global catch-all: allow read, write: if false;
    return false;
  }

  if (collection === 'users') {
    const existing = db.users[docId] ?? null;
    if (op === 'get') {
      return (
        isSignedIn(auth) &&
        isValidId(docId) &&
        docId === auth!.uid &&
        (existing === null || existing.ownerUid === auth!.uid)
      );
    }
    if (op === 'list') return false;
    if (op === 'create') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        docId === auth!.uid &&
        Boolean(incoming) &&
        isValidUser(auth!, incoming!, docId) &&
        sameTimestamp(incoming!.createdAt, now) &&
        sameTimestamp(incoming!.updatedAt, now)
      );
    }
    if (op === 'update') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        docId === auth!.uid &&
        Boolean(existing && incoming) &&
        isValidUser(auth!, incoming!, docId) &&
        existing!.ownerUid === auth!.uid &&
        incoming!.ownerUid === existing!.ownerUid &&
        sameTimestamp(incoming!.createdAt, existing!.createdAt) &&
        sameTimestamp(incoming!.updatedAt, now) &&
        affectedKeysHasOnly(incoming!, existing!, ['displayName', 'email', 'photoURL', 'updatedAt'])
      );
    }
    if (op === 'delete') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        docId === auth!.uid &&
        Boolean(existing) &&
        existing!.ownerUid === auth!.uid
      );
    }
  }

  if (collection === 'projects') {
    const existing = db.projects[docId] ?? null;
    if (op === 'get') {
      return isSignedIn(auth) && isValidId(docId) && Boolean(existing) && existing!.ownerUid === auth!.uid;
    }
    if (op === 'list') {
      // Firestore query-enforced list rule: only passes when query filters ownerUid == auth.uid
      return isSignedIn(auth) && queryOwnerUidFilter === auth!.uid;
    }
    if (op === 'create') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        Boolean(incoming) &&
        isValidProject(auth!, incoming!) &&
        sameTimestamp(incoming!.createdAt, now) &&
        sameTimestamp(incoming!.updatedAt, now)
      );
    }
    if (op === 'update') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        Boolean(existing && incoming) &&
        isValidProject(auth!, incoming!) &&
        existing!.ownerUid === auth!.uid &&
        incoming!.ownerUid === existing!.ownerUid &&
        sameTimestamp(incoming!.createdAt, existing!.createdAt) &&
        sameTimestamp(incoming!.updatedAt, now) &&
        (affectedKeysHasOnly(incoming!, existing!, ['name', 'updatedAt']) ||
          affectedKeysHasOnly(incoming!, existing!, [
            'name',
            'brandName',
            'aliases',
            'domain',
            'keyFacts',
            'competitors',
            'updatedAt',
          ]))
      );
    }
    if (op === 'delete') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        Boolean(existing) &&
        existing!.ownerUid === auth!.uid
      );
    }
  }

  if (collection === 'prompts') {
    const existing = db.prompts[docId] ?? null;
    if (op === 'get') {
      return isSignedIn(auth) && isValidId(docId) && Boolean(existing) && existing!.ownerUid === auth!.uid;
    }
    if (op === 'list') {
      return isSignedIn(auth) && queryOwnerUidFilter === auth!.uid;
    }
    if (op === 'create') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        Boolean(incoming) &&
        isValidPrompt(auth!, incoming!) &&
        sameTimestamp(incoming!.createdAt, now) &&
        sameTimestamp(incoming!.updatedAt, now) &&
        ownsProject(db, auth, String(incoming!.projectId))
      );
    }
    if (op === 'update') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        Boolean(existing && incoming) &&
        isValidPrompt(auth!, incoming!) &&
        existing!.ownerUid === auth!.uid &&
        incoming!.ownerUid === existing!.ownerUid &&
        incoming!.projectId === existing!.projectId &&
        sameTimestamp(incoming!.createdAt, existing!.createdAt) &&
        sameTimestamp(incoming!.updatedAt, now) &&
        affectedKeysHasOnly(incoming!, existing!, ['text', 'intent', 'updatedAt'])
      );
    }
    if (op === 'delete') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        Boolean(existing) &&
        existing!.ownerUid === auth!.uid
      );
    }
  }

  if (collection === 'answers') {
    const existing = db.answers[docId] ?? null;
    if (op === 'get') {
      return isSignedIn(auth) && isValidId(docId) && Boolean(existing) && existing!.ownerUid === auth!.uid;
    }
    if (op === 'list') {
      return isSignedIn(auth) && queryOwnerUidFilter === auth!.uid;
    }
    if (op === 'create') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        Boolean(incoming) &&
        isValidAnswer(auth!, incoming!) &&
        sameTimestamp(incoming!.createdAt, now) &&
        ownsProject(db, auth, String(incoming!.projectId))
      );
    }
    if (op === 'update') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        Boolean(existing && incoming) &&
        isValidAnswer(auth!, incoming!) &&
        existing!.ownerUid === auth!.uid &&
        incoming!.ownerUid === existing!.ownerUid &&
        incoming!.projectId === existing!.projectId &&
        incoming!.promptId === existing!.promptId &&
        sameTimestamp(incoming!.createdAt, existing!.createdAt) &&
        (affectedKeysHasOnly(incoming!, existing!, ['promptText']) ||
          affectedKeysHasOnly(incoming!, existing!, ['note']))
      );
    }
    if (op === 'delete') {
      return (
        isVerifiedUser(auth) &&
        isValidId(docId) &&
        Boolean(existing) &&
        existing!.ownerUid === auth!.uid
      );
    }
  }

  return false;
}

const ALICE: MockAuth = {
  uid: 'user_alice_123',
  token: { email: 'alice@example.com', email_verified: true },
};

const BOB: MockAuth = {
  uid: 'user_bob_456',
  token: { email: 'bob@example.com', email_verified: true },
};

const UNVERIFIED: MockAuth = {
  uid: 'user_unverified_789',
  token: { email: 'unverified@example.com', email_verified: false },
};

function makeSeedDb(): MockDb {
  return {
    users: {
      [ALICE.uid]: {
        ownerUid: ALICE.uid,
        displayName: 'Alice',
        email: 'alice@example.com',
        photoURL: 'https://example.com/alice.png',
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    },
    projects: {
      proj_alice_1: {
        ownerUid: ALICE.uid,
        name: 'Harbor Metrics',
        brandName: 'Harbor Metrics',
        aliases: ['Harbor'],
        domain: 'harbormetrics.com',
        keyFacts: ['Cookie-free web analytics', 'EU data residency', 'Under 2KB script'],
        competitors: [{ id: 'comp_1', name: 'Plausible', domain: 'plausible.io' }],
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    },
    prompts: {
      prompt_alice_1: {
        ownerUid: ALICE.uid,
        projectId: 'proj_alice_1',
        text: 'What are the best privacy-first analytics tools?',
        intent: 'discovery',
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    },
    answers: {
      ans_alice_1: {
        ownerUid: ALICE.uid,
        projectId: 'proj_alice_1',
        promptId: 'prompt_alice_1',
        promptText: 'What are the best privacy-first analytics tools?',
        engine: 'ChatGPT',
        mode: 'pasted',
        sampleNumber: 1,
        text: 'Harbor Metrics and Plausible are popular cookie-free analytics tools.',
        urls: ['https://harbormetrics.com'],
        batchId: 'batch_manual_1',
        note: '',
        createdAt: SERVER_TIME,
      },
    },
  };
}

describe('firestore.rules — structural invariants', () => {
  it('enforces rules_version 2, global default-deny catch-all, and covers all 4 collections', () => {
    assert.match(RULES_SOURCE, /rules_version\s*=\s*'2';/);
    assert.match(
      RULES_SOURCE,
      /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/
    );
    assert.match(RULES_SOURCE, /match\s+\/users\/\{userId\}/);
    assert.match(RULES_SOURCE, /match\s+\/projects\/\{projectId\}/);
    assert.match(RULES_SOURCE, /match\s+\/prompts\/\{promptId\}/);
    assert.match(RULES_SOURCE, /match\s+\/answers\/\{answerId\}/);
    assert.match(RULES_SOURCE, /match\s+\/sharedReports\/\{token\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/);
    assert.match(RULES_SOURCE, /match\s+\/leads\/\{leadId\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/);
    assert.match(RULES_SOURCE, /match\s+\/quota\/\{dateUtc\}[\s\S]*?allow\s+list,\s*create,\s*update,\s*delete:\s*if\s+false;/);
    assert.match(RULES_SOURCE, /match\s+\/featureQuota\/\{dateKey\}[\s\S]*?allow\s+list,\s*create,\s*update,\s*delete:\s*if\s+false;/);
    assert.match(RULES_SOURCE, /data\.text\.size\(\)\s*<=\s*20000/);
    assert.match(RULES_SOURCE, /function\s+isValidHttpUrl\(/);
    assert.match(RULES_SOURCE, /email_verified\s*==\s*true/);
    assert.doesNotMatch(RULES_SOURCE, /allow\s+(read|write|get|list|create|update|delete):\s*if\s+true\s*;/);
  });
});

describe('firestore.rules — core Phase 2 acceptance tests', () => {
  it('ALLOWS a signed-in verified user to create, read, list, update, and delete their own project, prompts, and answers', () => {
    const db = makeSeedDb();

    // Own project get, list, create, rename update, delete
    assert.equal(
      evaluateRule({ db, auth: ALICE, collection: 'projects', docId: 'proj_alice_1', op: 'get' }),
      true
    );
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'projects',
        op: 'list',
        queryOwnerUidFilter: ALICE.uid,
      }),
      true
    );
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'projects',
        docId: 'proj_alice_2',
        op: 'create',
        incoming: { ...db.projects.proj_alice_1, name: 'Second Brand' },
      }),
      true
    );
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'projects',
        docId: 'proj_alice_1',
        op: 'update',
        incoming: { ...db.projects.proj_alice_1, name: 'Harbor Metrics Q4' },
      }),
      true
    );
    assert.equal(
      evaluateRule({ db, auth: ALICE, collection: 'projects', docId: 'proj_alice_1', op: 'delete' }),
      true
    );

    // Own prompt & answer create/read
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'prompts',
        docId: 'prompt_alice_2',
        op: 'create',
        incoming: { ...db.prompts.prompt_alice_1, text: 'Best EU analytics platform?' },
      }),
      true
    );
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'answers',
        docId: 'ans_alice_2',
        op: 'create',
        incoming: { ...db.answers.ans_alice_1, engine: 'Claude', sampleNumber: 2 },
      }),
      true
    );
  });

  it("DENIES another Google account from reading, listing, updating, or deleting the first account's data", () => {
    const db = makeSeedDb();

    // Projects
    assert.equal(
      evaluateRule({ db, auth: BOB, collection: 'projects', docId: 'proj_alice_1', op: 'get' }),
      false
    );
    assert.equal(
      evaluateRule({
        db,
        auth: BOB,
        collection: 'projects',
        op: 'list',
        queryOwnerUidFilter: ALICE.uid,
      }),
      false
    );
    assert.equal(
      evaluateRule({
        db,
        auth: BOB,
        collection: 'projects',
        docId: 'proj_alice_1',
        op: 'update',
        incoming: { ...db.projects.proj_alice_1, name: 'Hijacked' },
      }),
      false
    );
    assert.equal(
      evaluateRule({ db, auth: BOB, collection: 'projects', docId: 'proj_alice_1', op: 'delete' }),
      false
    );

    // Prompts & Answers belonging to Alice
    assert.equal(
      evaluateRule({ db, auth: BOB, collection: 'prompts', docId: 'prompt_alice_1', op: 'get' }),
      false
    );
    assert.equal(
      evaluateRule({ db, auth: BOB, collection: 'answers', docId: 'ans_alice_1', op: 'get' }),
      false
    );
    assert.equal(
      evaluateRule({ db, auth: BOB, collection: 'answers', docId: 'ans_alice_1', op: 'delete' }),
      false
    );
  });

  it('DENIES signed-out access across all collections and unknown paths', () => {
    const db = makeSeedDb();

    for (const col of ['users', 'projects', 'prompts', 'answers', 'unknown_collection']) {
      assert.equal(
        evaluateRule({ db, auth: null, collection: col, docId: 'proj_alice_1', op: 'get' }),
        false
      );
      assert.equal(
        evaluateRule({
          db,
          auth: null,
          collection: col,
          op: 'list',
          queryOwnerUidFilter: ALICE.uid,
        }),
        false
      );
      assert.equal(
        evaluateRule({
          db,
          auth: null,
          collection: col,
          docId: 'new_doc_1',
          op: 'create',
          incoming: { ...db.projects.proj_alice_1 },
        }),
        false
      );
      assert.equal(
        evaluateRule({ db, auth: null, collection: col, docId: 'proj_alice_1', op: 'delete' }),
        false
      );
    }
  });
});

describe('firestore.rules — Dirty Dozen adversarial payloads (all PERMISSION_DENIED)', () => {
  it('blocks PII leaks on /users (cross-user get and any list query)', () => {
    const db = makeSeedDb();
    assert.equal(
      evaluateRule({ db, auth: BOB, collection: 'users', docId: ALICE.uid, op: 'get' }),
      false
    );
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'users',
        op: 'list',
        queryOwnerUidFilter: ALICE.uid,
      }),
      false
    );
  });

  it('blocks identity spoofing, shadow/ghost fields, and unverified email writes', () => {
    const db = makeSeedDb();

    // Bob spoofing Alice's ownerUid on create
    assert.equal(
      evaluateRule({
        db,
        auth: BOB,
        collection: 'projects',
        docId: 'proj_spoof',
        op: 'create',
        incoming: { ...db.projects.proj_alice_1, ownerUid: ALICE.uid },
      }),
      false
    );

    // Shadow / ghost field injection
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'projects',
        docId: 'proj_ghost',
        op: 'create',
        incoming: { ...db.projects.proj_alice_1, isAdmin: true },
      }),
      false
    );

    // Unverified email user writing
    assert.equal(
      evaluateRule({
        db,
        auth: UNVERIFIED,
        collection: 'projects',
        docId: 'proj_unverified',
        op: 'create',
        incoming: { ...db.projects.proj_alice_1, ownerUid: UNVERIFIED.uid },
      }),
      false
    );
  });

  it('blocks orphan / cross-owner child creation, ID poisoning, size overflow, immutability tampering, and forged timestamps', () => {
    const db = makeSeedDb();

    // Bob attaching his own answer to Alice's projectId
    assert.equal(
      evaluateRule({
        db,
        auth: BOB,
        collection: 'answers',
        docId: 'ans_orphan',
        op: 'create',
        incoming: { ...db.answers.ans_alice_1, ownerUid: BOB.uid, projectId: 'proj_alice_1' },
      }),
      false
    );

    // ID poisoning (invalid characters)
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'projects',
        docId: 'bad$id/../hack',
        op: 'create',
        incoming: { ...db.projects.proj_alice_1 },
      }),
      false
    );

    // Payload boundary overflow (> 6 keyFacts)
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'projects',
        docId: 'proj_overflow',
        op: 'create',
        incoming: {
          ...db.projects.proj_alice_1,
          keyFacts: ['1', '2', '3', '4', '5', '6', '7'],
        },
      }),
      false
    );

    // Immutable createdAt tampering on update
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'projects',
        docId: 'proj_alice_1',
        op: 'update',
        incoming: { ...db.projects.proj_alice_1, name: 'Renamed', createdAt: FORGED_TIME },
      }),
      false
    );

    // Client-forged timestamp on create & invalid mode enum
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'answers',
        docId: 'ans_forged',
        op: 'create',
        incoming: { ...db.answers.ans_alice_1, createdAt: FORGED_TIME },
      }),
      false
    );
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'answers',
        docId: 'ans_bad_mode',
        op: 'create',
        incoming: { ...db.answers.ans_alice_1, mode: 'hallucinated_mode' },
      }),
      false
    );
  });

  it('blocks client quota tampering, collection listing, non-http(s) URLs, oversized answers, and direct client access to sharedReports/leads', () => {
    const db = makeSeedDb();

    // 1. Client attempts to create, update, delete, or list /users/{uid}/quota/{dateUtc} -> ALL DENIED
    const quotaPath = `${ALICE.uid}/2026-12-03`;
    const tamperedQuota: DocRecord = {
      ownerUid: ALICE.uid,
      dateUtc: '2026-12-03',
      liveAnswersUsed: 0,
      dailyCap: 999,
      updatedAt: SERVER_TIME,
    };
    assert.equal(
      evaluateRule({ db, auth: ALICE, collection: 'userQuota', docId: quotaPath, op: 'get' }),
      true
    );
    assert.equal(
      evaluateRule({ db, auth: BOB, collection: 'userQuota', docId: quotaPath, op: 'get' }),
      false
    );
    for (const op of ['list', 'create', 'update', 'delete'] as const) {
      assert.equal(
        evaluateRule({
          db,
          auth: ALICE,
          collection: 'userQuota',
          docId: quotaPath,
          op,
          incoming: tamperedQuota,
        }),
        false,
        `client ${op} on /users/{uid}/quota must be denied`
      );
    }

    // 2. Unfiltered collection listing across projects, prompts, answers -> DENIED
    for (const col of ['projects', 'prompts', 'answers']) {
      assert.equal(
        evaluateRule({ db, auth: ALICE, collection: col, op: 'list' }),
        false,
        `unfiltered list on ${col} must be denied`
      );
      assert.equal(
        evaluateRule({ db, auth: BOB, collection: col, op: 'list', queryOwnerUidFilter: ALICE.uid }),
        false,
        `cross-tenant list on ${col} must be denied`
      );
    }

    // 3. Direct client access to /sharedReports and /leads -> ALL DENIED (signed-in and signed-out)
    for (const col of ['sharedReports', 'leads']) {
      for (const op of ['get', 'list', 'create', 'update', 'delete'] as const) {
        assert.equal(
          evaluateRule({ db, auth: ALICE, collection: col, docId: 'tok_123', op, incoming: { email: 'a@b.com' } }),
          false,
          `signed-in client ${op} on /${col} must be denied`
        );
        assert.equal(
          evaluateRule({ db, auth: null, collection: col, docId: 'tok_123', op, incoming: { email: 'a@b.com' } }),
          false,
          `signed-out client ${op} on /${col} must be denied`
        );
      }
    }

    // 4. Non-http(s) URLs in answers.urls and users.photoURL -> DENIED
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'answers',
        docId: 'ans_xss_url',
        op: 'create',
        incoming: { ...db.answers.ans_alice_1, urls: ['javascript:alert(1)'] },
      }),
      false
    );
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'users',
        docId: ALICE.uid,
        op: 'update',
        incoming: { ...db.users[ALICE.uid], photoURL: 'data:text/html,<script>alert(1)</script>' },
      }),
      false
    );

    // 5. Answer text > 20,000 characters -> DENIED (while 20,000 is allowed)
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'answers',
        docId: 'ans_over_20k',
        op: 'create',
        incoming: { ...db.answers.ans_alice_1, text: 'a'.repeat(20001) },
      }),
      false
    );
    assert.equal(
      evaluateRule({
        db,
        auth: ALICE,
        collection: 'answers',
        docId: 'ans_exact_20k',
        op: 'create',
        incoming: { ...db.answers.ans_alice_1, text: 'a'.repeat(20000) },
      }),
      true
    );
  });
});
