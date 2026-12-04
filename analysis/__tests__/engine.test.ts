import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  brandDomainCited,
  detectMentions,
  domainsFrom,
  extractUrls,
  firstPosition,
  keyFactsCovered,
  rate,
  stability,
  wilson95,
} from '../engine.ts';

describe('Phase 1B analysis engine — detectMentions', () => {
  it('1. matches brand case-insensitively', () => {
    const res = detectMentions('Many teams evaluate acme and ACME alongside others.', 'Acme', []);
    assert.equal(res.mentioned, true);
    assert.equal(res.count, 2);
  });

  it('2. matches configured aliases case-insensitively', () => {
    const res = detectMentions('We switched to AcmeDB and later tried acme.io.', 'Acme Analytics', [
      'AcmeDB',
      'Acme.io',
    ]);
    assert.equal(res.mentioned, true);
    assert.equal(res.count, 2);
    assert.deepEqual(
      res.matches.map((m) => m.matchedText),
      ['AcmeDB', 'acme.io']
    );
  });

  it('3. does NOT match "Acme" inside "Acmeville"', () => {
    const res = detectMentions('Acmeville is a small town near the border.', 'Acme', []);
    assert.equal(res.mentioned, false);
    assert.equal(res.count, 0);
  });

  it('4. does NOT match "Acme" inside prefix/suffix or snake_case words', () => {
    const res = detectMentions('SuperAcme and my_acme_tool are unrelated packages.', 'Acme', []);
    assert.equal(res.mentioned, false);
    assert.equal(res.count, 0);
  });

  it('5. handles surrounding punctuation cleanly', () => {
    const res = detectMentions('Top picks: (Acme), "Acme," and finally Acme!', 'Acme', []);
    assert.equal(res.mentioned, true);
    assert.equal(res.count, 3);
  });

  it('6. handles straight and curly English possessives (Brand\'s and Brand’s)', () => {
    const res = detectMentions(
      "Acme's pricing is transparent, and Acme’s documentation is easy to follow.",
      'Acme',
      []
    );
    assert.equal(res.mentioned, true);
    assert.equal(res.count, 2);
    assert.deepEqual(
      res.matches.map((m) => m.matchedText),
      ["Acme's", 'Acme’s']
    );
  });

  it('7. does not match possessive-like prefix inside another word', () => {
    const res = detectMentions("Acme'sBest is not a valid possessive boundary.", 'Acme', []);
    assert.equal(res.mentioned, false);
  });

  it('8. deduplicates overlapping longer brand name and shorter alias spans', () => {
    const res = detectMentions('Acme Analytics leads the report; Acme also publishes benchmarks.', 'Acme Analytics', [
      'Acme',
    ]);
    assert.equal(res.count, 2);
    assert.equal(res.matches[0].matchedText, 'Acme Analytics');
    assert.equal(res.matches[1].matchedText, 'Acme');
  });

  it('9. matches brand names containing punctuation such as Next.js', () => {
    const res = detectMentions('Developers often deploy Next.js on edge networks.', 'Next.js', []);
    assert.equal(res.mentioned, true);
    assert.equal(res.count, 1);
  });

  it('10. returns empty result on empty text or empty brand', () => {
    assert.deepEqual(detectMentions('', 'Acme', ['AC']), { mentioned: false, count: 0, matches: [] });
    assert.deepEqual(detectMentions('Acme is great', '', []), { mentioned: false, count: 0, matches: [] });
  });
});

describe('Phase 1B analysis engine — firstPosition', () => {
  it('11. returns 1 when brand appears and no competitors appear', () => {
    const pos = firstPosition('Acme is designed for lean engineering teams.', 'Acme', ['Linear', 'Jira']);
    assert.equal(pos, 1);
  });

  it('12. returns 1 when brand appears before all competitors', () => {
    const pos = firstPosition('Try Acme first, then compare Linear and Jira.', 'Acme', ['Linear', 'Jira']);
    assert.equal(pos, 1);
  });

  it('13. returns 2 when one competitor appears before brand', () => {
    const pos = firstPosition('Linear is popular, followed by Acme and Jira.', 'Acme', ['Linear', 'Jira']);
    assert.equal(pos, 2);
  });

  it('14. counts unique earlier competitors only once even if repeated', () => {
    const pos = firstPosition(
      'Jira and Jira Enterprise are common. Linear is fast. Acme is newer.',
      'Acme',
      ['Jira', 'Linear']
    );
    assert.equal(pos, 3);
  });

  it('15. returns null when brand is absent even if competitors are mentioned', () => {
    const pos = firstPosition('Linear and Jira dominate issue tracking.', 'Acme', ['Linear', 'Jira']);
    assert.equal(pos, null);
  });

  it('16. accepts competitor objects ({ name, domain }) and brand aliases', () => {
    const pos = firstPosition(
      'Xero is common internationally, while NSL focuses on startups.',
      'Northstar Ledger',
      [{ name: 'Xero' }, { name: 'QuickBooks' }],
      ['NSL']
    );
    assert.equal(pos, 2);
  });
});

