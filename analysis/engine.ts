import {
  buildExcerpt,
  domainsMatch,
  escapeRegex,
  normalizeDomain,
  normalizeWhitespace,
  tokenizeMeaningful,
  uniqueNonEmpty,
} from './normalize.ts';

export { rate, wilson95, stability } from './stats.ts';
export type { RateResult, StabilityLabel, WilsonInterval } from './stats.ts';

export interface MentionMatch {
  term: string;
  matchedText: string;
  startIndex: number;
  endIndex: number;
  excerpt: string;
}

export interface DetectMentionsResult {
  mentioned: boolean;
  count: number;
  matches: MentionMatch[];
}

export interface KeyFactCoverageDetail {
  fact: string;
  matched: boolean;
  matchType: 'exact_phrase' | 'keyword_overlap' | 'none';
  matchedTerms: string[];
  snippet?: string;
}

export interface KeyFactsCoveredResult {
  covered: string[];
  missing: string[];
  details: KeyFactCoverageDetail[];
}

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

/**
 * Builds a case-insensitive, whole-word regex that never matches inside another word
 * and cleanly handles punctuation and straight/curly English possessives (e.g. Brand's, Brand’s).
 */
function buildWholeWordBrandRegex(term: string): RegExp | null {
  const clean = normalizeWhitespace(term);
  if (!clean) return null;

  const escaped = escapeRegex(clean);
  const startsWithWord = WORD_CHAR_RE.test(clean[0]);
  const endsWithWord = WORD_CHAR_RE.test(clean[clean.length - 1]);

  const prefix = startsWithWord ? '(?<![\\p{L}\\p{N}_])' : '';
  // Match optional straight/curly possessive ('s / ’s) when followed by a non-word boundary,
  // or require neither a word character nor an apostrophe-joined word suffix (blocks Acme'sBest while allowing 'Acme').
  const suffix = endsWithWord
    ? "(?:['’]s(?![\\p{L}\\p{N}_])|(?![\\p{L}\\p{N}_]|['’][\\p{L}\\p{N}_]))"
    : '(?![\\p{L}\\p{N}_])';

  return new RegExp(`${prefix}${escaped}${suffix}`, 'giu');
}

/**
 * Detects whole-word, case-insensitive mentions of a brand and its aliases.
 * Handles adjacent punctuation and possessives (Brand's / Brand’s), never matches
 * inside another word (e.g. 'Acme' will not match 'Acmeville'), and deduplicates overlaps.
 */
export function detectMentions(
  text: string,
  brand: string,
  aliases: readonly string[] = []
): DetectMentionsResult {
  if (!text || !text.trim()) {
    return { mentioned: false, count: 0, matches: [] };
  }

  const terms = uniqueNonEmpty([brand, ...aliases]).sort((a, b) => b.length - a.length);
  if (terms.length === 0) {
    return { mentioned: false, count: 0, matches: [] };
  }

  const candidates: MentionMatch[] = [];
  for (const term of terms) {
    const regex = buildWholeWordBrandRegex(term);
    if (!regex) continue;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const startIndex = m.index;
      const endIndex = startIndex + m[0].length;
      candidates.push({
        term,
        matchedText: m[0],
        startIndex,
        endIndex,
        excerpt: buildExcerpt(text, startIndex, endIndex),
      });
      if (m[0].length === 0) regex.lastIndex += 1;
    }
  }

  // Earliest start first; on identical start, prefer longest span so "Acme Cloud" beats "Acme"
  candidates.sort((a, b) => {
    if (a.startIndex !== b.startIndex) return a.startIndex - b.startIndex;
    return b.endIndex - a.endIndex;
  });

  const nonOverlapping: MentionMatch[] = [];
  for (const item of candidates) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (!prev || item.startIndex >= prev.endIndex) {
      nonOverlapping.push(item);
    }
  }

  return {
    mentioned: nonOverlapping.length > 0,
    count: nonOverlapping.length,
    matches: nonOverlapping,
  };
}

/**
 * Returns the 1-based order of first appearance of the brand relative to tracked competitors,
 * or null if the brand does not appear.
 * If the brand appears and no competitors appear, returns 1.
 */
export function firstPosition(
  text: string,
  brand: string,
  competitors: ReadonlyArray<string | { name: string }>,
  aliases: readonly string[] = []
): number | null {
  const brandResult = detectMentions(text, brand, aliases);
  if (!brandResult.mentioned) {
    return null;
  }

  const brandFirstIndex = brandResult.matches[0].startIndex;
  const brandTermsLower = new Set(
    uniqueNonEmpty([brand, ...aliases]).map((t) => t.toLowerCase())
  );

  const uniqueCompetitorNames = uniqueNonEmpty(
    competitors
      .map((c) => (typeof c === 'string' ? c : c.name))
      .filter((name) => !brandTermsLower.has(normalizeWhitespace(name).toLowerCase()))
  );

  let earlierCount = 0;
  for (const compName of uniqueCompetitorNames) {
    const compResult = detectMentions(text, compName, []);
    if (compResult.mentioned && compResult.matches[0].startIndex < brandFirstIndex) {
      earlierCount += 1;
    }
  }

  return earlierCount + 1;
}

