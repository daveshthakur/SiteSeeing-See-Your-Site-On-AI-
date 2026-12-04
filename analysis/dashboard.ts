import { PASTED_ENGINE_LABELS } from '../config/models.ts';
import {
  brandDomainCited,
  detectMentions,
  extractUrls,
  firstPosition,
  keyFactsCovered,
  rate,
  stability,
  wilson95,
  type RateResult,
  type StabilityLabel,
  type WilsonInterval,
} from './engine.ts';
import type {
  AnswerMode,
  PastedAnswerRecord,
  PastedEngineLabel,
  PromptIntent,
  SightlineProject,
} from './types.ts';

export interface EngineDashboardRow {
  engineLabel: PastedEngineLabel;
  mentionRate: RateResult;
  mentionWilson: WilsonInterval;
  citedRate: RateResult;
  citedWilson: WilsonInterval;
  allAnswerIds: string[];
  mentionedAnswerIds: string[];
  missingAnswerIds: string[];
  citedAnswerIds: string[];
  modesPresent: AnswerMode[];
}

export interface CompetitorDashboardRow {
  id: string;
  name: string;
  domain: string;
  isOwnBrand: boolean;
  mentionRate: RateResult;
  mentionWilson: WilsonInterval;
  avgFirstPosition: number | null;
  positionSampleCount: number;
  domainCitedRate: RateResult;
  mentionedAnswerIds: string[];
  missingAnswerIds: string[];
  citedAnswerIds: string[];
}

export interface PromptDashboardRow {
  promptId: string;
  promptText: string;
  intent: PromptIntent;
  totalAnswers: number;
  mentionRate: RateResult;
  mentionWilson: WilsonInterval;
  stability: StabilityLabel;
  coveredFacts: string[];
  missingFacts: string[];
  totalKeyFacts: number;
  factSupportingAnswerIds: string[];
  allAnswerIds: string[];
  mentionedAnswerIds: string[];
  missingAnswerIds: string[];
}

export interface DashboardReport {
  totalAnswers: number;
  overallMentionRate: RateResult;
  overallMentionWilson: WilsonInterval;
  overallCitedRate: RateResult;
  overallCitedWilson: WilsonInterval;
  overallAvgFirstPosition: number | null;
  overallPositionSampleCount: number;
  overallMentionedAnswerIds: string[];
  overallMissingAnswerIds: string[];
  overallCitedAnswerIds: string[];
  overallAllAnswerIds: string[];
  modesPresent: AnswerMode[];
  byEngine: EngineDashboardRow[];
  competitors: CompetitorDashboardRow[];
  byPrompt: PromptDashboardRow[];
  summarySentences: string[];
}

export function formatOfCount(successes: number, total: number, unit = 'answers'): string {
  const singular = unit.endsWith('s') ? unit.slice(0, -1) : unit;
  return `${successes} of ${total} ${total === 1 ? singular : unit}`;
}

export function formatRangePct(interval: WilsonInterval): string {
  return `${Math.round(interval.low * 100)}%–${Math.round(interval.high * 100)}%`;
}

export function formatRangeDecimal(interval: WilsonInterval): string {
  return `[${interval.low.toFixed(2)}, ${interval.high.toFixed(2)}]`;
}

function meanOrNull(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return sum / values.length;
}

/**
 * Pure rule-based plain-English summary (always 3 to 5 sentences, never AI-generated).
 */
