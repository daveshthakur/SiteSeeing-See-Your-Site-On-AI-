import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeRun } from '../summarize.ts';
import type { AuditRun, BrandProfile } from '../types.ts';

const BRAND: BrandProfile = {
  id: 'b1',
  name: 'Kestrel Cloud',
  aliases: ['Kestrel'],
  domain: 'kestrelcloud.io',
  category: 'Managed Postgres',
  keyFacts: ['EU data residency', 'zero-downtime upgrades'],
  competitors: ['Supabase', 'Neon'],
  updatedAt: '2026-11-25T00:00:00.000Z',
};

const RUN: AuditRun = {
  id: 'run-1',
  label: 'Baseline Check',
  brandSnapshot: BRAND,
  prompts: [
    { id: 'p1', text: 'Best managed Postgres for EU startups', intent: 'discovery', createdAt: '2026-11-25T00:00:00.000Z' },
    { id: 'p2', text: 'Kestrel Cloud vs Neon', intent: 'comparison', createdAt: '2026-11-25T00:00:00.000Z' },
  ],
  requestedSamplesPerPrompt: 1,
  useGrounding: false,
  createdAt: '2026-11-25T00:00:00.000Z',
  answers: [
    {
      id: 'a1',
      runId: 'run-1',
      promptId: 'p1',
      promptText: 'Best managed Postgres for EU startups',
      sampleIndex: 1,
      mode: 'model_memory',
      assistant: 'gemini_api',
      modelId: 'gemini-4-hydrogen',
      text: 'Neon and Supabase are widely adopted for Postgres hosting.',
      citations: [],
      fromCache: false,
      capturedAt: '2026-11-25T00:01:00.000Z',
    },
    {
      id: 'a2',
      runId: 'run-1',
      promptId: 'p2',
      promptText: 'Kestrel Cloud vs Neon',
      sampleIndex: 1,
      mode: 'pasted',
      assistant: 'chatgpt_pasted',
      modelId: 'manual-paste',
      text: 'Kestrel Cloud highlights EU data residency and https://kestrelcloud.io/docs compared to Neon.',
      citations: [],
      fromCache: false,
      capturedAt: '2026-11-25T00:02:00.000Z',
    },
  ],
};

describe('analysis/summarize', () => {
  it('computes raw counts, supporting answer IDs, mode breakdowns, and small-sample warnings', () => {
    const summary = summarizeRun(RUN);

    assert.equal(summary.totalAnswers, 2);
    const mentioned = summary.metrics.find((m) => m.key === 'brand_mentioned');
    assert.ok(mentioned);
    assert.equal(mentioned.numerator, 1);
    assert.equal(mentioned.denominator, 2);
    assert.equal(mentioned.countText, '1 of 2 answers');
    assert.deepEqual(mentioned.supportingAnswerIds, ['a2']);
    assert.deepEqual(mentioned.missingAnswerIds, ['a1']);
    assert.equal(mentioned.smallSampleWarning, true);

    const cited = summary.metrics.find((m) => m.key === 'own_domain_cited');
    assert.ok(cited);
    assert.equal(cited.numerator, 1);
    assert.equal(cited.denominator, 2);

    const facts = summary.metrics.find((m) => m.key === 'key_facts_present');
    assert.ok(facts);
    assert.equal(facts.numerator, 1);
    assert.equal(facts.denominator, 1);

    assert.equal(summary.byMode.length, 2);
    assert.equal(summary.byMode[0].mode, 'model_memory');
    assert.equal(summary.byMode[1].mode, 'pasted');
  });

  it('filters metrics cleanly by answer mode while keeping full mode breakdown', () => {
    const pastedOnly = summarizeRun(RUN, 'pasted');
    assert.equal(pastedOnly.totalAnswers, 1);
    const mentioned = pastedOnly.metrics.find((m) => m.key === 'brand_mentioned');
    assert.equal(mentioned?.countText, '1 of 1 answer');
    assert.equal(pastedOnly.byMode.length, 2);
  });
});
