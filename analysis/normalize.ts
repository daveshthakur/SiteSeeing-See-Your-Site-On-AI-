/**
 * Pure text normalization, domain canonicalization, and boundary-safe regex helpers.
 */

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'has',
  'have',
  'in',
  'is',
  'it',
  'its',
  'of',
  'on',
  'or',
  'that',
  'the',
  'their',
  'this',
  'to',
  'with',
  'without',
  'your',
  'our',
]);

export function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

export function normalizePromptKey(prompt: string): string {
  return normalizeWhitespace(prompt).toLowerCase();
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeDomain(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProtocol);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return trimmed
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split('?')[0]
      .split('#')[0]
      .trim();
  }
}

export function domainsMatch(candidateDomain: string, brandDomain: string): boolean {
  const c = normalizeDomain(candidateDomain);
  const b = normalizeDomain(brandDomain);
  if (!c || !b) return false;
  return c === b || c.endsWith(`.${b}`);
}

export function uniqueNonEmpty(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const v of values) {
    const clean = normalizeWhitespace(v);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

/**
 * Builds a word-boundary matcher for a brand or competitor term.
 * Short single-word aliases (<= 4 alphabetic characters, e.g. "Arc", "Box") use
 * case-sensitive matching to avoid matching common lowercase prose words.
 */
export function buildTermRegex(term: string): RegExp | null {
  const clean = normalizeWhitespace(term);
  if (!clean) return null;

  const isShortSingleWord = /^[a-zA-Z]{1,4}$/.test(clean);
  const escaped = escapeRegex(clean);
  const startsWord = /[a-zA-Z0-9]/.test(clean[0]);
  const endsWord = /[a-zA-Z0-9]/.test(clean[clean.length - 1]);

  const prefix = startsWord ? '(?<![a-zA-Z0-9])' : '';
  const suffix = endsWord ? '(?![a-zA-Z0-9])' : '';
  const flags = isShortSingleWord ? 'g' : 'gi';

  return new RegExp(`${prefix}${escaped}${suffix}`, flags);
}

export function tokenizeMeaningful(text: string): string[] {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9.+]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(tokens));
}

export function buildExcerpt(text: string, startIndex: number, endIndex: number, radius = 70): string {
  const start = Math.max(0, startIndex - radius);
  const end = Math.min(text.length, endIndex + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`;
}
