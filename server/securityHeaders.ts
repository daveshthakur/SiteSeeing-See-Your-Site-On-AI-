import type { CookieOptions, NextFunction, Request, RequestHandler, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { logSecurityEvent } from './securityLog.ts';

export interface SecurityHeadersOptions {
  /** Override CSP enforcement (defaults to process.env.CSP_ENFORCE === 'true'). */
  enforceCsp?: boolean;
  /** Override Firebase authDomain (defaults to firebase-applet-config.json). */
  firebaseAuthDomain?: string;
  /** Report URI path (defaults to /api/csp-report). */
  reportUri?: string;
}

export interface StrictCorsOptions {
  /** Additional explicitly allowed own-origin URLs (e.g., APP_URL). */
  allowedOrigins?: string[];
  /** Whether to also allow localhost/127.0.0.1 origins (default: NODE_ENV !== 'production'). */
  allowLocalDevOrigins?: boolean;
}

/**
 * Standard hardened cookie flags if any cookie is ever introduced.
 * SiteSeeing currently uses zero cookies (Firebase Auth uses Bearer JWTs + IndexedDB).
 */
export const SECURE_COOKIE_DEFAULTS: Readonly<CookieOptions> = Object.freeze({
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
});

export const HSTS_HEADER_VALUE = 'max-age=31536000; includeSubDomains';
export const PERMISSIONS_POLICY_VALUE =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()';

let cachedFirebaseAuthDomain: string | null | undefined;

function readFirebaseAuthDomain(): string | null {
  if (cachedFirebaseAuthDomain !== undefined) {
    return cachedFirebaseAuthDomain;
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        authDomain?: unknown;
      };
      if (typeof parsed.authDomain === 'string' && /^[a-z0-9.-]+$/i.test(parsed.authDomain.trim())) {
        cachedFirebaseAuthDomain = parsed.authDomain.trim().toLowerCase();
        return cachedFirebaseAuthDomain;
      }
    }
  } catch {
    // Fall back gracefully if config file is unavailable
  }
  cachedFirebaseAuthDomain = null;
  return null;
}

export function isCspEnforced(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  const raw = (process.env.CSP_ENFORCE ?? '').trim().toLowerCase();
  if (raw === 'false' || raw === '0') return false;
  return true;
}

/**
 * Builds the minimal Content-Security-Policy string allowing ONLY what SiteSeeing needs:
 * - Own scripts + Google Sign-In / Firebase Auth helper scripts (no unsafe-inline / unsafe-eval)
 * - Own styles + inline style attributes used by React/Motion + Google Fonts stylesheet
 * - Google Fonts font files
 * - Own images + https: images (link previews & Google avatars) + data:/blob: (CSS SVG noise)
 * - Firebase Auth / Firestore / Google Sign-In API connections & auth iframes
 * - Frame ancestors restricted to own origin + AI Studio preview hosts
 */
export function buildCspHeaderValue(options: SecurityHeadersOptions = {}): string {
  const authDomain = options.firebaseAuthDomain ?? readFirebaseAuthDomain();
  const authOrigin = authDomain ? `https://${authDomain}` : null;
  const reportUri = options.reportUri ?? '/api/csp-report';

  const scriptSrc = [
    "'self'",
    'https://apis.google.com',
    'https://accounts.google.com',
    'https://www.gstatic.com',
  ];

  const styleSrc = ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'];
  const fontSrc = ["'self'", 'https://fonts.gstatic.com', 'data:'];
  const imgSrc = ["'self'", 'https:', 'data:', 'blob:'];

  const connectSrc = [
    "'self'",
    'https://identitytoolkit.googleapis.com',
    'https://securetoken.googleapis.com',
    'https://firestore.googleapis.com',
    'https://firebase.googleapis.com',
    'https://firebaseinstallations.googleapis.com',
    'https://www.googleapis.com',
    'https://apis.google.com',
    'https://accounts.google.com',
    ...(authOrigin ? [authOrigin] : []),
    'wss://firestore.googleapis.com',
  ];

  const frameSrc = [
    "'self'",
    ...(authOrigin ? [authOrigin] : []),
    'https://accounts.google.com',
    'https://apis.google.com',
  ];

  const formAction = [
    "'self'",
    'https://accounts.google.com',
    ...(authOrigin ? [authOrigin] : []),
  ];

  const frameAncestors = [
    "'self'",
    'https://aistudio.google.com',
    'https://*.aistudio.google.com',
    'https://*.google.com',
  ];

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    `style-src ${styleSrc.join(' ')}`,
    `font-src ${fontSrc.join(' ')}`,
    `img-src ${imgSrc.join(' ')}`,
    `connect-src ${connectSrc.join(' ')}`,
    `frame-src ${frameSrc.join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    `form-action ${formAction.join(' ')}`,
    `frame-ancestors ${frameAncestors.join(' ')}`,
    `report-uri ${reportUri}`,
  ];

  return directives.join('; ');
}

function isNoIndexPublicReportPath(pathname: string): boolean {
  return (
    pathname === '/report' ||
    pathname.startsWith('/report/') ||
    pathname === '/api/public/reports' ||
    pathname.startsWith('/api/public/reports/')
  );
}

/**
 * Applies browser and transport security headers to every HTML, static asset, and API response.
 * Defaults to CSP Report-Only (`CSP_ENFORCE=false`); flips cleanly to enforcement when `CSP_ENFORCE=true`.
 */
export function createSecurityHeadersMiddleware(
  options: SecurityHeadersOptions = {}
): RequestHandler {
  const cspValue = buildCspHeaderValue(options);

  return (req: Request, res: Response, next: NextFunction): void => {
    const enforce = isCspEnforced(options.enforceCsp);
    if (enforce) {
      res.setHeader('Content-Security-Policy', cspValue);
      res.removeHeader('Content-Security-Policy-Report-Only');
    } else {
      res.setHeader('Content-Security-Policy-Report-Only', cspValue);
      res.removeHeader('Content-Security-Policy');
    }

    res.setHeader('Strict-Transport-Security', HSTS_HEADER_VALUE);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY_VALUE);
    // Allows Google Sign-In popup communication while still isolating cross-origin browsing contexts
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');

    if (isNoIndexPublicReportPath(req.path)) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }

    next();
  };
}

function normalizeOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function getRequestSelfOrigins(req: Request): Set<string> {
  const origins = new Set<string>();

  const envOrigin = normalizeOrigin(process.env.APP_URL);
  if (envOrigin) origins.add(envOrigin);

  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0]?.trim();
  const forwardedProto = (req.get('x-forwarded-proto') || '').split(',')[0]?.trim().toLowerCase();
  const proto =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : req.protocol || 'http';

  if (host && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) {
    const derived = normalizeOrigin(`${proto}://${host}`);
    if (derived) origins.add(derived);
    // In Cloud Run / proxied setups, also match https for the exact same host
    const httpsDerived = normalizeOrigin(`https://${host}`);
    if (httpsDerived) origins.add(httpsDerived);
  }

  return origins;
}

