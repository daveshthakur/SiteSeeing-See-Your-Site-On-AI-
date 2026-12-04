export interface StorySceneMeta {
  id: string;
  num: string;
  shortLabel: string;
}

export interface StoryAssistantSample {
  id: string;
  engine: string;
  sourceLabel: string;
  namedBefore: boolean;
  namedAfter: boolean;
  rankNote: string;
  snippet: string;
  fullText: string;
  /** Constellation SVG coordinates inside viewBox 0 0 420 220 */
  cx: number;
  cy: number;
  /** Entry vector for Scene 3 parallax fly-in (desktop Full mode) */
  fromX: number;
  fromY: number;
  fromRotate: number;
  depthOffsetY: number;
}

export const SAMPLE_BRAND = 'Northstar';
export const SAMPLE_QUESTION = 'Best analytics tool for a 10-person SaaS team?';

export const STORY_SCENES: StorySceneMeta[] = [
  { id: 'scene-1', num: '01', shortLabel: 'Hero' },
  { id: 'scene-2', num: '02', shortLabel: 'The question' },
  { id: 'scene-3', num: '03', shortLabel: 'Five answers' },
  { id: 'scene-4', num: '04', shortLabel: 'Count & range' },
  { id: 'scene-5', num: '05', shortLabel: 'Exact receipts' },
  { id: 'scene-6', num: '06', shortLabel: 'Fix & re-test' },
  { id: 'scene-7', num: '07', shortLabel: 'Start now' },
];

export const STORY_ANSWERS: StoryAssistantSample[] = [
  {
    id: 'chatgpt',
    engine: 'ChatGPT',
    sourceLabel: 'Pasted real chat',
    namedBefore: true,
    namedAfter: true,
    rankNote: 'Named #1',
    snippet:
      'For a 10-person SaaS team, Northstar, PostHog, and Mixpanel stand out for quick funnel setup.',
    fullText:
      'For a 10-person SaaS team, Northstar, PostHog, and Mixpanel stand out for quick funnel setup. Northstar is often recommended when PMs and engineers share analytics duties without a dedicated data team. PostHog adds session replays, while Mixpanel works well for deep retention slicing.',
    cx: 112,
    cy: 78,
    fromX: -120,
    fromY: 42,
    fromRotate: -3,
    depthOffsetY: -10,
  },
  {
    id: 'claude',
    engine: 'Claude',
    sourceLabel: 'Pasted real chat',
    namedBefore: true,
    namedAfter: true,
    rankNote: 'Named #3',
    snippet:
      'Lean software teams usually compare PostHog, Amplitude, and Northstar for self-serve activation tracking.',
    fullText:
      'Lean software teams usually compare PostHog, Amplitude, and Northstar for self-serve activation tracking. If your product team wants readable event definitions alongside SQL exports, Northstar keeps onboarding lightweight for teams under 20 seats.',
    cx: 214,
    cy: 52,
    fromX: -48,
    fromY: -92,
    fromRotate: -1.5,
    depthOffsetY: 14,
  },
  {
    id: 'perplexity',
    engine: 'Perplexity',
    sourceLabel: 'Live web search',
    namedBefore: false,
    namedAfter: true,
    rankNote: 'Not named → Named #2 after fix',
    snippet:
      'Startups commonly shortlist PostHog, Mixpanel, and Plausible for lightweight web and product tracking.',
    fullText:
      'Startups commonly shortlist PostHog, Mixpanel, and Plausible for lightweight web and product tracking. PostHog offers a generous free tier, Mixpanel ships prebuilt funnel charts, and Plausible focuses on simple privacy-first traffic counts.',
    cx: 312,
    cy: 86,
    fromX: 0,
    fromY: 115,
    fromRotate: 0,
    depthOffsetY: -16,
  },
  {
    id: 'gemini',
    engine: 'Gemini',
    sourceLabel: 'Live model run',
    namedBefore: true,
    namedAfter: true,
    rankNote: 'Named #1',
    snippet:
      'Consider Northstar or Amplitude if a small SaaS team needs cohort retention and fast Slack alerts.',
    fullText:
      'Consider Northstar or Amplitude if a small SaaS team needs cohort retention and fast Slack alerts. Northstar is frequently highlighted for fast setup in 10-person teams, whereas Amplitude scales well for larger product orgs.',
    cx: 158,
    cy: 162,
    fromX: 64,
    fromY: -86,
    fromRotate: 2,
    depthOffsetY: 12,
  },
  {
    id: 'ai-overview',
    engine: 'Google AI Overview',
    sourceLabel: 'Pasted real chat',
    namedBefore: false,
    namedAfter: false,
    rankNote: 'Not named',
    snippet:
      'Popular product analytics tools for small SaaS companies include Amplitude, Mixpanel, PostHog, and Heap.',
    fullText:
      'Popular product analytics tools for small SaaS companies include Amplitude, Mixpanel, PostHog, and Heap. Most teams decide based on whether they prefer autocapture (Heap) or explicit event plans (Mixpanel and Amplitude).',
    cx: 274,
    cy: 166,
    fromX: 125,
    fromY: 46,
    fromRotate: 3,
    depthOffsetY: -8,
  },
];

export const CONSTELLATION_EDGES: Array<[number, number]> = [
  [0, 1],
  [1, 2],
  [0, 3],
  [1, 3],
  [1, 4],
  [2, 4],
  [3, 4],
];
