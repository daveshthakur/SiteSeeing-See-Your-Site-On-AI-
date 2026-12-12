import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  analyzePageHtml,
  sanitizePageSnippet,
} from '../../analysis/pageCheck.ts';
import {
  PAGECHECK_DAILY_CAP,
  PSI_CACHE_HOURS,
  PSI_DAILY_CAP,
} from '../../config/limits.ts';
import { AuthError, verifyFirebaseIdToken, type VerifiedFirebaseUser } from '../firebaseAuth.ts';
import {
  createFeatureDFirestoreStore,
  type FeatureDStore,
  type PageSpeedLabData,
} from '../featureDFirestore.ts';
import {
  getPacificDateKey,
  SlidingWindowRateLimiter,
  TtlCache,
} from '../globalLimits.ts';
import {
  GlobalCircuitBreakerError,
  serverGlobalCircuitBreaker,
  type GlobalCircuitBreaker,
} from '../globalCircuitBreaker.ts';
import {
  safeFetchPageCheckHtml,
  safeProbeOriginFile,
} from '../pageCheckFetch.ts';
import { logSecurityEvent } from '../securityLog.ts';
import { UrlGuardError, type SafeFetchDeps } from '../urlGuard.ts';

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export interface PageCheckRouterDeps {
  verifyAuth?: (authHeader: string | undefined) => Promise<VerifiedFirebaseUser>;
  createStore?: (idToken: string) => FeatureDStore;
  globalCircuitBreaker?: GlobalCircuitBreaker;
  fetchDeps?: SafeFetchDeps;
  psiFetchImpl?: (input: string, init?: RequestInit) => Promise<globalThis.Response>;
  getPsiApiKey?: () => string | undefined;
  pageCheckDailyCap?: number;
  psiDailyCap?: number;
  psiCache?: TtlCache<PageSpeedLabData>;
  rateLimiter?: SlidingWindowRateLimiter;
  now?: () => Date;
}

function makeUnavailablePsi(
  message = 'Google Lighthouse lab data is not available right now.',
  status: 'unavailable' | 'cap_reached' = 'unavailable'
): PageSpeedLabData {
  return {
    status,
    label: 'Google Lighthouse lab data',
    message,
    performance: null,
    accessibility: null,
    seo: null,
    opportunities: [],
  };
}

interface RawPsiCategory {
  score?: number | null;
}

interface RawPsiAudit {
  title?: string;
  displayValue?: string;
  score?: number | null;
  details?: {
    type?: string;
    overallSavingsMs?: number;
    overallSavingsBytes?: number;
  };
}

interface RawPsiResponse {
  lighthouseResult?: {
    categories?: {
      performance?: RawPsiCategory;
      accessibility?: RawPsiCategory;
      seo?: RawPsiCategory;
    };
    audits?: Record<string, RawPsiAudit>;
  };
}

function parsePsiResponse(raw: RawPsiResponse, fetchedAt: string): PageSpeedLabData {
  const categories = raw.lighthouseResult?.categories ?? {};
  const toScore = (cat?: RawPsiCategory): number | null => {
    if (typeof cat?.score !== 'number' || !Number.isFinite(cat.score)) return null;
    return Math.round(cat.score * 100);
  };

  const audits = Object.values(raw.lighthouseResult?.audits ?? {});
  const opportunities = audits
    .filter((a) => {
      if (!a.title) return false;
      const isOpp = a.details?.type === 'opportunity';
      const hasSavings =
        (typeof a.details?.overallSavingsMs === 'number' && a.details.overallSavingsMs > 0) ||
        (typeof a.details?.overallSavingsBytes === 'number' && a.details.overallSavingsBytes > 0);
      return isOpp || (hasSavings && (a.score === null || a.score === undefined || a.score < 0.9));
    })
    .sort((a, b) => (b.details?.overallSavingsMs ?? 0) - (a.details?.overallSavingsMs ?? 0))
    .slice(0, 3)
    .map((a) => ({
      title: sanitizePageSnippet(a.title, 120),
      detail: sanitizePageSnippet(
        a.displayValue ||
          (a.details?.overallSavingsMs
            ? `Potential savings ~${Math.round(a.details.overallSavingsMs)} ms`
            : 'Optimization opportunity'),
        160
      ),
    }));

  return {
    status: 'ok',
    label: 'Google Lighthouse lab data',
    fetchedAt,
    performance: toScore(categories.performance),
    accessibility: toScore(categories.accessibility),
    seo: toScore(categories.seo),
    opportunities,
  };
}