/**
 * Strict own-origin CORS middleware for /api/* routes:
 * - Requests without an Origin header (same-origin navigations, server probes) pass through
 * - Requests from our own origin receive explicit Access-Control-Allow-Origin echoing only that origin
 * - Requests from any third-party Origin are rejected with 403 CORS_FORBIDDEN and never receive ACAO
 */
export function createStrictCorsMiddleware(options: StrictCorsOptions = {}): RequestHandler {
  const staticAllowed = new Set<string>();
  for (const candidate of options.allowedOrigins ?? []) {
    const normalized = normalizeOrigin(candidate);
    if (normalized) staticAllowed.add(normalized);
  }

  const allowLocalDev =
    options.allowLocalDevOrigins ?? process.env.NODE_ENV !== 'production';
  if (allowLocalDev) {
    staticAllowed.add('http://localhost:3000');
    staticAllowed.add('http://127.0.0.1:3000');
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    const rawOrigin = req.get('origin');
    if (!rawOrigin) {
      next();
      return;
    }

    const origin = normalizeOrigin(rawOrigin);
    const selfOrigins = getRequestSelfOrigins(req);
    const isAllowed = Boolean(origin && (staticAllowed.has(origin) || selfOrigins.has(origin)));

    res.setHeader('Vary', 'Origin');

    if (!isAllowed || !origin) {
      logSecurityEvent('cors_rejected', {
        code: 'CORS_FORBIDDEN',
        status: 403,
        route: req.path,
      });
      res.status(403).json({
        error: 'Cross-origin requests are not allowed.',
        code: 'CORS_FORBIDDEN',
      });
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Firebase-AppCheck'
    );
    res.setHeader('Access-Control-Max-Age', '600');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}

/**
 * Count-only CSP violation aggregator.
 * Records ONLY sanitized directive names and occurrence counts — never stores or logs
 * full document URLs, query parameters, tokens, or inline script/user snippets.
 */
export class CspReportCollector {
  private readonly countsByDirective = new Map<string, number>();
  private readonly maxKeys = 64;

  record(payload: unknown): string | null {
    const directive = extractSanitizedDirective(payload);
    if (!directive) return null;

    if (!this.countsByDirective.has(directive) && this.countsByDirective.size >= this.maxKeys) {
      return directive;
    }
    const nextCount = (this.countsByDirective.get(directive) ?? 0) + 1;
    this.countsByDirective.set(directive, nextCount);
    return directive;
  }

  snapshot(): Record<string, number> {
    return Object.fromEntries(this.countsByDirective.entries());
  }

  reset(): void {
    this.countsByDirective.clear();
  }
}

function extractSanitizedDirective(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;

  const obj = payload as Record<string, unknown>;
  const report =
    obj['csp-report'] && typeof obj['csp-report'] === 'object'
      ? (obj['csp-report'] as Record<string, unknown>)
      : obj;

  const raw =
    (typeof report['effective-directive'] === 'string' && report['effective-directive']) ||
    (typeof report['violated-directive'] === 'string' && report['violated-directive']) ||
    (typeof report.effectiveDirective === 'string' && report.effectiveDirective) ||
    '';

  const token = raw.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!token || !/^[a-z0-9-]{2,48}$/.test(token)) {
    return 'unknown';
  }
  return token;
}

export function createCspReportHandler(collector: CspReportCollector): RequestHandler {
  return (req: Request, res: Response): void => {
    const body = req.body;
    if (Array.isArray(body)) {
      for (const item of body.slice(0, 10)) {
        const inner =
          item && typeof item === 'object' && 'body' in item
            ? (item as { body?: unknown }).body
            : item;
        const directive = collector.record(inner);
        if (directive) {
          logSecurityEvent('csp_violation', { code: directive });
        }
      }
    } else {
      const directive = collector.record(body);
      if (directive) {
        logSecurityEvent('csp_violation', { code: directive });
      }
    }
    res.status(204).end();
  };
}
