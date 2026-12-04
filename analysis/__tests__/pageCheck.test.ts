import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyzePageHtml, sanitizePageSnippet } from '../pageCheck.ts';

function buildGoodHtml(): string {
  const repeatedFacts =
    'Harbor Metrics is a privacy-first web analytics platform for SaaS teams that requires no cookies, offers EU hosting in Frankfurt, and supports GDPR compliance out of the box. ' +
    'Teams use Harbor Metrics to monitor traffic, conversion funnels, and retention without slow tracking scripts or invasive consent banners. '.repeat(
      14
    );

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Harbor Metrics — Privacy-first web analytics for SaaS teams</title>
    <meta name="description" content="Harbor Metrics provides cookieless, GDPR-ready web analytics hosted in the EU for modern SaaS product teams." />
    <link rel="canonical" href="https://harbormetrics.com/" />
    <meta name="robots" content="index,follow" />
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", "name": "Harbor Metrics", "url": "https://harbormetrics.com" },
          { "@type": "FAQPage", "mainEntity": [] }
        ]
      }
    </script>
  </head>
  <body>
    <header>
      <nav>
        <a href="/pricing">Pricing</a>
        <a href="/docs">Docs</a>
        <a href="https://harbormetrics.com/security">Security</a>
        <a href="https://external.example.org/blog">External</a>
      </nav>
    </header>
    <main>
      <h1>Harbor Metrics: Cookieless Web Analytics</h1>
      <p>${repeatedFacts}</p>
      <img src="/hero.png" alt="Harbor Metrics dashboard overview" />
      <img src="/chart.png" alt="Retention chart" />
      <h2>Frequently Asked Questions</h2>
      <h3>Does Harbor Metrics require cookie banners?</h3>
      <p>No. Harbor Metrics uses cookieless measurement so teams avoid consent banners.</p>
      <h3>Where is Harbor Metrics data hosted?</h3>
      <p>All customer analytics data is stored in EU hosting centers in Frankfurt.</p>
      <h3>How does pricing scale for growing teams?</h3>
      <p>Plans scale transparently by monthly pageviews.</p>
    </main>
  </body>
</html>`;
}

describe('Feature D Part 1 — Pure Page Check rules (all 14 checks, zero 0-100 score)', () => {
  it('passes all 14 checks on a well-structured HTML page and never exposes a 0-100 score', () => {
    const result = analyzePageHtml({
      url: 'https://harbormetrics.com/',
      html: buildGoodHtml(),
      brandName: 'Harbor Metrics',
      brandAliases: ['HarborMetrics'],
      keyFacts: ['no cookies', 'EU hosting'],
      hasRobotsTxt: true,
      hasSitemapXml: true,
    });

    assert.equal(result.findings.length, 14);
    assert.equal(result.counts.high, 0);
    assert.equal(result.counts.medium, 0);
    assert.equal(result.counts.low, 0);
    assert.equal(result.counts.passed, 14);
    assert.equal('score' in (result as unknown as Record<string, unknown>), false);

    assert.equal(result.metrics.h1Count, 1);
    assert.equal(result.metrics.headingOrderValid, true);
    assert.equal(result.metrics.hasCanonical, true);
    assert.equal(result.metrics.isNoindex, false);
    assert.deepEqual(result.metrics.jsonLdTypes.sort(), ['FAQPage', 'Organization']);
    assert.equal(result.metrics.hasQaStructure, true);
    assert.equal(result.metrics.imageAltPercent, 100);
    assert.equal(result.metrics.internalLinkCount, 3);
    assert.ok(result.metrics.wordCount >= 300);
    assert.deepEqual(result.metrics.keyFactsMissing, []);
    assert.equal(result.metrics.first150WordsNamedBrand, true);
    assert.equal(result.metrics.first150WordsExplainsWhatItIs, true);

    const heuristicFinding = result.findings.find(
      (f) => f.ruleKey === 'first_150_words_clarity'
    );
    assert.ok(heuristicFinding);
    assert.equal(heuristicFinding.isHeuristic, true);
  });

  it('flags missing title, missing meta description, multiple H1s, skipped heading levels, noindex, missing canonical, missing JSON-LD, low alt coverage, low word count, missing key facts, and missing robots/sitemap', () => {
    const badHtml = `<!doctype html>
<html>
  <head>
    <meta name="robots" content="noindex, nofollow" />
  </head>
  <body>
    <h1>First Heading</h1>
    <h1>Second Heading</h1>
    <h4>Skipped H2 and H3</h4>
    <p>Welcome to our site. Everything is great and fast.</p>
    <img src="/a.png" />
    <img src="/b.png" alt="One alt" />
    <a href="/only-one">Link</a>
  </body>
