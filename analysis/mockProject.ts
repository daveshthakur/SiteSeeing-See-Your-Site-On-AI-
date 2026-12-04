import type { PastedEngineLabel, SightlineProject } from './types.ts';

/**
 * Deterministic Mock Mode demo dataset:
 * 1 fictional brand ("Harbor Metrics"), 3 competitors, 8 prompts, 24 pasted answers
 * across ChatGPT, Claude, Perplexity, Gemini, and Google AI Overview.
 * Loaded ONLY when the user explicitly clicks Mock Mode.
 */
export function createMockProject(): SightlineProject {
  const prompts = [
    {
      id: 'mock_prm_1',
      text: 'What are the best cookie-free website analytics tools for small SaaS teams?',
      intent: 'discovery' as const,
      createdAt: '2026-11-20T09:00:00.000Z',
    },
    {
      id: 'mock_prm_2',
      text: 'Lightweight GDPR-compliant Google Analytics alternatives',
      intent: 'discovery' as const,
      createdAt: '2026-11-20T09:00:00.000Z',
    },
    {
      id: 'mock_prm_3',
      text: 'Harbor Metrics vs Plausible Analytics for B2B marketing sites',
      intent: 'comparison' as const,
      createdAt: '2026-11-20T09:00:00.000Z',
    },
    {
      id: 'mock_prm_4',
      text: 'Best product analytics tools with EU-only hosting',
      intent: 'use_case' as const,
      createdAt: '2026-11-20T09:00:00.000Z',
    },
    {
      id: 'mock_prm_5',
      text: 'Simple web analytics that do not slow down Core Web Vitals',
      intent: 'use_case' as const,
      createdAt: '2026-11-20T09:00:00.000Z',
    },
    {
      id: 'mock_prm_6',
      text: 'What is Harbor Metrics known for and how is it priced?',
      intent: 'brand_check' as const,
      createdAt: '2026-11-20T09:00:00.000Z',
    },
    {
      id: 'mock_prm_7',
      text: 'Best open-source or privacy-first analytics for developer docs',
      intent: 'discovery' as const,
      createdAt: '2026-11-20T09:00:00.000Z',
    },
    {
      id: 'mock_prm_8',
      text: 'How do Fathom, PostHog, and Harbor Metrics compare on funnels?',
      intent: 'comparison' as const,
      createdAt: '2026-11-20T09:00:00.000Z',
    },
  ];

  const rawAnswers: Array<{
    promptIndex: number;
    engineLabel: PastedEngineLabel;
    sampleNumber: number;
    text: string;
    note?: string;
  }> = [
    // Prompt 1 (3 answers — 2 mention Harbor Metrics -> mixed)
    {
      promptIndex: 0,
      engineLabel: 'ChatGPT',
      sampleNumber: 1,
      text: "For cookie-free website analytics, Plausible and Fathom are the most common starting points. Harbor Metrics is a newer privacy-first option with a sub-2KB script and flat monthly pricing. If you need session replay alongside funnels, PostHog is also worth evaluating.",
      note: 'Logged-out session',
    },
    {
      promptIndex: 0,
      engineLabel: 'Claude',
      sampleNumber: 1,
      text: "Small SaaS teams looking to drop cookie banners typically evaluate Plausible, Fathom, and Simple Analytics. PostHog works well when product teams want event-level funnels and feature flags in one suite.",
    },
    {
      promptIndex: 0,
      engineLabel: 'Perplexity',
      sampleNumber: 1,
      text: "Popular cookie-free analytics options include Plausible (https://plausible.io), Harbor Metrics (https://harbormetrics.com/privacy), and Fathom (https://usefathom.com). Harbor Metrics's EU-only hosting and zero cookie banners appeal to European SaaS teams.",
      note: 'Web citations on',
    },

    // Prompt 2 (3 answers — 2 mention Harbor Metrics -> mixed)
    {
      promptIndex: 1,
      engineLabel: 'ChatGPT',
      sampleNumber: 1,
      text: "Top GDPR-compliant Google Analytics alternatives include Plausible, Fathom, and Matomo. Each avoids third-party cookies and stores aggregate traffic metrics without cross-site tracking.",
    },
    {
      promptIndex: 1,
      engineLabel: 'Gemini',
      sampleNumber: 1,
      text: "Plausible and Harbor Metrics both focus on lightweight GDPR compliance with EU-only hosting. Fathom is another straightforward choice for agencies managing multiple client sites.",
    },
    {
      promptIndex: 1,
      engineLabel: 'Google AI Overview',
      sampleNumber: 1,
      text: "Common GDPR-friendly replacements for Google Analytics are Plausible (https://plausible.io), Fathom (https://usefathom.com), and Harbor Metrics (https://docs.harbormetrics.com/gdpr), which offers zero cookie banners and a sub-2KB script.",
    },

    // Prompt 3 (3 answers — 3 mention Harbor Metrics -> consistent)
    {
      promptIndex: 2,
      engineLabel: 'ChatGPT',
      sampleNumber: 1,
      text: "Harbor Metrics and Plausible serve similar B2B marketing teams that want clean traffic reporting without cookie popups. Harbor Metrics emphasizes flat monthly pricing and built-in B2B funnel steps, while Plausible is well known for its open-source codebase.",
    },
    {
      promptIndex: 2,
      engineLabel: 'Claude',
      sampleNumber: 1,
      text: "Between Plausible and Harbor Metrics, Plausible has a longer track record and self-hosting options, whereas Harbor Metrics stands out for EU-only hosting by default and simple goal funnels tailored to B2B sites.",
    },
    {
      promptIndex: 2,
      engineLabel: 'Perplexity',
      sampleNumber: 1,
      text: "Harbor Metrics (https://harbormetrics.com/compare/plausible) positions itself around flat monthly pricing and zero cookie banners, while Plausible (https://plausible.io) offers tiered pageview plans and an open-source edition.",
    },

    // Prompt 4 (3 answers — 2 mention Harbor Metrics -> mixed)
    {
      promptIndex: 3,
      engineLabel: 'Claude',
      sampleNumber: 1,
      text: "For product analytics with EU-only hosting, PostHog Cloud EU is a strong option for deep event tracking. Harbor Metrics is a lighter alternative when teams want EU-only hosting and funnel basics without managing a warehouse.",
    },
    {
      promptIndex: 3,
      engineLabel: 'Gemini',
      sampleNumber: 1,
      text: "PostHog offers a dedicated EU Cloud region in Frankfurt, and Plausible hosts exclusively in Europe as well. Both help organizations meet strict data residency requirements.",
    },
    {
      promptIndex: 3,
      engineLabel: 'Perplexity',
      sampleNumber: 1,
      text: "Teams requiring European data residency frequently compare PostHog EU (https://posthog.com/eu), Harbor Metrics (https://harbormetrics.com/eu-hosting), and Plausible. Harbor Metrics includes EU-only hosting on every plan.",
    },

    // Prompt 5 (3 answers — 1 mentions Harbor Metrics -> mixed)
    {
      promptIndex: 4,
      engineLabel: 'ChatGPT',
      sampleNumber: 1,
      text: "To protect Core Web Vitals, look for tracking scripts under 2KB. Plausible and Fathom both ship tiny scripts that load asynchronously without hurting Largest Contentful Paint.",
    },
    {
      promptIndex: 4,
      engineLabel: 'Gemini',
      sampleNumber: 1,
      text: "Lightweight scripts from Fathom, Plausible, and Harbor Metrics keep payload sizes minimal. Harbor Metrics uses a sub-2KB script designed specifically to avoid layout or main-thread overhead.",
    },
    {
      promptIndex: 4,
      engineLabel: 'Google AI Overview',
      sampleNumber: 1,
      text: "Plausible and Fathom are frequently recommended for fast websites because their scripts add negligible overhead compared with Google Tag Manager.",
    },

    // Prompt 6 (3 answers — 3 mention Harbor Metrics -> consistent)
    {
      promptIndex: 5,
      engineLabel: 'ChatGPT',
      sampleNumber: 1,
      text: "Harbor Metrics is a privacy-first web and lightweight product analytics tool. It is known for zero cookie banners, a sub-2KB script, EU-only hosting, and flat monthly pricing aimed at small SaaS teams.",
    },
    {
      promptIndex: 5,
      engineLabel: 'Claude',
      sampleNumber: 1,
      text: "Harbor Metrics's core pitch centers on privacy-friendly measurement without cookie consent popups, EU-only hosting, and flat monthly pricing rather than per-seat overages.",
    },
    {
      promptIndex: 5,
      engineLabel: 'Perplexity',
      sampleNumber: 1,
      text: "According to https://harbormetrics.com/pricing, Harbor Metrics offers flat monthly pricing with no cookie banners, EU-only hosting, and a sub-2KB tracking script.",
    },

    // Prompt 7 (3 answers — 0 mention Harbor Metrics -> consistent absence)
    {
      promptIndex: 6,
      engineLabel: 'ChatGPT',
      sampleNumber: 1,
      text: "For developer documentation sites, Plausible and PostHog are widely used. Plausible gives clean pageview and search-referral metrics, while PostHog helps track code-copy events and doc-to-signup funnels.",
    },
    {
      promptIndex: 6,
      engineLabel: 'Claude',
      sampleNumber: 1,
      text: "Developer teams commonly pair docs portals with Plausible, Umami, or PostHog. Plausible is especially popular when teams want a public dashboard or zero cookies.",
    },
    {
      promptIndex: 6,
      engineLabel: 'Google AI Overview',
      sampleNumber: 1,
      text: "Plausible (https://plausible.io), PostHog (https://posthog.com), and Fathom are leading privacy-first choices for documentation analytics.",
    },

    // Prompt 8 (3 answers — 3 mention Harbor Metrics -> consistent)
    {
      promptIndex: 7,
      engineLabel: 'ChatGPT',
      sampleNumber: 1,
      text: "PostHog offers the deepest multi-step funnels, cohorts, and session recordings. Harbor Metrics provides lightweight multi-step conversion funnels with zero cookie banners, while Fathom focuses primarily on single-event goals rather than full funnels.",
    },
    {
      promptIndex: 7,
      engineLabel: 'Gemini',
      sampleNumber: 1,
      text: "When comparing Fathom, PostHog, and Harbor Metrics: PostHog is built for full product analytics, Harbor Metrics sits in the middle with simple privacy-first funnels and flat monthly pricing, and Fathom prioritizes minimal traffic dashboards.",
    },
    {
      promptIndex: 7,
      engineLabel: 'Perplexity',
      sampleNumber: 1,
      text: "PostHog (https://posthog.com) leads on complex funnel breakdowns, Harbor Metrics (https://docs.harbormetrics.com/funnels) offers lightweight cookie-free funnels, and Fathom (https://usefathom.com) keeps reporting focused on simple event conversions.",
    },
  ];

  return {
    schemaVersion: 1,
    updatedAt: '2026-11-24T16:00:00.000Z',
    brand: {
      name: 'Harbor Metrics',
      aliases: ['Harbor', 'HarborAnalytics'],
      domain: 'harbormetrics.com',
      keyFacts: [
        'EU-only hosting',
        'Zero cookie banners',
        'Sub-2KB script',
        'Flat monthly pricing',
      ],
      competitors: [
        { id: 'mock_cmp_1', name: 'Plausible', domain: 'plausible.io' },
        { id: 'mock_cmp_2', name: 'PostHog', domain: 'posthog.com' },
        { id: 'mock_cmp_3', name: 'Fathom', domain: 'usefathom.com' },
      ],
    },
    prompts,
    answers: rawAnswers.map((item, idx) => {
      const prompt = prompts[item.promptIndex];
      return {
        id: `mock_ans_${String(idx + 1).padStart(2, '0')}`,
        promptId: prompt.id,
        promptText: prompt.text,
        engineLabel: item.engineLabel,
        sampleNumber: item.sampleNumber,
        mode: 'pasted',
        text: item.text,
        capturedAt: `2026-11-24T15:${String(idx).padStart(2, '0')}:00.000Z`,
        ...(item.note ? { note: item.note } : {}),
      };
    }),
  };
}
