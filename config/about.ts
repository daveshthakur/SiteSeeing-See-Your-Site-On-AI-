/**
 * Single editable content configuration for the /about page ("The Builder and the Journey").
 *
 * Edit every bio line, link, stat, journey stage, feature status, research card,
 * and principle in this file alone. No stats or claims are hardcoded in the page UI.
 *
 * Rules:
 * - Stats whose `value` is empty or contains "[EDIT ME" are hidden automatically.
 * - Links whose URL contains "[ADD " are not rendered as broken hrefs until filled.
 * - Drop your optimized square WebP portrait (< 200 KB) at `public/assets/davesh-thakur.webp`
 *   to replace the DT monogram slot automatically without editing any component.
 */

export type JourneyStageStatus = 'done' | 'in_progress' | 'planned';
export type AboutFeatureStatus = 'live' | 'next';

export interface AboutStatItem {
  id: string;
  /** Fill with a real number or string (e.g. "139") to display on the page. Leave "[EDIT ME...]" to hide. */
  value: string;
  label: string;
  asOf: string;
}

export interface JourneyStage {
  id: string;
  number: string;
  title: string;
  summary: string;
  status: JourneyStageStatus;
  note?: string;
}

export interface AboutFeatureItem {
  id: string;
  title: string;
  benefit: string;
  preview: string;
  status: AboutFeatureStatus;
  /** Target route inside SiteSeeing for live items */
  targetRoute: string;
  routeTarget?: {
    mock?: boolean;
    tab?: string;
    action?: 'signin' | 'theme';
  };
}

export interface ResearchFlipCard {
  id: string;
  index: string;
  front: string;
  back: string;
}

export interface BuilderPrinciple {
  id: string;
  number: string;
  title: string;
  detail: string;
}

export interface ConstellationSampleItem {
  id: string;
  engine: 'ChatGPT' | 'Claude' | 'Perplexity' | 'Gemini' | 'AI Overview';
  sourceType: 'Pasted real chat' | 'Live web run' | 'Live model run';
  named: boolean;
  rankLabel: string;
  excerpt: string;
  cx: number;
  cy: number;
}