</html>`;

    const result = analyzePageHtml({
      url: 'https://harbormetrics.com/landing',
      html: badHtml,
      brandName: 'Harbor Metrics',
      keyFacts: ['no cookies', 'EU hosting', 'SOC 2'],
      hasRobotsTxt: false,
      hasSitemapXml: false,
    });

    const byRule = new Map(result.findings.map((f) => [f.ruleKey, f]));

    assert.equal(byRule.get('title')?.passed, false);
    assert.equal(byRule.get('title')?.severity, 'High');

    assert.equal(byRule.get('meta_description')?.passed, false);
    assert.equal(byRule.get('meta_description')?.severity, 'Medium');

    assert.equal(byRule.get('h1_count')?.passed, false);
    assert.equal(byRule.get('h1_count')?.severity, 'Medium');
    assert.equal(result.metrics.h1Count, 2);

    assert.equal(byRule.get('heading_hierarchy')?.passed, false);
    assert.equal(result.metrics.headingOrderValid, false);

    assert.equal(byRule.get('canonical')?.passed, false);
    assert.equal(result.metrics.hasCanonical, false);

    assert.equal(byRule.get('robots_meta')?.passed, false);
    assert.equal(byRule.get('robots_meta')?.severity, 'High');
    assert.equal(result.metrics.isNoindex, true);

    assert.equal(byRule.get('json_ld')?.passed, false);
    assert.equal(byRule.get('json_ld')?.category, 'structured_data');

    assert.equal(byRule.get('qa_structure')?.passed, false);

    assert.equal(byRule.get('image_alt')?.passed, false);
    assert.equal(result.metrics.imageAltPercent, 50);

    assert.equal(byRule.get('internal_links')?.passed, false);
    assert.equal(result.metrics.internalLinkCount, 1);

    assert.equal(byRule.get('word_count')?.passed, false);

    assert.equal(byRule.get('key_facts_on_page')?.passed, false);
    assert.equal(byRule.get('key_facts_on_page')?.severity, 'High');
    assert.equal(result.metrics.keyFactsMissing.length, 3);

    assert.equal(byRule.get('first_150_words_clarity')?.passed, false);
    assert.equal(byRule.get('first_150_words_clarity')?.isHeuristic, true);

    assert.equal(byRule.get('robots_txt_and_sitemap')?.passed, false);
    assert.equal(result.metrics.hasRobotsTxt, false);
    assert.equal(result.metrics.hasSitemapXml, false);
  });

  it('flags zero H1 as High severity and handles short/long titles cleanly', () => {
    const html = `<html><head><title>Short</title><meta name="description" content="Too short desc" /></head><body><h2>Only H2</h2><p>Body text.</p></body></html>`;
    const result = analyzePageHtml({
      url: 'https://harbormetrics.com/about',
      html,
      brandName: 'Harbor Metrics',
    });

    const titleFinding = result.findings.find((f) => f.ruleKey === 'title');
    const h1Finding = result.findings.find((f) => f.ruleKey === 'h1_count');
    const metaFinding = result.findings.find((f) => f.ruleKey === 'meta_description');

    assert.equal(titleFinding?.passed, false);
    assert.equal(titleFinding?.severity, 'Medium');
    assert.equal(h1Finding?.passed, false);
    assert.equal(h1Finding?.severity, 'High');
    assert.equal(metaFinding?.passed, false);
    assert.equal(metaFinding?.severity, 'Low');
  });

  it('sanitizes XSS script tags and angle brackets out of evidence snippets and body excerpts', () => {
    const maliciousHtml = `<html>
      <head>
        <title>Harbor <script>alert(1)</script> Metrics</title>
        <meta name="description" content="<img src=x onerror=alert(1)> Cookieless analytics" />
      </head>
      <body>
        <h1>Harbor Metrics <script>alert("xss")</script></h1>
        <p>Harbor Metrics is a platform. <script>window.pwn=1</script> Built for SaaS.</p>
      </body>
    </html>`;

    const result = analyzePageHtml({
      url: 'https://harbormetrics.com/xss',
      html: maliciousHtml,
      brandName: 'Harbor Metrics',
    });

    const serialized = JSON.stringify(result);
    assert.equal(serialized.includes('<script'), false);
    assert.equal(serialized.includes('onerror='), false);
    assert.equal(sanitizePageSnippet('<b>Hello</b> <script>alert(1)</script>'), 'Hello');
  });
});
