import fs from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceStore } from '../analysis/types.ts';
import { pruneExpiredCache } from '../engines/cache.ts';
import { AuthError } from './firebaseAuth.ts';
import { readIntegrityJson, writeIntegrityJson } from './integrityStore.ts';

const WORKSPACES_DIR = path.resolve(process.cwd(), '.data', 'workspaces');
const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_WORKSPACE_FILE_BYTES = 2 * 1024 * 1024; // 2 MB ceiling per user workspace

function createEmptyStore(): WorkspaceStore {
  return {
    version: 1,
    brand: null,
    prompts: [],
    runs: [],
    fixes: [],
    cache: {},
    dailyUsage: {},
  };
}

function resolveUserStorePath(ownerUid: string): string {
  if (!ownerUid || !SAFE_UID_REGEX.test(ownerUid)) {
    throw new AuthError('Invalid authenticated user identifier.', 401);
  }
  const targetPath = path.resolve(WORKSPACES_DIR, `${ownerUid}.json`);
  if (!targetPath.startsWith(`${WORKSPACES_DIR}${path.sep}`)) {
    throw new AuthError('Invalid workspace path.', 403);
  }
  return targetPath;
}

const writeQueues = new Map<string, Promise<unknown>>();

export async function readStore(ownerUid: string): Promise<WorkspaceStore> {
  const storePath = resolveUserStorePath(ownerUid);
  const { data: parsed } = await readIntegrityJson<Partial<WorkspaceStore>>(
    storePath,
    createEmptyStore
  );
  return {
    version: 1,
    brand: parsed.brand ?? null,
    prompts: Array.isArray(parsed.prompts) ? parsed.prompts : [],
    runs: Array.isArray(parsed.runs) ? parsed.runs : [],
    fixes: Array.isArray(parsed.fixes) ? parsed.fixes : [],
    cache: parsed.cache && typeof parsed.cache === 'object' ? pruneExpiredCache(parsed.cache) : {},
    dailyUsage:
      parsed.dailyUsage && typeof parsed.dailyUsage === 'object' ? parsed.dailyUsage : {},
  };
}

async function writeStoreAtomic(ownerUid: string, store: WorkspaceStore): Promise<void> {
  const storePath = resolveUserStorePath(ownerUid);
  await writeIntegrityJson(
    storePath,
    {
      ...store,
      cache: pruneExpiredCache(store.cache),
    },
    MAX_WORKSPACE_FILE_BYTES
  );
}

/**
 * Serialized per-user read-modify-write helper preventing concurrent JSON corruption
 * and isolating every user's workspace on disk.
 */
export async function updateStore<T>(
  ownerUid: string,
  mutator: (store: WorkspaceStore) => Promise<T> | T
): Promise<T> {
  resolveUserStorePath(ownerUid);
  const prev = writeQueues.get(ownerUid) ?? Promise.resolve();
  const task = prev.then(async () => {
    const store = await readStore(ownerUid);
    const result = await mutator(store);
    await writeStoreAtomic(ownerUid, store);
    return result;
  });

  writeQueues.set(ownerUid, task.catch(() => undefined));
  return task;
}

/**
 * Deletes a user's isolated disk workspace file if present.
 */
export async function deleteUserStore(ownerUid: string): Promise<boolean> {
  const storePath = resolveUserStorePath(ownerUid);
  const prev = writeQueues.get(ownerUid) ?? Promise.resolve();
  let existed = false;
  const task = prev.then(async () => {
    try {
      await fs.unlink(storePath);
      existed = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') throw error;
    }
  });
  writeQueues.set(ownerUid, task.catch(() => undefined));
  await task;
  return existed;
}


