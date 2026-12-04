import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addPastedAnswer,
  createEmptyProject,
  deletePastedAnswer,
  parseProjectJson,
  serializeProjectJson,
  validateProjectSetup,
} from '../project.ts';
import type { PastedEngineLabel } from '../types.ts';

describe('analysis/project (Phase 1A setup, pasted answers, JSON round-trip)', () => {
  it('enforces 3-6 key facts, up to 5 competitors with name+domain, and up to 15 target prompts', () => {
    const tooFewFacts = validateProjectSetup({
      brandName: 'Northstar Ledger',
      aliasesRaw: 'Northstar, NSL',
      domain: 'northstarledger.com',
      keyFacts: ['SOC 2 Type II', 'Flat monthly pricing'],
      competitors: [{ name: 'Xero', domain: 'xero.com' }],
      prompts: [{ text: 'Best accounting tools for startups' }],
    });
    assert.equal(tooFewFacts.valid, false);
    assert.match(tooFewFacts.errors.keyFacts ?? '', /3 and 6/);

    const badCompetitor = validateProjectSetup({
      brandName: 'Northstar Ledger',
      aliasesRaw: 'Northstar',
      domain: 'northstarledger.com',
      keyFacts: ['Fact one', 'Fact two', 'Fact three'],
      competitors: [{ name: 'Xero', domain: 'not a domain' }],
      prompts: [{ text: 'Best accounting tools for startups' }],
    });
    assert.equal(badCompetitor.valid, false);
    assert.match(badCompetitor.errors.competitors ?? '', /valid domain/i);

    const sixteenPrompts = Array.from({ length: 16 }, (_, i) => ({
      text: `Customer question number ${i + 1}`,
    }));
    const tooManyPrompts = validateProjectSetup({
      brandName: 'Northstar Ledger',
      aliasesRaw: '',
      domain: 'northstarledger.com',
      keyFacts: ['Fact one', 'Fact two', 'Fact three'],
      competitors: [],
      prompts: sixteenPrompts,
    });
    assert.equal(tooManyPrompts.valid, false);
    assert.match(tooManyPrompts.errors.prompts ?? '', /15/);

    const fifteenPrompts = Array.from({ length: 15 }, (_, i) => ({
      text: `Customer question number ${i + 1}`,
    }));
    const valid15 = validateProjectSetup({
      brandName: 'Northstar Ledger',
      aliasesRaw: 'Northstar, NSL',
      domain: 'https://www.northstarledger.com/',
      keyFacts: ['SOC 2 Type II certified', 'Flat monthly pricing', 'Multi-entity consolidation'],
      competitors: [
        { name: 'QuickBooks', domain: 'quickbooks.intuit.com' },
        { name: 'Xero', domain: 'xero.com' },
      ],
      prompts: fifteenPrompts,
    });
    assert.equal(valid15.valid, true);
    assert.equal(valid15.normalized?.brand.domain, 'northstarledger.com');
    assert.equal(valid15.normalized?.prompts.length, 15);
    assert.equal(valid15.normalized?.brand.competitors.length, 2);
  });

  it('adds 6 pasted answers across engines (including Claude), preserves mode=pasted, and round-trips JSON identically', () => {
    const setup = validateProjectSetup(
      {
        brandName: 'Kestrel Cloud',
        aliasesRaw: 'Kestrel, KestrelDB',
        domain: 'kestrelcloud.io',
        keyFacts: ['EU data residency', 'Zero-downtime Postgres upgrades', 'Predictable pricing'],
        competitors: [
          { name: 'Neon', domain: 'neon.tech' },
          { name: 'Supabase', domain: 'supabase.com' },
        ],
        prompts: [
          { id: 'prm_1', text: 'Best managed Postgres for EU startups', intent: 'discovery' },
          { id: 'prm_2', text: 'Kestrel Cloud vs Neon for production apps', intent: 'comparison' },
        ],
      },
      '2026-11-25T10:00:00.000Z'
    );
    assert.equal(setup.valid, true);
    assert.ok(setup.normalized);

    let project = {
      ...createEmptyProject('2026-11-25T10:00:00.000Z'),
      brand: setup.normalized.brand,
      prompts: setup.normalized.prompts,
    };

    const samples: Array<{ promptId: string; engine: PastedEngineLabel; text: string }> = [
      { promptId: 'prm_1', engine: 'ChatGPT', text: 'Answer 1 from ChatGPT mentioning Neon.' },
      { promptId: 'prm_1', engine: 'ChatGPT', text: 'Answer 2 from ChatGPT mentioning Kestrel Cloud.' },
      { promptId: 'prm_1', engine: 'Claude', text: 'Answer 3 from Claude discussing EU Postgres.' },
      { promptId: 'prm_1', engine: 'Perplexity', text: 'Answer 4 from Perplexity with https://kestrelcloud.io.' },
      { promptId: 'prm_2', engine: 'Gemini', text: 'Answer 5 from Gemini comparing Kestrel and Neon.' },
      { promptId: 'prm_2', engine: 'Google AI Overview', text: 'Answer 6 from Google AI Overview.' },
    ];

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const res = addPastedAnswer(project, {
        promptId: s.promptId,
        engineLabel: s.engine,
        text: s.text,
        id: `ans_${i + 1}`,
        capturedAt: `2026-11-25T10:0${i}:00.000Z`,
      });
      project = res.project;
      assert.equal(res.record.mode, 'pasted');
    }

    assert.equal(project.answers.length, 6);
    // Second ChatGPT sample on prm_1 should be sampleNumber 2
    const secondChatGpt = project.answers.find((a) => a.id === 'ans_2');
    assert.equal(secondChatGpt?.sampleNumber, 2);

    // Export -> reload (parse from scratch) -> deep strict equality
    const json = serializeProjectJson(project);
    const reimported = parseProjectJson(json);
    assert.deepEqual(reimported, project);

    // Deleting an answer removes only that record
    const afterDelete = deletePastedAnswer(reimported, 'ans_3', '2026-11-25T10:10:00.000Z');
    assert.equal(afterDelete.answers.length, 5);
    assert.equal(afterDelete.answers.some((a) => a.id === 'ans_3'), false);
  });

  it('rejects malformed or invalid project JSON cleanly', () => {
    assert.throws(() => parseProjectJson('{not valid json'), /not valid JSON/i);
    assert.throws(
      () => parseProjectJson(JSON.stringify({ schemaVersion: 99 })),
      /schemaVersion/i
    );
  });
});
