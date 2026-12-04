import fs from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceStore } from '../analysis/types.ts';
import { pruneExpiredCache } from '../engines/cache.ts';
import { AuthError } from './firebaseAuth.ts';

const WORKSPACES_DIR = path.resolve(process.cwd(), '.data', 'workspaces');
const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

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

async function ensureDir(): Promise<void> {
  await fs.mkdir(WORKSPACES_DIR, { recursive: true });
}

export async function readStore(ownerUid: string): Promise<WorkspaceStore> {
  const storePath = resolveUserStorePath(ownerUid);
  try {
    const raw = await fs.readFile(storePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WorkspaceStore>;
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
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return createEmptyStore();
    }
    throw error;
  }
}

async function writeStoreAtomic(ownerUid: string, store: WorkspaceStore): Promise<void> {
  const storePath = resolveUserStorePath(ownerUid);
  await ensureDir();
  const tempPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify(
    {
      ...store,
      cache: pruneExpiredCache(store.cache),
    },
    null,
    2
  );
  await fs.writeFile(tempPath, payload, 'utf8');
  await fs.rename(tempPath, storePath);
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


