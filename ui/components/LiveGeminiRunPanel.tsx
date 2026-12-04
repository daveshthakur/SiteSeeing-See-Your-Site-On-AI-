import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, LogIn, Play, RefreshCw } from 'lucide-react';
import {
  CACHE_HOURS,
  DAILY_LIVE_ANSWER_CAP,
  MAX_PROMPTS_PER_RUN,
  MAX_SAMPLES_PER_PROMPT,
  USE_GROUNDING,
} from '../../config/limits.ts';
import type { PromptItem } from '../../analysis/types.ts';
import { ModeTag } from './ModeTag.tsx';

interface QuotaResponse {
  dateUtc: string;
  used: number;
  cap: number;
  remaining: number;
  resetsAtUtc: string;
  config?: {
    model: string;
    useGrounding: boolean;
    cacheHours: number;
    maxPromptsPerRun: number;
    maxSamplesPerPrompt: number;
    dailyLiveAnswerCap: number;
    concurrency: number;
  };
}

interface RunItemResult {
  promptId: string;
  promptText: string;
  sampleNumber: number;
  status: 'succeeded' | 'reused' | 'failed' | 'blocked_quota';
  mode?: 'live_web' | 'model_memory';
  answerId?: string;
  reusedFromAnswerId?: string;
  urls?: string[];
  fallbackReason?: string;
  error?: string;
}

interface RunApiResponse {
  batchId: string;
  engine: string;
  engineLabel: string;
  requestedMode: 'live_web' | 'model_memory';
  quota: QuotaResponse;
  summary: {
    total: number;
    succeeded: number;
    reused: number;
    failed: number;
    fallbackCount: number;
  };
  items: RunItemResult[];
}

interface LiveGeminiRunPanelProps {
  projectId: string | null;
  prompts: PromptItem[];
  isSignedIn: boolean;
  isMockMode: boolean;
  getIdToken: () => Promise<string | null>;
  onSignIn: () => void;
}