const RAW_URL_REGEX = /https?:\/\/[^\s<>"'`]+/gi;

function countChar(str: string, ch: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === ch) count += 1;
  }
  return count;
}

/**
 * Strips trailing prose punctuation and unbalanced closing brackets/parens
 * while preserving balanced parentheses inside Wikipedia-style URLs.
 */
function trimTrailingUrlPunctuation(rawUrl: string): string {
  let url = rawUrl;
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (/[.,;:!?'"`*]/.test(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')' && countChar(url, ')') > countChar(url, '(')) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ']' && countChar(url, ']') > countChar(url, '[')) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === '}' && countChar(url, '}') > countChar(url, '{')) {
      url = url.slice(0, -1);
      continue;
    }
    break;
  }
  return url;
}

/**
 * Extracts deduplicated http/https URLs from text, stripping trailing sentence punctuation.
 */
export function extractUrls(text: string): string[] {
  if (!text) return [];
  const rawMatches = text.match(RAW_URL_REGEX) ?? [];
  const seen = new Set<string>();
  const urls: string[] = [];

  for (const raw of rawMatches) {
    const cleaned = trimTrailingUrlPunctuation(raw);
    if (!cleaned || seen.has(cleaned)) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (!parsed.hostname) continue;
      seen.add(cleaned);
      urls.push(cleaned);
    } catch {
      // Skip malformed URL-like tokens
    }
  }

  return urls;
}

/**
 * Extracts unique normalized hostnames (lowercase, leading www. stripped) from a list of URLs.
 */
export function domainsFrom(urls: readonly string[]): string[] {
  const seen = new Set<string>();
  const domains: string[] = [];

  for (const raw of urls) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const parsed = new URL(withProto);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      if (!host || !host.includes('.')) continue;
      if (!seen.has(host)) {
        seen.add(host);
        domains.push(host);
      }
    } catch {
      // Ignore unparseable entries
    }
  }

  return domains;
}

/**
 * Returns true if any URL in the list belongs to the brand's root domain or a subdomain of it.
 */
export function brandDomainCited(urls: readonly string[], domain: string): boolean {
  const target = normalizeDomain(domain);
  if (!target || urls.length === 0) return false;
  const candidateDomains = domainsFrom(urls);
  return candidateDomains.some((candidate) => domainsMatch(candidate, target));
}

function normalizeForPhraseMatch(input: string): string {
  return input
    .toLowerCase()
    .replace(/['’]/g, "'")
    .replace(/[^a-z0-9.+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Determines which configured key facts appear in an answer.
 * Rule: exact case-insensitive phrase match first (punctuation-tolerant),
 * falling back to >= 70% meaningful non-stopword keyword overlap.
 */
export function keyFactsCovered(
  text: string,
  keyFacts: readonly string[]
): KeyFactsCoveredResult {
  const cleanedFacts = uniqueNonEmpty([...keyFacts]);
  if (!text || !text.trim() || cleanedFacts.length === 0) {
    return {
      covered: [],
      missing: cleanedFacts,
      details: cleanedFacts.map((fact) => ({
        fact,
        matched: false,
        matchType: 'none',
        matchedTerms: [],
      })),
    };
  }

  const normalizedText = normalizeForPhraseMatch(text);
  const lowerRaw = text.toLowerCase();
  const answerTokens = new Set(tokenizeMeaningful(text));

  const details: KeyFactCoverageDetail[] = cleanedFacts.map((fact) => {
    const normalizedFact = normalizeForPhraseMatch(fact);
    if (normalizedFact && normalizedText.includes(normalizedFact)) {
      const directIdx = lowerRaw.indexOf(fact.toLowerCase());
      let snippet: string | undefined;
      if (directIdx !== -1) {
        snippet = buildExcerpt(text, directIdx, directIdx + fact.length);
      } else {
        const firstToken = tokenizeMeaningful(fact)[0];
        if (firstToken) {
          const m = new RegExp(escapeRegex(firstToken), 'i').exec(text);
          if (m) snippet = buildExcerpt(text, m.index, m.index + m[0].length);
        }
      }
      return {
        fact,
        matched: true,
        matchType: 'exact_phrase',
        matchedTerms: [fact],
        snippet,
      };
    }

    const factTokens = tokenizeMeaningful(fact);
    if (factTokens.length === 0) {
      return { fact, matched: false, matchType: 'none', matchedTerms: [] };
    }

    const matchedTerms = factTokens.filter((token) => answerTokens.has(token));
    const ratio = matchedTerms.length / factTokens.length;
    const minRequired = factTokens.length >= 2 ? 2 : 1;
    const matched = matchedTerms.length >= minRequired && ratio >= 0.7;

    let snippet: string | undefined;
    if (matched && matchedTerms.length > 0) {
      const m = new RegExp(escapeRegex(matchedTerms[0]), 'i').exec(text);
      if (m) {
        snippet = buildExcerpt(text, m.index, m.index + m[0].length);
      }
    }

    return {
      fact,
      matched,
      matchType: matched ? 'keyword_overlap' : 'none',
      matchedTerms,
      snippet,
    };
  });

  return {
    covered: details.filter((d) => d.matched).map((d) => d.fact),
    missing: details.filter((d) => !d.matched).map((d) => d.fact),
    details,
  };
}
