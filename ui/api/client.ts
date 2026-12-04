import type {
  AssistantSource,
  AuditRun,
  BrandProfile,
  DailyBudgetState,
  FixAction,
  FixStatus,
  PromptIntent,
  PromptItem,
  VerificationResult,
} from '../../analysis/types.ts';

export interface LimitsConfig {
  DAILY_LIVE_ANSWER_CAP: number;
  MAX_SAMPLES_PER_PROMPT: number;
  MAX_PROMPTS_PER_RUN: number;
  MAX_SETUP_PROMPTS: number;
  MIN_KEY_FACTS: number;
  MAX_KEY_FACTS: number;
  MAX_COMPETITORS: number;
  USE_GROUNDING: boolean;
  CACHE_HOURS: number;
  MAX_RETRIES: number;
  RETRY_BASE_MS: number;
  REQUEST_TIMEOUT_MS: number;
  SMALL_SAMPLE_THRESHOLD: number;
}

export interface WorkspacePayload {
  brand: BrandProfile | null;
  prompts: PromptItem[];
  runs: AuditRun[];
  fixes: FixAction[];
  budget: DailyBudgetState;
  limits: LimitsConfig;
  geminiConfigured: boolean;
  cacheEntries: number;
}

export interface PreflightPayload {
  promptCount: number;
  samplesPerPrompt: number;
  totalAnswersPlanned: number;
  mode: 'live_web' | 'model_memory' | 'pasted';
  cachedHits: number;
  liveCallsNeeded: number;
  withinDailyCap: boolean;
  budget: DailyBudgetState;
  geminiConfigured: boolean;
}

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });

  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(data.error || `Request failed with status ${response.status}`);
  }
  return data;
}

export const api = {
  getWorkspace: () => apiRequest<WorkspacePayload>('/api/workspace'),

  saveBrand: (input: {
    name: string;
    aliases: string[];
    domain: string;
    category: string;
    keyFacts: string[];
    competitors: string[];
  }) =>
    apiRequest<{ brand: BrandProfile }>('/api/brand', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  savePrompts: (prompts: Array<{ id?: string; text: string; intent: PromptIntent; createdAt?: string }>) =>
    apiRequest<{ prompts: PromptItem[] }>('/api/prompts', {
      method: 'PUT',
      body: JSON.stringify({ prompts }),
    }),

  preflightRun: (input: {
    samplesPerPrompt: number;
    useGrounding: boolean;
    manualOnly?: boolean;
    promptIds?: string[];
  }) =>
    apiRequest<PreflightPayload>('/api/runs/preflight', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  createRun: (input: {
    label: string;
    samplesPerPrompt: number;
    useGrounding: boolean;
    manualOnly?: boolean;
    promptIds?: string[];
  }) =>
    apiRequest<{
      run: AuditRun;
      budget: DailyBudgetState;
      liveCallsExecuted?: number;
      cachedHitsUsed?: number;
    }>('/api/runs', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  pasteAnswer: (
    runId: string,
    input: {
      promptId: string;
      assistant: Exclude<AssistantSource, 'gemini_api'>;
      text: string;
      caveat?: string;
    }
  ) =>
    apiRequest<{ run: AuditRun }>(`/api/runs/${encodeURIComponent(runId)}/paste`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  deleteRun: (runId: string) =>
    apiRequest<{ deleted: boolean }>(`/api/runs/${encodeURIComponent(runId)}`, {
      method: 'DELETE',
    }),

  createFix: (input: {
    title: string;
    rationale: string;
    targetUrl?: string;
    gapId?: string;
    baselineRunId?: string;
    targetPromptIds: string[];
  }) =>
    apiRequest<{ fix: FixAction }>('/api/fixes', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateFix: (
    fixId: string,
    patch: {
      title?: string;
      rationale?: string;
      targetUrl?: string;
      status?: FixStatus;
      targetPromptIds?: string[];
    }
  ) =>
    apiRequest<{ fix: FixAction }>(`/api/fixes/${encodeURIComponent(fixId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteFix: (fixId: string) =>
    apiRequest<{ deleted: boolean }>(`/api/fixes/${encodeURIComponent(fixId)}`, {
      method: 'DELETE',
    }),

  verifyFix: (fixId: string, input: { baselineRunId: string; checkRunId: string }) =>
    apiRequest<{ fix: FixAction; verification: VerificationResult }>(
      `/api/fixes/${encodeURIComponent(fixId)}/verify`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  getMarkdownReport: (runId: string) =>
    apiRequest<{ runId: string; markdown: string }>(
      `/api/reports/${encodeURIComponent(runId)}/markdown`
    ),

  getRunJsonReport: (runId: string) =>
    apiRequest<Record<string, unknown>>(`/api/reports/${encodeURIComponent(runId)}/json`),

  getWorkspaceJsonExport: () => apiRequest<Record<string, unknown>>('/api/reports/workspace/json'),

  importWorkspaceJson: (payload: unknown) =>
    apiRequest<{
      brand: BrandProfile | null;
      prompts: PromptItem[];
      runs: AuditRun[];
      fixes: FixAction[];
    }>('/api/workspace/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