describe('Phase 1B analysis engine — extractUrls, domainsFrom, brandDomainCited', () => {
  it('17. extracts URLs with trailing sentence punctuation stripped', () => {
    const text =
      'Read docs at https://acme.com/pricing. Also check (https://docs.acme.com/start), and https://other.io/faq?ref=1!';
    const urls = extractUrls(text);
    assert.deepEqual(urls, [
      'https://acme.com/pricing',
      'https://docs.acme.com/start',
      'https://other.io/faq?ref=1',
    ]);
  });

  it('18. preserves balanced parentheses in Wikipedia-style URLs while stripping trailing period', () => {
    const text = 'Background: https://en.wikipedia.org/wiki/Acme_(company).';
    assert.deepEqual(extractUrls(text), ['https://en.wikipedia.org/wiki/Acme_(company)']);
  });

  it('19. extracts URLs from Markdown links and deduplicates repeated URLs', () => {
    const text =
      'See [Acme](https://acme.com/guide) and again at https://acme.com/guide.';
    assert.deepEqual(extractUrls(text), ['https://acme.com/guide']);
  });

  it('20. domainsFrom strips www., lowercases hostnames, deduplicates, and ignores invalid inputs', () => {
    const domains = domainsFrom([
      'https://WWW.Acme.com/a',
      'https://acme.com/b',
      'https://docs.acme.com/c',
      'not-a-url',
      '',
    ]);
    assert.deepEqual(domains, ['acme.com', 'docs.acme.com']);
  });

  it('21. brandDomainCited matches exact domain and www. variant', () => {
    assert.equal(brandDomainCited(['https://www.acme.com/about'], 'acme.com'), true);
    assert.equal(brandDomainCited(['https://acme.com'], 'https://www.acme.com/'), true);
  });

  it('22. brandDomainCited matches nested subdomains', () => {
    assert.equal(brandDomainCited(['https://docs.eu.acme.com/security'], 'acme.com'), true);
  });

  it('23. brandDomainCited rejects lookalike suffix domains and empty inputs', () => {
    assert.equal(brandDomainCited(['https://notacme.com/review'], 'acme.com'), false);
    assert.equal(brandDomainCited(['https://fake-acme.com'], 'acme.com'), false);
    assert.equal(brandDomainCited([], 'acme.com'), false);
    assert.equal(brandDomainCited(['https://acme.com'], ''), false);
  });
});

describe('Phase 1B analysis engine — rate, wilson95, stability', () => {
  it('24. rate returns successes, total, and decimal rate for normal samples', () => {
    assert.deepEqual(rate(4, 5), { successes: 4, total: 5, rate: 0.8 });
  });

  it('25. rate handles zero-sample division safely without NaN', () => {
    assert.deepEqual(rate(0, 0), { successes: 0, total: 0, rate: 0 });
    assert.deepEqual(rate(3, 0), { successes: 0, total: 0, rate: 0 });
  });

  it('26. wilson95 handles zero-sample division safely', () => {
    assert.deepEqual(wilson95(0, 0), { low: 0, high: 0 });
  });

  it('27. wilson95 matches reference intervals for 0/5, 3/5, 5/5, and 2/3', () => {
    const fmt = (s: number, n: number) => {
      const { low, high } = wilson95(s, n);
      return [low.toFixed(2), high.toFixed(2)];
    };
    assert.deepEqual(fmt(0, 5), ['0.00', '0.43']);
    assert.deepEqual(fmt(3, 5), ['0.23', '0.88']);
    assert.deepEqual(fmt(5, 5), ['0.57', '1.00']);
    assert.deepEqual(fmt(2, 3), ['0.21', '0.94']);
  });

  it('28. wilson95 pins exact boundaries at 0/n (low === 0) and n/n (high === 1)', () => {
    const zero = wilson95(0, 5);
    assert.equal(zero.low, 0);
    assert.ok(zero.high > 0);

    const full = wilson95(5, 5);
    assert.ok(full.low < 1);
    assert.equal(full.high, 1);
  });

  it('29. wilson95 narrows as sample size increases at the same proportion', () => {
    const small = wilson95(4, 5);
    const large = wilson95(40, 50);
    assert.ok(large.high - large.low < small.high - small.low);
  });

  it('30. stability returns too_few when fewer than 3 samples exist', () => {
    assert.equal(stability([]), 'too_few');
    assert.equal(stability([true]), 'too_few');
    assert.equal(stability([true, true]), 'too_few');
  });

  it('31. stability returns consistent when 3+ samples agree (all true or all false)', () => {
    assert.equal(stability([true, true, true]), 'consistent');
    assert.equal(stability([false, false, false, false]), 'consistent');
  });

  it('32. stability returns mixed when 3+ samples disagree', () => {
    assert.equal(stability([true, false, true]), 'mixed');
    assert.equal(stability([false, false, true]), 'mixed');
  });
});

describe('Phase 1B analysis engine — keyFactsCovered', () => {
  it('33. matches exact phrase case-insensitively and punctuation-tolerantly', () => {
    const res = keyFactsCovered(
      'Acme provides SOC 2 Type II certified hosting and flat monthly pricing.',
      ['soc 2 type ii certified', 'Flat monthly pricing', 'On-premise appliance']
    );
    assert.deepEqual(res.covered, ['soc 2 type ii certified', 'Flat monthly pricing']);
    assert.deepEqual(res.missing, ['On-premise appliance']);
    assert.equal(res.details[0].matchType, 'exact_phrase');
  });

  it('34. falls back to >=70% meaningful keyword overlap for paraphrased facts', () => {
    const res = keyFactsCovered(
      'Teams pick Kestrel because upgrades happen with zero downtime on Postgres clusters.',
      ['Zero-downtime Postgres upgrades']
    );
    assert.deepEqual(res.covered, ['Zero-downtime Postgres upgrades']);
    assert.equal(res.details[0].matchType, 'keyword_overlap');
  });

  it('35. does not match when keyword overlap is below 70%', () => {
    const res = keyFactsCovered('The platform runs in the cloud with fast dashboards.', [
      'EU data residency with Frankfurt clusters',
    ]);
    assert.deepEqual(res.covered, []);
    assert.deepEqual(res.missing, ['EU data residency with Frankfurt clusters']);
  });
});