export function LiveGeminiRunPanel({
  projectId,
  prompts,
  isSignedIn,
  isMockMode,
  getIdToken,
  onSignIn,
}: LiveGeminiRunPanelProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    prompts.slice(0, Math.min(3, MAX_PROMPTS_PER_RUN)).map((p) => p.id)
  );
  const [samplesPerPrompt, setSamplesPerPrompt] = useState<number>(2);
  const [reuseRecentAnswers, setReuseRecentAnswers] = useState<boolean>(false);

  const [quota, setQuota] = useState<QuotaResponse | null>(null);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<RunApiResponse | null>(null);

  // Keep selected prompt IDs synced with current project's prompts
  useEffect(() => {
    setSelectedIds((prev) => {
      const validIds = new Set(prompts.map((p) => p.id));
      const kept = prev.filter((id) => validIds.has(id)).slice(0, MAX_PROMPTS_PER_RUN);
      if (kept.length > 0) return kept;
      return prompts.slice(0, Math.min(3, MAX_PROMPTS_PER_RUN)).map((p) => p.id);
    });
  }, [prompts]);

  const fetchQuota = useCallback(async () => {
    if (!isSignedIn) {
      setQuota(null);
      return;
    }
    setQuotaLoading(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch('/api/quota', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = (await res.json()) as QuotaResponse & { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Unable to load daily quota right now.');
        return;
      }
      setQuota(data);
    } catch {
      setErrorMsg('Unable to reach /api/quota. Check your connection and try again.');
    } finally {
      setQuotaLoading(false);
    }
  }, [isSignedIn, getIdToken]);

  useEffect(() => {
    void fetchQuota();
  }, [fetchQuota]);

  const togglePrompt = (promptId: string) => {
    setErrorMsg(null);
    setSelectedIds((prev) => {
      if (prev.includes(promptId)) {
        return prev.filter((id) => id !== promptId);
      }
      if (prev.length >= MAX_PROMPTS_PER_RUN) {
        return prev;
      }
      return [...prev, promptId];
    });
  };

  const handleRun = async () => {
    if (!isSignedIn || !projectId || isMockMode) return;
    setErrorMsg(null);
    setLastRun(null);

    if (selectedIds.length === 0) {
      setErrorMsg('Select at least 1 prompt before running.');
      return;
    }

    setRunning(true);
    try {
      const token = await getIdToken();
      if (!token) {
        setErrorMsg('Sign in with Google to run server-side Gemini checks.');
        return;
      }

      const res = await fetch('/api/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          projectId,
          promptIds: selectedIds,
          samplesPerPrompt,
          reuseRecentAnswers,
        }),
      });

      const data = (await res.json()) as Partial<RunApiResponse> & {
        error?: string;
        quota?: QuotaResponse;
      };

      if (data.quota) {
        setQuota(data.quota);
      }

      if (!res.ok) {
        setErrorMsg(data.error || 'Unable to complete the live Gemini run.');
        return;
      }

      setLastRun(data as RunApiResponse);
    } catch {
      setErrorMsg('Network error while calling /api/run. Please try again.');
    } finally {
      setRunning(false);
    }
  };

  const activeGrounding = quota?.config?.useGrounding ?? USE_GROUNDING;
  const targetMode: 'live_web' | 'model_memory' = activeGrounding ? 'live_web' : 'model_memory';
  const totalRequested = selectedIds.length * samplesPerPrompt;
  const usedToday = quota?.used ?? 0;
  const capToday = quota?.cap ?? DAILY_LIVE_ANSWER_CAP;
  const remainingToday = quota?.remaining ?? capToday;

  return (
    <section
      aria-labelledby="live-gemini-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5"
    >
      <div className="flex flex-col justify-between gap-3 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-start">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="live-gemini-heading"
              className="font-display text-xl font-medium text-[var(--text-primary)]"
            >
              Server-side Gemini Flash run
            </h2>
            <ModeTag mode={targetMode} showPrefix />
          </div>
          <p className="mt-1 max-w-[66ch] text-xs leading-relaxed text-[var(--text-muted)]">
            Runs on the server using SiteSeeing&apos;s configured Gemini Flash model. API answers can
            differ from consumer Gemini chat sessions; every saved answer carries its exact mode tag
            and batch ID.
          </p>
        </div>

        {isSignedIn && (
          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <p className="font-mono-data text-xs font-medium text-[var(--text-primary)]">
                Used today: {usedToday} of {capToday}
              </p>
              <p className="font-mono-data text-[11px] text-[var(--text-muted)]">
                {remainingToday} remaining (resets 00:00 UTC)
              </p>
            </div>
            <button
              type="button"
              onClick={() => void fetchQuota()}
              disabled={quotaLoading}
              aria-label="Refresh daily quota"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${quotaLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}
      </div>

      {!isSignedIn ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-3.5 text-xs">
          <p className="text-[var(--text-secondary)]">
            Sign in with Google to run server-side Gemini Flash checks and track your daily{' '}
            <span className="font-mono-data">{DAILY_LIVE_ANSWER_CAP}</span>-answer quota. Guest
            mode supports pasted answers below.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign in with Google</span>
          </button>
        </div>
      ) : isMockMode || !projectId ? (
        <p className="text-xs text-[var(--text-muted)]">
          Exit Mock Mode and open a saved Firestore project to run live server-side Gemini checks.
        </p>
      ) : (
        <div className="space-y-5">
          {/* Prompt picker (up to MAX_PROMPTS_PER_RUN = 5) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Select target prompts (up to {MAX_PROMPTS_PER_RUN} per live run)
              </span>
              <span className="font-mono-data text-xs text-[var(--text-muted)]">
                {selectedIds.length} of {MAX_PROMPTS_PER_RUN} selected
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {prompts.map((prompt) => {
                const checked = selectedIds.includes(prompt.id);
                const disabled = !checked && selectedIds.length >= MAX_PROMPTS_PER_RUN;
                return (
                  <label
                    key={prompt.id}
                    className={`flex items-start gap-2.5 rounded-[var(--radius-md)] border px-3 py-2.5 text-xs transition-colors duration-150 ${
                      checked
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]/30 text-[var(--text-primary)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled || running}
                      onChange={() => togglePrompt(prompt.id)}
                      className="mt-0.5 accent-[var(--accent)]"
                    />
                    <span className="leading-snug">{prompt.text}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Samples per prompt + Explicit reuse-recent-answers toggle */}
          <div className="flex flex-col gap-4 border-t border-[var(--border-hairline)] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="samples-per-prompt"
                  className="text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap"
                >
                  Samples per prompt
                </label>
                <select
                  id="samples-per-prompt"
                  value={samplesPerPrompt}
                  disabled={running}
                  onChange={(e) => setSamplesPerPrompt(Number(e.target.value))}
                  className="font-mono-data min-h-[36px] rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                >
                  {Array.from({ length: MAX_SAMPLES_PER_PROMPT }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={reuseRecentAnswers}
                  disabled={running}
                  onChange={(e) => setReuseRecentAnswers(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>
                  Reuse recent answers (last{' '}
                  <span className="font-mono-data">{CACHE_HOURS}h</span>, same account)
                </span>
              </label>
            </div>

            <button
              type="button"
              disabled={running || selectedIds.length === 0}
              onClick={() => void handleRun()}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {running
                  ? `Running ${totalRequested} ${totalRequested === 1 ? 'answer' : 'answers'}…`
                  : `Run Gemini Flash (${totalRequested})`}
              </span>
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--signal-absent)]/50 bg-[var(--bg-canvas)] px-4 py-3 text-xs text-[var(--signal-absent)]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {lastRun && (
            <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                  <CheckCircle2
                    className="h-4 w-4 text-[var(--signal-present)]"
                    aria-hidden="true"
                  />
                  <span>
                    Batch <span className="font-mono-data">{lastRun.batchId}</span> complete —{' '}
                    <span className="font-mono-data">{lastRun.summary.succeeded}</span> saved,{' '}
                    <span className="font-mono-data">{lastRun.summary.reused}</span> reused,{' '}
                    <span className="font-mono-data">{lastRun.summary.failed}</span> failed
                  </span>
                </div>
                <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                  Remaining today: {lastRun.quota.remaining} of {lastRun.quota.cap}
                </span>
              </div>

              {lastRun.summary.fallbackCount > 0 && (
                <p className="text-xs text-[var(--signal-caution)]">
                  {lastRun.summary.fallbackCount}{' '}
                  {lastRun.summary.fallbackCount === 1 ? 'item' : 'items'} fell back from{' '}
                  <span className="font-mono-data">live_web</span> to{' '}
                  <span className="font-mono-data">model_memory</span> due to a grounding billing or
                  quota error. See notes below.
                </p>
              )}

              <ul className="divide-y divide-[var(--border-hairline)] text-xs">
                {lastRun.items.map((item, idx) => (
                  <li
                    key={`${item.promptId}-${item.sampleNumber}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="text-[var(--text-primary)]">{item.promptText}</span>{' '}
                      <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                        (Sample #{item.sampleNumber})
                      </span>
                      {item.fallbackReason && (
                        <p className="mt-0.5 text-[11px] text-[var(--signal-caution)]">
                          {item.fallbackReason}
                        </p>
                      )}
                      {item.error && (
                        <p className="mt-0.5 text-[11px] text-[var(--signal-absent)]">
                          {item.error}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.mode && <ModeTag mode={item.mode} />}
                      <span
                        className={`font-mono-data text-[11px] ${
                          item.status === 'succeeded'
                            ? 'text-[var(--signal-present)]'
                            : item.status === 'reused'
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--signal-absent)]'
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