export const ABOUT_CONFIG = {
  seo: {
    title: 'About Davesh Thakur & the SiteSeeing Journey — SiteSeeing',
    description:
      'Meet Davesh Thakur, founder and developer of SiteSeeing. Read the honest story, research, 8-stage build journey, and live sample behind our evidence-first AI visibility tool.',
    path: '/about',
  },

  person: {
    name: 'Davesh Thakur',
    role: 'Founder and Developer, SiteSeeing',
    tagline:
      'I build tools that make AI visibility something you can check, not just trust.',
    bio: 'SEO and content professional and founder of Preatix Studio. I built SiteSeeing in Google AI Studio through prompt engineering, with AI helping write the code and every phase tested and reviewed. [EDIT ME: one honest sentence on why you built this]',
    photo: {
      /** Drop a square-cropped WebP (< 200 KB) at public/assets/davesh-thakur.webp */
      src: '/assets/davesh-thakur.webp',
      dropInPath: 'public/assets/davesh-thakur.webp',
      alt: 'Portrait of Davesh Thakur',
      initials: 'DT',
    },
  },

  links: {
    portfolio: {
      label: 'Portfolio',
      url: 'https://davesh-thakur-portfolio.base44.app',
    },
    linkedin: {
      label: 'LinkedIn',
      url: '[ADD LINKEDIN URL]',
    },
    feedback: {
      label: 'Give feedback',
      url: '[ADD FEEDBACK FORM URL]',
    },
  },

  /**
   * Only stats with a real, filled `value` (no "[EDIT ME" placeholder) are shown on the page.
   */
  stats: [
    {
      id: 'tests-passing',
      value: '[EDIT ME, e.g. 139]',
      label: 'Automated tests passing',
      asOf: 'Dec 2026',
    },
    {
      id: 'build-phases',
      value: '[EDIT ME]',
      label: 'Build phases completed',
      asOf: 'Dec 2026',
    },
    {
      id: 'security-groups',
      value: '[EDIT ME]',
      label: 'Security fix groups completed',
      asOf: 'Dec 2026',
    },
  ] as AboutStatItem[],

  journey: [
    {
      id: 'stage-1-problem',
      number: '01',
      title: 'The problem',
      summary:
        'Brands are increasingly discovered through AI answers, but many visibility tools show one score you cannot check.',
      status: 'done',
      note: 'Started from real client questions where a single percentage could not explain which prompts were asked or what the assistant actually wrote.',
    },
    {
      id: 'stage-2-research',
      number: '02',
      title: 'Ideas, analysis and research',
      summary:
        'Studied the crowded market (hundreds of tools), found that AI answers vary from run to run, and chose counts with evidence over opaque scores.',
      status: 'done',
      note: 'Reviewed existing visibility trackers and documented why repeated sampling, 95% confidence ranges, and source provenance matter more than a vanity index.',
    },
    {
      id: 'stage-3-phased-dev',
      number: '03',
      title: 'Phased development',
      summary:
        'Built step by step: setup and data entry, an analysis engine, the dashboard and Evidence Drawer, accounts, live runs, and the variance meter.',
      status: 'done',
      note: 'Each phase was scoped to ship one complete capability with clear data contracts before moving to the next.',
    },
    {
      id: 'stage-4-testing',
      number: '04',
      title: 'Testing and debugging',
      summary:
        'Unit tests for every calculation, edge cases, failure paths and regression checks.',
      status: 'done',
      note: 'Verified raw counts, Wilson intervals, alias matching, domain citations, and error paths so numbers stay reproducible.',
    },
    {
      id: 'stage-5-security',
      number: '05',
      title: 'Security measures',
      summary:
        'Server-side keys, owner-only data rules, rate limits, safe fetching, secure headers and dependency audits.',
      status: 'in_progress',
      note: 'Hardened API auth, Firestore rules, SSRF defenses, application firewall, CSP enforcement, and ongoing launch review.',
    },
    {
      id: 'stage-6-demo',
      number: '06',
      title: 'Published in demo mode',
      summary:
        'A public demo with sample data and a daily-capped live mode.',
      status: 'done',
      note: 'Anyone can inspect a full sample workspace with zero sign-in, or sign in with Google to save projects and run capped live checks.',
    },
    {
      id: 'stage-7-next-phase',
      number: '07',
      title: 'Next phase',
      summary:
        'Presence Ladder, Fix Queue, Proof Loop, Page Check, Advisor, Reports and more engines.',
      status: 'planned',
      note: 'Expanding the end-to-end loop from spotting visibility gaps to verifying content changes across more AI assistants.',
    },
    {
      id: 'stage-8-domain',
      number: '08',
      title: 'Deploy to the custom domain',
      summary:
        'Final domain, launch checks and monitoring.',
      status: 'planned',
      note: 'Final DNS cutover, edge firewall policy, scheduled backups, and post-launch monitoring checklist.',
    },
  ] as JourneyStage[],

  features: [
    // Live now
    {
      id: 'feat-demo-mode',
      title: 'Demo mode',
      benefit: 'Explore a complete sample workspace with zero sign-up.',
      preview: 'Opens a pre-loaded sample brand, prompts, and transcripts inside Overview.',
      status: 'live',
      targetRoute: '#/app?mock=1',
      routeTarget: { mock: true, tab: 'dashboard' },
    },
    {
      id: 'feat-paste-analysis',
      title: 'Paste-in answer analysis',
      benefit: 'Paste real answers from ChatGPT, Claude, Perplexity, Gemini, or AI Overviews.',
      preview: 'Counts exact mentions, aliases, competitors, and key facts deterministically.',
      status: 'live',
      targetRoute: '#/app?tab=answers',
      routeTarget: { tab: 'answers' },
    },
    {
      id: 'feat-evidence-drawer',
      title: 'Evidence Drawer',
      benefit: 'Click any metric to inspect the exact transcript behind the count.',
      preview: 'Highlights matched brand terms and cited URLs inside every saved answer.',
      status: 'live',
      targetRoute: '#/app?mock=1&tab=dashboard',
      routeTarget: { mock: true, tab: 'dashboard' },
    },
    {
      id: 'feat-variance-meter',
      title: 'Variance Meter',
      benefit: 'See how much answers shift across repeated runs of the same question.',
      preview: 'Pairs raw mention counts with 95% confidence ranges and stability labels.',
      status: 'live',
      targetRoute: '#/app?mock=1&tab=dashboard',
      routeTarget: { mock: true, tab: 'dashboard' },
    },
    {
      id: 'feat-reality-check',
      title: 'Reality Check',
      benefit: 'Compare live API runs side-by-side against pasted real chat transcripts.',
      preview: 'Surfaces drift between automated API runs and consumer chat interfaces.',
      status: 'live',
      targetRoute: '#/app?mock=1&tab=dashboard',
      routeTarget: { mock: true, tab: 'dashboard' },
    },
    {
      id: 'feat-gemini-runs',
      title: 'Gemini runs with a daily cap',
      benefit: 'Run server-side live Gemini checks protected by clear daily limits.',
      preview: 'Keeps keys on the server with honest provenance tags on every captured answer.',
      status: 'live',
      targetRoute: '#/app?tab=run',
      routeTarget: { tab: 'run' },
    },
    {
      id: 'feat-google-signin',
      title: 'Google sign-in and saved projects',
      benefit: 'Save multiple private workspaces tied strictly to your signed-in account.',
      preview: 'Syncs projects privately with owner-only access rules and JSON export/import.',
      status: 'live',
      targetRoute: '#/signin',
      routeTarget: { action: 'signin' },
    },
    {
      id: 'feat-themes',
      title: 'Light and dark themes',
      benefit: 'Switch seamlessly between Warm Alabaster Light and Charcoal Ink Dark.',
      preview: 'Click to toggle the theme right here with WCAG AA contrast in both modes.',
      status: 'live',
      targetRoute: '#theme-toggle',
      routeTarget: { action: 'theme' },
    },

    // Coming next
    {
      id: 'feat-presence-ladder',
      title: 'Presence Ladder',
      benefit: 'Track progression from absent, to mentioned, to cited and recommended.',
      preview: 'Planned milestone view grouping prompt performance by visibility rung.',
      status: 'next',
      targetRoute: '/about#journey',
    },
    {
      id: 'feat-fix-queue',
      title: 'Fix Queue',
      benefit: 'Turn recurring visibility gaps into prioritized content and citation tasks.',
      preview: 'Planned workflow tying each content fix directly to the prompts it targets.',
      status: 'next',
      targetRoute: '/about#journey',
    },
    {
      id: 'feat-proof-loop',
      title: 'Proof Loop',
      benefit: 'Re-test prompts after shipping updates to verify real before/after movement.',
      preview: 'Planned honest verification comparing baseline and post-fix answer counts.',
      status: 'next',
      targetRoute: '/about#journey',
    },
    {
      id: 'feat-page-check',
      title: 'Page Check',
      benefit: 'Audit a target URL for clarity, structure, and machine-readable signals.',
      preview: 'Planned on-page check pairing safe HTML inspection with lab diagnostics.',
      status: 'next',
      targetRoute: '/about#journey',
    },
    {
      id: 'feat-advisor',
      title: 'Advisor',
      benefit: 'Get concrete content briefs grounded strictly in your observed evidence.',
      preview: 'Planned structured recommendations with zero fabricated metrics.',
      status: 'next',
      targetRoute: '/about#journey',
    },
    {
      id: 'feat-shareable-reports',
      title: 'Shareable reports',
      benefit: 'Share clean, read-only client snapshots with expiring tokens and PDF export.',
      preview: 'Planned owner-controlled share links stripped of private notes and emails.',
      status: 'next',
      targetRoute: '/about#journey',
    },
    {
      id: 'feat-more-engines',
      title: 'More AI engines',
      benefit: 'Expand live multi-engine coverage while keeping provenance labels clear.',
      preview: 'Planned adapter support for additional search-grounded AI assistants.',
      status: 'next',
      targetRoute: '/about#journey',
    },
  ] as AboutFeatureItem[],

  researchCards: [
    {
      id: 'research-crowded',
      index: '01',
      front: 'The market is crowded',
      back: 'So I focused on evidence and clarity, not more dashboards',
    },
    {
      id: 'research-scores',
      index: '02',
      front: 'Scores hide the evidence',
      back: 'Every number opens the exact answer',
    },
    {
      id: 'research-variance',
      index: '03',
      front: 'The same question can give different answers',
      back: 'Counts, margins of error and a variance meter',
    },
    {
      id: 'research-api-drift',
      index: '04',
      front: 'API answers can differ from real chat apps',
      back: 'Reality Check compares them with pasted real answers',
    },
  ] as ResearchFlipCard[],

  principles: [
    {
      id: 'principle-evidence',
      number: '01',
      title: 'Evidence first',
      detail:
        'Every count stays tied to the exact answer text and source tag so anyone can verify the claim in one click.',
    },
    {
      id: 'principle-limits',
      number: '02',
      title: 'Honest limits',
      detail:
        'Small samples stay labelled as small samples, with 95% confidence ranges and clear notes when API outputs differ from consumer chats.',
    },
    {
      id: 'principle-security',
      number: '03',
      title: 'Security by design',
      detail:
        'API keys never leave the server, user projects stay locked to their owner, and outbound fetches enforce strict safety checks.',
    },
    {
      id: 'principle-phased',
      number: '04',
      title: 'One phase at a time',
      detail:
        'Build a narrow slice, write tests for its edge cases, verify it end-to-end, and only then layer on the next capability.',
    },
  ] as BuilderPrinciple[],

  /**
   * Strictly fictional sample data for the interactive AnswerConstellation section.
   * Contains zero real company names.
   */
  constellationSample: {
    brandName: 'Harbor Metrics',
    question: 'Best privacy-first analytics tool for a 12-person software team?',
    items: [
      {
        id: 'sample-chatgpt',
        engine: 'ChatGPT',
        sourceType: 'Pasted real chat',
        named: true,
        rankLabel: 'Named #1',
        excerpt:
          'For a 12-person software team, Harbor Metrics, Beacon Pulse, and Lantern Cloud are straightforward to deploy without a dedicated data engineer.',
        cx: 96,
        cy: 76,
      },
      {
        id: 'sample-claude',
        engine: 'Claude',
        sourceType: 'Pasted real chat',
        named: true,
        rankLabel: 'Named #2',
        excerpt:
          'Small product teams often compare Compass Ledger and Harbor Metrics when they want readable event logs and EU-hosted storage.',
        cx: 206,
        cy: 50,
      },
      {
        id: 'sample-perplexity',
        engine: 'Perplexity',
        sourceType: 'Live web run',
        named: false,
        rankLabel: 'Not named',
        excerpt:
          'Popular lightweight options include Beacon Pulse, Tideway, and Cairn Desk for quick funnel checks and simple script installs.',
        cx: 324,
        cy: 84,
      },
      {
        id: 'sample-gemini',
        engine: 'Gemini',
        sourceType: 'Live model run',
        named: true,
        rankLabel: 'Named #1',
        excerpt:
          'Consider Harbor Metrics or Lantern Cloud if your team wants self-serve retention tables and transparent pricing per seat.',
        cx: 152,
        cy: 162,
      },
      {
        id: 'sample-ai-overview',
        engine: 'AI Overview',
        sourceType: 'Pasted real chat',
        named: false,
        rankLabel: 'Not named',
        excerpt:
          'Commonly mentioned analytics tools for small teams are Compass Ledger, Tideway, and Beacon Pulse.',
        cx: 282,
        cy: 166,
      },
    ],
    edges: [
      [0, 1],
      [1, 2],
      [0, 3],
      [1, 3],
      [2, 4],
      [3, 4],
    ],
  },
} as const;

export function isPlaceholderToken(raw: string | null | undefined): boolean {
  if (!raw) return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return /\[(edit me|add )/i.test(trimmed);
}

export function isConfiguredExternalUrl(raw: string | null | undefined): boolean {
  if (!raw || isPlaceholderToken(raw)) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getFilledAboutStats(): AboutStatItem[] {
  return ABOUT_CONFIG.stats.filter((item) => !isPlaceholderToken(item.value));
}

export function getConfiguredSameAsUrls(): string[] {
  const candidates = [ABOUT_CONFIG.links.portfolio.url, ABOUT_CONFIG.links.linkedin.url];
  return candidates.filter((url) => isConfiguredExternalUrl(url)).map((url) => url.trim());
}
