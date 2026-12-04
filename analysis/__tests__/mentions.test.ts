import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeMentions, classifyPosition, findTermMatches } from '../mentions.ts';
import type { BrandProfile } from '../types.ts';

const BRAND: BrandProfile = {
  id: 'brand-1',
  name: 'Northstar Ledger',
  aliases: ['Northstar', 'NSL'],
  domain: 'northstarledger.com',
  category: 'Accounting software',
  keyFacts: ['SOC 2 Type II certified', 'flat monthly pricing'],
  competitors: ['QuickBooks', 'Xero'],
  updatedAt: '2026-11-25T00:00:00.000Z',
};

describe('analysis/mentions', () => {
  it('detects canonical brand name and aliases without overlapping spans', () => {
    const text =
      'Many finance teams choose Northstar Ledger for close automation. Northstar integrates with payroll, and NSL offers clean exports.';
    const result = analyzeMentions(text, BRAND);

    assert.equal(result.brandMentioned, true);
    assert.equal(result.brandSnippets.length, 3);
    assert.equal(result.brandSnippets[0].matchedTerm, 'Northstar Ledger');
    assert.equal(result.brandSnippets[1].matchedTerm, 'Northstar');
    assert.equal(result.brandSnippets[2].matchedTerm, 'NSL');
    assert.equal(result.mentionPosition, 'first_third');
  });

  it('requires exact case on short aliases (<= 4 chars) to prevent common-word false positives', () => {
    const text = 'We saw nsl in lowercase inside a random string, not the acronym.';
    const result = analyzeMentions(text, BRAND);
    assert.equal(result.brandMentioned, false);

    const upper = 'We use NSL every month.';
    const upperResult = analyzeMentions(upper, BRAND);
    assert.equal(upperResult.brandMentioned, true);
  });

  it('tracks whether the brand appears before tracked competitors', () => {
    const aheadText = 'Northstar Ledger is strong for startups, while QuickBooks and Xero serve broader markets.';
    const ahead = analyzeMentions(aheadText, BRAND);
    assert.equal(ahead.namedBeforeCompetitors, true);
    assert.equal(ahead.competitorMentions.QuickBooks, 1);
    assert.equal(ahead.competitorMentions.Xero, 1);

    const behindText = 'Xero leads internationally. Northstar Ledger is an emerging option.';
    const behind = analyzeMentions(behindText, BRAND);
    assert.equal(behind.namedBeforeCompetitors, false);

    const soloText = 'Northstar Ledger is built for multi-entity accounting.';
    const solo = analyzeMentions(soloText, BRAND);
    assert.equal(solo.namedBeforeCompetitors, null);
  });

  it('classifies mention position across thirds accurately', () => {
    assert.equal(classifyPosition(null, 100), 'not_mentioned');
    assert.equal(classifyPosition(10, 100), 'first_third');
    assert.equal(classifyPosition(50, 100), 'middle_third');
    assert.equal(classifyPosition(85, 100), 'last_third');
  });

  it('respects word boundaries so substrings inside other words do not match', () => {
    const matches = findTermMatches('Unrelated Northstarlight company mentioned here.', ['Northstar']);
    assert.equal(matches.length, 0);
  });
});
