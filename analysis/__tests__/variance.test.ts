import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildRealityCheck, buildVarianceMeter } from '../variance.ts';
import type { AnswerMode, PastedAnswerRecord, SightlineProject } from '../types.ts';

function makeAnswer(overrides: Partial<PastedAnswerRecord> & { id: string; promptId: string }): PastedAnswerRecord {
  return {
    promptText: 'Prompt text',
    engineLabel: 'Gemini',
    sampleNumber: 1,
    mode: 'model_memory',
    text: 'Acme is recommended here.',
    capturedAt: '2026-11-25T10:00:00.000Z',
    ...overrides,
  };
}

function makeProject(answers: PastedAnswerRecord[]): SightlineProject {
  return {
    schemaVersion: 1,
    updatedAt: '2026-11-25T12:00:00.000Z',
    brand: {
      name: 'Acme',
      aliases: ['Acme Cloud'],
      domain: 'acme.com',
      keyFacts: ['Zero setup', 'EU hosting', 'Flat pricing'],
      competitors: [{ id: 'c1', name: 'Globex', domain: 'globex.com' }],
    },
    prompts: [
      { id: 'p1', text: 'Best analytics?', intent: 'discovery', createdAt: '2026-11-25T09:00:00.000Z' },
      { id: 'p2', text: 'GDPR alternatives?', intent: 'comparison', createdAt: '2026-11-25T09:01:00.000Z' },
      { id: 'p3', text: 'Fastest script?', intent: 'use_case', createdAt: '2026-11-25T09:02:00.000Z' },
      { id: 'p4', text: 'Only pasted prompt?', intent: 'discovery', createdAt: '2026-11-25T09:03:00.000Z' },
    ],
    answers,
  };
}

describe('Phase 3B — Variance Meter pure analysis', () => {
  it('computes ordered sample dots, Wilson range, stability label, and mode tags per prompt', () => {
    const project = makeProject([
      // p1: 3 samples, 2 mention Acme (including alias), 1 mentions only Acmeville -> mixed
      makeAnswer({ id: 'a1', promptId: 'p1', sampleNumber: 1, mode: 'model_memory', text: 'Acme is great.', capturedAt: '2026-11-25T10:00:00.000Z' }),
      makeAnswer({ id: 'a2', promptId: 'p1', sampleNumber: 2, mode: 'model_memory', text: 'Try Acmeville instead.', capturedAt: '2026-11-25T10:01:00.000Z' }),
      makeAnswer({ id: 'a3', promptId: 'p1', sampleNumber: 3, mode: 'live_web', text: 'Acme Cloud stands out.', capturedAt: '2026-11-25T10:02:00.000Z' }),
      // p2: 3 samples, all 3 mention Acme -> Consistent
      makeAnswer({ id: 'a4', promptId: 'p2', sampleNumber: 1, mode: 'pasted', engineLabel: 'ChatGPT', text: "Acme's hosting is EU-only." }),
      makeAnswer({ id: 'a5', promptId: 'p2', sampleNumber: 2, mode: 'pasted', engineLabel: 'Claude', text: 'Acme and Globex.' }),
      makeAnswer({ id: 'a6', promptId: 'p2', sampleNumber: 3, mode: 'pasted', engineLabel: 'Perplexity', text: 'Acme leads.' }),
      // p3: 2 samples -> Too few
      makeAnswer({ id: 'a7', promptId: 'p3', sampleNumber: 1, mode: 'model_memory', text: 'Globex is fast.' }),
      makeAnswer({ id: 'a8', promptId: 'p3', sampleNumber: 2, mode: 'model_memory', text: 'Globex again.' }),
    ]);

    const rows = buildVarianceMeter(project);
    assert.equal(rows.length, 4);

    const p1 = rows[0];
    assert.deepEqual(
      p1.dots.map((d) => d.mentioned),
      [true, false, true]
    );
    assert.equal(p1.mentionRate.successes, 2);
    assert.equal(p1.mentionRate.total, 3);
    assert.equal(Number(p1.mentionWilson.low.toFixed(2)), 0.21);
    assert.equal(Number(p1.mentionWilson.high.toFixed(2)), 0.94);
    assert.equal(p1.stability, 'mixed');
    assert.equal(p1.stabilityDisplay, 'Mixed');
    assert.deepEqual(p1.modesPresent, ['model_memory', 'live_web']);

    const p2 = rows[1];
    assert.equal(p2.stability, 'consistent');
    assert.equal(p2.stabilityDisplay, 'Consistent');
    assert.deepEqual(p2.modesPresent, ['pasted']);

    const p3 = rows[2];
    assert.equal(p3.stability, 'too_few');
    assert.equal(p3.stabilityDisplay, 'Too few');
    assert.equal(p3.mentionRate.successes, 0);
    assert.equal(p3.mentionRate.total, 2);

    const p4 = rows[3];
    assert.equal(p4.dots.length, 0);
    assert.equal(p4.stability, 'too_few');
  });
});

