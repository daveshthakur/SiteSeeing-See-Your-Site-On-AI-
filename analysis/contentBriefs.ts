import { buildDashboardReport } from './dashboard.ts';
import { detectMentions, extractUrls, keyFactsCovered } from './engine.ts';
import { domainsMatch, normalizeDomain } from './normalize.ts';
import type { PastedAnswerRecord, ProjectBrandSetup, SightlineProject } from './types.ts';

function inspectAnswerForBrief(text: string, brand: ProjectBrandSetup) {
  const brandMentioned = detectMentions(text, brand.name, brand.aliases).mentioned;
  const competitorMentioned = brand.competitors.some(
    (c) => Boolean(c.name.trim()) && detectMentions(text, c.name).mentioned
  );
  const extractedUrls = extractUrls(text);
  const facts = keyFactsCovered(text, brand.keyFacts);
  return {
    brandMentioned,
    competitorMentioned,
    extractedUrls,
    keyFactsMatched: facts.covered,
  };
}

export type ContentBriefGapType =
  | 'competitor_named_brand_absent'
  | 'key_facts_missing'
  | 'inconsistent_mentions';

export type RecommendedPageType = 'comparison' | 'faq' | 'facts_page';

export interface PhraseCountItem {
  phrase: string;
  answerCount: number;
}

export interface CitedDomainStat {
  domain: string;
  answerCount: number;
}

export interface ContentBriefCard {
  id: string;
  gapType: ContentBriefGapType;
  gapLabel: string;
  headline: string;
  targetQuestion: string;
  recommendedPageType: RecommendedPageType;
  recommendedPageLabel: string;
  headingOutline: string[];
  termsUsed: PhraseCountItem[];
  faqIdeas: string[];
  competitorCitationDomains: CitedDomainStat[];
  faqSchemaJsonLd: string;
  evidenceAnswerIds: string[];
  disclaimer: string;
  searchVolumeNote: string;
}

export const BRIEF_DISCLAIMER =
  'Suggestion: review before publishing. No ranking or citation guarantee.';
export const BRIEF_SEARCH_VOLUME_NOTE =
  'No search-volume data is used here — prioritize briefs using observed AI visibility gaps and customer feedback.';

const STOP_WORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'also', 'am', 'an', 'and',
  'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between',
  'both', 'but', 'by', 'can', 'could', 'did', 'do', 'does', 'doing', 'down', 'during',
  'each', 'even', 'few', 'for', 'from', 'further', 'get', 'gets', 'good', 'great', 'had',
  'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself', 'his',
  'how', 'however', 'i', 'if', 'in', 'include', 'includes', 'including', 'into', 'is', 'it',
  'its', 'itself', 'just', 'like', 'make', 'makes', 'many', 'may', 'me', 'might', 'more',
  'most', 'much', 'must', 'my', 'myself', 'need', 'needs', 'new', 'no', 'nor', 'not', 'now',
  'of', 'off', 'offer', 'offers', 'often', 'on', 'once', 'one', 'only', 'option', 'options',
  'or', 'other', 'our', 'ours', 'ourselves', 'out', 'over', 'own', 'popular', 'provide',
  'provides', 'really', 'same', 'she', 'should', 'since', 'so', 'some', 'still', 'such',
  'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these',
  'they', 'this', 'those', 'through', 'to', 'too', 'top', 'under', 'until', 'up', 'use',
  'used', 'useful', 'using', 'very', 'want', 'was', 'way', 'we', 'well', 'were', 'what',
  'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'without',
  'work', 'works', 'would', 'you', 'your', 'yours', 'yourself', 'yourselves', 'best',
  'better', 'tool', 'tools', 'solution', 'solutions', 'known', 'strong', 'solid', 'choice',
  'choices', 'http', 'https', 'www', 'com', 'org', 'net', 'io',
]);

function normalizeTokens(text: string): string[] {
  return text
    .replace(/https?:\/\/\S+/gi, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ''))
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t));
}

