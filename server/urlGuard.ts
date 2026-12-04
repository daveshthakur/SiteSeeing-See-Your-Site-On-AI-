import {
  DEFAULT_SAFE_FETCH_MAX_BYTES,
  DEFAULT_SAFE_FETCH_MAX_REDIRECTS,
  DEFAULT_SAFE_FETCH_TIMEOUT_MS,
  safeFetch,
  type SafeFetchDeps,
} from './safeFetch.ts';

export {
  UrlGuardError,
  isPrivateOrReservedIp,
  validateAndResolveExternalUrl,
  validateExternalUrl,
  type DnsLookupAddress,
  type DnsLookupFn,
  type FetchFn,
  type PinnedTransportFn,
  type PinnedTransportRequest,
  type PinnedTransportResponse,
  type ResolvedExternalTarget,
  type SafeFetchDeps,
} from './safeFetch.ts';

export const LINK_PREVIEW_MAX_REDIRECTS = DEFAULT_SAFE_FETCH_MAX_REDIRECTS;
export const LINK_PREVIEW_TIMEOUT_MS = DEFAULT_SAFE_FETCH_TIMEOUT_MS;
export const LINK_PREVIEW_MAX_BYTES = DEFAULT_SAFE_FETCH_MAX_BYTES; // 512 KB

export interface SafeLinkPreviewData {
  url: string;
  domain: string;
  title: string;
  description: string;
  image: string | null;
  favicon: string | null;
}

/**
 * Performs an SSRF-hardened GET request for Link Preview via the central safeFetch helper:
 * - Validates initial URL + DNS and pins the resolved IP on the socket
 * - Re-resolves and re-validates every redirect hop (max 3 redirects)
 * - Enforces 5s timeout, 512 KB max read limit, and HTML/plain-text content-type allowlist
 */
export async function safeFetchHtml(
  rawUrl: string,
  deps: SafeFetchDeps = {}
): Promise<{ finalUrl: string; html: string }> {
  const result = await safeFetch(rawUrl, {
    ...deps,
    timeoutMs: deps.timeoutMs ?? LINK_PREVIEW_TIMEOUT_MS,
    maxRedirects: deps.maxRedirects ?? LINK_PREVIEW_MAX_REDIRECTS,
    maxBytes: deps.maxBytes ?? LINK_PREVIEW_MAX_BYTES,
    allowedContentTypes: ['text/html', 'application/xhtml+xml', 'text/plain'],
    requireContentType: false,
    onDisallowedContentType: 'empty',
    headers: {
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      'User-Agent': 'SiteSeeingLinkPreview/1.0 (+https://siteseeing.app)',
    },
    timeoutMessage: 'Preview request timed out after 5 seconds.',
    fetchFailedMessage: 'Could not reach the target website.',
    upstreamErrorPrefix: 'Website',
  });

  return {
    finalUrl: result.finalUrl,
    html: result.body,
  };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    });
}

function sanitizePlainText(raw: string | null | undefined, maxLen: number): string {
  if (!raw) return '';
  const withoutTags = raw.replace(/<[^>]*>/g, ' ');
  const decoded = decodeHtmlEntities(withoutTags);
  const cleaned = decoded
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(tag)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = val;
  }
  return attrs;
}

function resolveHttpsOnlyUrl(candidate: string | null | undefined, baseUrl: string): string | null {
  if (!candidate) return null;
  const trimmed = decodeHtmlEntities(candidate.trim());
  if (!trimmed) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'https:') return null;
    if (resolved.username || resolved.password) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

/**
 * Extracts ONLY og:title, og:description, og:image, twitter:image, <title>, and favicon link.
 * Returns sanitized plain strings and accepts image/favicon URLs ONLY if https:.
 */
export function parseSafeLinkMetadata(html: string, finalUrl: string): SafeLinkPreviewData {
  const parsedFinal = new URL(finalUrl);
  const domain = parsedFinal.hostname.replace(/^www\./i, '');

  let ogTitle = '';
  let ogDescription = '';
  let metaDescription = '';
  let ogImage = '';
  let twitterImage = '';
  let faviconHref = '';

  const headSlice = html.slice(0, 128 * 1024);

  const metaMatches = headSlice.match(/<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi) ?? [];
  for (const tag of metaMatches) {
    const attrs = parseAttributes(tag);
    const prop = (attrs.property || attrs.name || '').toLowerCase().trim();
    const content = attrs.content || '';
    if (!prop || !content) continue;

    if (prop === 'og:title' && !ogTitle) ogTitle = content;
    else if (prop === 'og:description' && !ogDescription) ogDescription = content;
    else if (prop === 'description' && !metaDescription) metaDescription = content;
    else if (prop === 'og:image' && !ogImage) ogImage = content;
    else if ((prop === 'twitter:image' || prop === 'twitter:image:src') && !twitterImage) {
      twitterImage = content;
    }
  }

  const titleMatch = headSlice.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const htmlTitle = titleMatch ? titleMatch[1] : '';

  const linkMatches = headSlice.match(/<link\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi) ?? [];
  for (const tag of linkMatches) {
    const attrs = parseAttributes(tag);
    const rel = (attrs.rel || '').toLowerCase();
    if (
      attrs.href &&
      (rel === 'icon' ||
        rel === 'shortcut icon' ||
        rel.split(/\s+/).includes('icon') ||
        rel === 'apple-touch-icon')
    ) {
      faviconHref = attrs.href;
      if (rel === 'icon' || rel === 'shortcut icon') break;
    }
  }

  const title = sanitizePlainText(ogTitle || htmlTitle, 140) || domain;
  const description = sanitizePlainText(ogDescription || metaDescription, 240);
  const image =
    resolveHttpsOnlyUrl(ogImage, finalUrl) ?? resolveHttpsOnlyUrl(twitterImage, finalUrl);
  const favicon =
    resolveHttpsOnlyUrl(faviconHref, finalUrl) ??
    (parsedFinal.protocol === 'https:' ? `${parsedFinal.origin}/favicon.ico` : null);

  return {
    url: finalUrl,
    domain,
    title,
    description,
    image,
    favicon,
  };
}
