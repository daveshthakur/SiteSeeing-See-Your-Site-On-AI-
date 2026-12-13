export type AnswerMode = 'live_web' | 'model_memory' | 'pasted';

export type AssistantSource =
  | 'gemini_api'
  | 'chatgpt_pasted'
  | 'claude_pasted'
  | 'perplexity_pasted'
  | 'gemini_web_pasted'
  | 'other_pasted';

export type PromptIntent = 'discovery' | 'comparison' | 'brand_check' | 'use_case';

export type PastedEngineLabel =
  | 'ChatGPT'
  | 'Claude'
  | 'Perplexity'
  | 'Gemini'
  | 'Google AI Overview'
  | 'Other';

export interface CompetitorEntry {
  id: string;
  name: string;
  domain: string;
}

export interface ProjectBrandSetup {
  name: string;
  aliases: string[];
  domain: string;
  keyFacts: string[];
  competitors: CompetitorEntry[];
}

export interface PastedAnswerRecord {
  id: string;
  promptId: string;
  promptText: string;
  engineLabel: PastedEngineLabel;
  sampleNumber: number;
  mode: AnswerMode;
  text: string;
  capturedAt: string;
  urls?: string[];
  batchId?: string;
  note?: string;
  model?: string;
}

export interface SightlineProject {
  schemaVersion: 1;
  updatedAt: string;
  brand: ProjectBrandSetup;
  prompts: PromptItem[];
  answers: PastedAnswerRecord[];
}

export interface BrandProfile {
  id: string;
  name: string;
  aliases: string[];
  domain: string;
  category: string;
  keyFacts: string[];
  competitors: string[];
  updatedAt: string;
}

export interface PromptItem {
  id: string;
  text: string;
  intent: PromptIntent;
  createdAt: string;
}

export interface Citation {
  url: string;
  domain: string;
  title?: string;
  sourceType: 'grounding_chunk' | 'inline_url';
  isBrandDomain: boolean;
}

export interface RawAnswer {
  id: string;
  runId: string;
  promptId: string;
  promptText: string;
  sampleIndex: number;
  mode: AnswerMode;
  assistant: AssistantSource;
  modelId: string;
  text: string;
  citations: Citation[];
  fromCache: boolean;
  capturedAt: string;
  caveat?: string;
}

export interface TextMatchSnippet {
  matchedTerm: string;
  startIndex: number;
  endIndex: number;
  excerpt: string;
}

export interface KeyFactCheck {
  fact: string;
  matched: boolean;
  matchedTerms: string[];
  snippet?: string;
}

export interface AnswerAnalysis {
  answerId: string;
  brandMentioned: boolean;
  brandSnippets: TextMatchSnippet[];
  firstBrandIndex: number | null;
  mentionPosition: 'first_third' | 'middle_third' | 'last_third' | 'not_mentioned';
  namedBeforeCompetitors: boolean | null;
  competitorMentions: Record<string, number>;
  competitorFirstIndex: Record<string, number>;
  ownDomainCited: boolean;
  brandCitations: Citation[];
  matchedKeyFacts: KeyFactCheck[];
  anyKeyFactMatched: boolean;
}

export interface EvidenceMetric {
  key: string;
  label: string;
  numerator: number;
  denominator: number;
  countText: string;
  supportingAnswerIds: string[];
  missingAnswerIds: string[];
  methodologyKey: string;
  smallSampleWarning: boolean;
}

export interface ModeBreakdown {
  mode: AnswerMode;
  totalAnswers: number;
  mentionedCount: number;
  ownDomainCitedCount: number;
  answerIds: string[];
}

export interface PromptSummaryRow {
  promptId: string;
  promptText: string;
  intent: PromptIntent;
  totalAnswers: number;
  mentionedCount: number;
  ownDomainCitedCount: number;
  modesPresent: AnswerMode[];
  answerIds: string[];
  mentionedAnswerIds: string[];
  missingAnswerIds: string[];
}

export interface CompetitorSummaryRow {
  name: string;
  mentionedIn: number;
  denominator: number;
  answerIds: string[];
}

export interface RunAnalysisSummary {
  runId: string;
  totalAnswers: number;
  metrics: EvidenceMetric[];
  byMode: ModeBreakdown[];
  byPrompt: PromptSummaryRow[];
  competitorCounts: CompetitorSummaryRow[];
  answerAnalyses: Record<string, AnswerAnalysis>;
}

export interface AuditRun {
  id: string;
  label: string;
  brandSnapshot: BrandProfile;
  prompts: PromptItem[];
  requestedSamplesPerPrompt: number;
  useGrounding: boolean;
  answers: RawAnswer[];
  createdAt: string;
  completedAt?: string;
}

export type GapType =
  | 'absent_in_discovery'
  | 'competitor_ahead'
  | 'missing_own_citation'
  | 'missing_key_fact';

export type SuggestedFixType =
  | 'content_page'
  | 'comparison_doc'
  | 'structured_faq'
  | 'third_party_citation';

export interface VisibilityGap {
  id: string;
  runId: string;
  type: GapType;
  headline: string;
  detail: string;
  affectedPromptIds: string[];
  evidenceAnswerIds: string[];
  suggestedFixType: SuggestedFixType;
  suggestedAction: string;
}

export type FixStatus = 'planned' | 'in_progress' | 'shipped' | 'verified';

export type VerificationVerdict =
  | 'Observed increase'
  | 'No observed change'
  | 'Observed decrease'
  | 'Mixed / inconclusive';

export interface VerificationResult {
  id: string;
  fixId: string;
  baselineRunId: string;
  checkRunId: string;
  checkedAt: string;
  beforeCount: { numerator: number; denominator: number };
  afterCount: { numerator: number; denominator: number };
  beforeAnswerIds: string[];
  afterAnswerIds: string[];
  beforeModes: AnswerMode[];
  afterModes: AnswerMode[];
  verdictLabel: VerificationVerdict;
  honestNote: string;
  modeMismatchWarning: boolean;
}

export interface FixAction {
  id: string;
  gapId?: string;
  baselineRunId?: string;
  title: string;
  targetPromptIds: string[];
  rationale: string;
  targetUrl?: string;
  status: FixStatus;
  createdAt: string;
  shippedAt?: string;
  verifications: VerificationResult[];
}

export interface CacheEntry {
  key: string;
  answer: Omit<RawAnswer, 'id' | 'runId' | 'promptId' | 'fromCache'>;
  cachedAt: string;
  expiresAt: string;
}

export interface DailyBudgetState {
  dateUtc: string;
  liveAnswersUsed: number;
  dailyCap: number;
  remaining: number;
  resetsAtUtc: string;
}

export interface WorkspaceStore {
  version: 1;
  brand: BrandProfile | null;
  prompts: PromptItem[];
  runs: AuditRun[];
  fixes: FixAction[];
  cache: Record<string, CacheEntry>;
  dailyUsage: Record<string, number>;
}
