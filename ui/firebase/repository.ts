import type { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { extractUrls } from '../../analysis/engine.ts';
import type {
  AnswerMode,
  CompetitorEntry,
  PastedAnswerRecord,
  PastedEngineLabel,
  PromptIntent,
  PromptItem,
  SightlineProject,
} from '../../analysis/types.ts';
import { sanitizeHttpUrlList, toSafeHttpUrl } from '../../analysis/urlSafety.ts';
import {
  MAX_COMPETITORS,
  MAX_KEY_FACTS,
  MAX_PASTED_ANSWER_CHARS,
  MAX_SETUP_PROMPTS,
} from '../../config/limits.ts';
import {
  OperationType,
  db,
  formatFriendlyFirebaseError,
  handleFirestoreError,
} from './client.ts';

export interface FirestoreProjectDoc {
  id: string;
  ownerUid: string;
  name: string;
  brandName: string;
  aliases: string[];
  domain: string;
  keyFacts: string[];
  competitors: CompetitorEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface FirestorePromptDoc {
  id: string;
  ownerUid: string;
  projectId: string;
  text: string;
  intent: PromptIntent;
  createdAt: string;
  updatedAt: string;
}

export interface FirestoreAnswerDoc {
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

const VALID_INTENTS: PromptIntent[] = ['discovery', 'comparison', 'brand_check', 'use_case'];
const VALID_ENGINES: PastedEngineLabel[] = [
  'ChatGPT',
  'Claude',
  'Perplexity',
  'Gemini',
  'Google AI Overview',
  'Other',
];
const VALID_MODES: AnswerMode[] = ['live_web', 'model_memory', 'pasted'];

function truncate(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function generateFirestoreId(prefix: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'doc';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${safePrefix}_${rand}`;
}

function sanitizeId(candidate: string | undefined, prefix: string): string {
  if (candidate && /^[a-zA-Z0-9_-]{1,128}$/.test(candidate)) {
    return candidate;
  }
  return generateFirestoreId(prefix);
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date().toISOString();
}

function sanitizeCompetitors(competitors: CompetitorEntry[]): CompetitorEntry[] {
  return competitors.slice(0, MAX_COMPETITORS).map((c) => ({
    id: sanitizeId(c.id, 'comp'),
    name: truncate(c.name ?? '', 120),
    domain: truncate(c.domain ?? '', 255),
  }));
}

function sanitizeAliases(aliases: string[]): string[] {
  return aliases
    .map((a) => truncate(a, 120))
    .filter(Boolean)
    .slice(0, 20);
}

function sanitizeKeyFacts(facts: string[]): string[] {
  return facts
    .map((f) => truncate(f, 240))
    .filter(Boolean)
    .slice(0, MAX_KEY_FACTS);
}

function sanitizeIntent(intent: string): PromptIntent {
  return VALID_INTENTS.includes(intent as PromptIntent)
    ? (intent as PromptIntent)
    : 'discovery';
}

function sanitizeEngine(engine: string): PastedEngineLabel {
  return VALID_ENGINES.includes(engine as PastedEngineLabel)
    ? (engine as PastedEngineLabel)
    : 'Other';
}

function sanitizeMode(mode: string): AnswerMode {
  return VALID_MODES.includes(mode as AnswerMode) ? (mode as AnswerMode) : 'pasted';
}

/**
 * Assemble a Phase 1A–1C compatible SightlineProject from normalized Firestore documents
 * so all Phase 1B pure analysis functions and Phase 1C views operate without modification.
 */
export function assembleSightlineProject(
  projectDoc: FirestoreProjectDoc,
  prompts: FirestorePromptDoc[],
  answers: FirestoreAnswerDoc[]
): SightlineProject {
  const sortedPrompts: PromptItem[] = [...prompts]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((p) => ({
      id: p.id,
      text: p.text,
      intent: p.intent,
      createdAt: p.createdAt,
    }));

  const sortedAnswers: PastedAnswerRecord[] = [...answers]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((a) => ({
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
      model: a.model || undefined,
    }));

  return {
    schemaVersion: 1,
    updatedAt: projectDoc.updatedAt,
    brand: {
      name: projectDoc.brandName,
      aliases: projectDoc.aliases,
      domain: projectDoc.domain,
      keyFacts: projectDoc.keyFacts,
      competitors: projectDoc.competitors,
    },
    prompts: sortedPrompts,
    answers: sortedAnswers,
  };
}

export async function syncUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    const displayName = truncate(user.displayName ?? '', 120);
    const email = truncate(user.email ?? '', 254);
    const photoURL = toSafeHttpUrl(user.photoURL ?? '') ?? '';

    if (!snap.exists()) {
      await setDoc(ref, {
        ownerUid: user.uid,
        displayName,
        email,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName,
        email,
        photoURL,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeUserWorkspace(
  uid: string,
  callbacks: {
    onProjects: (projects: FirestoreProjectDoc[]) => void;
    onPrompts: (prompts: FirestorePromptDoc[]) => void;
    onAnswers: (answers: FirestoreAnswerDoc[]) => void;
    onError: (friendlyMessage: string) => void;
  }
): Unsubscribe {
  const projectsQuery = query(collection(db, 'projects'), where('ownerUid', '==', uid));
  const promptsQuery = query(collection(db, 'prompts'), where('ownerUid', '==', uid));
  const answersQuery = query(collection(db, 'answers'), where('ownerUid', '==', uid));

  const unsubProjects = onSnapshot(
    projectsQuery,
    (snap) => {
      const list: FirestoreProjectDoc[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerUid: String(data.ownerUid ?? ''),
            name: String(data.name ?? 'Untitled project'),
            brandName: String(data.brandName ?? ''),
            aliases: Array.isArray(data.aliases) ? data.aliases.map(String) : [],
            domain: String(data.domain ?? ''),
            keyFacts: Array.isArray(data.keyFacts) ? data.keyFacts.map(String) : [],
            competitors: Array.isArray(data.competitors)
              ? data.competitors.map((c: Record<string, unknown>) => ({
                  id: String(c.id ?? generateFirestoreId('comp')),
                  name: String(c.name ?? ''),
                  domain: String(c.domain ?? ''),
                }))
              : [],
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      callbacks.onProjects(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'projects');
      } catch (wrapped) {
        callbacks.onError(formatFriendlyFirebaseError(wrapped));
      }
    }
  );

  const unsubPrompts = onSnapshot(
    promptsQuery,
    (snap) => {
      const list: FirestorePromptDoc[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerUid: String(data.ownerUid ?? ''),
          projectId: String(data.projectId ?? ''),
          text: String(data.text ?? ''),
          intent: sanitizeIntent(String(data.intent ?? 'discovery')),
          createdAt: timestampToIso(data.createdAt),
          updatedAt: timestampToIso(data.updatedAt),
        };
      });
      callbacks.onPrompts(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'prompts');
      } catch (wrapped) {
        callbacks.onError(formatFriendlyFirebaseError(wrapped));
      }
    }
  );

  const unsubAnswers = onSnapshot(
    answersQuery,
    (snap) => {
      const list: FirestoreAnswerDoc[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerUid: String(data.ownerUid ?? ''),
          projectId: String(data.projectId ?? ''),
          promptId: String(data.promptId ?? ''),
          promptText: String(data.promptText ?? ''),
          engine: sanitizeEngine(String(data.engine ?? 'Other')),
          mode: sanitizeMode(String(data.mode ?? 'pasted')),
          sampleNumber:
            typeof data.sampleNumber === 'number' && Number.isInteger(data.sampleNumber)
              ? data.sampleNumber
              : 1,
          text: String(data.text ?? ''),
          urls: Array.isArray(data.urls) ? data.urls.map(String) : [],
          batchId: String(data.batchId ?? ''),
          note: String(data.note ?? ''),
          model: typeof data.model === 'string' && data.model.trim() ? data.model.trim() : undefined,
          createdAt: timestampToIso(data.createdAt),
        };
      });
      callbacks.onAnswers(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'answers');
      } catch (wrapped) {
        callbacks.onError(formatFriendlyFirebaseError(wrapped));
      }
    }
  );

  return () => {
    unsubProjects();
    unsubPrompts();
    unsubAnswers();
  };
}

export async function createEmptyProjectDoc(uid: string, name: string): Promise<string> {
  const projectId = generateFirestoreId('proj');
  const path = `projects/${projectId}`;
  const cleanName = truncate(name || 'Untitled project', 120) || 'Untitled project';

  try {
    await setDoc(doc(db, 'projects', projectId), {
      ownerUid: uid,
      name: cleanName,
      brandName: '',
      aliases: [],
      domain: '',
      keyFacts: [],
      competitors: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return projectId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function commitBatchedOps(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>,
  pathLabel: string
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + CHUNK_SIZE)) {
      op(batch);
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, pathLabel);
    }
  }
}

export async function createProjectFromSightlineProject(
  uid: string,
  source: SightlineProject,
  projectName: string,
  batchId: string
): Promise<string> {
  const projectId = generateFirestoreId('proj');
  const projectPath = `projects/${projectId}`;
  const cleanName =
    truncate(projectName || source.brand.name || 'Imported project', 120) || 'Imported project';

  // Step 1: Write parent project doc first so ownsProject(projectId) passes for child writes
  try {
    await setDoc(doc(db, 'projects', projectId), {
      ownerUid: uid,
      name: cleanName,
      brandName: truncate(source.brand.name ?? '', 120),
      aliases: sanitizeAliases(source.brand.aliases ?? []),
      domain: truncate(source.brand.domain ?? '', 255),
      keyFacts: sanitizeKeyFacts(source.brand.keyFacts ?? []),
      competitors: sanitizeCompetitors(source.brand.competitors ?? []),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, projectPath);
  }

  // Step 2: Create fresh prompts & answers mapped cleanly to new Firestore-safe IDs
  const promptIdMap = new Map<string, string>();
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  for (const prompt of source.prompts.slice(0, MAX_SETUP_PROMPTS)) {
    const newPromptId = generateFirestoreId('prompt');
    promptIdMap.set(prompt.id, newPromptId);
    const cleanText = truncate(prompt.text, 400);
    if (!cleanText) continue;

    ops.push((batch) => {
      batch.set(doc(db, 'prompts', newPromptId), {
        ownerUid: uid,
        projectId,
        text: cleanText,
        intent: sanitizeIntent(prompt.intent),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  }

  const cleanBatchId = truncate(batchId, 128);
  for (const answer of source.answers) {
    const mappedPromptId = promptIdMap.get(answer.promptId);
    if (!mappedPromptId) continue;
    const cleanText = truncate(answer.text, MAX_PASTED_ANSWER_CHARS);
    const cleanPromptText = truncate(answer.promptText, 400);
    if (!cleanText || !cleanPromptText) continue;

    const newAnswerId = generateFirestoreId('ans');
    const urls = sanitizeHttpUrlList(extractUrls(cleanText), 50, 2048);

    ops.push((batch) => {
      batch.set(doc(db, 'answers', newAnswerId), {
        ownerUid: uid,
        projectId,
        promptId: mappedPromptId,
        promptText: cleanPromptText,
        engine: sanitizeEngine(answer.engineLabel),
        mode: sanitizeMode(answer.mode),
        sampleNumber: Math.max(1, Math.min(1000, Math.floor(answer.sampleNumber || 1))),
        text: cleanText,
        urls,
        batchId: cleanBatchId,
        note: truncate(answer.note ?? '', 500),
        createdAt: serverTimestamp(),
      });
    });
  }

  if (ops.length > 0) {
    await commitBatchedOps(ops, `projects/${projectId}/children`);
  }

  return projectId;
}

export async function saveProjectSetupDoc(params: {
  uid: string;
  projectDoc: FirestoreProjectDoc;
  brand: SightlineProject['brand'];
  nextPrompts: PromptItem[];
  existingPrompts: FirestorePromptDoc[];
  existingAnswers: FirestoreAnswerDoc[];
}): Promise<void> {
  const { uid, projectDoc, brand, nextPrompts, existingPrompts, existingAnswers } = params;
  const projectPath = `projects/${projectDoc.id}`;
  const cleanBrandName = truncate(brand.name, 120);
  const nextProjectName =
    !projectDoc.name || projectDoc.name === 'Untitled project'
      ? cleanBrandName || 'Untitled project'
      : truncate(projectDoc.name, 120);

  // 1. Update parent project document
  try {
    await updateDoc(doc(db, 'projects', projectDoc.id), {
      name: nextProjectName,
      brandName: cleanBrandName,
      aliases: sanitizeAliases(brand.aliases),
      domain: truncate(brand.domain, 255),
      keyFacts: sanitizeKeyFacts(brand.keyFacts),
      competitors: sanitizeCompetitors(brand.competitors),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, projectPath);
  }

  // 2. Reconcile prompts & orphaned/renamed answers
  const existingById = new Map(existingPrompts.map((p) => [p.id, p]));
  const keptPromptIds = new Set<string>();
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  for (const item of nextPrompts.slice(0, MAX_SETUP_PROMPTS)) {
    const cleanText = truncate(item.text, 400);
    if (!cleanText) continue;
    const cleanIntent = sanitizeIntent(item.intent);
    const existing = existingById.get(item.id);

    if (existing) {
      keptPromptIds.add(existing.id);
      if (existing.text !== cleanText || existing.intent !== cleanIntent) {
        ops.push((batch) => {
          batch.update(doc(db, 'prompts', existing.id), {
            text: cleanText,
            intent: cleanIntent,
            updatedAt: serverTimestamp(),
          });
        });
        // Keep promptText snapshot synchronized on answers for this prompt
        for (const ans of existingAnswers) {
          if (ans.promptId === existing.id && ans.promptText !== cleanText) {
            ops.push((batch) => {
              batch.update(doc(db, 'answers', ans.id), { promptText: cleanText });
            });
          }
        }
      }
    } else {
      const newPromptId = sanitizeId(item.id, 'prompt');
      keptPromptIds.add(newPromptId);
      ops.push((batch) => {
        batch.set(doc(db, 'prompts', newPromptId), {
          ownerUid: uid,
          projectId: projectDoc.id,
          text: cleanText,
          intent: cleanIntent,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }
  }

  for (const prev of existingPrompts) {
    if (!keptPromptIds.has(prev.id)) {
      ops.push((batch) => {
        batch.delete(doc(db, 'prompts', prev.id));
      });
      for (const ans of existingAnswers) {
        if (ans.promptId === prev.id) {
          ops.push((batch) => {
            batch.delete(doc(db, 'answers', ans.id));
          });
        }
      }
    }
  }

  if (ops.length > 0) {
    await commitBatchedOps(ops, `prompts/sync/${projectDoc.id}`);
  }
}

export async function createAnswerDoc(params: {
  uid: string;
  projectId: string;
  promptId: string;
  promptText: string;
  engineLabel: PastedEngineLabel;
  sampleNumber: number;
  text: string;
  note?: string;
  batchId?: string;
}): Promise<string> {
  const answerId = generateFirestoreId('ans');
  const path = `answers/${answerId}`;
  const cleanText = truncate(params.text, MAX_PASTED_ANSWER_CHARS);
  const urls = sanitizeHttpUrlList(extractUrls(cleanText), 50, 2048);

  try {
    await setDoc(doc(db, 'answers', answerId), {
      ownerUid: params.uid,
      projectId: params.projectId,
      promptId: params.promptId,
      promptText: truncate(params.promptText, 400),
      engine: sanitizeEngine(params.engineLabel),
      mode: 'pasted',
      sampleNumber: Math.max(1, Math.min(1000, Math.floor(params.sampleNumber))),
      text: cleanText,
      urls,
      batchId: truncate(params.batchId ?? 'manual_paste', 128),
      note: truncate(params.note ?? '', 500),
      createdAt: serverTimestamp(),
    });
    return answerId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAnswerDoc(answerId: string): Promise<void> {
  const path = `answers/${answerId}`;
  try {
    await deleteDoc(doc(db, 'answers', answerId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function renameProjectDoc(projectId: string, nextName: string): Promise<void> {
  const cleanName = truncate(nextName, 120);
  if (!cleanName) {
    throw new Error('Project name cannot be empty.');
  }
  const path = `projects/${projectId}`;
  try {
    await updateDoc(doc(db, 'projects', projectId), {
      name: cleanName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function duplicateProjectDoc(
  uid: string,
  sourceDoc: FirestoreProjectDoc,
  sourcePrompts: FirestorePromptDoc[],
  sourceAnswers: FirestoreAnswerDoc[]
): Promise<string> {
  const assembled = assembleSightlineProject(sourceDoc, sourcePrompts, sourceAnswers);
  const copyName = truncate(`${sourceDoc.name} (Copy)`, 120);
  return createProjectFromSightlineProject(uid, assembled, copyName, 'duplicate');
}

export async function deleteProjectCascade(
  projectId: string,
  projectPrompts: FirestorePromptDoc[],
  projectAnswers: FirestoreAnswerDoc[]
): Promise<void> {
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  for (const ans of projectAnswers) {
    ops.push((batch) => batch.delete(doc(db, 'answers', ans.id)));
  }
  for (const prompt of projectPrompts) {
    ops.push((batch) => batch.delete(doc(db, 'prompts', prompt.id)));
  }
  ops.push((batch) => batch.delete(doc(db, 'projects', projectId)));

  await commitBatchedOps(ops, `projects/${projectId}/delete`);
}

export async function saveAskLiveAnswersToProject(params: {
  uid: string;
  projectId: string;
  question: string;
  existingPrompts: FirestorePromptDoc[];
  existingAnswers: FirestoreAnswerDoc[];
  batchId: string;
  samples: Array<{
    sampleNumber: number;
    mode: 'live_web' | 'model_memory';
    model?: string;
    text: string;
    urls?: string[];
    fallbackReason?: string;
  }>;
}): Promise<{ promptId: string; createdPrompt: boolean; savedAnswerIds: string[] }> {
  const cleanQuestion = truncate(params.question, 400);
  if (!cleanQuestion) {
    throw new Error('Cannot save an empty question.');
  }
  if (params.samples.length === 0) {
    throw new Error('There are no succeeded samples to save.');
  }

  const normalizedQuestion = cleanQuestion.toLowerCase();
  const matchedPrompt = params.existingPrompts.find(
    (p) => p.text.trim().toLowerCase() === normalizedQuestion
  );

  let promptId: string;
  let createdPrompt = false;

  if (matchedPrompt) {
    promptId = matchedPrompt.id;
  } else {
    if (params.existingPrompts.length >= MAX_SETUP_PROMPTS) {
      throw new Error(
        `This project already has the maximum ${MAX_SETUP_PROMPTS} target prompts. Remove a prompt in Setup or ask a question matching an existing prompt to save these answers.`
      );
    }
    promptId = generateFirestoreId('prompt');
    createdPrompt = true;
    try {
      await setDoc(doc(db, 'prompts', promptId), {
        ownerUid: params.uid,
        projectId: params.projectId,
        text: cleanQuestion,
        intent: 'discovery',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `prompts/${promptId}`);
    }
  }

  const maxExistingSample = params.existingAnswers
    .filter((a) => a.promptId === promptId && a.engine === 'Gemini')
    .reduce((max, a) => Math.max(max, a.sampleNumber), 0);

  let nextSample = maxExistingSample + 1;
  const savedAnswerIds: string[] = [];
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const cleanBatchId = truncate(params.batchId || 'ask_live', 128);

  for (const sample of params.samples) {
    const cleanText = truncate(sample.text, MAX_PASTED_ANSWER_CHARS);
    if (!cleanText) continue;

    const answerId = generateFirestoreId('ans');
    savedAnswerIds.push(answerId);

    const urls = sanitizeHttpUrlList(
      [...(sample.urls ?? []), ...extractUrls(cleanText)],
      50,
      2048
    );

    const assignedSampleNumber = Math.max(1, Math.min(1000, nextSample++));
    const note = truncate(sample.fallbackReason ?? 'Saved from Ask-it-live', 500);
    const cleanModel = sample.model ? truncate(sample.model, 80) : '';

    ops.push((batch) => {
      const payload: Record<string, unknown> = {
        ownerUid: params.uid,
        projectId: params.projectId,
        promptId,
        promptText: cleanQuestion,
        engine: 'Gemini',
        mode: sanitizeMode(sample.mode),
        sampleNumber: assignedSampleNumber,
        text: cleanText,
        urls,
        batchId: cleanBatchId,
        note,
        createdAt: serverTimestamp(),
      };
      if (cleanModel) {
        payload.model = cleanModel;
      }
      batch.set(doc(db, 'answers', answerId), payload);
    });
  }

  if (ops.length > 0) {
    await commitBatchedOps(ops, `answers/ask-live/${params.projectId}`);
  }

  return { promptId, createdPrompt, savedAnswerIds };
}