export function buildPlainEnglishSummary(
  project: SightlineProject,
  report: Omit<DashboardReport, 'summarySentences'>
): string[] {
  const brandName = project.brand.name || 'Your brand';
  const sentences: string[] = [];

  if (report.totalAnswers === 0) {
    return [
      `No answers have been captured for ${brandName} yet.`,
      `Add pasted answers across your configured prompts to compute mention rates, Wilson 95% ranges, competitor positions, and key-fact coverage.`,
      `Small samples are noisy, so collect at least 3 answers per prompt when checking consistency.`,
    ];
  }

  // Sentence 1: Overall mention count, Wilson range, and domain citations
  const mentionCount = formatOfCount(
    report.overallMentionRate.successes,
    report.overallMentionRate.total
  );
  const mentionRange = formatRangePct(report.overallMentionWilson);
  const citedCount = formatOfCount(
    report.overallCitedRate.successes,
    report.overallCitedRate.total
  );
  sentences.push(
    `${brandName} was mentioned in ${mentionCount} (95% range ${mentionRange}), with ${project.brand.domain || 'its own domain'} cited in ${citedCount}.`
  );

  // Sentence 2: Per-engine spread
  if (report.byEngine.length >= 2) {
    const sorted = [...report.byEngine].sort(
      (a, b) => b.mentionRate.rate - a.mentionRate.rate || b.mentionRate.total - a.mentionRate.total
    );
    const best = sorted[0];
    const lowest = sorted[sorted.length - 1];
    if (best.mentionRate.rate === lowest.mentionRate.rate) {
      sentences.push(
        `Mention frequency was even across all ${report.byEngine.length} engines observed, including ${best.engineLabel} (${formatOfCount(best.mentionRate.successes, best.mentionRate.total)}).`
      );
    } else {
      sentences.push(
        `Across ${report.byEngine.length} engines, mentions were highest in ${best.engineLabel} (${formatOfCount(best.mentionRate.successes, best.mentionRate.total)}) and lowest in ${lowest.engineLabel} (${formatOfCount(lowest.mentionRate.successes, lowest.mentionRate.total)}).`
      );
    }
  } else if (report.byEngine.length === 1) {
    const only = report.byEngine[0];
    sentences.push(
      `All saved evidence so far comes from ${only.engineLabel} (${formatOfCount(only.mentionRate.successes, only.mentionRate.total)}); adding answers from additional engines will show cross-assistant differences.`
    );
  }

  // Sentence 3: Competitor comparison & first appearance position
  const rivals = report.competitors.filter((c) => !c.isOwnBrand);
  if (rivals.length > 0) {
    const topRival = [...rivals].sort(
      (a, b) => b.mentionRate.successes - a.mentionRate.successes
    )[0];
    const ownPos =
      report.overallAvgFirstPosition !== null
        ? `average first position #${report.overallAvgFirstPosition.toFixed(1)}`
        : 'no recorded first position';
    const rivalPos =
      topRival.avgFirstPosition !== null
        ? `average first position #${topRival.avgFirstPosition.toFixed(1)}`
        : 'no appearances';
    sentences.push(
      `Among tracked competitors, ${topRival.name} appeared most often (${formatOfCount(topRival.mentionRate.successes, topRival.mentionRate.total)}, ${rivalPos}) compared with ${brandName}'s ${ownPos}.`
    );
  }

  // Sentence 4: Prompt stability & key facts coverage
  const promptsWithAnswers = report.byPrompt.filter((p) => p.totalAnswers > 0);
  const consistentCount = promptsWithAnswers.filter((p) => p.stability === 'consistent').length;
  const mixedCount = promptsWithAnswers.filter((p) => p.stability === 'mixed').length;
  const tooFewCount = promptsWithAnswers.filter((p) => p.stability === 'too_few').length;

  const uniqueFactsCovered = new Set<string>();
  for (const row of report.byPrompt) {
    for (const f of row.coveredFacts) uniqueFactsCovered.add(f);
  }
  const totalFacts = project.brand.keyFacts.length;

  sentences.push(
    `Across ${promptsWithAnswers.length} answered ${promptsWithAnswers.length === 1 ? 'prompt' : 'prompts'}, stability was ${consistentCount} consistent, ${mixedCount} mixed, and ${tooFewCount} too_few (<3 samples), covering ${uniqueFactsCovered.size} of ${totalFacts} configured key facts.`
  );

  // Sentence 5: Honest sample-size & mode caveat (keeps total in 4–5 sentences)
  if (sentences.length < 5) {
    const smallNote =
      report.totalAnswers < 10
        ? `Because the total sample is small (n = ${report.totalAnswers}), treat these counts and wide Wilson ranges as directional evidence rather than fixed market share.`
        : `Because AI answers vary across sessions and consumer interfaces, click any count below to verify the raw answers and mode tags directly.`;
    sentences.push(smallNote);
  }

  return sentences.slice(0, 5);
}

