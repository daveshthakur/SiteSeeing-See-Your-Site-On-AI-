import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BRIEF_DISCLAIMER,
  BRIEF_SEARCH_VOLUME_NOTE,
  buildContentBriefCards,
  extractCompetitorAnswerPhrases,
} from '../contentBriefs.ts';
import { createMockProject } from '../mockProject.ts';
import type { SightlineProject } from '../types.ts';

describe('Feature D Part 2 — Rule-based Content Brief Cards & n-gram extractor', () => {
  it('extracts stop-word-filtered phrases from competitor-naming answers with accurate answer counts', () => {
    const project: SightlineProject = {
      schemaVersion: 1,
      updatedAt: '2026-11-29T00:00:00.000Z',
      brand: {
        name: 'Harbor Metrics',
        aliases: [],
        domain: 'harbormetrics.com',
        keyFacts: ['no cookies', 'EU hosting'],
        competitors: [{ id: 'c1', name: 'Plausible', domain: 'plausible.io' }],
      },
      prompts: [
        {
          id: 'p1',
          text: 'What is the best lightweight analytics platform?',
          intent: 'discovery',
          createdAt: '2026-11-29T00:00:00.000Z',
        },
      ],
      answers: [
        {
          id: 'a1',
          promptId: 'p1',
          promptText: 'What is the best lightweight analytics platform?',
          engineLabel: 'ChatGPT',
          sampleNumber: 1,
          mode: 'pasted',
          text: 'Plausible offers lightweight script performance, cookieless tracking, transparent pricing, and GDPR compliance at https://plausible.io/privacy.',
          capturedAt: '2026-11-29T00:00:00.000Z',
          urls: ['https://plausible.io/privacy'],
        },
        {
          id: 'a2',
          promptId: 'p1',
          promptText: 'What is the best lightweight analytics platform?',
          engineLabel: 'Claude',
          sampleNumber: 1,
          mode: 'pasted',
          text: 'Many SaaS founders pick Plausible for lightweight script size, cookieless tracking, real-time dashboards, and transparent pricing.',
          capturedAt: '2026-11-29T00:00:00.000Z',
          urls: ['https://plausible.io/docs'],
        },
      ],
    };

    const phrases = extractCompetitorAnswerPhrases(project.answers, project);
    assert.ok(phrases.length >= 8 && phrases.length <= 12);

    const lowerPhrases = phrases.map((p) => p.phrase);
    // Stop words and competitor/brand names must be excluded
    assert.equal(lowerPhrases.includes('plausible'), false);
    assert.equal(lowerPhrases.includes('the'), false);
    assert.equal(lowerPhrases.includes('and'), false);

    // Recurring phrases across both answers should have answerCount === 2
    const cookieless = phrases.find((p) => p.phrase.includes('cookieless'));
    assert.ok(cookieless);
    assert.equal(cookieless.answerCount, 2);
  });

  it('generates brief cards for competitor-named/brand-absent, missing key facts, and inconsistent mentions with valid FAQPage JSON-LD', () => {
    const project = createMockProject();
    const cards = buildContentBriefCards(project);

    assert.ok(cards.length >= 2);
    const gapTypes = new Set(cards.map((c) => c.gapType));
    assert.ok(gapTypes.has('competitor_named_brand_absent'));

    for (const card of cards) {
      assert.ok(card.targetQuestion.length > 0);
      assert.ok(['comparison', 'faq', 'facts_page'].includes(card.recommendedPageType));
      assert.ok(card.headingOutline.length >= 4);
      assert.ok(card.faqIdeas.length >= 3);
      assert.ok(card.evidenceAnswerIds.length >= 1);
      assert.equal(card.disclaimer, BRIEF_DISCLAIMER);
      assert.equal(card.searchVolumeNote, BRIEF_SEARCH_VOLUME_NOTE);

      // Own domain should not appear in competitorCitationDomains
      assert.equal(
        card.competitorCitationDomains.some((d) => d.domain.includes(project.brand.domain)),
        false
      );

      // FAQPage JSON-LD must parse cleanly as valid Schema.org JSON-LD
      const parsed = JSON.parse(card.faqSchemaJsonLd) as {
        '@context': string;
        '@type': string;
        mainEntity: Array<{ '@type': string; name: string }>;
      };
      assert.equal(parsed['@context'], 'https://schema.org');
      assert.equal(parsed['@type'], 'FAQPage');
      assert.ok(Array.isArray(parsed.mainEntity) && parsed.mainEntity.length >= 3);
    }
  });

  it('builds key_facts_missing and inconsistent_mentions briefs explicitly when those gaps occur', () => {
    const project: SightlineProject = {
      schemaVersion: 1,
      updatedAt: '2026-11-29T00:00:00.000Z',
      brand: {
        name: 'Harbor Metrics',
        aliases: [],
        domain: 'harbormetrics.com',
        keyFacts: ['EU hosting', 'SOC 2 certified'],
        competitors: [{ id: 'c1', name: 'Fathom', domain: 'usefathom.com' }],
      },
      prompts: [
        {
          id: 'p_inc',
          text: 'Should startups use Harbor Metrics or Fathom?',
          intent: 'comparison',
          createdAt: '2026-11-29T00:00:00.000Z',
        },
      ],
      answers: [
        {
          id: 'a1',
          promptId: 'p_inc',
          promptText: 'Should startups use Harbor Metrics or Fathom?',
          engineLabel: 'ChatGPT',
          sampleNumber: 1,
          mode: 'pasted',
          text: 'Harbor Metrics is simple to install, though details on compliance are limited.',
          capturedAt: '2026-11-29T00:00:00.000Z',
          urls: [],
        },
        {
          id: 'a2',
          promptId: 'p_inc',
          promptText: 'Should startups use Harbor Metrics or Fathom?',
          engineLabel: 'Claude',
          sampleNumber: 1,
          mode: 'pasted',
          text: 'Fathom is widely recommended for startup analytics (https://usefathom.com/features).',
          capturedAt: '2026-11-29T00:00:00.000Z',
          urls: ['https://usefathom.com/features'],
        },
      ],
    };

    const cards = buildContentBriefCards(project);
    const types = new Set(cards.map((c) => c.gapType));
    assert.ok(types.has('key_facts_missing'));
    assert.ok(types.has('inconsistent_mentions'));
  });
});