function buildExcludedTerms(project: SightlineProject): Set<string> {
  const excluded = new Set<string>();
  const rawNames = [
    project.brand.name,
    ...project.brand.aliases,
    ...project.brand.competitors.map((c) => c.name),
  ];
  for (const name of rawNames) {
    const clean = name.trim().toLowerCase();
    if (!clean) continue;
    excluded.add(clean);
    for (const part of clean.split(/\s+/)) {
      if (part.length >= 2) excluded.add(part);
    }
  }
  return excluded;
}

/**
 * Pure deterministic stop-word-filtered n-gram phrase extractor.
 * Scans answers that name at least one tracked competitor and counts in how many
 * distinct answers each phrase appears (preferring meaningful bigrams/trigrams,
 * supplemented by high-signal unigrams to return 8–12 phrases when enough text exists).
 */
export function extractCompetitorAnswerPhrases(
  answers: PastedAnswerRecord[],
  project: SightlineProject,
  options: { minCount?: number; maxPhrases?: number } = {}
): PhraseCountItem[] {
  const maxPhrases = options.maxPhrases ?? 12;
  const excludedTerms = buildExcludedTerms(project);

  // Filter to answers naming at least one competitor
  const competitorAnswers = answers.filter((ans) =>
    inspectAnswerForBrief(ans.text, project.brand).competitorMentioned
  );

  const sourceAnswers = competitorAnswers.length > 0 ? competitorAnswers : answers;
  if (sourceAnswers.length === 0) return [];

  const phraseDocCounts = new Map<string, number>();

  for (const ans of sourceAnswers) {
    const tokens = normalizeTokens(ans.text);
    const seenInAnswer = new Set<string>();

    // Collect unigrams, bigrams, and trigrams (all filtered against stop words & brand names)
    for (let i = 0; i < tokens.length; i++) {
      const t1 = tokens[i];
      const t1Valid = !STOP_WORDS.has(t1) && !excludedTerms.has(t1) && t1.length >= 3;
      if (t1Valid) {
        seenInAnswer.add(t1);
      }

      if (i + 1 < tokens.length) {
        const t2 = tokens[i + 1];
        const t2Valid = !STOP_WORDS.has(t2) && !excludedTerms.has(t2) && t2.length >= 2;
        if (t1Valid && t2Valid && t1 !== t2) {
          seenInAnswer.add(`${t1} ${t2}`);
        }

        if (i + 2 < tokens.length) {
          const t3 = tokens[i + 2];
          const t3Valid = !STOP_WORDS.has(t3) && !excludedTerms.has(t3) && t3.length >= 2;
          if (t1Valid && t3Valid && !excludedTerms.has(t2) && t1 !== t3) {
            seenInAnswer.add(`${t1} ${t2} ${t3}`);
          }
        }
      }
    }

    for (const phrase of seenInAnswer) {
      phraseDocCounts.set(phrase, (phraseDocCounts.get(phrase) ?? 0) + 1);
    }
  }

  const minCount = options.minCount ?? 1;
  const candidates = Array.from(phraseDocCounts.entries())
    .filter(([, count]) => count >= minCount)
    .map(([phrase, answerCount]) => ({
      phrase,
      answerCount,
      wordLen: phrase.split(' ').length,
    }));

  // Rank primarily by answerCount desc, then prefer multi-word phrases (2-3 words) over unigrams, then alphabetical
  candidates.sort((a, b) => {
    if (b.answerCount !== a.answerCount) return b.answerCount - a.answerCount;
    const aMulti = a.wordLen >= 2 ? 1 : 0;
    const bMulti = b.wordLen >= 2 ? 1 : 0;
    if (bMulti !== aMulti) return bMulti - aMulti;
    if (b.wordLen !== a.wordLen) return b.wordLen - a.wordLen;
    return a.phrase.localeCompare(b.phrase);
  });

  // Deduplicate redundant substrings if a longer phrase already covers the same or higher count
  const selected: PhraseCountItem[] = [];
  for (const cand of candidates) {
    if (selected.length >= maxPhrases) break;
    const redundant = selected.some(
      (existing) =>
        existing.phrase.includes(cand.phrase) && existing.answerCount >= cand.answerCount
    );
    if (redundant) continue;
    selected.push({ phrase: cand.phrase, answerCount: cand.answerCount });
  }

  return selected;
}