/**
 * Computes the complete Phase 1C Dashboard dataset using ONLY Phase 1B pure analysis functions.
 */
export function buildDashboardReport(project: SightlineProject): DashboardReport {
  const { brand, prompts, answers } = project;
  const allAnswerIds = answers.map((a) => a.id);

  // Precompute per-answer Phase 1B outputs once
  interface PerAnswerEval {
    answer: PastedAnswerRecord;
    brandMentioned: boolean;
    brandPosition: number | null;
    urls: string[];
    ownDomainCited: boolean;
    factsCovered: string[];
  }

  const evals: PerAnswerEval[] = answers.map((answer) => {
    const m = detectMentions(answer.text, brand.name, brand.aliases);
    const pos = firstPosition(answer.text, brand.name, brand.competitors, brand.aliases);
    const urls = Array.from(new Set([...(answer.urls ?? []), ...extractUrls(answer.text)]));
    const ownCited = brandDomainCited(urls, brand.domain);
    const facts = keyFactsCovered(answer.text, brand.keyFacts);
    return {
      answer,
      brandMentioned: m.mentioned,
      brandPosition: pos,
      urls,
      ownDomainCited: ownCited,
      factsCovered: facts.covered,
    };
  });

  const evalById = new Map(evals.map((e) => [e.answer.id, e]));

  const overallMentionedIds = evals.filter((e) => e.brandMentioned).map((e) => e.answer.id);
  const overallMissingIds = evals.filter((e) => !e.brandMentioned).map((e) => e.answer.id);
  const overallCitedIds = evals.filter((e) => e.ownDomainCited).map((e) => e.answer.id);
  const ownPositions = evals
    .map((e) => e.brandPosition)
    .filter((p): p is number => p !== null);

  const modesPresent = Array.from(new Set(answers.map((a) => a.mode)));

  // 1. Per-engine mention rate + Wilson 95% range
  const byEngine: EngineDashboardRow[] = PASTED_ENGINE_LABELS.map((engineLabel) => {
    const engineEvals = evals.filter((e) => e.answer.engineLabel === engineLabel);
    const mentionedIds = engineEvals.filter((e) => e.brandMentioned).map((e) => e.answer.id);
    const missingIds = engineEvals.filter((e) => !e.brandMentioned).map((e) => e.answer.id);
    const citedIds = engineEvals.filter((e) => e.ownDomainCited).map((e) => e.answer.id);
    return {
      engineLabel,
      mentionRate: rate(mentionedIds.length, engineEvals.length),
      mentionWilson: wilson95(mentionedIds.length, engineEvals.length),
      citedRate: rate(citedIds.length, engineEvals.length),
      citedWilson: wilson95(citedIds.length, engineEvals.length),
      allAnswerIds: engineEvals.map((e) => e.answer.id),
      mentionedAnswerIds: mentionedIds,
      missingAnswerIds: missingIds,
      citedAnswerIds: citedIds,
      modesPresent: Array.from(new Set(engineEvals.map((e) => e.answer.mode))),
    };
  }).filter((row) => row.allAnswerIds.length > 0);

  // 2. Competitor comparison table (brand first, then each competitor)
  const ownRow: CompetitorDashboardRow = {
    id: 'own-brand',
    name: brand.name,
    domain: brand.domain,
    isOwnBrand: true,
    mentionRate: rate(overallMentionedIds.length, answers.length),
    mentionWilson: wilson95(overallMentionedIds.length, answers.length),
    avgFirstPosition: meanOrNull(ownPositions),
    positionSampleCount: ownPositions.length,
    domainCitedRate: rate(overallCitedIds.length, answers.length),
    mentionedAnswerIds: overallMentionedIds,
    missingAnswerIds: overallMissingIds,
    citedAnswerIds: overallCitedIds,
  };

  const competitorRows: CompetitorDashboardRow[] = brand.competitors.map((comp) => {
    const otherEntities = [
      brand.name,
      ...brand.aliases,
      ...brand.competitors.filter((c) => c.id !== comp.id).map((c) => c.name),
    ];

    const mentionedIds: string[] = [];
    const missingIds: string[] = [];
    const citedIds: string[] = [];
    const positions: number[] = [];

    for (const ev of evals) {
      const m = detectMentions(ev.answer.text, comp.name, []);
      if (m.mentioned) {
        mentionedIds.push(ev.answer.id);
        const pos = firstPosition(ev.answer.text, comp.name, otherEntities, []);
        if (pos !== null) positions.push(pos);
      } else {
        missingIds.push(ev.answer.id);
      }
      if (brandDomainCited(ev.urls, comp.domain)) {
        citedIds.push(ev.answer.id);
      }
    }

    return {
      id: comp.id,
      name: comp.name,
      domain: comp.domain,
      isOwnBrand: false,
      mentionRate: rate(mentionedIds.length, answers.length),
      mentionWilson: wilson95(mentionedIds.length, answers.length),
      avgFirstPosition: meanOrNull(positions),
      positionSampleCount: positions.length,
      domainCitedRate: rate(citedIds.length, answers.length),
      mentionedAnswerIds: mentionedIds,
      missingAnswerIds: missingIds,
      citedAnswerIds: citedIds,
    };
  });

  const competitors: CompetitorDashboardRow[] = brand.name
    ? [ownRow, ...competitorRows]
    : competitorRows;

  // 3. Prompts table with stability label & key facts covered
  const byPrompt: PromptDashboardRow[] = prompts.map((prompt) => {
    const promptAnswers = answers.filter((a) => a.promptId === prompt.id);
    const promptEvals = promptAnswers
      .map((a) => evalById.get(a.id))
      .filter((e): e is PerAnswerEval => Boolean(e));

    const mentionBooleans = promptEvals.map((e) => e.brandMentioned);
    const mentionedIds = promptEvals.filter((e) => e.brandMentioned).map((e) => e.answer.id);
    const missingIds = promptEvals.filter((e) => !e.brandMentioned).map((e) => e.answer.id);

    const coveredSet = new Set<string>();
    const factSupportingIds: string[] = [];
    for (const ev of promptEvals) {
      if (ev.factsCovered.length > 0) {
        factSupportingIds.push(ev.answer.id);
        for (const f of ev.factsCovered) coveredSet.add(f);
      }
    }

    const coveredFacts = brand.keyFacts.filter((f) => coveredSet.has(f));
    const missingFacts = brand.keyFacts.filter((f) => !coveredSet.has(f));

    return {
      promptId: prompt.id,
      promptText: prompt.text,
      intent: prompt.intent,
      totalAnswers: promptEvals.length,
      mentionRate: rate(mentionedIds.length, promptEvals.length),
      mentionWilson: wilson95(mentionedIds.length, promptEvals.length),
      stability: stability(mentionBooleans),
      coveredFacts,
      missingFacts,
      totalKeyFacts: brand.keyFacts.length,
      factSupportingAnswerIds: factSupportingIds,
      allAnswerIds: promptEvals.map((e) => e.answer.id),
      mentionedAnswerIds: mentionedIds,
      missingAnswerIds: missingIds,
    };
  });

  const partial = {
    totalAnswers: answers.length,
    overallMentionRate: rate(overallMentionedIds.length, answers.length),
    overallMentionWilson: wilson95(overallMentionedIds.length, answers.length),
    overallCitedRate: rate(overallCitedIds.length, answers.length),
    overallCitedWilson: wilson95(overallCitedIds.length, answers.length),
    overallAvgFirstPosition: meanOrNull(ownPositions),
    overallPositionSampleCount: ownPositions.length,
    overallMentionedAnswerIds: overallMentionedIds,
    overallMissingAnswerIds: overallMissingIds,
    overallCitedAnswerIds: overallCitedIds,
    overallAllAnswerIds: allAnswerIds,
    modesPresent,
    byEngine,
    competitors,
    byPrompt,
  };

  return {
    ...partial,
    summarySentences: buildPlainEnglishSummary(project, partial),
  };
}
