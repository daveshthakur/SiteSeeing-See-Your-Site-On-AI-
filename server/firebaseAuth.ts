import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { logSecurityEvent } from './securityLog.ts';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

export class AuthError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
  }
}

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;

export function getFirebaseServerConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<FirebaseAppletConfig>;
  if (!raw.projectId || !raw.firestoreDatabaseId) {
    throw new Error('firebase-applet-config.json is missing projectId or firestoreDatabaseId.');
  }
  cachedConfig = {
    projectId: raw.projectId,
    firestoreDatabaseId: raw.firestoreDatabaseId,
  };
  return cachedConfig;
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const MAX_JWT_BYTES = 16_384;
const BASE64URL_SEGMENT_REGEX = /^[A-Za-z0-9_-]+$/;
const VALID_KID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const VALID_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

let cachedCerts: Record<string, string> | null = null;
let certsExpiresAtMs = 0;

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < certsExpiresAtMs) {
    return cachedCerts;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  let response: globalThis.Response;
  try {
    response = await fetch(GOOGLE_CERTS_URL, { signal: controller.signal });
  } catch {
    throw new AuthError('Timed out fetching Firebase public signing certificates.', 503);
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    throw new AuthError('Unable to fetch Firebase public signing certificates.', 503);
  }

  const certs = (await response.json()) as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') ?? '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;

  cachedCerts = certs;
  certsExpiresAtMs = now + maxAgeSec * 1000;
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const json = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(json) as T;
}

interface JwtHeader {
  alg?: string;
  kid?: string;
}

interface FirebaseJwtPayload {
  aud?: string;
  iss?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
}

export interface VerifyTokenDeps {
  getCerts?: (forceRefresh: boolean) => Promise<Record<string, string>>;
  getProjectId?: () => string;
  nowSec?: () => number;
}

/**
 * Cryptographically verifies a Firebase Auth ID token (RS256) against Google's
 * official public X.509 certificates (or injected certs in tests) without requiring IAM roles.
 */
export async function verifyFirebaseIdTokenWithDeps(
  authorizationHeader: string | undefined,
  deps: VerifyTokenDeps = {}
): Promise<VerifiedFirebaseUser> {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    throw new AuthError('Sign in with Google to access this resource.', 401);
  }

  const idToken = authorizationHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > MAX_JWT_BYTES) {
    throw new AuthError('Missing or invalid authentication token. Please sign in again.', 401);
  }

  const parts = idToken.split('.');
  if (parts.length !== 3 || parts.some((segment) => !BASE64URL_SEGMENT_REGEX.test(segment))) {
    throw new AuthError('Invalid authentication token format. Please sign in again.', 401);
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  let header: JwtHeader;
  let payload: FirebaseJwtPayload;
  try {
    header = decodeBase64UrlJson<JwtHeader>(encodedHeader);
    payload = decodeBase64UrlJson<FirebaseJwtPayload>(encodedPayload);
  } catch {
    throw new AuthError('Malformed authentication token. Please sign in again.', 401);
  }

  if (
    !header ||
    typeof header !== 'object' ||
    !payload ||
    typeof payload !== 'object' ||
    header.alg !== 'RS256' ||
    typeof header.kid !== 'string' ||
    !VALID_KID_REGEX.test(header.kid)
  ) {
    throw new AuthError('Unsupported authentication token algorithm or key ID.', 401);
  }

  const fetchCerts = deps.getCerts ?? getGooglePublicCerts;
  let certs = await fetchCerts(false);
  let pemCert = Object.prototype.hasOwnProperty.call(certs, header.kid) ? certs[header.kid] : undefined;
  if (!pemCert) {
    certs = await fetchCerts(true);
    pemCert = Object.prototype.hasOwnProperty.call(certs, header.kid) ? certs[header.kid] : undefined;
  }
  if (typeof pemCert !== 'string' || !pemCert.trim()) {
    throw new AuthError('Authentication token key ID is no longer valid. Please sign in again.', 401);
  }

  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = Buffer.from(encodedSignature, 'base64url');
  let verified = false;
  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(signingInput);
    verifier.end();
    verified = verifier.verify(pemCert, signature);
  } catch {
    verified = false;
  }

  if (!verified) {
    throw new AuthError('Authentication token signature verification failed.', 401);
  }

  const projectId = deps.getProjectId ? deps.getProjectId() : getFirebaseServerConfig().projectId;
  const nowSec = deps.nowSec ? deps.nowSec() : Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId) {
    throw new AuthError('Authentication token audience does not match this project.', 401);
  }
  if (payload.iss !== expectedIss) {
    throw new AuthError('Authentication token issuer does not match this project.', 401);
  }
  if (!payload.sub || typeof payload.sub !== 'string' || !VALID_UID_REGEX.test(payload.sub)) {
    throw new AuthError('Authentication token subject (uid) is missing or invalid.', 401);
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    throw new AuthError('Your sign-in session expired. Please refresh or sign in again.', 401);
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + 300) {
    throw new AuthError('Authentication token issue time is invalid.', 401);
  }
  if (
    payload.auth_time !== undefined &&
    (typeof payload.auth_time !== 'number' ||
      !Number.isFinite(payload.auth_time) ||
      payload.auth_time > nowSec + 300)
  ) {
    throw new AuthError('Authentication time claim is invalid.', 401);
  }
  if (payload.email_verified !== true) {
    throw new AuthError('A verified Google account email is required.', 403);
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: true,
    idToken,
  };
}

export async function verifyFirebaseIdToken(
  authorizationHeader: string | undefined
): Promise<VerifiedFirebaseUser> {
  return verifyFirebaseIdTokenWithDeps(authorizationHeader);
}

export type VerifyAuthFn = (authHeader: string | undefined) => Promise<VerifiedFirebaseUser>;

/**
 * Express middleware that verifies the Firebase ID token on the server and stores
 * the verified user on `res.locals.authUser`. Never trusts any client-sent user ID.
 */
export function requireFirebaseAuth(verifyAuth: VerifyAuthFn = verifyFirebaseIdToken) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = await verifyAuth(req.headers.authorization);
      res.locals.authUser = authUser;
      next();
    } catch (error) {
      if (error instanceof AuthError) {
        logSecurityEvent('auth_failure', {
          code: 'AUTH_REQUIRED',
          status: error.statusCode,
          route: req.path,
        });
        res.status(error.statusCode).json({ error: error.message, code: 'AUTH_REQUIRED' });
        return;
      }
      next(error);
    }
  };
}

/**
 * Retrieves the verified server-side user attached by `requireFirebaseAuth`,
 * or fails closed with 401 if somehow invoked without prior verification.
 */
export function getVerifiedAuthUser(res: Response): VerifiedFirebaseUser {
  const user = res.locals?.authUser as VerifiedFirebaseUser | undefined;
  if (!user || !user.uid || !VALID_UID_REGEX.test(user.uid)) {
    throw new AuthError('Authentication is required for this endpoint.', 401);
  }
  return user;
}

