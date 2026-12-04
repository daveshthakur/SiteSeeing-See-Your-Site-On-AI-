import { normalizeDomain } from './normalize.ts';

export type PageCheckSeverity = 'High' | 'Medium' | 'Low';
export type PageCheckCategory = 'content' | 'technical' | 'structured_data';

export interface PageCheckFinding {
  id: string;
  ruleKey: string;
  category: PageCheckCategory;
  title: string;
  severity: PageCheckSeverity;
  passed: boolean;
  whatWeSaw: string;
  whyItMatters: string;
  suggestedFix: string;
  isHeuristic?: boolean;
}

export interface PageCheckMetrics {
  titleLength: number;
  metaDescriptionLength: number;
  h1Count: number;
  headingOrderValid: boolean;
  hasCanonical: boolean;
  isNoindex: boolean;
  jsonLdTypes: string[];
  hasQaStructure: boolean;
  imageCount: number;
  imagesWithAlt: number;
  imageAltPercent: number | null;
  internalLinkCount: number;
  wordCount: number;
  keyFactsTotal: number;
  keyFactsMatched: string[];
  keyFactsMissing: string[];
  first150WordsNamedBrand: boolean;
  first150WordsExplainsWhatItIs: boolean;
  hasRobotsTxt: boolean | null;
  hasSitemapXml: boolean | null;
}

export interface PageCheckAnalysisInput {
  url: string;
  html: string;
  brandName: string;
  brandAliases?: string[];
  keyFacts?: string[];
  hasRobotsTxt?: boolean | null;
  hasSitemapXml?: boolean | null;
}

export interface PageCheckAnalysisResult {
  url: string;
  host: string;
  findings: PageCheckFinding[];
  metrics: PageCheckMetrics;
  counts: {
    high: number;
    medium: number;
    low: number;
    passed: number;
    total: number;
  };
  /** Short plain-text sanitized excerpt from visible body copy (<= 200 chars). */
  bodyExcerpt: string;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    });
}

/**
 * Strips script/style blocks and all HTML tags so output is strictly inert plain text.
 */
export function sanitizePageSnippet(raw: string | null | undefined, maxLen = 180): string {
  if (!raw) return '';
  const withoutDangerous = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const withoutTags = withoutDangerous.replace(/<[^>]*>/g, ' ');
  const decoded = decodeHtmlEntities(withoutTags);
  // Strip any angle brackets left after entity decoding so snippets stay strictly inert text
  const cleaned = decoded
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(tag)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = val;
  }
  return attrs;
}

function extractBodyHtml(html: string): string {
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  return bodyMatch ? bodyMatch[1] : html;
}

function extractVisibleText(html: string): string {
  const body = extractBodyHtml(html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  return sanitizePageSnippet(body, 250_000);
}

function extractJsonLdTypes(html: string): string[] {
  const types = new Set<string>();
  const scriptRegex =
    /<script\b[^>]*type\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/gi;

  const collect = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) collect(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    const rawType = obj['@type'];
    if (typeof rawType === 'string' && rawType.trim()) {
      types.add(sanitizePageSnippet(rawType, 60));
    } else if (Array.isArray(rawType)) {
      for (const t of rawType) {
        if (typeof t === 'string' && t.trim()) {
          types.add(sanitizePageSnippet(t, 60));
        }
      }
    }
    if (Array.isArray(obj['@graph'])) {
      for (const item of obj['@graph']) collect(item);
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k !== '@type' && k !== '@graph' && v && typeof v === 'object') {
        collect(v);
      }
    }
  };

  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const rawJson = match[1].trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      collect(parsed);
    } catch {
      // Ignore malformed JSON-LD blocks rather than crashing
    }
  }

  return Array.from(types).filter(Boolean).slice(0, 20);
}

function tokenizeWords(text: string): string[] {
  return text
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => /[a-zA-Z0-9]/.test(w));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsTermCaseInsensitive(haystack: string, term: string): boolean {
  const clean = term.trim();
  if (!clean) return false;
  const normalizedHaystack = haystack.toLowerCase();
  const normalizedTerm = clean.toLowerCase();
  if (normalizedTerm.length <= 3) {
    return new RegExp(`\\b${escapeRegExp(normalizedTerm)}\\b`, 'i').test(haystack);
  }
  return normalizedHaystack.includes(normalizedTerm);
}

