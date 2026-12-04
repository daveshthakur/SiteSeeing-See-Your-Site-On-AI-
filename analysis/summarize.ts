import { SMALL_SAMPLE_THRESHOLD } from '../config/limits.ts';
import type {
  AnswerAnalysis,
  AnswerMode,
  AuditRun,
  BrandProfile,
  CompetitorSummaryRow,
  EvidenceMetric,
  ModeBreakdown,
  PromptSummaryRow,
  RawAnswer,
  RunAnalysisSummary,
} from './types.ts';
import { getBrandCitations, mergeCitations } from './citations.ts';
import { checkKeyFacts } from './framing.ts';
import { analyzeMentions } from './mentions.ts';
import { uniqueNonEmpty } from './normalize.ts';

export function formatRawCount(numerator: number, denominator: number, unit = 'answers'): string {
  const singular = unit.endsWith('s') ? unit.slice(0, -1) : unit;
  const label = denominator === 1 ? singular : unit;
  return `${numerator} of ${denominator} ${label}`;
}

export function analyzeAnswer(answer: RawAnswer, brand: BrandProfile): AnswerAnalysis {
  const mentionResult = analyzeMentions(answer.text, brand);
  const allCitations = mergeCitations(answer.citations, answer.text, brand.domain);
  const brandCitations = getBrandCitations(allCitations, brand.domain);
  const matchedKeyFacts = checkKeyFacts(answer.text, brand.keyFacts);

  return {
    answerId: answer.id,
    brandMentioned: mentionResult.brandMentioned,
    brandSnippets: mentionResult.brandSnippets,
    firstBrandIndex: mentionResult.firstBrandIndex,
    mentionPosition: mentionResult.mentionPosition,
    namedBeforeCompetitors: mentionResult.namedBeforeCompetitors,
    competitorMentions: mentionResult.competitorMentions,
    competitorFirstIndex: mentionResult.competitorFirstIndex,
    ownDomainCited: brandCitations.length > 0,
    brandCitations,
    matchedKeyFacts,
    anyKeyFactMatched: matchedKeyFacts.some((f) => f.matched),
  };
}