function extractCompetitorCitationDomains(
  answers: PastedAnswerRecord[],
  project: SightlineProject
): CitedDomainStat[] {
  const ownDomain = normalizeDomain(project.brand.domain);
  const domainCounts = new Map<string, number>();

  for (const ans of answers) {
    const analyzed = inspectAnswerForBrief(ans.text, project.brand);
    const seenInAnswer = new Set<string>();
    const allUrls = [...(ans.urls ?? []), ...analyzed.extractedUrls];

    for (const rawUrl of allUrls) {
      const dom = normalizeDomain(rawUrl);
      if (!dom) continue;
      if (ownDomain && domainsMatch(dom, ownDomain)) continue;
      seenInAnswer.add(dom);
    }

    for (const dom of seenInAnswer) {
      domainCounts.set(dom, (domainCounts.get(dom) ?? 0) + 1);
    }
  }

  return Array.from(domainCounts.entries())
    .map(([domain, answerCount]) => ({ domain, answerCount }))
    .sort((a, b) => b.answerCount - a.answerCount || a.domain.localeCompare(b.domain))
    .slice(0, 8);
}

function buildHeadingOutline(params: {
  pageType: RecommendedPageType;
  brandName: string;
  topCompetitor: string;
  targetQuestion: string;
  missingFacts: string[];
}): string[] {
  const brand = params.brandName || 'Your Brand';
  const comp = params.topCompetitor || 'leading alternatives';

  if (params.pageType === 'comparison') {
    return [
      `H1: ${brand} vs. ${comp}: Honest Comparison for Buyers`,
      `H2: Quick answer to "${params.targetQuestion}"`,
      `H2: Side-by-side feature, pricing, and fit matrix`,
      `H2: Where ${brand} is the stronger choice`,
      `H2: Where ${comp} may fit better`,
      `H2: Frequently asked questions`,
    ];
  }

  if (params.pageType === 'facts_page') {
    return [
      `H1: ${brand} Key Facts, Capabilities & Verification Sheet`,
      `H2: What ${brand} is and who it is built for (first 150 words)`,
      `H2: Core facts & differentiators (${Math.max(1, params.missingFacts.length)} verified points)`,
      `H2: Architecture, pricing transparency, and limits`,
      `H2: Frequently asked questions about ${brand}`,
    ];
  }

  return [
    `H1: ${params.targetQuestion}`,
    `H2: Direct summary answer and evaluation criteria`,
    `H2: How ${brand} handles this use case`,
    `H2: Key trade-offs and alternatives to consider`,
    `H2: Frequently asked questions`,
  ];
}

function buildFaqSchemaJsonLd(questions: string[], brandName: string): string {
  const safeBrand = brandName || 'Your Brand';
  const mainEntity = questions.slice(0, 4).map((q) => ({
    '@type': 'Question',
    name: q,
    acceptedAnswer: {
      '@type': 'Answer',
      text: `[Draft placeholder — replace with a 2–3 sentence factual answer explaining how ${safeBrand} addresses this question before publishing.]`,
    },
  }));

  return JSON.stringify(
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity,
    },
    null,
    2
  );
}

function collectFaqIdeas(primaryQuestion: string, project: SightlineProject): string[] {
  const ideas: string[] = [];
  const seen = new Set<string>();

  const push = (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    ideas.push(clean.endsWith('?') ? clean : `${clean}?`);
  };

  push(primaryQuestion);
  for (const prompt of project.prompts) {
    if (ideas.length >= 4) break;
    push(prompt.text);
  }
  return ideas;
}

