import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractInlineCitations, getBrandCitations, mergeCitations } from '../citations.ts';

describe('analysis/citations', () => {
  it('extracts inline URLs and matches subdomains against canonical brand domain', () => {
    const text =
      'Compare docs at https://docs.northstarledger.com/pricing. and independent reviews at https://g2.com/products/northstar.';
    const citations = extractInlineCitations(text, 'www.northstarledger.com');

    assert.equal(citations.length, 2);
    assert.equal(citations[0].url, 'https://docs.northstarledger.com/pricing');
    assert.equal(citations[0].domain, 'docs.northstarledger.com');
    assert.equal(citations[0].isBrandDomain, true);
    assert.equal(citations[1].isBrandDomain, false);
  });

  it('merges grounding chunks and inline URLs without duplicating links', () => {
    const existing = [
      {
        url: 'https://northstarledger.com/security',
        domain: 'northstarledger.com',
        title: 'Security Overview',
        sourceType: 'grounding_chunk' as const,
        isBrandDomain: true,
      },
    ];
    const text =
      'Details at https://northstarledger.com/security and https://xero.com/pricing.';
    const merged = mergeCitations(existing, text, 'northstarledger.com');

    assert.equal(merged.length, 2);
    assert.equal(merged[0].sourceType, 'grounding_chunk');
    assert.equal(merged[0].title, 'Security Overview');
    assert.equal(getBrandCitations(merged, 'northstarledger.com').length, 1);
  });
});
