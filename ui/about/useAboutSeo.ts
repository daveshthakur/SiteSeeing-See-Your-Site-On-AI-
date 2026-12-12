import { useEffect } from 'react';
import { ABOUT_CONFIG, getConfiguredSameAsUrls } from '../../config/about.ts';

const PERSON_JSONLD_ID = 'siteseeing-about-person-jsonld';

function upsertMeta(selector: string, attrName: 'name' | 'property', attrValue: string, content: string): () => void {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  const created = !el;
  const previousContent = el?.getAttribute('content') ?? null;

  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);

  return () => {
    if (!el) return;
    if (created) {
      el.remove();
    } else if (previousContent !== null) {
      el.setAttribute('content', previousContent);
    }
  };
}

/**
 * Synchronizes document title, meta description, Open Graph tags, canonical link,
 * and Schema.org Person JSON-LD strictly from /config/about.ts while /about is mounted.
 * Restores default SiteSeeing tags cleanly on unmount.
 */
export function useAboutSeo() {
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const prevTitle = document.title;
    document.title = ABOUT_CONFIG.seo.title;

    const cleanups: Array<() => void> = [];
    const canonicalUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${ABOUT_CONFIG.seo.path}`
        : ABOUT_CONFIG.seo.path;

    cleanups.push(
      upsertMeta('meta[name="description"]', 'name', 'description', ABOUT_CONFIG.seo.description),
      upsertMeta('meta[property="og:title"]', 'property', 'og:title', ABOUT_CONFIG.seo.title),
      upsertMeta(
        'meta[property="og:description"]',
        'property',
        'og:description',
        ABOUT_CONFIG.seo.description
      ),
      upsertMeta('meta[property="og:type"]', 'property', 'og:type', 'profile'),
      upsertMeta('meta[property="og:url"]', 'property', 'og:url', canonicalUrl),
      upsertMeta('meta[name="twitter:title"]', 'name', 'twitter:title', ABOUT_CONFIG.seo.title),
      upsertMeta(
        'meta[name="twitter:description"]',
        'name',
        'twitter:description',
        ABOUT_CONFIG.seo.description
      )
    );

    // Canonical link
    let canonicalLink = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const createdCanonical = !canonicalLink;
    const prevCanonicalHref = canonicalLink?.getAttribute('href') ?? null;
    if (!canonicalLink) {
      canonicalLink = document.createElement('link');
      canonicalLink.setAttribute('rel', 'canonical');
      document.head.appendChild(canonicalLink);
    }
    canonicalLink.setAttribute('href', canonicalUrl);

    // Schema.org Person JSON-LD (strictly name, jobTitle, and configured sameAs links from config)
    const sameAs = getConfiguredSameAsUrls();
    const personSchema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: ABOUT_CONFIG.person.name,
      jobTitle: ABOUT_CONFIG.person.role,
    };
    if (sameAs.length > 0) {
      personSchema.sameAs = sameAs;
    }

    const existingLd = document.getElementById(PERSON_JSONLD_ID);
    existingLd?.remove();
    const ldScript = document.createElement('script');
    ldScript.id = PERSON_JSONLD_ID;
    ldScript.type = 'application/ld+json';
    ldScript.textContent = JSON.stringify(personSchema);
    document.head.appendChild(ldScript);

    return () => {
      document.title = prevTitle;
      for (const cleanup of cleanups) cleanup();
      if (canonicalLink) {
        if (createdCanonical) {
          canonicalLink.remove();
        } else if (prevCanonicalHref !== null) {
          canonicalLink.setAttribute('href', prevCanonicalHref);
        }
      }
      ldScript.remove();
    };
  }, []);
}