describe('Phase 3B — Reality Check majority drift analysis', () => {
  it('uses >= 50% majority per prompt, ignores single-mode prompts, and produces exact drift counts', () => {
    const mk = (
      id: string,
      promptId: string,
      mode: AnswerMode,
      mentioned: boolean,
      sampleNumber: number
    ) =>
      makeAnswer({
        id,
        promptId,
        mode,
        engineLabel: mode === 'pasted' ? 'ChatGPT' : 'Gemini',
        sampleNumber,
        text: mentioned ? 'Acme is a top option.' : 'Only Globex is mentioned here.',
      });

    const project = makeProject([
      // Prompt 1 (DISAGREES / DRIFTED): Live 2/3 (>=50% named) vs Pasted 1/3 (<50% not named)
      mk('p1_l1', 'p1', 'model_memory', true, 1),
      mk('p1_l2', 'p1', 'model_memory', true, 2),
      mk('p1_l3', 'p1', 'live_web', false, 3),
      mk('p1_p1', 'p1', 'pasted', true, 1),
      mk('p1_p2', 'p1', 'pasted', false, 2),
      mk('p1_p3', 'p1', 'pasted', false, 3),

      // Prompt 2 (AGREES at exact 50% boundary): Live 1/2 (>=50% named) vs Pasted 1/2 (>=50% named)
      mk('p2_l1', 'p2', 'model_memory', true, 1),
      mk('p2_l2', 'p2', 'model_memory', false, 2),
      mk('p2_p1', 'p2', 'pasted', true, 1),
      mk('p2_p2', 'p2', 'pasted', false, 2),

      // Prompt 3 (DISAGREES / DRIFTED): Live 0/2 (<50% not named) vs Pasted 1/1 (>=50% named)
      mk('p3_l1', 'p3', 'live_web', false, 1),
      mk('p3_l2', 'p3', 'live_web', false, 2),
      mk('p3_p1', 'p3', 'pasted', true, 1),

      // Prompt 4 (EXCLUDED — pasted only, no live answers)
      mk('p4_p1', 'p4', 'pasted', true, 1),
      mk('p4_p2', 'p4', 'pasted', true, 2),
    ]);

    const rc = buildRealityCheck(project);

    // Manual verification: 3 eligible prompts (p1, p2, p3); 2 drifted (p1, p3); 1 agreed (p2).
    assert.equal(rc.eligibleCount, 3);
    assert.equal(rc.agreedCount, 1);
    assert.equal(rc.driftedCount, 2);
    assert.equal(rc.agreementRate.successes, 1);
    assert.equal(rc.agreementRate.total, 3);
    assert.equal(rc.driftStatement, 'Live results drifted from real chat answers on 2 of 3 prompts');

    assert.deepEqual(
      rc.disagreements.map((d) => d.promptId),
      ['p1', 'p3']
    );

    const p1Row = rc.rows.find((r) => r.promptId === 'p1')!;
    assert.equal(p1Row.liveMajorityNamed, true);
    assert.equal(p1Row.pastedMajorityNamed, false);
    assert.equal(p1Row.agrees, false);
    assert.deepEqual(p1Row.liveModesPresent, ['model_memory', 'live_web']);
    assert.equal(p1Row.allAnswerIds.length, 6);

    const p2Row = rc.rows.find((r) => r.promptId === 'p2')!;
    assert.equal(p2Row.liveMajorityNamed, true);
    assert.equal(p2Row.pastedMajorityNamed, true);
    assert.equal(p2Row.agrees, true);

    assert.equal(rc.allComparedAnswerIds.length, 6 + 4 + 3);
    assert.equal(rc.disagreementAnswerIds.length, 6 + 3);
    assert.equal(rc.agreedAnswerIds.length, 4);
  });

  it('handles zero eligible prompts cleanly', () => {
    const project = makeProject([
      makeAnswer({ id: 'a1', promptId: 'p1', mode: 'pasted', text: 'Acme' }),
    ]);

    const rc = buildRealityCheck(project);
    assert.equal(rc.eligibleCount, 0);
    assert.equal(rc.driftedCount, 0);
    assert.equal(rc.agreedCount, 0);
    assert.equal(rc.driftStatement, 'Live results drifted from real chat answers on 0 of 0 prompts');
    assert.deepEqual(rc.disagreements, []);
  });
});