function labelForPageType(pageType: RecommendedPageType): string {
  if (pageType === 'comparison') return 'Comparison page';
  if (pageType === 'facts_page') return 'Facts & proof page';
  return 'FAQ & answer guide';
}

/**
 * Pure deterministic Content Brief card builder (zero AI).
 * Generates structured briefs for:
 *  1. Competitor named & brand absent
 *  2. Key facts missing
 *  3. Inconsistent mentions across samples
 */
export function buildContentBriefCards(project: SightlineProject): ContentBriefCard[] {
  if (!project.brand.name.trim() || project.answers.length === 0) {
    return [];
  }

  const report = buildDashboardReport(project);
  const answerById = new Map(project.answers.map((a) => [a.id, a]));
  const cards: ContentBriefCard[] = [];

  const topCompetitor =
    report.competitors.find((c) => !c.isOwnBrand && c.mentionRate.successes > 0)?.name ??
    project.brand.competitors[0]?.name ??
    'top alternatives';

  // Global competitor-answer phrases as fallback if a single prompt slice has very few words
  const globalCompetitorPhrases = extractCompetitorAnswerPhrases(project.answers, project);

  for (const row of report.byPrompt) {
    if (row.totalAnswers === 0) continue;

    const promptAnswers = row.allAnswerIds
      .map((id) => answerById.get(id))
      .filter((a): a is PastedAnswerRecord => Boolean(a));

    const absentWithCompetitor = promptAnswers.filter((ans) => {
      const analyzed = inspectAnswerForBrief(ans.text, project.brand);
      return !analyzed.brandMentioned && analyzed.competitorMentioned;
    });

    // Gap 1: Competitor named and brand absent
    if (absentWithCompetitor.length > 0) {
      const localPhrases = extractCompetitorAnswerPhrases(absentWithCompetitor, project);
      const termsUsed = localPhrases.length >= 6 ? localPhrases : globalCompetitorPhrases;
      const domains = extractCompetitorCitationDomains(absentWithCompetitor, project);
      const pageType: RecommendedPageType =
        row.intent === 'comparison' || absentWithCompetitor.length >= 2 ? 'comparison' : 'faq';
      const faqIdeas = collectFaqIdeas(row.promptText, project);

      cards.push({
        id: `brief_comp_absent_${row.promptId}`,
        gapType: 'competitor_named_brand_absent',
        gapLabel: 'Competitor named, brand absent',
        headline: `${project.brand.name} was omitted while competitors were named in ${absentWithCompetitor.length} of ${row.totalAnswers} answers`,
        targetQuestion: row.promptText,
        recommendedPageType: pageType,
        recommendedPageLabel: labelForPageType(pageType),
        headingOutline: buildHeadingOutline({
          pageType,
          brandName: project.brand.name,
          topCompetitor,
          targetQuestion: row.promptText,
          missingFacts: [],
        }),
        termsUsed,
        faqIdeas,
        competitorCitationDomains: domains,
        faqSchemaJsonLd: buildFaqSchemaJsonLd(faqIdeas, project.brand.name),
        evidenceAnswerIds: absentWithCompetitor.map((a) => a.id),
        disclaimer: BRIEF_DISCLAIMER,
        searchVolumeNote: BRIEF_SEARCH_VOLUME_NOTE,
      });
    }

    // Gap 3: Inconsistent mentions (mixed stability or partial presence where brand appears in some but not all)
    if (row.mentionRate.successes > 0 && row.mentionRate.successes < row.totalAnswers) {
      const localPhrases = extractCompetitorAnswerPhrases(promptAnswers, project);
      const termsUsed = localPhrases.length >= 6 ? localPhrases : globalCompetitorPhrases;
      const domains = extractCompetitorCitationDomains(promptAnswers, project);
      const faqIdeas = collectFaqIdeas(row.promptText, project);

      cards.push({
        id: `brief_inconsistent_${row.promptId}`,
        gapType: 'inconsistent_mentions',
        gapLabel: 'Inconsistent mentions',
        headline: `Inconsistent presence (${row.mentionRate.successes} of ${row.totalAnswers} answers) for this question`,
        targetQuestion: row.promptText,
        recommendedPageType: 'faq',
        recommendedPageLabel: labelForPageType('faq'),
        headingOutline: buildHeadingOutline({
          pageType: 'faq',
          brandName: project.brand.name,
          topCompetitor,
          targetQuestion: row.promptText,
          missingFacts: [],
        }),
        termsUsed,
        faqIdeas,
        competitorCitationDomains: domains,
        faqSchemaJsonLd: buildFaqSchemaJsonLd(faqIdeas, project.brand.name),
        evidenceAnswerIds: row.missingAnswerIds.length > 0 ? row.missingAnswerIds : row.allAnswerIds,
        disclaimer: BRIEF_DISCLAIMER,
        searchVolumeNote: BRIEF_SEARCH_VOLUME_NOTE,
      });
    }
  }

  // Gap 2: Key facts missing across answers that mention the brand
  if (project.brand.keyFacts.length > 0) {
    const mentionedAnswers = project.answers.filter(
      (a) => inspectAnswerForBrief(a.text, project.brand).brandMentioned
    );

    const missingFactAnswerIds: string[] = [];
    const factCoverageCounts = new Map<string, number>();
    for (const fact of project.brand.keyFacts) factCoverageCounts.set(fact, 0);

    for (const ans of mentionedAnswers) {
      const analyzed = inspectAnswerForBrief(ans.text, project.brand);
      if (analyzed.keyFactsMatched.length < project.brand.keyFacts.length) {
        missingFactAnswerIds.push(ans.id);
      }
      for (const matched of analyzed.keyFactsMatched) {
        factCoverageCounts.set(matched, (factCoverageCounts.get(matched) ?? 0) + 1);
      }
    }

    const uncoveredFacts = project.brand.keyFacts.filter(
      (f) => (factCoverageCounts.get(f) ?? 0) === 0
    );

    if (missingFactAnswerIds.length > 0 || uncoveredFacts.length > 0) {
      const targetPrompt =
        project.prompts.find((p) => p.intent === 'brand_check') ?? project.prompts[0];
      const targetQuestion =
        targetPrompt?.text ?? `What makes ${project.brand.name} different from alternatives?`;
      const faqIdeas = collectFaqIdeas(targetQuestion, project);
      const domains = extractCompetitorCitationDomains(project.answers, project);

      cards.push({
        id: `brief_missing_facts_${project.brand.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        gapType: 'key_facts_missing',
        gapLabel: 'Key facts missing',
        headline:
          uncoveredFacts.length > 0
            ? `${uncoveredFacts.length} of ${project.brand.keyFacts.length} configured key facts never appeared in any AI answer`
            : `Some configured key facts were omitted in ${missingFactAnswerIds.length} of ${mentionedAnswers.length} brand mentions`,
        targetQuestion,
        recommendedPageType: 'facts_page',
        recommendedPageLabel: labelForPageType('facts_page'),
        headingOutline: buildHeadingOutline({
          pageType: 'facts_page',
          brandName: project.brand.name,
          topCompetitor,
          targetQuestion,
          missingFacts: uncoveredFacts.length > 0 ? uncoveredFacts : project.brand.keyFacts,
        }),
        termsUsed: globalCompetitorPhrases,
        faqIdeas,
        competitorCitationDomains: domains,
        faqSchemaJsonLd: buildFaqSchemaJsonLd(faqIdeas, project.brand.name),
        evidenceAnswerIds:
          missingFactAnswerIds.length > 0
            ? missingFactAnswerIds
            : project.answers.slice(0, 6).map((a) => a.id),
        disclaimer: BRIEF_DISCLAIMER,
        searchVolumeNote: BRIEF_SEARCH_VOLUME_NOTE,
      });
    }
  }

  return cards;
}
