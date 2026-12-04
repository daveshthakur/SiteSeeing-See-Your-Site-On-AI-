import type { Citation } from './types.ts';
import { domainsMatch, normalizeDomain } from './normalize.ts';

const INLINE_URL_REGEX = /https?:\/\/[^\s)\]>,"'`]+/gi;

function cleanUrlTrailingPunctuation(url: string): string {
  return url.replace(/[.,;:!?]+$/, '');
}

export function extractInlineCitations(text: string, brandDomain: string): Citation[] {
  const matches = text.match(INLINE_URL_REGEX) ?? [];
  const seen = new Set<string>();
  const citations: Citation[] = [];

  for (const raw of matches) {
    const url = cleanUrlTrailingPunctuation(raw);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const domain = normalizeDomain(url);
    if (!domain) continue;
    citations.push({
      url,
      domain,
      sourceType: 'inline_url',
      isBrandDomain: domainsMatch(domain, brandDomain),
    });
  }

  return citations;
}

export function mergeCitations(
  existingCitations: Citation[],
  text: string,
  brandDomain: string
): Citation[] {
  const byUrl = new Map<string, Citation>();

  for (const c of existingCitations) {
    const cleanUrl = cleanUrlTrailingPunctuation(c.url.trim());
    if (!cleanUrl) continue;
    const domain = normalizeDomain(c.domain || cleanUrl);
    byUrl.set(cleanUrl, {
      ...c,
      url: cleanUrl,
      domain,
      isBrandDomain: domainsMatch(domain, brandDomain),
    });
  }

  for (const inline of extractInlineCitations(text, brandDomain)) {
    if (!byUrl.has(inline.url)) {
      byUrl.set(inline.url, inline);
    }
  }

  return Array.from(byUrl.values());
}

export function getBrandCitations(citations: Citation[], brandDomain: string): Citation[] {
  return citations.filter((c) => c.isBrandDomain || domainsMatch(c.domain, brandDomain));
}