const FACT_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'our', 'are', 'was',
  'were', 'into', 'over', 'under', 'per', 'all', 'any', 'can', 'has', 'have', 'not',
  'but', 'you', 'its', 'out', 'use', 'using', 'via',
]);

function matchesKeyFactOnPage(visibleTextLower: string, fact: string): boolean {
  const trimmed = fact.trim().toLowerCase();
  if (!trimmed) return false;
  if (visibleTextLower.includes(trimmed)) return true;

  // Token overlap match (>= 70% of meaningful tokens present on page)
  const tokens = trimmed
    .replace(/[^a-z0-9%$+\-.\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !FACT_STOPWORDS.has(t));
  if (tokens.length === 0) return false;
  let hits = 0;
  for (const token of tokens) {
    if (visibleTextLower.includes(token)) hits += 1;
  }
  return hits / tokens.length >= 0.7;
}

const DEFINITION_PATTERNS: RegExp[] = [
  /\bis\s+(?:a|an|the)\s+[a-z0-9\-\s]{3,50}/i,
  /\b(?:platform|tool|software|app|application|service|solution|suite|analytics|crm|database|workspace|api|engine|marketplace|agency|studio|provider|system|assistant|product)\b/i,
  /\bhelps?\s+[a-z0-9\-\s]{3,40}/i,
  /\bbuilt\s+for\b/i,
  /\bdesigned\s+for\b/i,
  /\bfor\s+(?:teams|companies|founders|marketers|developers|businesses|agencies|startups|enterprises)\b/i,
];

/**
 * Pure deterministic Page Check analyzer (zero AI, zero 0–100 score).
 * Evaluates all 14 content, technical, and structured-data rules.
 */
export function analyzePageHtml(input: PageCheckAnalysisInput): PageCheckAnalysisResult {
  const parsedUrl = new URL(input.url);
  const pageHost = normalizeDomain(parsedUrl.hostname);
  const html = input.html ?? '';
  const visibleText = extractVisibleText(html);
  const visibleTextLower = visibleText.toLowerCase();
  const words = tokenizeWords(visibleText);
  const wordCount = words.length;
  const first150Text = words.slice(0, 150).join(' ');

  const findings: PageCheckFinding[] = [];

  // 1. Title present and length
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? sanitizePageSnippet(titleMatch[1], 200) : '';
  const titleLength = titleText.length;
  if (titleLength === 0) {
    findings.push({
      id: 'pc_title',
      ruleKey: 'title',
      category: 'content',
      title: 'Title tag',
      severity: 'High',
      passed: false,
      whatWeSaw: 'No <title> tag found in the document head.',
      whyItMatters: 'Search engines and AI retrieval tools rely on the title tag to identify what a page is about.',
      suggestedFix: `Add a clear <title> tag of 30–60 characters naming ${input.brandName || 'your brand'} and the page topic.`,
    });
  } else if (titleLength < 25 || titleLength > 65) {
    findings.push({
      id: 'pc_title',
      ruleKey: 'title',
      category: 'content',
      title: 'Title tag length',
      severity: 'Medium',
      passed: false,
      whatWeSaw: `"${sanitizePageSnippet(titleText, 110)}" (${titleLength} characters).`,
      whyItMatters: 'Titles that are too short lack context while titles over 65 characters often get truncated in search and citation snippets.',
      suggestedFix: 'Aim for a concise, descriptive title between 30 and 60 characters.',
    });
  } else {
    findings.push({
      id: 'pc_title',
      ruleKey: 'title',
      category: 'content',
      title: 'Title tag',
      severity: 'Low',
      passed: true,
      whatWeSaw: `"${sanitizePageSnippet(titleText, 110)}" (${titleLength} characters).`,
      whyItMatters: 'A clear, well-sized title helps search indexes and AI assistants summarize this page accurately.',
      suggestedFix: 'No action needed; keep the title aligned with your primary buyer question.',
    });
  }

  // 2. Meta description present and length
  const metaTags = html.match(/<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi) ?? [];
  let metaDescription = '';
  let robotsMetaContent = '';
  for (const tag of metaTags) {
    const attrs = parseAttributes(tag);
    const name = (attrs.name || '').toLowerCase().trim();
    if (name === 'description' && !metaDescription && attrs.content) {
      metaDescription = sanitizePageSnippet(attrs.content, 240);
    }
    if ((name === 'robots' || name === 'googlebot') && attrs.content) {
      robotsMetaContent = robotsMetaContent
        ? `${robotsMetaContent}, ${attrs.content}`
        : attrs.content;
    }
  }
  const metaDescriptionLength = metaDescription.length;
  if (metaDescriptionLength === 0) {
    findings.push({
      id: 'pc_meta_description',
      ruleKey: 'meta_description',
      category: 'content',
      title: 'Meta description',
      severity: 'Medium',
      passed: false,
      whatWeSaw: 'No meta description tag found.',
      whyItMatters: 'A plain-English meta description gives crawlers and search snippets a direct summary of the page.',
      suggestedFix: 'Add a <meta name="description"> tag of 110–160 characters stating what the page covers and who it is for.',
    });
  } else if (metaDescriptionLength < 70 || metaDescriptionLength > 165) {
    findings.push({
      id: 'pc_meta_description',
      ruleKey: 'meta_description',
      category: 'content',
      title: 'Meta description length',
      severity: 'Low',
      passed: false,
      whatWeSaw: `"${sanitizePageSnippet(metaDescription, 140)}" (${metaDescriptionLength} characters).`,
      whyItMatters: 'Descriptions under 70 characters miss useful detail, while descriptions over 165 characters are often cut off.',
      suggestedFix: 'Tighten or expand the meta description to 110–160 characters with concrete product facts.',
    });
  } else {
    findings.push({
      id: 'pc_meta_description',
      ruleKey: 'meta_description',
      category: 'content',
      title: 'Meta description',
      severity: 'Low',
      passed: true,
      whatWeSaw: `"${sanitizePageSnippet(metaDescription, 140)}" (${metaDescriptionLength} characters).`,
      whyItMatters: 'Your meta description is present and falls within a clean snippet length.',
      suggestedFix: 'No action needed.',
    });
  }

  // 3. Exactly one H1 + 4. Heading hierarchy
  const headingMatches: Array<{ level: number; text: string }> = [];
  const headingRegex = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = headingRegex.exec(html)) !== null) {
    const level = Number(hMatch[1]);
    const text = sanitizePageSnippet(hMatch[2], 120);
    headingMatches.push({ level, text });
  }
  const h1s = headingMatches.filter((h) => h.level === 1);
  const h1Count = h1s.length;

  if (h1Count === 0) {
    findings.push({
      id: 'pc_h1',
      ruleKey: 'h1_count',
      category: 'content',
      title: 'Primary H1 heading',
      severity: 'High',
      passed: false,
      whatWeSaw: '0 <h1> headings found on the page.',
      whyItMatters: 'A single H1 clearly signals the main topic of the page to both readers and crawlers.',
      suggestedFix: 'Add exactly one visible <h1> headline near the top of the page describing the core subject.',
    });
  } else if (h1Count > 1) {
    findings.push({
      id: 'pc_h1',
      ruleKey: 'h1_count',
      category: 'content',
      title: 'Primary H1 heading',
      severity: 'Medium',
      passed: false,
      whatWeSaw: `Found ${h1Count} <h1> headings (first: "${sanitizePageSnippet(h1s[0].text, 90)}").`,
      whyItMatters: 'Multiple H1 headings dilute the primary page topic and can confuse automated outline parsers.',
      suggestedFix: 'Keep one <h1> for the main page title and convert secondary section titles to <h2>.',
    });
  } else {
    findings.push({
      id: 'pc_h1',
      ruleKey: 'h1_count',
      category: 'content',
      title: 'Primary H1 heading',
      severity: 'Low',
      passed: true,
      whatWeSaw: `1 <h1> found: "${sanitizePageSnippet(h1s[0].text, 100)}".`,
      whyItMatters: 'Having exactly one H1 gives crawlers a clear primary topic anchor.',
      suggestedFix: 'No action needed.',
    });
  }

  const skippedTransitions: string[] = [];
  for (let i = 1; i < headingMatches.length; i++) {
    const prev = headingMatches[i - 1].level;
    const curr = headingMatches[i].level;
    if (curr > prev + 1) {
      skippedTransitions.push(`H${prev} → H${curr}`);
    }
  }
  const headingOrderValid = headingMatches.length > 0 && skippedTransitions.length === 0;
  if (headingMatches.length === 0) {
    findings.push({
      id: 'pc_heading_hierarchy',
      ruleKey: 'heading_hierarchy',
      category: 'content',
      title: 'Heading hierarchy',
      severity: 'Medium',
      passed: false,
      whatWeSaw: 'No H1–H6 headings detected.',
      whyItMatters: 'Logical heading hierarchy breaks complex pages into scannable sections that retrieval systems can quote cleanly.',
      suggestedFix: 'Structure the page with one H1 followed by descriptive H2 sections and H3 subsections.',
    });
  } else if (skippedTransitions.length > 0) {
    findings.push({
      id: 'pc_heading_hierarchy',
      ruleKey: 'heading_hierarchy',
      category: 'content',
      title: 'Heading hierarchy',
      severity: 'Low',
      passed: false,
      whatWeSaw: `${headingMatches.length} headings found with skipped level(s): ${skippedTransitions.slice(0, 3).join(', ')}.`,
      whyItMatters: 'Skipping heading levels weakens document outline clarity for screen readers and chunked text extractors.',
      suggestedFix: 'Adjust heading tags so levels descend one step at a time (H1 → H2 → H3).',
    });
  } else {
    findings.push({
      id: 'pc_heading_hierarchy',
      ruleKey: 'heading_hierarchy',
      category: 'content',
      title: 'Heading hierarchy',
      severity: 'Low',
      passed: true,
      whatWeSaw: `${headingMatches.length} headings in sequential order without skipped levels.`,
      whyItMatters: 'Clean heading nesting helps retrieval models extract accurate section summaries.',
      suggestedFix: 'No action needed.',
    });
  }

  // 5. Canonical tag
  const linkTags = html.match(/<link\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi) ?? [];
  let canonicalHref = '';
  for (const tag of linkTags) {
    const attrs = parseAttributes(tag);
    const relTokens = (attrs.rel || '').toLowerCase().split(/\s+/);
    if (relTokens.includes('canonical') && attrs.href) {
      canonicalHref = sanitizePageSnippet(attrs.href, 160);
      break;
    }
  }
  const hasCanonical = Boolean(canonicalHref);
  findings.push(
    hasCanonical
      ? {
          id: 'pc_canonical',
          ruleKey: 'canonical',
          category: 'technical',
          title: 'Canonical tag',
          severity: 'Low',
          passed: true,
          whatWeSaw: `Canonical link points to ${canonicalHref}.`,
          whyItMatters: 'A canonical URL tells search crawlers which version of the page is authoritative.',
          suggestedFix: 'No action needed; confirm it matches your preferred public URL.',
        }
      : {
          id: 'pc_canonical',
          ruleKey: 'canonical',
          category: 'technical',
          title: 'Canonical tag',
          severity: 'Medium',
          passed: false,
          whatWeSaw: 'No <link rel="canonical"> tag found.',
          whyItMatters: 'Without a canonical tag, URL parameters or duplicate paths can split citation signals.',
          suggestedFix: `Add <link rel="canonical" href="${sanitizePageSnippet(input.url, 160)}" /> in the document <head>.`,
        }
  );

  // 6. Robots meta / noindex
  const robotsLower = robotsMetaContent.toLowerCase();
  const isNoindex = /\bnoindex\b/.test(robotsLower);
  findings.push(
    isNoindex
      ? {
          id: 'pc_robots_meta',
          ruleKey: 'robots_meta',
          category: 'technical',
          title: 'Robots meta tag',
          severity: 'High',
          passed: false,
          whatWeSaw: `Meta robots directive includes noindex ("${sanitizePageSnippet(robotsMetaContent, 120)}").`,
          whyItMatters: 'A noindex directive asks search crawlers and web-grounded AI tools to exclude this page from search results.',
          suggestedFix: 'Remove noindex from the robots meta tag if you want this page indexed and cited.',
        }
      : {
          id: 'pc_robots_meta',
          ruleKey: 'robots_meta',
          category: 'technical',
          title: 'Robots meta tag',
          severity: 'Low',
          passed: true,
          whatWeSaw: robotsMetaContent
            ? `Robots meta set to "${sanitizePageSnippet(robotsMetaContent, 120)}" (indexable).`
            : 'No blocking robots meta tag found (indexable by default).',
          whyItMatters: 'Indexable pages remain eligible for search indexes and web-grounded AI citations.',
          suggestedFix: 'No action needed.',
        }
  );

  // 7. JSON-LD types found
  const jsonLdTypes = extractJsonLdTypes(html);
  findings.push(
    jsonLdTypes.length > 0
      ? {
          id: 'pc_json_ld',
          ruleKey: 'json_ld',
          category: 'structured_data',
          title: 'JSON-LD structured data',
          severity: 'Low',
          passed: true,
          whatWeSaw: `Found ${jsonLdTypes.length} JSON-LD type(s): ${jsonLdTypes.join(', ')}.`,
          whyItMatters: 'Machine-readable JSON-LD clarifies entity names, products, and FAQs for search engines.',
          suggestedFix: 'Keep JSON-LD fields synced with the visible copy on the page.',
        }
      : {
          id: 'pc_json_ld',
          ruleKey: 'json_ld',
          category: 'structured_data',
          title: 'JSON-LD structured data',
          severity: 'Medium',
          passed: false,
          whatWeSaw: 'No application/ld+json structured data blocks detected.',
          whyItMatters: 'Structured data (such as Organization, Product, Article, or FAQPage) makes core facts easier for crawlers to parse unambiguously.',
          suggestedFix: 'Add an Organization or Product JSON-LD block—and FAQPage schema if the page includes a visible Q&A section.',
        }
  );

  // 8. Visible question-and-answer structure
  const questionHeadings = headingMatches.filter((h) => h.text.trim().endsWith('?'));
  const hasDetailsSummary = /<details\b[^>]*>[\s\S]*?<summary\b/i.test(html);
  const hasFaqHeading = headingMatches.some((h) => /\b(?:faq|frequently asked|common questions)\b/i.test(h.text));
  const hasQaStructure = questionHeadings.length >= 2 || hasDetailsSummary || (hasFaqHeading && questionHeadings.length >= 1);
  findings.push(
    hasQaStructure
      ? {
          id: 'pc_qa_structure',
          ruleKey: 'qa_structure',
          category: 'structured_data',
          title: 'Visible Q&A structure',
          severity: 'Low',
          passed: true,
          whatWeSaw:
            questionHeadings.length > 0
              ? `Found ${questionHeadings.length} question heading(s) (e.g., "${sanitizePageSnippet(questionHeadings[0].text, 90)}").`
              : 'Detected interactive <details>/<summary> Q&A markup on the page.',
          whyItMatters: 'Explicit question-and-answer sections map cleanly to buyer prompts asked in AI assistants.',
          suggestedFix: 'Keep answers concise (2–4 factual sentences) directly below each question heading.',
        }
      : {
          id: 'pc_qa_structure',
          ruleKey: 'qa_structure',
          category: 'structured_data',
          title: 'Visible Q&A structure',
          severity: 'Medium',
          passed: false,
          whatWeSaw:
            questionHeadings.length === 1
              ? `Only 1 question heading found ("${sanitizePageSnippet(questionHeadings[0].text, 90)}").`
              : 'No visible FAQ or question-and-answer heading structure detected.',
          whyItMatters: 'Pages that mirror real buyer questions with short direct answers are easier for web-grounded assistants to extract.',
          suggestedFix: 'Add a short FAQ section using H2/H3 question headings matching your top buyer prompts.',
        }
  );

  // 9. Image alt coverage percent
  const imgTags = html.match(/<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi) ?? [];
  let imagesWithAlt = 0;
  for (const tag of imgTags) {
    const attrs = parseAttributes(tag);
    if (typeof attrs.alt === 'string' && attrs.alt.trim().length > 0) {
      imagesWithAlt += 1;
    }
  }
  const imageCount = imgTags.length;
  const imageAltPercent = imageCount > 0 ? Math.round((imagesWithAlt / imageCount) * 100) : null;
  if (imageCount === 0) {
    findings.push({
      id: 'pc_image_alt',
      ruleKey: 'image_alt',
      category: 'content',
      title: 'Image alt text coverage',
      severity: 'Low',
      passed: true,
      whatWeSaw: '0 <img> elements found on this page.',
      whyItMatters: 'Alt text describes visual assets for screen readers and text-only crawlers.',
      suggestedFix: 'When adding diagrams or product screenshots, include descriptive alt attributes.',
    });
  } else if (imageAltPercent !== null && imageAltPercent < 80) {
    findings.push({
      id: 'pc_image_alt',
      ruleKey: 'image_alt',
      category: 'content',
      title: 'Image alt text coverage',
      severity: imageAltPercent < 50 ? 'Medium' : 'Low',
      passed: false,
      whatWeSaw: `${imagesWithAlt} of ${imageCount} images (${imageAltPercent}%) have non-empty alt text.`,
      whyItMatters: 'Missing alt text reduces accessibility and leaves text-only crawlers blind to visual diagrams and screenshots.',
      suggestedFix: 'Add concise, descriptive alt text to meaningful product images (and empty alt="" only for purely decorative graphics).',
    });
  } else {
    findings.push({
      id: 'pc_image_alt',
      ruleKey: 'image_alt',
      category: 'content',
      title: 'Image alt text coverage',
      severity: 'Low',
      passed: true,
      whatWeSaw: `${imagesWithAlt} of ${imageCount} images (${imageAltPercent}%) include alt text.`,
      whyItMatters: 'Strong alt-text coverage improves both accessibility and page context.',
      suggestedFix: 'No action needed.',
    });
  }

  // 10. Internal link count
  const anchorTags = html.match(/<a\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi) ?? [];
  let internalLinkCount = 0;
  for (const tag of anchorTags) {
    const attrs = parseAttributes(tag);
    const href = (attrs.href || '').trim();
    if (!href || href.startsWith('#') || /^(?:mailto:|tel:|javascript:)/i.test(href)) continue;
    try {
      const resolved = new URL(href, parsedUrl);
      const targetHost = normalizeDomain(resolved.hostname);
      if (targetHost === pageHost || targetHost.endsWith(`.${pageHost}`)) {
        internalLinkCount += 1;
      }
    } catch {
      // Skip unparseable hrefs
    }
  }
  findings.push(
    internalLinkCount >= 3
      ? {
          id: 'pc_internal_links',
          ruleKey: 'internal_links',
          category: 'technical',
          title: 'Internal link count',
          severity: 'Low',
          passed: true,
          whatWeSaw: `Found ${internalLinkCount} internal links pointing within ${pageHost}.`,
          whyItMatters: 'Internal links help crawlers discover related product, pricing, and comparison pages.',
          suggestedFix: 'No action needed; ensure key comparison and FAQ pages are linked from primary navigation.',
        }
      : {
          id: 'pc_internal_links',
          ruleKey: 'internal_links',
          category: 'technical',
          title: 'Internal link count',
          severity: 'Medium',
          passed: false,
          whatWeSaw: `Only ${internalLinkCount} internal link(s) found pointing within ${pageHost}.`,
          whyItMatters: 'Sparse internal linking makes it harder for crawlers to connect your docs, pricing, and FAQ pages to your brand entity.',
          suggestedFix: 'Add clear internal links to your core product overview, pricing, documentation, and FAQ pages.',
        }
  );

  // 11. Word count
  if (wordCount < 200) {
    findings.push({
      id: 'pc_word_count',
      ruleKey: 'word_count',
      category: 'content',
      title: 'Visible word count',
      severity: 'High',
      passed: false,
      whatWeSaw: `Detected ${wordCount} visible words in the rendered HTML.`,
      whyItMatters: 'Very thin pages (or pages relying entirely on client-side JavaScript rendering) give crawlers almost no factual text to cite.',
      suggestedFix: 'Publish at least 300 words of server-rendered plain text covering who the product is for, key facts, and buyer questions.',
    });
  } else if (wordCount < 350) {
    findings.push({
      id: 'pc_word_count',
      ruleKey: 'word_count',
      category: 'content',
      title: 'Visible word count',
      severity: 'Medium',
      passed: false,
      whatWeSaw: `Detected ${wordCount} visible words.`,
      whyItMatters: 'Short pages often lack concrete details (use cases, limits, pricing tiers, or comparisons) that AI assistants quote.',
      suggestedFix: 'Expand the page with specific product capabilities, concrete differentiators, and a brief FAQ.',
    });
  } else {
    findings.push({
      id: 'pc_word_count',
      ruleKey: 'word_count',
      category: 'content',
      title: 'Visible word count',
      severity: 'Low',
      passed: true,
      whatWeSaw: `Detected ${wordCount} visible words in the HTML.`,
      whyItMatters: 'Substantial server-rendered text gives crawlers concrete facts to index and quote.',
      suggestedFix: 'No action needed; keep copy clear and factual.',
    });
  }

  // 12. Project key facts present on page
  const cleanKeyFacts = (input.keyFacts ?? []).map((f) => f.trim()).filter(Boolean);
  const keyFactsMatched: string[] = [];
  const keyFactsMissing: string[] = [];
  for (const fact of cleanKeyFacts) {
    if (matchesKeyFactOnPage(visibleTextLower, fact)) {
      keyFactsMatched.push(fact);
    } else {
      keyFactsMissing.push(fact);
    }
  }
  if (cleanKeyFacts.length === 0) {
    findings.push({
      id: 'pc_key_facts',
      ruleKey: 'key_facts_on_page',
      category: 'content',
      title: 'Project key facts on page',
      severity: 'Low',
      passed: true,
      whatWeSaw: 'No project key facts configured in Setup yet.',
      whyItMatters: 'Listing 3–6 key facts in Setup lets Page Check verify whether your page actually states them.',
      suggestedFix: 'Add 3–6 factual differentiators in Setup to track them here and across AI answers.',
    });
  } else if (keyFactsMissing.length > 0) {
    findings.push({
      id: 'pc_key_facts',
      ruleKey: 'key_facts_on_page',
      category: 'content',
      title: 'Project key facts on page',
      severity: keyFactsMatched.length === 0 ? 'High' : 'Medium',
      passed: false,
      whatWeSaw: `Found ${keyFactsMatched.length} of ${cleanKeyFacts.length} key facts. Missing: ${keyFactsMissing
        .slice(0, 3)
        .map((f) => `"${sanitizePageSnippet(f, 70)}"`)
        .join(', ')}.`,
      whyItMatters: 'AI assistants cannot reliably state differentiators that are missing from your own public pages.',
      suggestedFix: 'State each missing key fact in plain, quotable sentences near the top of the page or in an FAQ block.',
    });
  } else {
    findings.push({
      id: 'pc_key_facts',
      ruleKey: 'key_facts_on_page',
      category: 'content',
      title: 'Project key facts on page',
      severity: 'Low',
      passed: true,
      whatWeSaw: `All ${keyFactsMatched.length} of ${cleanKeyFacts.length} project key facts appear on this page.`,
      whyItMatters: 'Clear on-page coverage gives crawlers a direct source for your core differentiators.',
      suggestedFix: 'No action needed.',
    });
  }

  // 13. First 150 words name the brand and say what it is (explicitly marked 'heuristic')
  const brandTerms = [input.brandName, ...(input.brandAliases ?? [])]
    .map((t) => t.trim())
    .filter(Boolean);
  const first150WordsNamedBrand = brandTerms.some((term) =>
    containsTermCaseInsensitive(first150Text, term)
  );
  const first150WordsExplainsWhatItIs = DEFINITION_PATTERNS.some((rx) => rx.test(first150Text));
  const first150Passed = first150WordsNamedBrand && first150WordsExplainsWhatItIs;

  findings.push({
    id: 'pc_first_150_words',
    ruleKey: 'first_150_words_clarity',
    category: 'content',
    title: 'Brand clarity in first 150 words',
    severity: !first150WordsNamedBrand ? 'High' : first150Passed ? 'Low' : 'Medium',
    passed: first150Passed,
    isHeuristic: true,
    whatWeSaw: first150Passed
      ? `First 150 words name ${input.brandName || 'the brand'} and include a category/what-it-is cue ("${sanitizePageSnippet(first150Text, 110)}").`
      : !first150WordsNamedBrand
        ? `Brand name (${input.brandName || 'configured brand'}) was not detected in the first 150 visible words.`
        : `Brand is named in the first 150 words, but no plain "what it is" category phrase was detected by our heuristic.`,
    whyItMatters: 'Opening copy that immediately names the brand and states its category helps both buyers and AI summaries classify you correctly.',
    suggestedFix: `Include one plain sentence in the opening paragraph: "${input.brandName || 'Your brand'} is a [category] that helps [audience] [core outcome]."`,
  });

  // 14. Existence of /robots.txt and /sitemap.xml
  const hasRobotsTxt = input.hasRobotsTxt ?? null;
  const hasSitemapXml = input.hasSitemapXml ?? null;
  if (hasRobotsTxt === null && hasSitemapXml === null) {
    findings.push({
      id: 'pc_robots_sitemap',
      ruleKey: 'robots_txt_and_sitemap',
      category: 'technical',
      title: '/robots.txt and /sitemap.xml',
      severity: 'Low',
      passed: true,
      whatWeSaw: 'Crawl file checks were not included in this offline HTML check.',
      whyItMatters: 'robots.txt and sitemap.xml tell crawlers which pages to index and where to find them.',
      suggestedFix: 'Run a live Page Check to confirm both /robots.txt and /sitemap.xml return HTTP 200.',
    });
  } else {
    const robotsOk = hasRobotsTxt === true;
    const sitemapOk = hasSitemapXml === true;
    const bothOk = robotsOk && sitemapOk;
    findings.push({
      id: 'pc_robots_sitemap',
      ruleKey: 'robots_txt_and_sitemap',
      category: 'technical',
      title: '/robots.txt and /sitemap.xml',
      severity: !robotsOk && !sitemapOk ? 'Medium' : 'Low',
      passed: bothOk,
      whatWeSaw: `/robots.txt: ${robotsOk ? 'found (HTTP 200)' : 'not found'} · /sitemap.xml: ${
        sitemapOk ? 'found (HTTP 200)' : 'not found'
      }.`,
      whyItMatters: 'Publishing robots.txt and sitemap.xml helps search engines discover new or updated pages quickly.',
      suggestedFix: bothOk
        ? 'No action needed; ensure important comparison and FAQ URLs appear in your sitemap.'
        : `Publish ${[!robotsOk ? '/robots.txt' : null, !sitemapOk ? '/sitemap.xml' : null]
            .filter(Boolean)
            .join(' and ')} at the domain root.`,
    });
  }

  let high = 0;
  let medium = 0;
  let low = 0;
  let passed = 0;
  for (const f of findings) {
    if (f.passed) {
      passed += 1;
    } else if (f.severity === 'High') {
      high += 1;
    } else if (f.severity === 'Medium') {
      medium += 1;
    } else {
      low += 1;
    }
  }

  return {
    url: input.url,
    host: pageHost,
    findings,
    metrics: {
      titleLength,
      metaDescriptionLength,
      h1Count,
      headingOrderValid,
      hasCanonical,
      isNoindex,
      jsonLdTypes,
      hasQaStructure,
      imageCount,
      imagesWithAlt,
      imageAltPercent,
      internalLinkCount,
      wordCount,
      keyFactsTotal: cleanKeyFacts.length,
      keyFactsMatched,
      keyFactsMissing,
      first150WordsNamedBrand,
      first150WordsExplainsWhatItIs,
      hasRobotsTxt,
      hasSitemapXml,
    },
    counts: {
      high,
      medium,
      low,
      passed,
      total: findings.length,
    },
    bodyExcerpt: sanitizePageSnippet(visibleText, 200),
  };
}