export function createPageCheckRouter(deps: PageCheckRouterDeps = {}): Router {
  const router = Router();

  const verifyAuth = deps.verifyAuth ?? verifyFirebaseIdToken;
  const createStore = deps.createStore ?? createFeatureDFirestoreStore;
  const circuitBreaker = deps.globalCircuitBreaker ?? serverGlobalCircuitBreaker;
  const fetchDeps = deps.fetchDeps ?? {};
  const psiFetchImpl = deps.psiFetchImpl ?? fetch;
  const getPsiApiKey = deps.getPsiApiKey ?? (() => process.env.PAGESPEED_API_KEY?.trim());
  const pageCheckDailyCap = deps.pageCheckDailyCap ?? PAGECHECK_DAILY_CAP;
  const psiDailyCap = deps.psiDailyCap ?? PSI_DAILY_CAP;
  const psiCache = deps.psiCache ?? new TtlCache<PageSpeedLabData>(PSI_CACHE_HOURS, 200);
  const rateLimiter = deps.rateLimiter ?? new SlidingWindowRateLimiter(12, 60_000);
  const getNow = deps.now ?? (() => new Date());

  const resolveAuth = async (req: Request, res: Response): Promise<VerifiedFirebaseUser> => {
    const existing = res.locals?.authUser as VerifiedFirebaseUser | undefined;
    if (existing && existing.uid) return existing;
    return verifyAuth(req.headers.authorization);
  };

  /**
   * GET /api/page-check?projectId=... — returns saved page checks & daily caps for an owned project.
   */
  router.get('/page-check', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = await resolveAuth(req, res);
      const projectId =
        typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';

      if (!VALID_ID_REGEX.test(projectId)) {
        res.status(400).json({ error: 'A valid projectId query parameter is required.' });
        return;
      }

      const store = createStore(authUser.idToken);
      const project = await store.getProjectFull(projectId);
      if (!project || project.ownerUid !== authUser.uid) {
        res.status(404).json({
          error: 'Project not found or you do not have permission to access it.',
        });
        return;
      }

      const now = getNow();
      const dateKey = getPacificDateKey(now);
      const [pageChecks, quotaDoc] = await Promise.all([
        store.listPageChecks(authUser.uid, projectId),
        store.getFeatureQuota(authUser.uid, dateKey),
      ]);

      res.json({
        pageChecks,
        quota: {
          dateKey,
          pageChecksUsed: quotaDoc.pageChecksUsed,
          pageCheckCap: pageCheckDailyCap,
          pageChecksRemaining: Math.max(0, pageCheckDailyCap - quotaDoc.pageChecksUsed),
          psiChecksUsed: quotaDoc.psiChecksUsed,
          psiCap: psiDailyCap,
          psiRemaining: Math.max(0, psiDailyCap - quotaDoc.psiChecksUsed),
          psiConfigured: Boolean(getPsiApiKey()),
        },
      });
    } catch (error) {
      if (error instanceof AuthError) {
        res.status(error.statusCode).json({ error: error.message, code: 'AUTH_REQUIRED' });
        return;
      }
      next(error);
    }
  });

  /**
   * POST /api/page-check { projectId, url } — SSRF-hardened, domain-allowlisted HTML audit + optional PSI.
   */
  router.post('/page-check', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = await resolveAuth(req, res);
      const now = getNow();

      const rate = rateLimiter.checkAndRecord(`pagecheck:${authUser.uid}`, now.getTime());
      if (!rate.allowed) {
        res.status(429).json({
          error: `Too many Page Check requests. Try again in ${rate.retryAfterSec} seconds.`,
          code: 'RATE_LIMITED',
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';

      if (!VALID_ID_REGEX.test(projectId)) {
        res.status(400).json({ error: 'A valid projectId is required.' });
        return;
      }
      if (!rawUrl || rawUrl.length > 2048) {
        res.status(400).json({ error: 'Enter a valid http:// or https:// page URL to check.' });
        return;
      }

      const store = createStore(authUser.idToken);
      const project = await store.getProjectFull(projectId);
      if (!project || project.ownerUid !== authUser.uid) {
        res.status(404).json({
          error: 'Project not found or you do not have permission to access it.',
        });
        return;
      }

      const allowedDomains = [
        project.domain,
        ...project.competitors.map((c) => c.domain),
      ]
        .map((d) => d.trim())
        .filter(Boolean);

      if (allowedDomains.length === 0) {
        res.status(400).json({
          error: 'Add your brand domain in Setup before running Page Check.',
          code: 'NO_ALLOWED_DOMAINS',
        });
        return;
      }

      const dateKey = getPacificDateKey(now);
      const quotaDoc = await store.getFeatureQuota(authUser.uid, dateKey);
      if (quotaDoc.pageChecksUsed >= pageCheckDailyCap) {
        res.locals.capLimitHit = true;
        res.status(429).json({
          error: `Daily Page Check limit reached (${quotaDoc.pageChecksUsed} of ${pageCheckDailyCap} used today). Your limit resets at midnight US Pacific.`,
          code: 'PAGECHECK_CAP_REACHED',
          quota: {
            dateKey,
            pageChecksUsed: quotaDoc.pageChecksUsed,
            pageCheckCap: pageCheckDailyCap,
            pageChecksRemaining: 0,
            psiChecksUsed: quotaDoc.psiChecksUsed,
            psiCap: psiDailyCap,
            psiRemaining: Math.max(0, psiDailyCap - quotaDoc.psiChecksUsed),
            psiConfigured: Boolean(getPsiApiKey()),
          },
        });
        return;
      }

      await circuitBreaker.assertAvailable('pageCheck', 1, now);

      // 1. SSRF-hardened + project-allowlisted HTML fetch (5s timeout, 1 MB cap, max 3 redirects, HTML only)
      const { finalUrl, html } = await safeFetchPageCheckHtml(rawUrl, allowedDomains, fetchDeps);

      // 2. Probe /robots.txt and /sitemap.xml on the same validated origin
      const origin = new URL(finalUrl).origin;
      const [hasRobotsTxt, hasSitemapXml] = await Promise.all([
        safeProbeOriginFile(origin, '/robots.txt', allowedDomains, fetchDeps),
        safeProbeOriginFile(origin, '/sitemap.xml', allowedDomains, fetchDeps),
      ]);

      // 3. Deterministic pure HTML rules analysis (zero AI, zero 0-100 score)
      const analysis = analyzePageHtml({
        url: finalUrl,
        html,
        brandName: project.brandName,
        brandAliases: project.aliases,
        keyFacts: project.keyFacts,
        hasRobotsTxt,
        hasSitemapXml,
      });

      // 4. Optional Google PageSpeed Insights lab lookup (secret-gated, 24h cache, PSI_DAILY_CAP)
      let lighthouse: PageSpeedLabData = makeUnavailablePsi(
        'Google Lighthouse lab data is not available right now.'
      );
      let psiUsedDelta = 0;
      const psiKey = getPsiApiKey();

      if (psiKey) {
        const cacheKey = finalUrl.toLowerCase();
        const cachedPsi = psiCache.get(cacheKey, now.getTime());
        if (cachedPsi) {
          lighthouse = { ...cachedPsi, cached: true };
        } else if (quotaDoc.psiChecksUsed >= psiDailyCap) {
          lighthouse = makeUnavailablePsi(
            'Google Lighthouse lab data is not available right now (daily PageSpeed limit reached).',
            'cap_reached'
          );
        } else {
          let globalPsiAllowed = true;
          try {
            await circuitBreaker.assertAvailable('psi', 1, now);
          } catch {
            globalPsiAllowed = false;
            lighthouse = makeUnavailablePsi(
              'Google Lighthouse lab data is not available right now (shared daily PageSpeed allowance reached).',
              'cap_reached'
            );
          }
          if (globalPsiAllowed) {
          try {
            const psiEndpoint = new URL(
              'https://www.googleapis.com/pagespeedonline/v5/runPagespeed'
            );
            psiEndpoint.searchParams.set('url', finalUrl);
            psiEndpoint.searchParams.set('strategy', 'mobile');
            psiEndpoint.searchParams.append('category', 'performance');
            psiEndpoint.searchParams.append('category', 'accessibility');
            psiEndpoint.searchParams.append('category', 'seo');
            psiEndpoint.searchParams.set('key', psiKey);

            const psiController = new AbortController();
            const psiTimer = setTimeout(() => psiController.abort(), 10_000);
            try {
              const psiRes = await psiFetchImpl(psiEndpoint.toString(), {
                method: 'GET',
                signal: psiController.signal,
              });
              if (psiRes.status === 429 || !psiRes.ok) {
                lighthouse = makeUnavailablePsi(
                  'Google Lighthouse lab data is not available right now.'
                );
              } else {
                const psiJson = (await psiRes.json()) as RawPsiResponse;
                lighthouse = parsePsiResponse(psiJson, now.toISOString());
                psiCache.set(cacheKey, lighthouse, now.getTime());
                psiUsedDelta = 1;
              }
            } finally {
              clearTimeout(psiTimer);
            }
          } catch {
            lighthouse = makeUnavailablePsi(
              'Google Lighthouse lab data is not available right now.'
            );
          }
          }
        }
      }

      // 5. Persist page check & monotonic quota update in Firestore
      const nextPageChecksUsed = quotaDoc.pageChecksUsed + 1;
      const nextPsiChecksUsed = quotaDoc.psiChecksUsed + psiUsedDelta;

      const savedCheck = await store.savePageCheck({
        ownerUid: authUser.uid,
        projectId,
        url: finalUrl,
        host: analysis.host,
        highCount: analysis.counts.high,
        mediumCount: analysis.counts.medium,
        lowCount: analysis.counts.low,
        passedCount: analysis.counts.passed,
        wordCount: analysis.metrics.wordCount,
        internalLinkCount: analysis.metrics.internalLinkCount,
        imageAltPercent: analysis.metrics.imageAltPercent,
        hasRobotsTxt,
        hasSitemapXml,
        jsonLdTypes: analysis.metrics.jsonLdTypes,
        bodyExcerpt: analysis.bodyExcerpt,
        findings: analysis.findings,
        lighthouse,
      });

      await Promise.all([
        store.saveFeatureQuota(
          authUser.uid,
          dateKey,
          {
            pageChecksUsed: nextPageChecksUsed,
            psiChecksUsed: nextPsiChecksUsed,
            advisorMessagesUsed: quotaDoc.advisorMessagesUsed,
          },
          quotaDoc.exists
        ),
        circuitBreaker.consume('pageCheck', 1, now),
        psiUsedDelta > 0 ? circuitBreaker.consume('psi', psiUsedDelta, now) : Promise.resolve(),
      ]);

      // Safe count-only logging (never log URLs, credentials, page HTML, or API keys)
      console.info(
        `[SiteSeeing page-check] checks=${analysis.counts.total} high=${analysis.counts.high} medium=${analysis.counts.medium} psi=${lighthouse.status}`
      );

      res.json({
        pageCheck: savedCheck,
        quota: {
          dateKey,
          pageChecksUsed: nextPageChecksUsed,
          pageCheckCap: pageCheckDailyCap,
          pageChecksRemaining: Math.max(0, pageCheckDailyCap - nextPageChecksUsed),
          psiChecksUsed: nextPsiChecksUsed,
          psiCap: psiDailyCap,
          psiRemaining: Math.max(0, psiDailyCap - nextPsiChecksUsed),
          psiConfigured: Boolean(psiKey),
        },
      });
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
      if (error instanceof UrlGuardError) {
        logSecurityEvent('blocked_url', {
          code: error.code,
          status: error.statusCode,
          route: req.path,
        });
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      if (error instanceof GlobalCircuitBreakerError) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
          resetsAtUtc: error.snapshot.resetsAtUtc,
        });
        return;
      }
      next(error);
    }
  });

  return router;
}
