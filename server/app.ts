import express, { type NextFunction, type Request, type Response } from 'express';
import { DailyLiveCapError } from '../engines/budget.ts';
import { EngineConfigError } from '../engines/gemini.ts';
import { GeminiError } from './geminiDiagnostics.ts';
import { AppCheckError, createAppCheckMiddleware, type AppCheckDeps } from './appCheck.ts';
import { ApplicationFirewall } from './firewall.ts';
import {
  AuthError,
  requireFirebaseAuth,
  verifyFirebaseIdToken,
  type VerifyAuthFn,
} from './firebaseAuth.ts';
import { FirestoreRestError } from './firestoreRest.ts';
import {
  GlobalCircuitBreakerError,
  serverGlobalCircuitBreaker,
  type GlobalCircuitBreaker,
} from './globalCircuitBreaker.ts';
import { IntegrityStoreSizeError } from './integrityStore.ts';
import { AbuseGuard } from './rateLimiter.ts';
import { createAccountRouter, type AccountRouterDeps } from './routes/account.ts';
import { createAdvisorRouter, type AdvisorRouterDeps } from './routes/advisor.ts';
import { brandRouter } from './routes/brand.ts';
import { budgetRouter } from './routes/budget.ts';
import { fixesRouter } from './routes/fixes.ts';
import { createLinkPreviewRouter, type LinkPreviewRouterOptions } from './routes/linkPreview.ts';
import { createLiveRunRouter, type LiveRunDeps } from './routes/liveRun.ts';
import { createPageCheckRouter, type PageCheckRouterDeps } from './routes/pageCheck.ts';
import { reportsRouter } from './routes/reports.ts';
import { runsRouter } from './routes/runs.ts';
import {
  createAuthenticatedSharesRouter,
  createPublicSharesRouter,
  type SharesRouterDeps,
} from './routes/shares.ts';
import {
  createCspReportHandler,
  createSecurityHeadersMiddleware,
  createStrictCorsMiddleware,
  CspReportCollector,
  type SecurityHeadersOptions,
  type StrictCorsOptions,
} from './securityHeaders.ts';
import { logSecurityEvent } from './securityLog.ts';
import { serverShareStore } from './shareStore.ts';
import { UrlGuardError } from './urlGuard.ts';
import { createJsonBodyGuard, ValidationError } from './validation.ts';

export interface ApiAppDeps {
  verifyAuth?: VerifyAuthFn;
  firewall?: ApplicationFirewall;
  abuseGuard?: AbuseGuard;
  globalCircuitBreaker?: GlobalCircuitBreaker;
  appCheckDeps?: AppCheckDeps;
  securityHeadersOptions?: SecurityHeadersOptions;
  strictCorsOptions?: StrictCorsOptions;
  cspReportCollector?: CspReportCollector;
  accountDeps?: AccountRouterDeps;
  sharesDeps?: SharesRouterDeps;
  liveRunDeps?: LiveRunDeps;
  linkPreviewOptions?: LinkPreviewRouterOptions;
  pageCheckDeps?: PageCheckRouterDeps;
  advisorDeps?: AdvisorRouterDeps;
}

