import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboardReport, formatOfCount, formatRangeDecimal } from '../dashboard.ts';
import { createMockProject } from '../mockProject.ts';
import { parseProjectJson, serializeProjectJson } from '../project.ts';
import type { SightlineProject } from '../types.ts';

describe('Phase 1C dashboard aggregation & mock project', () => {
  it('computes exact 2 of 3 acceptance case with Wilson [0.21, 0.94] and clickable answer IDs', () => {
    const project: SightlineProject = {
      schemaVersion: 1,
      updatedAt: '2026-11-25T00:00:00.000Z',
      brand: {
        name: 'Acme',
        aliases: ['AcmeDB'],
        domain: 'acme.com',
        keyFacts: ['EU hosting', 'Flat pricing', 'Zero cookies'],
        competitors: [{ id: 'c1', name: 'RivalCo', domain: 'rivalco.com' }],
      },
      prompts: [
        {
          id: 'p1',
          text: 'Best lightweight analytics tools',
          intent: 'discovery',
          createdAt: '2026-11-25T00:00:00.000Z',
        },
      ],
      answers: [
        {
          id: 'a1',
          promptId: 'p1',
          promptText: 'Best lightweight analytics tools',
          engineLabel: 'ChatGPT',
          sampleNumber: 1,
          mode: 'pasted',
          text: 'Acme offers EU hosting and flat pricing at https://acme.com.',
          capturedAt: '2026-11-25T00:01:00.000Z',
        },
        {
          id: 'a2',
          promptId: 'p1',
          promptText: 'Best lightweight analytics tools',
          engineLabel: 'ChatGPT',
          sampleNumber: 2,
          mode: 'pasted',
          text: 'RivalCo is widely used, and Acme is another option.',
          capturedAt: '2026-11-25T00:02:00.000Z',
        },
        {
          id: 'a3',
          promptId: 'p1',
          promptText: 'Best lightweight analytics tools',
          engineLabel: 'ChatGPT',
          sampleNumber: 3,
          mode: 'pasted',
          text: 'RivalCo dominates this category.',
          capturedAt: '2026-11-25T00:03:00.000Z',
        },
      ],
    };

    const report = buildDashboardReport(project);

    assert.equal(formatOfCount(report.overallMentionRate.successes, report.overallMentionRate.total), '2 of 3 answers');
    assert.equal(formatRangeDecimal(report.overallMentionWilson), '[0.21, 0.94]');
    assert.deepEqual(report.overallMentionedAnswerIds, ['a1', 'a2']);
    assert.deepEqual(report.overallMissingAnswerIds, ['a3']);
    assert.equal(report.overallAvgFirstPosition, 1.5);

    // Engine row
    assert.equal(report.byEngine.length, 1);
    assert.equal(report.byEngine[0].engineLabel, 'ChatGPT');
    assert.equal(formatRangeDecimal(report.byEngine[0].mentionWilson), '[0.21, 0.94]');

    // Prompt row stability is mixed (2 true, 1 false)
    assert.equal(report.byPrompt[0].stability, 'mixed');
    assert.deepEqual(report.byPrompt[0].coveredFacts, ['EU hosting', 'Flat pricing']);

    // Plain-English rule summary has 3 to 5 sentences
    assert.ok(report.summarySentences.length >= 3 && report.summarySentences.length <= 5);
  });

  it('validates Mock Mode dataset structure (1 brand, 3 competitors, 8 prompts, 24 answers) and lossless JSON round-trip', () => {
    const mock = createMockProject();
    assert.equal(mock.brand.name, 'Harbor Metrics');
    assert.equal(mock.brand.competitors.length, 3);
    assert.equal(mock.prompts.length, 8);
    assert.equal(mock.answers.length, 24);
    assert.ok(mock.answers.every((a) => a.mode === 'pasted'));

    const roundTripped = parseProjectJson(serializeProjectJson(mock));
    assert.deepEqual(roundTripped, mock);

    const report = buildDashboardReport(mock);
    assert.equal(report.totalAnswers, 24);
    assert.equal(report.byEngine.length, 5);
    assert.equal(report.competitors.length, 4); // brand + 3 competitors
    assert.equal(report.byPrompt.length, 8);
    assert.ok(report.summarySentences.length >= 3 && report.summarySentences.length <= 5);
  });
});
