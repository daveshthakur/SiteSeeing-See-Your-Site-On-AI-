import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getFirebaseServerConfig } from './firebaseAuth.ts';

const APP_CHECK_JWKS_URL = 'https://firebaseappcheck.googleapis.com/v1/jwks';
const APP_CHECK_ISSUER_PREFIX = 'https://firebaseappcheck.googleapis.com/';
const MAX_TOKEN_LENGTH = 16_384;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const SAFE_KID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export interface AppCheckJwk {
  kty: string;
  kid: string;
  alg?: string;
  use?: string;
  n: string;
  e: string;
}

export interface VerifiedAppCheckPayload {
  sub: string;
  iss: string;
  aud: string[];
  exp: number;
  iat: number;
}

export class AppCheckError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = 'AppCheckError';
    this.statusCode = statusCode;
  }
}

export interface AppCheckDeps {
  enforce?: boolean;
  projectId?: string;
  projectNumber?: string;
  fetchJwks?: () => Promise<AppCheckJwk[]>;
  nowSeconds?: () => number;
}

interface JwksCache {
  keys: AppCheckJwk[];
  expiresAtMs: number;
}

let cachedJwks: JwksCache | null = null;

async function fetchFirebaseAppCheckJwks(): Promise<AppCheckJwk[]> {
  const now = Date.now();
  if (cachedJwks && cachedJwks.expiresAtMs > now) {
    return cachedJwks.keys;
  }

  const response = await fetch(APP_CHECK_JWKS_URL);
  if (!response.ok) {
    throw new AppCheckError('Unable to verify App Check token right now.', 503);
  }
  const body = (await response.json()) as { keys?: AppCheckJwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  const cacheControl = response.headers.get('cache-control') ?? '';
  const match = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = match ? Math.max(60, Math.min(21_600, Number(match[1]))) : 3600;

  cachedJwks = {
    keys,
    expiresAtMs: now + maxAgeSec * 1000,
  };
  return keys;
}

function decodeBase64UrlJson<T>(segment: string): T {
  if (!segment || !BASE64URL_REGEX.test(segment)) {
    throw new AppCheckError('Invalid App Check token encoding.', 401);
  }
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  const jsonText = Buffer.from(padded, 'base64').toString('utf8');
  return JSON.parse(jsonText) as T;
}

export async function verifyFirebaseAppCheckToken(
  rawToken: string | undefined,
  deps: Omit<AppCheckDeps, 'enforce'> = {}
): Promise<VerifiedAppCheckPayload> {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token || token.length > MAX_TOKEN_LENGTH) {
    throw new AppCheckError('A valid Firebase App Check token is required.', 401);
  }

  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every((p) => p.length > 0 && BASE64URL_REGEX.test(p))) {
    throw new AppCheckError('Malformed App Check token.', 401);
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  let header: { alg?: string; kid?: string; typ?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeBase64UrlJson(encodedHeader);
    payload = decodeBase64UrlJson(encodedPayload);
  } catch {
    throw new AppCheckError('Unable to parse App Check token.', 401);
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !SAFE_KID_REGEX.test(header.kid)) {
    throw new AppCheckError('Unsupported App Check token header.', 401);
  }

  const jwks = await (deps.fetchJwks ?? fetchFirebaseAppCheckJwks)();
  const jwk = jwks.find((k) => k.kid === header.kid && k.kty === 'RSA');
  if (!jwk) {
    throw new AppCheckError('App Check signing key not recognized.', 401);
  }

  const publicKey = crypto.createPublicKey({
    key: jwk as unknown as crypto.JsonWebKey,
    format: 'jwk',
  });
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${encodedHeader}.${encodedPayload}`);
  verifier.end();
  const signatureValid = verifier.verify(publicKey, Buffer.from(encodedSignature, 'base64url'));
  if (!signatureValid) {
    throw new AppCheckError('Invalid App Check token signature.', 401);
  }

  const nowSec = deps.nowSeconds ? deps.nowSeconds() : Math.floor(Date.now() / 1000);
  const exp = Number(payload.exp);
  const iat = Number(payload.iat);
  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const aud = Array.isArray(payload.aud)
    ? payload.aud.filter((a): a is string => typeof a === 'string')
    : [];

  if (!Number.isFinite(exp) || exp <= nowSec) {
    throw new AppCheckError('App Check token has expired.', 401);
  }
  if (!Number.isFinite(iat) || iat > nowSec + 300) {
    throw new AppCheckError('App Check token issued-at time is invalid.', 401);
  }
  if (!iss.startsWith(APP_CHECK_ISSUER_PREFIX) || !sub) {
    throw new AppCheckError('App Check token issuer or subject is invalid.', 401);
  }

  const configProjectId = deps.projectId ?? getFirebaseServerConfig().projectId;
  const projectNumber = deps.projectNumber ?? process.env.FIREBASE_PROJECT_NUMBER?.trim();
  const acceptedAudiences = new Set<string>();
  if (configProjectId) acceptedAudiences.add(`projects/${configProjectId}`);
  if (projectNumber) acceptedAudiences.add(`projects/${projectNumber}`);

  if (acceptedAudiences.size > 0 && !aud.some((entry) => acceptedAudiences.has(entry))) {
    throw new AppCheckError('App Check token audience does not match this project.', 401);
  }

  return { sub, iss, aud, exp, iat };
}

/**
 * Optional Firebase App Check middleware.
 * Inactive unless `APP_CHECK_ENFORCE=true` (or `deps.enforce === true`), providing
 * a zero-friction one-flag switch when ready to require App Check in production.
 */
export function createAppCheckMiddleware(deps: AppCheckDeps = {}) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const enforce =
      deps.enforce !== undefined ? deps.enforce : process.env.APP_CHECK_ENFORCE === 'true';

    if (!enforce) {
      next();
      return;
    }

    try {
      const tokenHeader = req.header('x-firebase-appcheck');
      const verified = await verifyFirebaseAppCheckToken(tokenHeader, deps);
      res.locals.appCheck = verified;
      next();
    } catch (err) {
      if (err instanceof AppCheckError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: 'APP_CHECK_REQUIRED',
        });
        return;
      }
      next(err);
    }
  };
}
