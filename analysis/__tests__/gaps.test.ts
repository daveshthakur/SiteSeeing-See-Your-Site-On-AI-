import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectGaps } from '../gaps.ts';
import { summarizeRun } from '../summarize.ts';
import type { AuditRun } from '../types.ts';

describe('analysis/gaps', () => {
  it('detects absence, competitor-ahead, and missing web citation gaps with evidence IDs', () => {
    const run: AuditRun = {
      id: 'run-gap',
      label: 'Discovery audit',
      brandSnapshot: {
        id: 'b1',
        name: 'Verbena Mail',
        aliases: [],
        domain: 'verbenamail.com',
        category: 'Transactional email',
        keyFacts: ['dedicated IP warmup'],
        competitors: ['Postmark'],
        updatedAt: '2026-11-25T00:00:00.000Z',
      },
      prompts: [
        {
          id: 'p1',
          text: 'Reliable transactional email APIs',
          intent: 'discovery',
          createdAt: '2026-11-25T00:00:00.000Z',
        },
      ],
      requestedSamplesPerPrompt: 2,
      useGrounding: true,
      createdAt: '2026-11-25T00:00:00.000Z',
      answers: [
        {
          id: 'a1',
          runId: 'run-gap',
          promptId: 'p1',
          promptText: 'Reliable transactional email APIs',
          sampleIndex: 1,
          mode: 'live_web',
          assistant: 'gemini_api',
          modelId: 'gemini-4-hydrogen',
          text: 'Postmark is widely known for fast delivery.',
          citations: [],
          fromCache: false,
          capturedAt: '2026-11-25T00:00:00.000Z',
        },
        {
          id: 'a2',
          runId: 'run-gap',
          promptId: 'p1',
          promptText: 'Reliable transactional email APIs',
          sampleIndex: 2,
          mode: 'live_web',
          assistant: 'gemini_api',
          modelId: 'gemini-4-hydrogen',
          text: 'Postmark leads the field for developer teams.',
          citations: [],
          fromCache: false,
          capturedAt: '2026-11-25T00:00:00.000Z',
        },
      ],
    };

    const summary = summarizeRun(run);
    const gaps = detectGaps(run, summary);

    assert.ok(gaps.some((g) => g.type === 'absent_in_discovery'));
    assert.ok(gaps.some((g) => g.type === 'competitor_ahead'));
    assert.ok(gaps.some((g) => g.type === 'missing_own_citation'));

    const absence = gaps.find((g) => g.type === 'absent_in_discovery');
    assert.deepEqual(absence?.evidenceAnswerIds, ['a1', 'a2']);
  });
});
