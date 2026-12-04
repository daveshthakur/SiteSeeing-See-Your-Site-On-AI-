import type { AuditRun, RunAnalysisSummary, VisibilityGap } from './types.ts';
import { formatRawCount } from './summarize.ts';

/**
 * Deterministically converts concrete run evidence into specific, auditable visibility gaps.
 */
export function detectGaps(run: AuditRun, summary: RunAnalysisSummary): VisibilityGap[] {
  const gaps: VisibilityGap[] = [];
  const brand = run.brandSnapshot;

  // 1. Prompt-level absence gaps
  for (const row of summary.byPrompt) {
    if (row.totalAnswers === 0) continue;
    if (row.mentionedCount === 0) {
      gaps.push({
        id: `gap-absent-${run.id}-${row.promptId}`,
        runId: run.id,
        type: 'absent_in_discovery',
        headline: `${brand.name} was absent in ${formatRawCount(row.totalAnswers, row.totalAnswers)} for "${row.promptText}"`,
        detail: `None of the ${row.totalAnswers} captured answers for this ${row.intent.replace('_', ' ')} prompt mentioned ${brand.name}.`,
        affectedPromptIds: [row.promptId],
        evidenceAnswerIds: row.missingAnswerIds,
        suggestedFixType: row.intent === 'comparison' ? 'comparison_doc' : 'content_page',
        suggestedAction:
          row.intent === 'comparison'
            ? `Publish a factual comparison page addressing "${row.promptText}" with clear product criteria and verifiable benchmarks.`
            : `Create a direct, authoritative landing or documentation page answering "${row.promptText}" with concrete use-case examples.`,
      });
    } else if (row.mentionedCount < row.totalAnswers) {
      gaps.push({
        id: `gap-partial-${run.id}-${row.promptId}`,
        runId: run.id,
        type: 'absent_in_discovery',
        headline: `${brand.name} missed in ${formatRawCount(row.missingAnswerIds.length, row.totalAnswers)} for "${row.promptText}"`,
        detail: `Inconsistent presence across samples (${formatRawCount(row.mentionedCount, row.totalAnswers)} mentioned).`,
        affectedPromptIds: [row.promptId],
        evidenceAnswerIds: row.missingAnswerIds,
        suggestedFixType: 'structured_faq',
        suggestedAction: `Strengthen entity clarity on ${brand.domain || 'your primary site'} and third-party profiles so "${brand.name}" is consistently associated with "${row.promptText}".`,
      });
    }
  }

  // 2. Competitor positioned ahead gap
  const behindMetric = summary.metrics.find((m) => m.key === 'named_before_competitors');
  if (behindMetric && behindMetric.missingAnswerIds.length > 0) {
    const affectedPromptIds = Array.from(
      new Set(
        run.answers
          .filter((a) => behindMetric.missingAnswerIds.includes(a.id))
          .map((a) => a.promptId)
      )
    );
    gaps.push({
      id: `gap-competitor-${run.id}`,
      runId: run.id,
      type: 'competitor_ahead',
      headline: `Competitors appeared earlier in ${formatRawCount(behindMetric.missingAnswerIds.length, behindMetric.denominator)}`,
      detail: `In answers that referenced tracked competitors, at least one competitor was named before ${brand.name}.`,
      affectedPromptIds,
      evidenceAnswerIds: behindMetric.missingAnswerIds,
      suggestedFixType: 'comparison_doc',
      suggestedAction: `Publish objective side-by-side comparisons and independent third-party reviews clarifying where ${brand.name} fits best.`,
    });
  }

  // 3. Missing own-domain citation in live_web or pasted answers
  const webEligibleAnswers = run.answers.filter(
    (a) => a.mode === 'live_web' || a.mode === 'pasted'
  );
  const uncitedWebIds = webEligibleAnswers
    .filter((a) => !summary.answerAnalyses[a.id]?.ownDomainCited)
    .map((a) => a.id);

  if (brand.domain && webEligibleAnswers.length > 0 && uncitedWebIds.length > 0) {
    const affectedPromptIds = Array.from(
      new Set(
        webEligibleAnswers
          .filter((a) => uncitedWebIds.includes(a.id))
          .map((a) => a.promptId)
      )
    );
    gaps.push({
      id: `gap-citation-${run.id}`,
      runId: run.id,
      type: 'missing_own_citation',
      headline: `${brand.domain} was not cited in ${formatRawCount(uncitedWebIds.length, webEligibleAnswers.length, 'web or pasted answers')}`,
      detail: `Only live_web and pasted answers are counted here because model_memory answers do not perform web retrieval.`,
      affectedPromptIds,
      evidenceAnswerIds: uncitedWebIds,
      suggestedFixType: 'third_party_citation',
      suggestedAction: `Ensure canonical documentation on ${brand.domain} is crawlable, has clear headings, and directly answers the questions being asked.`,
    });
  }

  // 4. Missing key facts in answers that did mention the brand
  const factMetric = summary.metrics.find((m) => m.key === 'key_facts_present');
  if (factMetric && factMetric.missingAnswerIds.length > 0) {
    const affectedPromptIds = Array.from(
      new Set(
        run.answers
          .filter((a) => factMetric.missingAnswerIds.includes(a.id))
          .map((a) => a.promptId)
      )
    );
    gaps.push({
      id: `gap-facts-${run.id}`,
      runId: run.id,
      type: 'missing_key_fact',
      headline: `Configured key facts were absent in ${formatRawCount(factMetric.missingAnswerIds.length, factMetric.denominator, 'brand mentions')}`,
      detail: `${brand.name} was named, but none of your configured key facts appeared in those answers.`,
      affectedPromptIds,
      evidenceAnswerIds: factMetric.missingAnswerIds,
      suggestedFixType: 'structured_faq',
      suggestedAction: `Add concise, quotable product facts and FAQ statements on your homepage, pricing page, and press/about page.`,
    });
  }

  return gaps;
}
