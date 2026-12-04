import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareFixVerification } from '../verify.ts';
import type { AuditRun, BrandProfile, FixAction } from '../types.ts';

const BRAND: BrandProfile = {
  id: 'b1',
  name: 'Harbor Metrics',
  aliases: ['Harbor'],
  domain: 'harbormetrics.com',
  category: 'Product analytics',
  keyFacts: [],
  competitors: ['Mixpanel'],
  updatedAt: '2026-11-25T00:00:00.000Z',
};

function makeRun(id: string, mode: 'model_memory' | 'live_web', texts: string[]): AuditRun {
  return {
    id,
    label: id,
    brandSnapshot: BRAND,
    prompts: [
      { id: 'p1', text: 'Lightweight product analytics', intent: 'discovery', createdAt: '2026-11-25T00:00:00.000Z' },
    ],
    requestedSamplesPerPrompt: texts.length,
    useGrounding: mode === 'live_web',
    createdAt: '2026-11-25T00:00:00.000Z',
    answers: texts.map((text, idx) => ({
      id: `${id}-a${idx + 1}`,
      runId: id,
      promptId: 'p1',
      promptText: 'Lightweight product analytics',
      sampleIndex: idx + 1,
      mode,
      assistant: 'gemini_api',
      modelId: 'gemini-4-hydrogen',
      text,
      citations: [],
      fromCache: false,
      capturedAt: '2026-11-25T00:00:00.000Z',
    })),
  };
}

describe('analysis/verify', () => {
  it('reports observed increase with raw counts and flags mode mismatch when modes differ', () => {
    const baseline = makeRun('run-before', 'model_memory', [
      'Mixpanel is popular for funnels.',
      'Amplitude and Mixpanel are common picks.',
    ]);
    const check = makeRun('run-after', 'live_web', [
      'Harbor Metrics is a lightweight option alongside Mixpanel.',
      'Teams evaluate Harbor Metrics and Mixpanel.',
    ]);
    const fix: FixAction = {
      id: 'fix-1',
      title: 'Publish lightweight product analytics guide',
      targetPromptIds: ['p1'],
      rationale: 'Absent in baseline discovery prompts.',
      status: 'shipped',
      createdAt: '2026-11-25T00:00:00.000Z',
      verifications: [],
    };

    const result = compareFixVerification({
      id: 'ver-1',
      fix,
      baselineRun: baseline,
      checkRun: check,
      checkedAt: '2026-11-26T00:00:00.000Z',
    });

    assert.equal(result.verdictLabel, 'Observed increase');
    assert.deepEqual(result.beforeCount, { numerator: 0, denominator: 2 });
    assert.deepEqual(result.afterCount, { numerator: 2, denominator: 2 });
    assert.equal(result.modeMismatchWarning, true);
    assert.match(result.honestNote, /0 of 2 answers/);
    assert.match(result.honestNote, /2 of 2 answers/);
  });
});