export function summarizeRun(run: AuditRun, filterMode?: AnswerMode): RunAnalysisSummary {
  const brand = run.brandSnapshot;
  const scopedAnswers = filterMode
    ? run.answers.filter((a) => a.mode === filterMode)
    : run.answers;

  const answerAnalyses: Record<string, AnswerAnalysis> = {};
  for (const answer of scopedAnswers) {
    answerAnalyses[answer.id] = analyzeAnswer(answer, brand);
  }

  const totalAnswers = scopedAnswers.length;

  const mentionedIds: string[] = [];
  const notMentionedIds: string[] = [];
  const firstThirdIds: string[] = [];
  const notFirstThirdIds: string[] = [];
  const ownCitedIds: string[] = [];
  const notCitedIds: string[] = [];
  const aheadOfCompIds: string[] = [];
  const behindCompIds: string[] = [];
  const factMatchedIds: string[] = [];
  const factMissingIds: string[] = [];

  for (const answer of scopedAnswers) {
    const a = answerAnalyses[answer.id];
    if (a.brandMentioned) {
      mentionedIds.push(answer.id);
      if (a.anyKeyFactMatched) factMatchedIds.push(answer.id);
      else if (brand.keyFacts.length > 0) factMissingIds.push(answer.id);
    } else {
      notMentionedIds.push(answer.id);
    }

    if (a.mentionPosition === 'first_third') firstThirdIds.push(answer.id);
    else notFirstThirdIds.push(answer.id);

    if (a.ownDomainCited) ownCitedIds.push(answer.id);
    else notCitedIds.push(answer.id);

    if (a.namedBeforeCompetitors === true) aheadOfCompIds.push(answer.id);
    else if (a.namedBeforeCompetitors === false) behindCompIds.push(answer.id);
  }

  const compDenominator = aheadOfCompIds.length + behindCompIds.length;

  const metrics: EvidenceMetric[] = [
    {
      key: 'brand_mentioned',
      label: 'Brand mentioned',
      numerator: mentionedIds.length,
      denominator: totalAnswers,
      countText: formatRawCount(mentionedIds.length, totalAnswers),
      supportingAnswerIds: mentionedIds,
      missingAnswerIds: notMentionedIds,
      methodologyKey: 'brand_mentioned',
      smallSampleWarning: totalAnswers > 0 && totalAnswers < SMALL_SAMPLE_THRESHOLD,
    },
    {
      key: 'named_first_third',
      label: 'Named in opening third',
      numerator: firstThirdIds.length,
      denominator: totalAnswers,
      countText: formatRawCount(firstThirdIds.length, totalAnswers),
      supportingAnswerIds: firstThirdIds,
      missingAnswerIds: notFirstThirdIds,
      methodologyKey: 'named_first_third',
      smallSampleWarning: totalAnswers > 0 && totalAnswers < SMALL_SAMPLE_THRESHOLD,
    },
    {
      key: 'own_domain_cited',
      label: 'Own domain cited',
      numerator: ownCitedIds.length,
      denominator: totalAnswers,
      countText: formatRawCount(ownCitedIds.length, totalAnswers),
      supportingAnswerIds: ownCitedIds,
      missingAnswerIds: notCitedIds,
      methodologyKey: 'own_domain_cited',
      smallSampleWarning: totalAnswers > 0 && totalAnswers < SMALL_SAMPLE_THRESHOLD,
    },
  ];

  if (brand.competitors.length > 0) {
    metrics.push({
      key: 'named_before_competitors',
      label: 'Named ahead of competitors',
      numerator: aheadOfCompIds.length,
      denominator: compDenominator,
      countText:
        compDenominator > 0
          ? formatRawCount(aheadOfCompIds.length, compDenominator)
          : '0 of 0 answers with competitors',
      supportingAnswerIds: aheadOfCompIds,
      missingAnswerIds: behindCompIds,
      methodologyKey: 'named_before_competitors',
      smallSampleWarning: compDenominator > 0 && compDenominator < SMALL_SAMPLE_THRESHOLD,
    });
  }

  if (brand.keyFacts.length > 0) {
    const factDenom = mentionedIds.length;
    metrics.push({
      key: 'key_facts_present',
      label: 'Key facts reflected',
      numerator: factMatchedIds.length,
      denominator: factDenom,
      countText:
        factDenom > 0
          ? formatRawCount(factMatchedIds.length, factDenom, 'brand mentions')
          : '0 of 0 brand mentions',
      supportingAnswerIds: factMatchedIds,
      missingAnswerIds: factMissingIds,
      methodologyKey: 'key_facts_present',
      smallSampleWarning: factDenom > 0 && factDenom < SMALL_SAMPLE_THRESHOLD,
    });
  }

  // Mode breakdown (always computed over all answers in the run)
  const modesOrder: AnswerMode[] = ['live_web', 'model_memory', 'pasted'];
  const byMode: ModeBreakdown[] = modesOrder
    .map((mode) => {
      const modeAnswers = run.answers.filter((a) => a.mode === mode);
      const analyses = modeAnswers.map((a) => answerAnalyses[a.id] ?? analyzeAnswer(a, brand));
      return {
        mode,
        totalAnswers: modeAnswers.length,
        mentionedCount: analyses.filter((x) => x.brandMentioned).length,
        ownDomainCitedCount: analyses.filter((x) => x.ownDomainCited).length,
        answerIds: modeAnswers.map((a) => a.id),
      };
    })
    .filter((entry) => entry.totalAnswers > 0);

  // Prompt-level rows
  const byPrompt: PromptSummaryRow[] = run.prompts.map((prompt) => {
    const pAnswers = scopedAnswers.filter((a) => a.promptId === prompt.id);
    const mentionedAnswerIds = pAnswers
      .filter((a) => answerAnalyses[a.id]?.brandMentioned)
      .map((a) => a.id);
    const missingAnswerIds = pAnswers
      .filter((a) => !answerAnalyses[a.id]?.brandMentioned)
      .map((a) => a.id);
    const ownDomainCitedCount = pAnswers.filter((a) => answerAnalyses[a.id]?.ownDomainCited).length;
    const modesPresent = Array.from(new Set(pAnswers.map((a) => a.mode)));

    return {
      promptId: prompt.id,
      promptText: prompt.text,
      intent: prompt.intent,
      totalAnswers: pAnswers.length,
      mentionedCount: mentionedAnswerIds.length,
      ownDomainCitedCount,
      modesPresent,
      answerIds: pAnswers.map((a) => a.id),
      mentionedAnswerIds,
      missingAnswerIds,
    };
  });

  // Competitor comparison counts
  const competitorCounts: CompetitorSummaryRow[] = uniqueNonEmpty(brand.competitors).map((comp) => {
    const matchingIds = scopedAnswers
      .filter((a) => (answerAnalyses[a.id]?.competitorMentions[comp] ?? 0) > 0)
      .map((a) => a.id);
    return {
      name: comp,
      mentionedIn: matchingIds.length,
      denominator: totalAnswers,
      answerIds: matchingIds,
    };
  });

  return {
    runId: run.id,
    totalAnswers,
    metrics,
    byMode,
    byPrompt,
    competitorCounts,
    answerAnalyses,
  };
}
