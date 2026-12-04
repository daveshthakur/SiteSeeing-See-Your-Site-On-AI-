import { normalizeDomain } from '../analysis/normalize.ts';
import {
  PAGECHECK_MAX_BYTES,
  PAGECHECK_MAX_REDIRECTS,
  PAGECHECK_TIMEOUT_MS,
} from '../config/limits.ts';
import { safeFetch, UrlGuardError, type SafeFetchDeps } from './safeFetch.ts';

/**
 * Checks whether a normalized hostname matches any allowed project or competitor domain
 * (exact host match or subdomain of an allowed domain).
 */
export function isHostAllowedForProject(
  rawHostname: string,
  allowedDomains: string[]
): boolean {
  const host = normalizeDomain(rawHostname);
  if (!host) return false;

  const normalizedAllowed = allowedDomains
    .map((d) => normalizeDomain(d))
    .filter((d) => d.length > 0 && d.includes('.'));

  if (normalizedAllowed.length === 0) return false;

  return normalizedAllowed.some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  );
}

function assertAllowedHost(parsed: URL, allowedDomains: string[]): void {
  if (!isHostAllowedForProject(parsed.hostname, allowedDomains)) {
    throw new UrlGuardError(
      'Page Check only scans URLs on your project domain or one of your listed competitor domains.',
      'DOMAIN_NOT_ALLOWED',
      403
    );
  }
}

/**
 * SSRF-hardened + project-allowlist HTML fetch for Page Check via the central safeFetch helper:
 * - http/https only, no embedded credentials
 * - Host must match project domain or listed competitor domain
 * - DNS lookup blocks loopback, RFC1918 private, link-local, and cloud metadata ranges
 * - Pins the validated IP on the outbound TCP/TLS socket (prevents DNS rebinding)
 * - Re-resolves and re-validates every redirect hop against BOTH SSRF and domain allowlist (max 3)
 * - 5s timeout, 1 MB body cap, HTML content-type strictly enforced
 */
export async function safeFetchPageCheckHtml(
  rawUrl: string,
  allowedDomains: string[],
  deps: SafeFetchDeps = {}
): Promise<{ finalUrl: string; html: string }> {
  const result = await safeFetch(rawUrl, {
    ...deps,
    timeoutMs: deps.timeoutMs ?? PAGECHECK_TIMEOUT_MS,
    maxRedirects: deps.maxRedirects ?? PAGECHECK_MAX_REDIRECTS,
    maxBytes: deps.maxBytes ?? PAGECHECK_MAX_BYTES,
    allowedContentTypes: ['text/html', 'application/xhtml+xml'],
    requireContentType: true,
    onDisallowedContentType: 'throw',
    disallowedContentTypeMessage: 'Page Check only analyzes HTML web pages (text/html).',
    validateHopUrl: (parsed) => assertAllowedHost(parsed, allowedDomains),
    headers: {
      Accept: 'text/html,application/xhtml+xml;q=0.9',
      'User-Agent': 'SiteSeeingPageCheck/1.0 (+https://siteseeing.app)',
    },
    timeoutMessage: 'Page Check timed out after 5 seconds.',
    fetchFailedMessage: 'Could not reach the target page.',
    upstreamErrorPrefix: 'Target page',
  });

  return {
    finalUrl: result.finalUrl,
    html: result.body,
  };
}

/**
 * Safely checks whether /robots.txt or /sitemap.xml exists (HTTP 200) on the validated origin,
 * reusing the central safeFetch SSRF guard, IP pinning, and allowlist check on initial hop and redirects.
 */
export async function safeProbeOriginFile(
  originUrl: string,
  pathname: '/robots.txt' | '/sitemap.xml',
  allowedDomains: string[],
  deps: SafeFetchDeps = {}
): Promise<boolean> {
  try {
    const startTarget = new URL(pathname, originUrl).toString();
    const result = await safeFetch(startTarget, {
      ...deps,
      maxRedirects: deps.maxRedirects ?? PAGECHECK_MAX_REDIRECTS,
      timeoutMs: Math.min(deps.timeoutMs ?? 2500, PAGECHECK_TIMEOUT_MS),
      discardBody: true,
      validateHopUrl: (parsed) => assertAllowedHost(parsed, allowedDomains),
      headers: {
        Accept:
          pathname === '/robots.txt'
            ? 'text/plain,*/*;q=0.1'
            : 'application/xml,text/xml,*/*;q=0.1',
        'User-Agent': 'SiteSeeingPageCheck/1.0 (+https://siteseeing.app)',
      },
    });
    return result.ok;
  } catch {
    return false;
  }
}
