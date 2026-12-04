import type { BrandProfile, TextMatchSnippet } from './types.ts';
import { buildExcerpt, buildTermRegex, uniqueNonEmpty } from './normalize.ts';

export interface MentionAnalysisResult {
  brandMentioned: boolean;
  brandSnippets: TextMatchSnippet[];
  firstBrandIndex: number | null;
  mentionPosition: 'first_third' | 'middle_third' | 'last_third' | 'not_mentioned';
  competitorMentions: Record<string, number>;
  competitorFirstIndex: Record<string, number>;
  namedBeforeCompetitors: boolean | null;
}

export function findTermMatches(text: string, terms: string[]): TextMatchSnippet[] {
  const uniqueTerms = uniqueNonEmpty(terms).sort((a, b) => b.length - a.length);
  const rawMatches: TextMatchSnippet[] = [];

  for (const term of uniqueTerms) {
    const regex = buildTermRegex(term);
    if (!regex) continue;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const startIndex = match.index;
      const endIndex = startIndex + match[0].length;
      rawMatches.push({
        matchedTerm: match[0],
        startIndex,
        endIndex,
        excerpt: buildExcerpt(text, startIndex, endIndex),
      });
      if (match[0].length === 0) regex.lastIndex += 1;
    }
  }

  // Sort by earliest start, then longest span, and deduplicate overlapping ranges
  rawMatches.sort((a, b) => {
    if (a.startIndex !== b.startIndex) return a.startIndex - b.startIndex;
    return b.endIndex - a.endIndex;
  });

  const nonOverlapping: TextMatchSnippet[] = [];
  for (const candidate of rawMatches) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (!prev || candidate.startIndex >= prev.endIndex) {
      nonOverlapping.push(candidate);
    }
  }

  return nonOverlapping;
}

export function classifyPosition(
  firstIndex: number | null,
  totalLength: number
): 'first_third' | 'middle_third' | 'last_third' | 'not_mentioned' {
  if (firstIndex === null || totalLength <= 0) return 'not_mentioned';
  const ratio = firstIndex / totalLength;
  if (ratio < 1 / 3) return 'first_third';
  if (ratio < 2 / 3) return 'middle_third';
  return 'last_third';
}

export function analyzeMentions(text: string, brand: BrandProfile): MentionAnalysisResult {
  const brandTerms = uniqueNonEmpty([brand.name, ...brand.aliases]);
  const brandSnippets = findTermMatches(text, brandTerms);
  const firstBrandIndex = brandSnippets.length > 0 ? brandSnippets[0].startIndex : null;
  const brandMentioned = brandSnippets.length > 0;
  const mentionPosition = classifyPosition(firstBrandIndex, text.length);

  const competitorMentions: Record<string, number> = {};
  const competitorFirstIndex: Record<string, number> = {};

  for (const comp of uniqueNonEmpty(brand.competitors)) {
    const compMatches = findTermMatches(text, [comp]);
    if (compMatches.length > 0) {
      competitorMentions[comp] = compMatches.length;
      competitorFirstIndex[comp] = compMatches[0].startIndex;
    }
  }

  const competitorIndices = Object.values(competitorFirstIndex);
  let namedBeforeCompetitors: boolean | null = null;
  if (competitorIndices.length > 0) {
    if (firstBrandIndex === null) {
      namedBeforeCompetitors = false;
    } else {
      const earliestCompetitor = Math.min(...competitorIndices);
      namedBeforeCompetitors = firstBrandIndex < earliestCompetitor;
    }
  }

  return {
    brandMentioned,
    brandSnippets,
    firstBrandIndex,
    mentionPosition,
    competitorMentions,
    competitorFirstIndex,
    namedBeforeCompetitors,
  };
}