export function createApiApp(deps: ApiAppDeps = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Trust the single Cloud Run / Google Front End reverse proxy hop so req.ip cannot be spoofed
  app.set('trust proxy', 1);

  const verifyAuth = deps.verifyAuth ?? verifyFirebaseIdToken;
  const firewall = deps.firewall ?? new ApplicationFirewall();
  const abuseGuard = deps.abuseGuard ?? new AbuseGuard();
  const globalCircuitBreaker = deps.globalCircuitBreaker ?? serverGlobalCircuitBreaker;
  const appCheckMiddleware = createAppCheckMiddleware(deps.appCheckDeps);
  const cspReportCollector = deps.cspReportCollector ?? new CspReportCollector();

  // Layer 2: Browser & transport security headers (enforced CSP by default, HSTS, nosniff, Referrer-Policy, Permissions-Policy)
  app.use(createSecurityHeadersMiddleware(deps.securityHeadersOptions));

  // Layer 2: Application-Layer Firewall (WAF) — blocks exploit signatures, scanner probes,
  // disallowed HTTP methods, non-JSON API write payloads, and auto-bans repeat offenders before parsing bodies.
  app.use(firewall.middleware());

  // Enforce strict own-origin CORS across all /api/* routes (rejects cross-origin requests)
  app.use('/api', createStrictCorsMiddleware(deps.strictCorsOptions));

  // Count-only CSP violation collector (accepts application/csp-report and application/reports+json, capped at 16 KB)
  app.post(
    '/api/csp-report',
    abuseGuard.middleware('health'),
    express.json({
      type: ['application/csp-report', 'application/json', 'application/reports+json'],
      limit: '16kb',
    }),
    createCspReportHandler(cspReportCollector)
  );

  // Enforce a 100 KB JSON request body limit across all remaining endpoints
  app.use(express.json({ limit: '100kb', strict: true }));

  // Reject non-object JSON bodies and prototype-pollution keys on all API write routes
  app.use('/api', createJsonBodyGuard());

  // -------------------------------------------------------------------------
  // Minimal public (signed-out) API allowlist (rate-limited per IP)
  // -------------------------------------------------------------------------
  app.get('/api/health', abuseGuard.middleware('health'), (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, product: 'SiteSeeing' });
  });

  // Server-only read-only public shared report endpoint (strict per-IP rate limit + noindex)
  const activeShareStore = deps.sharesDeps?.shareStore ?? serverShareStore;
  app.use('/api/public/reports', abuseGuard.middleware('publicReport'));
  app.use('/api', createPublicSharesRouter({ ...deps.sharesDeps, shareStore: activeShareStore }));

  // -------------------------------------------------------------------------
  // Deny-by-default authentication barrier for ALL remaining /api/* routes
  // Every route below requires a cryptographically verified Firebase ID token,
  // optional App Check verification (when APP_CHECK_ENFORCE=true), private
  // no-store cache headers, and per-IP + per-user rate limiting with cooldowns.
  // -------------------------------------------------------------------------
  app.use(
    '/api',
    requireFirebaseAuth(verifyAuth),
    appCheckMiddleware,
    (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store, private');
      res.setHeader('Pragma', 'no-cache');
      next();
    },
    abuseGuard.middleware('standard')
  );

  // Strictest per-IP + per-user limits on Gemini-calling and outbound URL-fetching endpoints
  const geminiRateLimit = abuseGuard.middleware('gemini');
  const pageCheckRateLimit = abuseGuard.middleware('pageCheck');
  const linkPreviewRateLimit = abuseGuard.middleware('linkPreview');
  app.get('/api/link-preview', linkPreviewRateLimit);
  app.post('/api/run', geminiRateLimit);
  app.post('/api/ask-live', geminiRateLimit);
  app.post('/api/advisor', geminiRateLimit);
  app.post('/api/runs', geminiRateLimit);
  app.post('/api/runs/:id/retry', geminiRateLimit);
  app.post('/api/page-check', pageCheckRateLimit);

  // Authenticated SSRF-hardened link preview metadata endpoint
  app.use('/api', createLinkPreviewRouter(deps.linkPreviewOptions));

  // Authenticated Gemini Flash live-run & per-user/global quota endpoints
  app.use(
    '/api',
    createLiveRunRouter({
      verifyAuth,
      globalCircuitBreaker,
      ...deps.liveRunDeps,
    })
  );
  // Authenticated Page Check & Hybrid Advisor endpoints
  app.use(
    '/api',
    createPageCheckRouter({
      verifyAuth,
      globalCircuitBreaker,
      ...deps.pageCheckDeps,
    })
  );
  app.use(
    '/api',
    createAdvisorRouter({
      verifyAuth,
      globalCircuitBreaker,
      ...deps.advisorDeps,
    })
  );

  // Authenticated owner-only share link management (/api/shares)
  app.use(
    '/api',
    createAuthenticatedSharesRouter({ ...deps.sharesDeps, shareStore: activeShareStore })
  );

  // Authenticated account data deletion endpoint (DELETE /api/account/data)
  app.use(
    '/api',
    createAccountRouter({
      deleteUserShares: (uid) => activeShareStore.deleteSharesByOwner(uid),
      ...deps.accountDeps,
    })
  );

  // Authenticated per-user scoped legacy workspace endpoints
  app.use('/api', brandRouter);
  app.use('/api', runsRouter);
  app.use('/api', fixesRouter);
  app.use('/api', budgetRouter);
  app.use('/api', reportsRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AuthError) {
      logSecurityEvent('auth_failure', {
        code: 'AUTH_REQUIRED',
        status: err.statusCode,
        route: req.path,
      });
      res.status(err.statusCode).json({ error: err.message, code: 'AUTH_REQUIRED' });
      return;
    }
    if (err instanceof AppCheckError) {
      logSecurityEvent('app_check_failure', {
        code: 'APP_CHECK_REQUIRED',
        status: err.statusCode,
        route: req.path,
      });
      res.status(err.statusCode).json({ error: err.message, code: 'APP_CHECK_REQUIRED' });
      return;
    }
    if (err instanceof GlobalCircuitBreakerError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
        resetsAtUtc: err.snapshot.resetsAtUtc,
      });
      return;
    }
    if (err instanceof IntegrityStoreSizeError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
      });
      return;
    }
    if (
      typeof err === 'object' &&
      err !== null &&
      ((err as { type?: string }).type === 'entity.too.large' ||
        (err as { status?: number }).status === 413)
    ) {
      res.status(413).json({
        error: 'Request payload is too large. Keep JSON requests under 100 KB.',
        code: 'PAYLOAD_TOO_LARGE',
      });
      return;
    }
    if (
      err instanceof SyntaxError &&
      typeof (err as { status?: number }).status === 'number' &&
      (err as { status?: number }).status === 400
    ) {
      res.status(400).json({ error: 'Malformed JSON request body.', code: 'INVALID_JSON' });
      return;
    }
    if (err instanceof UrlGuardError) {
      logSecurityEvent('blocked_url', {
        code: err.code,
        status: err.statusCode,
        route: req.path,
      });
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    if (err instanceof FirestoreRestError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (err instanceof ValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (err instanceof DailyLiveCapError) {
      res.locals.capLimitHit = true;
      logSecurityEvent('cap_limit_hit', {
        code: 'DAILY_LIVE_CAP_REACHED',
        status: err.statusCode,
        route: req.path,
      });
      res.status(err.statusCode).json({
        error: err.message,
        code: 'DAILY_LIVE_CAP_REACHED',
        budget: err.budget,
        neededCalls: err.neededCalls,
      });
      return;
    }
    if (err instanceof GeminiError || err instanceof EngineConfigError) {
      res.status(err.statusCode).json({
        error: err.userMessage,
        code: err.code,
        retryable: err.retryable,
        retryAfterSeconds: err.retryAfterSeconds,
        userMessage: err.userMessage,
      });
      return;
    }
    // Never log raw error messages (which may contain upstream URLs/tokens) or send stack traces to clients
    logSecurityEvent('server_error', {
      code: err instanceof Error ? err.name : 'UNKNOWN_ERROR',
      status: 500,
      route: req.path,
    });
    res.status(500).json({
      error: 'Unexpected server error while processing your request.',
      code: 'INTERNAL_ERROR',
    });
  });

  return app;
}


