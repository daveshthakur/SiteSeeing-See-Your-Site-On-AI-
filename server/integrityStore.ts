import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { logSecurityEvent } from './securityLog.ts';

const INTEGRITY_VERSION = 1;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB hard ceiling per server JSON file

interface IntegrityEnvelope<T> {
  __integrity: typeof INTEGRITY_VERSION;
  sha256: string;
  data: T;
}

export class IntegrityStoreSizeError extends Error {
  readonly statusCode = 413;
  readonly code = 'STORAGE_LIMIT_EXCEEDED';

  constructor(message = 'Stored workspace or data file exceeded the maximum allowed size.') {
    super(message);
    this.name = 'IntegrityStoreSizeError';
  }
}

export interface IntegrityReadResult<T> {
  status: 'ok' | 'missing' | 'legacy' | 'quarantined';
  data: T;
}

function sha256Hex(payload: string): string {
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isIntegrityEnvelope(raw: unknown): raw is IntegrityEnvelope<unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.__integrity === INTEGRITY_VERSION &&
    typeof obj.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(obj.sha256) &&
    'data' in obj
  );
}

async function quarantineCorruptFile(filePath: string, reasonCode: string): Promise<void> {
  const quarantinePath = `${filePath}.corrupt.${Date.now()}`;
  try {
    await fs.rename(filePath, quarantinePath);
    await fs.chmod(quarantinePath, FILE_MODE).catch(() => undefined);
  } catch {
    // If rename fails (e.g., race or missing file), proceed safely with fallback
  }
  logSecurityEvent('integrity_quarantine', {
    code: reasonCode,
    route: path.basename(filePath),
  });
}

/**
 * Reads an integrity-protected JSON file from disk.
 * - Verifies SHA-256 envelope checksums using constant-time comparison.
 * - Transparently accepts legacy unwrapped JSON files (upgraded on next write).
 * - Automatically quarantines corrupted or externally tampered files instead of crashing.
 */
export async function readIntegrityJson<T>(
  filePath: string,
  createFallback: () => T,
  maxReadBytes = DEFAULT_MAX_FILE_BYTES * 2
): Promise<IntegrityReadResult<T>> {
  let raw: string;
  try {
    const stat = await fs.stat(filePath);
    if (stat.size > maxReadBytes) {
      await quarantineCorruptFile(filePath, 'FILE_OVERSIZED');
      return { status: 'quarantined', data: createFallback() };
    }
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return { status: 'missing', data: createFallback() };
    }
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    await quarantineCorruptFile(filePath, 'CORRUPT_JSON');
    return { status: 'quarantined', data: createFallback() };
  }

  if (isIntegrityEnvelope(parsed)) {
    const canonicalData = JSON.stringify(parsed.data);
    const expectedHash = sha256Hex(canonicalData);
    if (!timingSafeHexEqual(parsed.sha256, expectedHash)) {
      await quarantineCorruptFile(filePath, 'CHECKSUM_MISMATCH');
      return { status: 'quarantined', data: createFallback() };
    }
    return { status: 'ok', data: parsed.data as T };
  }

  // Backward-compatible legacy unwrapped JSON (will be wrapped in an integrity envelope on next write)
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return { status: 'legacy', data: parsed as T };
  }

  await quarantineCorruptFile(filePath, 'INVALID_ROOT_TYPE');
  return { status: 'quarantined', data: createFallback() };
}

/**
 * Atomically writes a JSON file wrapped in a SHA-256 tamper-detection envelope
 * with owner-only filesystem permissions (0o700 dir, 0o600 file) and a hard byte ceiling.
 */
export async function writeIntegrityJson<T>(
  filePath: string,
  data: T,
  maxBytes = DEFAULT_MAX_FILE_BYTES
): Promise<void> {
  const dirPath = path.dirname(filePath);
  await fs.mkdir(dirPath, { recursive: true, mode: DIR_MODE });
  await fs.chmod(dirPath, DIR_MODE).catch(() => undefined);

  const canonicalData = JSON.stringify(data);
  const envelope: IntegrityEnvelope<T> = {
    __integrity: INTEGRITY_VERSION,
    sha256: sha256Hex(canonicalData),
    data,
  };
  const serialized = JSON.stringify(envelope, null, 2);
  const byteLength = Buffer.byteLength(serialized, 'utf8');
  if (byteLength > maxBytes) {
    throw new IntegrityStoreSizeError();
  }

  const tempPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tempPath, serialized, { encoding: 'utf8', mode: FILE_MODE });
    await fs.chmod(tempPath, FILE_MODE).catch(() => undefined);
    await fs.rename(tempPath, filePath);
  } catch (err) {
    await fs.unlink(tempPath).catch(() => undefined);
    throw err;
  }
}
